import {
  type AnyColumn,
  and,
  desc,
  eq,
  exists,
  gt,
  inArray,
  isNotNull,
  isNull,
  lte,
  ne,
  notExists,
  notInArray,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import {
  DAY_MS,
  MINUTE_MS,
  refundedTo,
  type Card,
} from "@empire-cleaning/models";
import { apart, db, type Tx } from "../../db/index.ts";
import { clock } from "../../services/clock/index.ts";
import { monitoring, type Context } from "../../services/monitoring/index.ts";
import {
  APPROVE,
  paymentGateway,
  type CallingOff,
  type BillInput,
  type ChargeInput,
  type JobInput,
  type PaymentResult,
  type DepositInput,
  type RefundResult,
  type SavedPaymentMethod,
} from "../../services/payment-gateway/index.ts";
import { bills, type Bill } from "../bills/bills.schema.ts";
import type { Client } from "../clients/clients.schema.ts";
import { email, notify } from "../../services/email/index.ts";
import { refundBouncedEmail } from "./emails.ts";
import { idempotencyKey } from "./keys.ts";
import { refundOwner } from "./owners.ts";
import { payerFor } from "./payments.ts";
import {
  chargeAttempts,
  charges,
  refundAttempts,
  refunds,
  stuckRefunds,
  type Charge,
  type ChargeItem,
  type ChargeAttempt,
  type PaymentMethodRow,
  type RefundAttempt,
} from "./payments.schema.ts";

// Money moved off-session, and kept in our ledger of Charges and Refunds.
// Refunds made in the payment provider's dashboard are recorded too.
// The Deposit is taken while the Client accepts, and recorded once the
// booking it pays for is made; takeDepositOnce() asks for it.

// what a Charge is for: a Job's Balance, or the fee for one that didn't
// happen, or a weekly Bill (ADR-0016)
export type ChargeFor =
  { jobId: string; kind: "balance" | "fee" } | { billId: string; kind: "bill" };

// what charging came to: how much was taken, and the Charges it recorded,
// an earlier try's among them; or why nothing more was
export type Taken =
  | { ok: true; cents: number; recorded: Charge[] }
  | { ok: false; reason: string };

// why nothing was taken when the provider didn't answer
export const UNREACHABLE = "the payment provider couldn't be reached";
// the provider's, for a charge it leaves processing (ADR-0022)
export const PROCESSING = "processing";
// why nothing was taken when what the provider made of it isn't known yet:
// a later try asks again
export const WAITING_ON_PROVIDER = [UNREACHABLE, PROCESSING];
// why nothing was taken from a Client with no card saved
export const NO_CARD = "no Payment Method is saved";

// ---- asking the provider once (#241) ----
//
// Each payment is an attempt, committed before the provider is asked, with
// its own idempotency key. If the reply never comes, or the transaction it
// was taken in rolls back, the next try for the same thing finds the
// attempt: a Charge's asks again with its key within a day, while the
// provider still replays it and it asks what the try would ask now (the
// amount, on the card), or else looks the payment up; a refund's is always
// looked up (refundOutcomeOf); and records what was taken rather than
// taking it again. A declined attempt is over, so the next try asks
// the card afresh.

// long enough after asking that a try still waiting on its reply has had it
export const SETTLED_AFTER_MS = 15 * MINUTE_MS;

// A payment or refund the provider has no record of: it may still be on its
// way for SETTLED_AFTER_MS after it was last sent, and after that it was
// never made, so a new try may ask afresh, under a new key
// (https://docs.stripe.com/error-low-level#content-errors)
const mayStillBeMade = (sentAt: Date) =>
  clock.now().getTime() - sentAt.getTime() < SETTLED_AFTER_MS;

// How long a payment waits on the Client's bank, from when they pressed,
// before anyone may call it off (#534, Q1): time to find their bank's app
// and approve it, and not so long that Office Staff, on the phone with
// them, wait long to record their acceptance, send changes, or cancel or
// record a payment on a Bill. The Clock calls off one left longer, on its
// sweep of what's been open SETTLED_AFTER_MS (giveBackUnbookedDeposits,
// settleOpenPayments)
export const APPROVAL_MS = 15 * MINUTE_MS;

// the end of a payment's wait on the Client's bank, APPROVAL_MS after they
// pressed Pay
const waitUntil = (attempt: Pick<ChargeAttempt, "askedAt">) =>
  new Date(attempt.askedAt.getTime() + APPROVAL_MS);

// Who may call off a payment waiting on the Client's bank (ADR-0022's one
// rule): the Client at once, by paying again ("client_retried") or
// declining the Quote ("client_declined"); anyone else, Office Staff or the
// Clock ("abandoned"), once it's waited APPROVAL_MS. Their bank finishing
// it, or anything but a wait on them, nobody may (#534 critical review C2)
const mayCallOff = (
  attempt: Pick<ChargeAttempt, "status" | "askedAt">,
  by: CallingOff,
) =>
  attempt.status === "approving" &&
  (by !== "abandoned" || waitUntil(attempt) <= clock.now());

// How a payment the Client's bank was asked to approve holds its Quote or
// Bill, as the pages say it: it waits `onClient` till `until`; `past`,
// anyone may call it off (mayCallOff), so it holds nothing, as whoever acts
// next calls it off first (#534 review F11, F12)
export const waitOf = (attempt: Pick<ChargeAttempt, "status" | "askedAt">) => ({
  until: waitUntil(attempt),
  onClient: attempt.status === "approving",
  past: mayCallOff(attempt, "abandoned"),
});

// An attempt approvalOf reads: made with the Client there, and waiting on
// their bank, or approved and their card's bank finishing it. A Charge
// processing, made without them, chargeOutcome reads till it ends
const readByApproval = (attempt: Pick<ChargeAttempt, "status" | "request">) =>
  attempt.status === "approving" ||
  (attempt.status === "processing" &&
    (attempt.request as Asked).call !== "charge");

// why a payment made with the Client there wasn't taken, when it's because
// it was never approved: they left their bank's check, failed it, or it was
// called off. Theirs to try again, not a payment that didn't go through
export const NOT_APPROVED = (reason: string | null) =>
  reason === "canceled" || !!reason?.endsWith("_authentication_failure");

// the offer a Deposit is for: its Revision, and the Service chosen, by key,
// so a Quote's pages say which clean a payment was for, ended or not
// (#534's UX review U16); none on attempts made before it was kept
export type Offered = { revisionId: string; serviceKey: string };

// the provider call an attempt makes, as asked but for its key: a saved
// card charged, a Deposit, or a Job or Bill the Client pays on its page; a
// Deposit's, by the Client or the Office, with the offer it's for
type Asked =
  | {
      call: "charge";
      input: Omit<ChargeInput, "idempotencyKey">;
      offer?: Offered;
    }
  | {
      call: "deposit";
      input: Omit<DepositInput, "idempotencyKey">;
      offer?: Offered;
    }
  | { call: "job"; input: Omit<JobInput, "idempotencyKey"> }
  | { call: "bill"; input: Omit<BillInput, "idempotencyKey"> };

// the Charge a payment on a Job's or Bill's page approves again, if any
const againOf = (asked: Asked) =>
  asked.call === "job" || asked.call === "bill" ? asked.input.again : null;

// what a try would ask the provider for now, against which an earlier
// attempt it never heard the end of is sent again or only looked up: the
// amount, on the saved card (null for a card typed in now, which no earlier
// attempt named); null when it would ask for nothing
type Now = { amount: number; card: string | null } | null;

// the saved card a request names; a card typed in is a token, used once,
// so it names none
const savedCardOf = (asked: Asked) => {
  switch (asked.call) {
    case "charge":
    case "job":
      return asked.input.paymentMethodId;
    case "deposit":
    case "bill":
      return "paymentMethodId" in asked.input.source
        ? asked.input.source.paymentMethodId
        : null;
  }
};

// whether a payment asked for was with a card typed in on its page, not
// their saved card: only that reads as paid on its page; one
// with their saved card is charged to it, wherever they pressed (#508's UX
// review U16)
export const typedIn = (request: unknown) =>
  savedCardOf(request as Asked) === null;

// whether an earlier attempt asks what a try would ask now: as much, on the
// same saved card. A Deposit on a card typed in names a token, used once,
// which can't be told from the next one, so only the amount counts. A Job
// or Bill paid on its page is never sent again, only looked up: the Client
// may have paid it since, or paid another way, and sending it would take it
// twice (#534 critical review C2); and only they, there, can approve it
const asksNow = (attempt: ChargeAttempt, now: Now) => {
  if (now?.amount !== attempt.amountCents) return false;
  const asked = attempt.request as Asked;
  if (asked.call === "bill" || asked.call === "job") return false;
  const card = savedCardOf(asked);
  return !card || card === now.card;
};

// where an attempt stands once asked: taken (with the card a Deposit saved,
// when it's known), or not yet known, or not taken; or, asked just now,
// waiting on the Client's bank, or going through (finishing)
type Outcome =
  | {
      status: "taken";
      attempt: ChargeAttempt;
      saved: SavedPaymentMethod | null;
    }
  | { status: "unknown"; reason: string }
  | Extract<PaymentResult, { status: "approving" | "finishing" }>
  | { status: "failed"; reason: string };

// where an earlier attempt stands, as a try reads it before asking anew:
// one going through is waited on, as one not yet known (#534's F21)
type Earlier = Exclude<Outcome, { status: "finishing" }>;
const asEarlier = (outcome: Outcome): Earlier =>
  outcome.status === "finishing"
    ? { status: "unknown", reason: PROCESSING }
    : outcome;

// written outside the caller's transaction, so it stands whatever that does
const update = async (
  attempt: ChargeAttempt,
  set: Partial<
    Pick<
      ChargeAttempt,
      "status" | "gatewayRef" | "card" | "reason" | "sentAt" | "givenBackAt"
    >
  >,
) => {
  const ended = set.status === "taken" || set.status === "failed";
  const [updated] = await apart
    .update(chargeAttempts)
    .set(ended ? { ...set, endedAt: clock.now() } : set)
    .where(eq(chargeAttempts.id, attempt.id))
    .returning();
  return updated!;
};

// keeps what the provider said of an attempt
const keep = async (
  attempt: ChargeAttempt,
  said: PaymentResult,
): Promise<Outcome> => {
  switch (said.status) {
    case "taken":
      return {
        status: "taken",
        attempt: await update(attempt, {
          status: "taken",
          gatewayRef: said.chargeId,
          card: said.card,
        }),
        saved: said.saved,
      };
    // the Client's bank wants them there: open until they approve it,
    // or it's called off or refused (approvalOf), so nothing else on its
    // Quote takes money meanwhile (#534, F15)
    case "approving":
      await update(attempt, { status: "approving", gatewayRef: said.ref });
      return said;
    // not taken yet, nor declined, and too far on to call off: a card
    // whose bank finishes it (readByApproval says which reads it till it
    // ends). A Deposit's is the Client's, with nothing to approve (#534's
    // F21)
    case "finishing":
      await update(attempt, { status: "processing", gatewayRef: said.ref });
      return said;
    // one the Client's bank wants them to approve keeps the payment it
    // left open (toApprove)
    case "failed":
      await update(attempt, {
        status: "failed",
        reason: said.reason,
        ...(said.ref && { gatewayRef: said.ref }),
      });
      return { status: "failed", reason: said.reason };
  }
};

// the provider call an attempt asked for, with its key
const call = (asked: Asked, idempotencyKey: string) => {
  switch (asked.call) {
    case "charge":
      return paymentGateway.charge({ ...asked.input, idempotencyKey });
    case "deposit":
      return paymentGateway.takeDeposit({ ...asked.input, idempotencyKey });
    case "job":
      return paymentGateway.payJob({ ...asked.input, idempotencyKey });
    case "bill":
      return paymentGateway.payBill({ ...asked.input, idempotencyKey });
  }
};

// asks the provider with the attempt's key; no reply leaves it pending
const ask = async (attempt: ChargeAttempt): Promise<Outcome> => {
  const asked = attempt.request as Asked;
  const key = idempotencyKey.charge(attempt);
  try {
    return await keep(attempt, await call(asked, key));
  } catch (error) {
    monitoring.signal("payment_gateway_error", {
      what: `a Charge for ${attempt.kind} ${attempt.forId}`,
      message: error instanceof Error ? error.message : String(error),
    });
    return { status: "unknown", reason: UNREACHABLE };
  }
};

// What an earlier attempt came to, asking the provider if we never heard.
// One never heard of is sent again, within the day the provider replays it,
// only while it asks what the try would ask `now`. Otherwise sending it
// would make a payment no longer wanted, if it never reached the provider,
// or charge a card the Client has since replaced (#534, F10, F13). So it's
// looked up instead. A changed request takes a new key once the first is
// known not to have run and not to be running still (mayStillBeMade, from
// when it was last sent, as the Clock may have sent it again since it was
// asked). One waiting on the Client's bank is read by approvalOf, and
// called off as `callOff` says (approving).
const outcomeOf = async (
  attempt: ChargeAttempt,
  now: Now,
  callOff: CallingOff | null = null,
): Promise<Earlier> => {
  if (attempt.status === "taken") {
    return { status: "taken", attempt, saved: null };
  }
  if (readByApproval(attempt)) return approving(attempt, callOff);
  const pending = attempt.status === "pending";
  const fresh = clock.now().getTime() - attempt.askedAt.getTime() < DAY_MS;
  if (pending && fresh && asksNow(attempt, now)) {
    return asEarlier(await ask(await update(attempt, { sentAt: clock.now() })));
  }
  const found = await paymentGateway
    .chargeOutcome({
      payerId: (attempt.request as Asked).input.payerId,
      idempotencyKey: idempotencyKey.charge(attempt),
      chargeId: attempt.gatewayRef,
      since: attempt.askedAt,
      again: againOf(attempt.request as Asked),
    })
    .catch(() => undefined);
  if (found === undefined) return { status: "unknown", reason: UNREACHABLE };
  // a payment made with the Client there, found waiting on their bank
  if (found?.status === "approving") {
    return approving(
      await update(attempt, { status: "approving", gatewayRef: found.ref }),
      callOff,
    );
  }
  if (found !== null) return asEarlier(await keep(attempt, found));
  if (pending && mayStillBeMade(attempt.sentAt)) {
    return { status: "unknown", reason: UNREACHABLE };
  }
  await update(attempt, { status: "failed", reason: "never_made" });
  return { status: "failed", reason: "never_made" };
};

// A payment waiting on the Client's bank, called off as `callOff` says if
// it may be (mayCallOff). Until then it stays open, and what's asked waits
// on it.
const approving = async (
  attempt: ChargeAttempt,
  callOff: CallingOff | null,
): Promise<Earlier> => {
  const approval = await approvalOf(
    attempt.gatewayRef!,
    attempt,
    callOff && mayCallOff(attempt, callOff) ? callOff : null,
  );
  switch (approval.status) {
    case "taken":
      return {
        status: "taken",
        attempt: await update(attempt, {
          status: "taken",
          gatewayRef: approval.chargeId ?? attempt.gatewayRef,
          card: approval.card,
        }),
        saved: approval.saved,
      };
    case "approving":
      return { status: "unknown", reason: "approving" };
    // the bank finishing it: read like a processing Charge's, till it ends
    case "finishing":
      return { status: "unknown", reason: PROCESSING };
    case "unknown":
      return { status: "unknown", reason: approval.reason };
    case "ended":
      return { status: "failed", reason: approval.reason };
    case "called_off":
      return { status: "failed", reason: "canceled" };
  }
};

// an attempt we never heard the end of, or waiting on the Client's bank,
// or that took money no Charge records yet: a 0% Deposit's card save took
// none, so no Charge ever will
const isOpen = (tx: Tx | typeof db) =>
  or(
    inArray(chargeAttempts.status, ["pending", "processing", "approving"]),
    and(
      eq(chargeAttempts.status, "taken"),
      gt(chargeAttempts.amountCents, 0),
      notExists(
        tx
          .select({ one: sql`1` })
          .from(charges)
          .where(eq(charges.gatewayRef, chargeAttempts.gatewayRef)),
      ),
    ),
  );

// the open attempts for a Job, Bill or Quote, of any kind: a Job asked for
// as a fee may be charged a Balance now
const openAttempts = (tx: Tx | typeof db, forId: string) =>
  tx
    .select()
    .from(chargeAttempts)
    .where(and(eq(chargeAttempts.forId, forId), isOpen(tx)))
    .orderBy(chargeAttempts.askedAt);

// The one rule (#533, #534; the owner, 2026-11-23: "Yes, I think the one
// rule makes sense"): while a payment we asked for a Job, Bill or Quote may
// still take the money, nothing else that moves money on it starts, by us,
// by the Client paying a Bill on its page, or by Office Staff cancelling a
// Bill or recording a payment made another way. On a Quote, that's a
// Deposit, waiting on the Client's bank too (`approving`): Office Staff
// can't record acceptance or send changes meanwhile (payingOf). Two at
// once would take it twice, or leave money to give back (ADR-0022). A
// refund we never heard the end of holds it too, as it may have given the
// money back: one for it, or from a Charge for it. Which of these Jobs,
// Bills or Quotes it holds, in two queries for a list
export const openOn = async (forIds: string[], tx: Tx | typeof db = db) => {
  if (forIds.length === 0) return new Set<string>();
  const charging = await tx
    .selectDistinct({ forId: chargeAttempts.forId })
    .from(chargeAttempts)
    .where(and(inArray(chargeAttempts.forId, forIds), isOpen(tx)));
  const refunding = await tx
    .selectDistinct({
      forId: refundAttempts.forId,
      jobId: charges.jobId,
      billId: charges.billId,
    })
    .from(refundAttempts)
    .innerJoin(charges, eq(charges.id, refundAttempts.chargeId))
    .where(
      and(
        or(
          inArray(refundAttempts.forId, forIds),
          inArray(charges.jobId, forIds),
          inArray(charges.billId, forIds),
        ),
        isOpenRefund(tx),
      ),
    );
  const asked = new Set(forIds);
  return new Set([
    ...charging.map((row) => row.forId),
    ...refunding
      .flatMap((row) => [row.forId, row.jobId, row.billId])
      .filter((id): id is string => id !== null && asked.has(id)),
  ]);
};

// whether it holds one
export const chargeOpen = async (forId: string, tx: Tx | typeof db = db) =>
  (await openOn([forId], tx)).has(forId);

// every attempt for these Bills (or Jobs, or Quotes), newest first, each
// with whether it's open (isOpen's), the provider call it made, and a
// Deposit's offer: what a Bill's or a Quote's pages read to say where its
// payments stand (paymentOn)
export const attemptsFor = async (
  kind: ChargeAttempt["kind"],
  forIds: string[],
  tx: Tx | typeof db = db,
) =>
  forIds.length === 0
    ? []
    : (
        await tx
          .select({
            attempt: chargeAttempts,
            open: sql<boolean>`${isOpen(tx)}`.mapWith(Boolean),
          })
          .from(chargeAttempts)
          .where(
            and(
              eq(chargeAttempts.kind, kind),
              inArray(chargeAttempts.forId, forIds),
            ),
          )
          // the write order (created_at) breaks the Clock's tie, as in the
          // payment history
          .orderBy(desc(chargeAttempts.askedAt), desc(chargeAttempts.createdAt))
      ).map((row) => {
        const asked = row.attempt.request as Asked;
        return {
          ...row,
          call: asked.call,
          offer: ("offer" in asked && asked.offer) || null,
        };
      });

// ---- a payment waiting on the Client's bank (#534) ----
//
// An attempt "approving", a Deposit or a Bill paid on its page, may still
// be approved, for as long as the bank lets it, so it's open: nothing else
// that moves money on its Quote or Bill starts until it's taken, refused or
// called off. Within APPROVAL_MS only the Client may call it off, by paying
// again; after it, anyone acting on it calls it off first, and the Clock
// does if nobody does. Calling off
// can lose to the bank approving it just then, so it's read again after:
// one approved is the Deposit (https://docs.stripe.com/api/payment_intents/cancel).

// where a payment waiting on the Client's bank stands
export type Approval =
  // their bank approved it: taken; no charge when it only saved their
  // card, a 0% Deposit
  | {
      status: "taken";
      chargeId: string | null;
      saved: SavedPaymentMethod | null;
      // the card the money came from (C5)
      card: Card | null;
    }
  // still asking them, and not called off
  | { status: "approving" }
  // their bank is finishing it, so it can't be called off
  | { status: "finishing" }
  // called off just now, by this call: never taken
  | { status: "called_off" }
  // refused, or called off before: never taken
  | { status: "ended"; reason: string }
  // the provider not reached, or a call-off that didn't reach it: tried
  // again on the next read
  | { status: "unknown"; reason: string };

/**
 * Where a payment waiting on the Client's bank, `ref`, stands, asking the
 * provider; one that ended is written so on its `attempt`. One that only
 * saves a card, no money moving, has none. `callOff` calls off one still
 * waiting, saying why. One the bank refused is called off too, so it can't
 * be paid later on the same payment with another card.
 */
export const approvalOf = async (
  ref: string,
  attempt: ChargeAttempt | undefined,
  callOff: CallingOff | null,
): Promise<Approval> => {
  const read = () => paymentGateway.paymentOutcome(ref).catch(() => undefined);
  let said = await read();
  let calledOff = false;
  if (said?.status === "approving" && callOff) {
    // refused when it's just been taken, or has started processing, or the
    // provider couldn't be reached: read again
    calledOff = await paymentGateway.cancelPayment(ref, callOff).then(
      () => true,
      () => false,
    );
    said = await read();
    // still asking the Client: the call-off didn't reach the provider, and
    // is tried again on the next read (#534 critical review C8)
    if (said?.status === "approving") {
      return { status: "unknown", reason: UNREACHABLE };
    }
  }
  if (!said) return { status: "unknown", reason: UNREACHABLE };
  switch (said.status) {
    case "approving":
      return { status: "approving" };
    // approved, and too far on to call off: the pages hold its Quote or
    // Bill till it ends, saying so (payingOf, paymentOn)
    case "finishing":
      if (attempt?.status === "approving") {
        await update(attempt, { status: "processing" });
      }
      return { status: "finishing" };
    case "taken":
      // the card it came from, kept as soon as it's known, so a refund of
      // a Deposit that books nothing names it, the Clock's included (#534
      // F14)
      if (attempt && said.card && !attempt.card) {
        await update(attempt, { card: said.card });
      }
      return {
        status: "taken",
        chargeId: said.chargeId,
        saved: said.saved,
        card: said.card,
      };
    case "failed": {
      // called off so it can't be paid later with the secret the browser
      // holds, a 0% Deposit's card save too (#534 plan review F1); a
      // call-off that failed is tried again on each read (#534 review F20)
      if (said.reason !== "canceled") {
        await paymentGateway
          .cancelPayment(ref, "abandoned")
          .catch(() => undefined);
      }
      if (!attempt) return { status: "ended", reason: said.reason };
      // its first answer stands: one refused, then called off by us so it
      // can't be paid later, still ended refused (#534 review F17)
      const open = readByApproval(attempt);
      const reason = open ? said.reason : (attempt.reason ?? said.reason);
      if (open) await update(attempt, { status: "failed", reason });
      return calledOff ? { status: "called_off" } : { status: "ended", reason };
    }
  }
};

// the Deposit attempt the provider knows as `ref`
export const depositAttemptOf = async (
  ref: string,
  tx: Tx | typeof db = db,
) => {
  const [found] = await tx
    .select()
    .from(chargeAttempts)
    .where(
      and(
        eq(chargeAttempts.kind, "deposit"),
        eq(chargeAttempts.gatewayRef, ref),
      ),
    );
  return found;
};

// an approved Deposit, booked: in the booking's transaction, so it's taken
// once its Charge is recorded, and still approving if that rolls back
export const keepTaken = (tx: Tx, attempt: ChargeAttempt) =>
  tx
    .update(chargeAttempts)
    .set({ status: "taken" })
    .where(eq(chargeAttempts.id, attempt.id));

// a new attempt, committed, then asked
const attempt = async (
  kind: ChargeAttempt["kind"],
  forId: string,
  asked: Asked,
): Promise<Outcome> => {
  const now = clock.now();
  const [made] = await apart
    .insert(chargeAttempts)
    .values({
      kind,
      forId,
      request: asked,
      amountCents: asked.input.amount,
      askedAt: now,
      sentAt: now,
    })
    .returning();
  return ask(made!);
};

const forIdOf = (chargeFor: ChargeFor) =>
  "jobId" in chargeFor ? chargeFor.jobId : chargeFor.billId;

// the Charge an attempt took, recorded
const record = async (
  tx: Tx,
  chargeFor: ChargeFor,
  taken: ChargeAttempt,
  item: ChargeItem | null,
) => {
  const [charge] = await tx
    .insert(charges)
    .values({
      ...("jobId" in chargeFor
        ? { jobId: chargeFor.jobId, kind: taken.kind as "balance" | "fee" }
        : { billId: chargeFor.billId, kind: "bill" as const }),
      item,
      amountCents: taken.amountCents,
      gatewayRef: taken.gatewayRef!,
      card: taken.card,
      chargedAt: taken.askedAt,
    })
    .returning();
  return charge!;
};

/**
 * Records what earlier attempts for a Job or Bill took that no Charge
 * records yet, asking the provider how each ended: the Charges, and, if it
 * stopped at one whose end isn't known yet, why. The Charges recorded before
 * it stopped are saved with the rest, so they're said either way (critical
 * review C15). `owed` is what the Job or Bill owes without them,
 * on the card a try would ask now (outcomeOf); each found taken takes it
 * down. One waiting on the Client's bank is called off as `callOff` says
 * (approving).
 */
export const recordTakenEarlier = async (
  tx: Tx,
  chargeFor: ChargeFor,
  owed: Now,
  callOff: CallingOff | null = null,
): Promise<{ recorded: Charge[]; unknown?: string }> => {
  const recorded: Charge[] = [];
  let now = owed;
  for (const earlier of await openAttempts(tx, forIdOf(chargeFor))) {
    const outcome = await outcomeOf(earlier, now, callOff);
    if (outcome.status === "unknown")
      return { recorded, unknown: outcome.reason };
    if (outcome.status === "taken") {
      recorded.push(await record(tx, chargeFor, outcome.attempt, null));
      if (now)
        now = { ...now, amount: now.amount - outcome.attempt.amountCents };
    }
  }
  return { recorded };
};

// what's charged: a Client's saved Payment Method; or, on a Bill's page,
// the card they just entered (`token`)
export type PaySource = PaymentMethodRow | { token: string };

// a payment on a Job's or Bill's page whose bank wants the Client to
// approve it in the browser, with `secret`; the attempt waits on it
// (approving). Never stored: the Job or Bill keeps why it was Unpaid
export type NeedsApproval = {
  ok: false;
  reason: "needs_approval";
  secret: string;
};

// the newest payment asked for a Job or Bill, as the Client last paid or
// was charged
export const newestAttempt = async (tx: Tx | typeof db, forId: string) => {
  const [newest] = await tx
    .select()
    .from(chargeAttempts)
    .where(eq(chargeAttempts.forId, forId))
    .orderBy(desc(chargeAttempts.askedAt), desc(chargeAttempts.createdAt))
    .limit(1);
  return newest;
};

// The payment a Job's or Bill's newest Charge left open for the Client to
// approve (APPROVE), as they now pay `amount` on `card` on its page: that
// one is confirmed with them there, as the provider advises, so their bank
// asks once for one payment. Once they've refused it, or it's been called
// off, a new one is asked for (#534 Q7, the user's call: a fresh payment
// after a refusal)
const toApprove = async (
  tx: Tx,
  forId: string,
  amount: number,
  card: string,
) => {
  const newest = await newestAttempt(tx, forId);
  return newest?.status === "failed" &&
    newest.reason === APPROVE &&
    newest.amountCents === amount &&
    savedCardOf(newest.request as Asked) === card
    ? newest.gatewayRef
    : null;
};

// what's asked of the provider for `paying`: a saved card charged without
// the Client there, or with them on the Job's or Bill's page, or a card
// they entered on a Bill's page
const askFor = async (
  tx: Tx,
  chargeFor: ChargeFor,
  source: PaySource,
  withClient: boolean,
  paying: { payerId: string; amount: number; description: string },
): Promise<Asked> => {
  if ("token" in source) {
    if (!("billId" in chargeFor)) {
      throw new Error("only a Bill is paid with a card entered on its page");
    }
    const input = { ...paying, source, again: null };
    return { call: "bill", input: { ...input, reference: chargeFor.billId } };
  }
  const paymentMethodId = source.gatewayRef;
  if (!withClient)
    return { call: "charge", input: { ...paying, paymentMethodId } };
  const again = await toApprove(
    tx,
    forIdOf(chargeFor),
    paying.amount,
    paymentMethodId,
  );
  return "billId" in chargeFor
    ? {
        call: "bill",
        input: {
          ...paying,
          again,
          source: { paymentMethodId },
          reference: chargeFor.billId,
        },
      }
    : { call: "job", input: { ...paying, again, paymentMethodId } };
};

/**
 * Charges a Client, from `source`, and records the Charge. What an earlier
 * try for the same thing took, whose reply was lost or whose transaction
 * rolled back, is recorded first and counts towards `amount`; only the
 * rest is asked for, and if that isn't taken it's why, as the rest is still
 * owed. An earlier one waiting on the Client's bank is called off as
 * `callOff` says, or else waits (approving). Never throws for money that
 * couldn't be taken: no Payment Method saved, a decline, the provider
 * unreachable (or an earlier try still unknown), or a card still processing
 * each come back as why, for the caller to make what it charged for Unpaid.
 * A saved card is charged without the Client there, unless `withClient`:
 * they're paying on the Job's or Bill's page, there for their bank to ask
 * them to approve it (NeedsApproval), as a card they just entered is.
 */
export const chargeSaved = async (
  tx: Tx,
  {
    client,
    source,
    amount,
    description,
    for: chargeFor,
    item = null,
    callOff = "abandoned",
    withClient = false,
  }: {
    client: Pick<Client, "id" | "name" | "email" | "preferredLanguage">;
    source: PaySource | null;
    amount: number;
    description: string;
    for: ChargeFor;
    // the one change to the price it's for, by name, if it is
    item?: ChargeItem | null;
    callOff?: CallingOff;
    withClient?: boolean;
  },
): Promise<Taken | NeedsApproval> => {
  if (!source) return { ok: false, reason: NO_CARD };
  const saved = "gatewayRef" in source ? source.gatewayRef : null;
  const earlier = await recordTakenEarlier(
    tx,
    chargeFor,
    { amount, card: saved },
    callOff,
  );
  // it may yet take the money, so nothing more is asked for meanwhile
  if (earlier.unknown) return { ok: false, reason: earlier.unknown };
  const cents = earlier.recorded.reduce((sum, c) => sum + c.amountCents, 0);
  if (cents >= amount) return { ok: true, cents, recorded: earlier.recorded };

  const payerId = await payerFor(client).catch((error: unknown) => {
    monitoring.signal("payment_gateway_error", {
      what: `a payer for Client ${client.id}`,
      message: error instanceof Error ? error.message : String(error),
    });
    return null;
  });
  if (!payerId) return { ok: false, reason: UNREACHABLE };
  const asked = await askFor(tx, chargeFor, source, withClient, {
    payerId,
    amount: amount - cents,
    description,
  });
  const outcome = await attempt(chargeFor.kind, forIdOf(chargeFor), asked);
  // what an earlier try took is recorded, but the rest is still owed
  // (#534, F2)
  if (outcome.status === "approving") {
    return { ok: false, reason: "needs_approval", secret: outcome.secret };
  }
  if (outcome.status === "finishing") {
    return { ok: false, reason: PROCESSING };
  }
  if (outcome.status !== "taken") return { ok: false, reason: outcome.reason };
  const charge = await record(tx, chargeFor, outcome.attempt, item);
  return {
    ok: true,
    cents: cents + charge.amountCents,
    recorded: [...earlier.recorded, charge],
  };
};

// what taking a Deposit came to: as the provider says, a Client's going
// through (finishing) for its pending Deposit to book once it's done; or
// an earlier Deposit the Client's bank approved, `ref`, which is the
// Deposit, for its pending Deposit to book (finalizeDeposit); or nothing
// more taken, as an earlier one their bank is still finishing can't be
// called off
export type DepositTaken =
  | PaymentResult
  | { status: "approved"; ref: string }
  | { status: "still_finishing" };

// The card a taken Deposit on a card typed in saved, as the provider has
// it: a reply lost, or a booking rolled back, kept none (#534, B#1b), and
// without it the Deposit would be given back and taken again
const withSaved = async (outcome: Earlier): Promise<Earlier> => {
  if (outcome.status !== "taken" || outcome.saved) return outcome;
  const asked = outcome.attempt.request as Asked;
  if (asked.call !== "deposit" || "paymentMethodId" in asked.input.source) {
    return outcome;
  }
  const said = await paymentGateway
    .paymentOutcome(outcome.attempt.gatewayRef!)
    .catch(() => undefined);
  if (said === undefined) return { status: "unknown", reason: UNREACHABLE };
  return said.status === "taken" ? { ...outcome, saved: said.saved } : outcome;
};

/**
 * Takes a Quote's Deposit once, however often accepting it is tried: a
 * Deposit an earlier try took, whose reply was lost or whose booking rolled
 * back unrecorded, is the Deposit, if it was for as much and the card it
 * saved (if any) is known; otherwise it's given back, and a new one taken.
 * An earlier try still unknown takes nothing more. `call` says how: on
 * session, as the Client accepts, or as a Charge, as the Office does.
 *
 * One still waiting on the Client's bank is called off first, as `callOff`
 * says why; one their bank approved is the Deposit while its pending
 * Deposit, among the `unsettled` refs, can still book it, and is given
 * back if not. One their bank is finishing takes nothing more. One that
 * can't be given back takes nothing more either, for the Clock to give it
 * back: two at once would be the Client charged twice.
 */
export const takeDepositOnce = async (
  tx: Tx,
  quoteId: string,
  asked: Asked,
  { callOff, unsettled }: { callOff: CallingOff; unsettled: Set<string> },
): Promise<DepositTaken> => {
  for (const earlier of await openAttempts(tx, quoteId)) {
    if (readByApproval(earlier)) {
      // the Client may call it off (mayCallOff); Office Staff get here only
      // once payingOf finds none they may not, as the one the Client holds
      // has its pending Deposit. One with none, its acceptance rolled back,
      // no browser holds, so nobody can approve it, and it's called off
      const approval = await approvalOf(earlier.gatewayRef!, earlier, callOff);
      if (approval.status === "ended" || approval.status === "called_off") {
        continue;
      }
      if (approval.status === "taken") {
        if (unsettled.has(earlier.gatewayRef!)) {
          return { status: "approved", ref: earlier.gatewayRef! };
        }
        if (
          !(await giveBackDeposit(
            earlier.gatewayRef,
            earlier.amountCents,
            quoteId,
          ))
        ) {
          return { status: "failed", reason: UNREACHABLE };
        }
        continue;
      }
      return approval.status === "unknown"
        ? { status: "failed", reason: approval.reason }
        : { status: "still_finishing" };
    }
    const outcome = await withSaved(
      await outcomeOf(
        earlier,
        { amount: asked.input.amount, card: savedCardOf(asked) },
        callOff,
      ),
    );
    if (outcome.status === "unknown") {
      return { status: "failed", reason: outcome.reason };
    }
    if (outcome.status !== "taken") continue;
    const before = earlier.request as Asked;
    const savedNothing =
      before.call !== "deposit" || "paymentMethodId" in before.input.source;
    if (
      outcome.attempt.amountCents === asked.input.amount &&
      (savedNothing || outcome.saved)
    ) {
      return {
        status: "taken",
        chargeId: outcome.attempt.gatewayRef!,
        saved: outcome.saved,
        card: outcome.attempt.card,
      };
    }
    if (
      !(await giveBackDeposit(
        outcome.attempt.gatewayRef!,
        outcome.attempt.amountCents,
        quoteId,
      ))
    ) {
      return { status: "failed", reason: UNREACHABLE };
    }
  }

  const outcome = await attempt("deposit", quoteId, asked);
  switch (outcome.status) {
    case "taken":
      return {
        status: "taken",
        chargeId: outcome.attempt.gatewayRef!,
        saved: outcome.saved,
        card: outcome.attempt.card,
      };
    case "unknown":
      return { status: "failed", reason: outcome.reason };
    // the Office's Charge going through has no pending Deposit to book it,
    // so it's read again, as any Charge processing is (outcomeOf)
    case "finishing":
      return asked.call === "deposit"
        ? outcome
        : { status: "failed", reason: PROCESSING };
    default:
      return outcome;
  }
};

// a Deposit's charge attempt given back: it no longer holds its Quote, and
// no sweep reads it again. One kept stays kept, as its refund failed, even
// when that's heard before the reply that made it is read
const markGivenBack = async (ref: string) => {
  await apart
    .update(chargeAttempts)
    .set({ status: "given_back", givenBackAt: clock.now() })
    .where(
      and(
        eq(chargeAttempts.gatewayRef, ref),
        notInArray(chargeAttempts.status, ["given_back", "kept"]),
      ),
    );
};

// a Deposit's charge attempt whose give-back was made and failed since,
// given back or not when its reply came: closed, so it holds its Quote no
// longer, and read as taken, never refunded (#534 critical review C6, C8).
// It ended when it's closed, if it hadn't before
const markKept = async (ref: string) => {
  await apart
    .update(chargeAttempts)
    .set({
      status: "kept",
      endedAt: sql`coalesce(${chargeAttempts.endedAt}, ${clock.now().toISOString()}::timestamptz)`,
    })
    .where(
      and(
        eq(chargeAttempts.gatewayRef, ref),
        ne(chargeAttempts.status, "kept"),
      ),
    );
};

/**
 * A Deposit was taken but nothing was booked: give it back, by the ref of
 * the attempt that took it, which is its charge's. One that only saved a
 * card, at 0%, has nothing to give, and is marked given back all the same,
 * so it holds its Quote no longer and the Client is told of it once (#534
 * critical review C1). One saved with no approval asked has no ref, and
 * nothing that reads it as open.
 *
 * Given back whole, by one refund attempt at a time (kind deposit), so a
 * lost reply is looked up, not read as a refusal (#534, F11), and two tries
 * at once ask once (its unique index). Its charge attempt stays taken, and
 * so holds the Quote (isOpen), till the money's given back; one refused is
 * asked again by the next try, and the Office told the first time (N6).
 * One made and failed since isn't asked again (ADR-0023): failedAfterMade
 * told the Office, and its charge attempt is kept: closed, so the Client
 * can pay the Quote again (#534 critical review C6), never read as refunded
 * (C8). Whether it's given back: not yet when its reply isn't
 * known, as when it's refused.
 */
export const giveBackDeposit = async (
  ref: string | null,
  amount: number,
  quoteId: string,
): Promise<boolean> => {
  if (!ref) return true;
  const givenBack = async () => {
    await markGivenBack(ref);
    await unstuck("deposit", quoteId, ref);
    return true;
  };
  if (amount === 0) return givenBack();
  const earlier = await apart
    .select()
    .from(refundAttempts)
    .where(
      and(
        eq(refundAttempts.kind, "deposit"),
        eq(refundAttempts.chargeRef, ref),
      ),
    )
    .orderBy(desc(refundAttempts.askedAt));
  // made and failed since: never asked again (ADR-0023), and kept as
  // failedAfterMade keeps it, should that have stopped between its writes
  if (earlier.some((a) => a.reason === FAILED_AFTER_MADE)) {
    await markKept(ref);
    return false;
  }
  const open = earlier.find((a) => a.status !== "refused");
  if (open) {
    const outcome = await refundOutcomeOf(open);
    if (outcome === null) return false;
    if (outcome.ok) return givenBack();
    if (outcome.refundId) return false;
    // never made: asked afresh
  }
  const [attempt] = await apart
    .insert(refundAttempts)
    .values({
      kind: "deposit",
      forId: quoteId,
      chargeRef: ref,
      amountCents: amount,
      askedAt: clock.now(),
    })
    // another try is giving it back this moment, and finds how it went
    .onConflictDoNothing()
    .returning();
  if (!attempt) return false;
  const refunded = await askRefund(attempt);
  if (!refunded) return false;
  if (refunded.ok) return givenBack();
  // taken but not booked: stuck, told once however often it's tried again.
  // One made and failed since was told as it was heard
  if (refunded.reason !== FAILED_AFTER_MADE) {
    await depositStuck(attempt, refunded.reason || null, null);
  }
  return false;
};

/**
 * Gives back what earlier tries to accept a Quote took as its Deposit, when
 * no booking recorded it: their reply was lost, and the Client didn't try
 * again. Hold the Quote, so no try to accept it is taking one meanwhile.
 *
 * One waiting on the Client's bank is called off as mayCallOff lets `by`:
 * by the Clock or the Office once it's waited APPROVAL_MS, by the Client
 * declining the Quote at once.
 * One their bank approved is left to its pending Deposit to book, while
 * it's among the `unsettled` refs; once that's settled without booking it
 * (giving it back failed), it's given back here. The refs of those given
 * back, and of those it called off, for the Client to be told. One their
 * bank is finishing, too far on to call off, is left, and holds the Quote
 * till it ends (approvalOf, payingOf; #534 critical review C2).
 */
export const giveBackUnbookedDeposits = async (
  tx: Tx,
  quoteId: string,
  unsettled: Set<string>,
  by: CallingOff,
) => {
  const givenBack: string[] = [];
  const calledOff: string[] = [];
  for (const earlier of await openAttempts(tx, quoteId)) {
    if (readByApproval(earlier)) {
      // anyone but the Client leaves it alone within its wait, whatever
      // it's doing, as their page may still be on it
      if (by === "abandoned" && waitUntil(earlier) > clock.now()) continue;
      const approval = await approvalOf(
        earlier.gatewayRef!,
        earlier,
        mayCallOff(earlier, by) ? by : null,
      );
      if (approval.status === "called_off") calledOff.push(earlier.gatewayRef!);
      if (
        approval.status === "taken" &&
        !unsettled.has(earlier.gatewayRef!) &&
        (await giveBackDeposit(
          earlier.gatewayRef,
          earlier.amountCents,
          quoteId,
        ))
      ) {
        givenBack.push(earlier.gatewayRef!);
      }
      continue;
    }
    const outcome = await outcomeOf(earlier, null);
    if (outcome.status !== "taken") continue;
    await giveBackDeposit(
      outcome.attempt.gatewayRef!,
      outcome.attempt.amountCents,
      quoteId,
    );
  }
  return { givenBack, calledOff };
};

// ---- giving back once (#241) ----
//
// As with Charges: each refund is an attempt, committed before the provider
// is asked, with its own idempotency key. One the provider made, but whose
// reply was lost or whose transaction rolled back, is recorded by the next
// try for the same thing rather than given again: looked up by its key,
// never asked again (refundOutcomeOf). A Deposit's give-back is one too
// (giveBackDeposit), with no Charge to record a Refund against.

// what the provider said of a refund attempt, kept outside the caller's
// transaction while it's pending. One heard of meanwhile, as when the
// provider's "refund failed" lands before the reply that made it is read,
// keeps what was heard: a reply never writes over it (#534 critical review
// C9, review F15)
const keepRefund = async (
  attempt: RefundAttempt,
  reply: RefundResult,
): Promise<RefundResult> => {
  const [kept] = await apart
    .update(refundAttempts)
    .set(
      reply.ok
        ? { status: "made", gatewayRef: reply.refundId }
        : { status: "refused", reason: reply.reason },
    )
    .where(
      and(
        eq(refundAttempts.id, attempt.id),
        eq(refundAttempts.status, "pending"),
      ),
    )
    .returning();
  return kept ? reply : heardOf(attempt);
};

// what a refund attempt no longer pending was heard to come to: a refusal,
// or a refund made, which counts for nothing if it failed since
const heardOf = async (attempt: RefundAttempt): Promise<RefundResult> => {
  const [heard] = await apart
    .select()
    .from(refundAttempts)
    .where(eq(refundAttempts.id, attempt.id));
  const refundId = heard!.gatewayRef ?? undefined;
  if (heard!.status === "refused") {
    return { ok: false, reason: heard!.reason ?? "", refundId };
  }
  const [failed] = await apart
    .select({ id: refunds.id })
    .from(refunds)
    .where(and(eq(refunds.gatewayRef, refundId!), isNotNull(refunds.failedAt)));
  return failed
    ? { ok: false, reason: FAILED_AFTER_MADE, refundId }
    : { ok: true, refundId: refundId! };
};

// asks the provider with the attempt's key; null when no reply came, which
// leaves it pending
const askRefund = async (
  attempt: RefundAttempt,
): Promise<RefundResult | null> => {
  try {
    return await keepRefund(
      attempt,
      await paymentGateway.refund({
        chargeId: attempt.chargeRef,
        amount: attempt.amountCents,
        idempotencyKey: idempotencyKey.refund(attempt),
      }),
    );
  } catch (error) {
    monitoring.signal("payment_gateway_error", {
      what: `a refund for ${attempt.forId}`,
      message: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
};

// What an earlier refund attempt came to, looked up by its key if we never
// heard; null while that's still unknown. Never asked again: within the day
// the provider replays its first reply, "made", even once that refund has
// failed (#534, F7). One made and failed since is recorded as such
// (failedAfterMade); one not found was never made once it can't still be
// (mayStillBeMade), so the next try asks afresh
const refundOutcomeOf = async (
  attempt: RefundAttempt,
): Promise<RefundResult | null> => {
  if (attempt.status === "made") {
    return { ok: true, refundId: attempt.gatewayRef! };
  }
  const found = await paymentGateway
    .refundOutcome({
      chargeId: attempt.chargeRef,
      idempotencyKey: idempotencyKey.refund(attempt),
    })
    .catch(() => undefined);
  if (found === undefined) return null;
  if (found === null) {
    if (mayStillBeMade(attempt.askedAt)) return null;
    return keepRefund(attempt, { ok: false, reason: NEVER_MADE });
  }
  if (!found.ok && found.refundId) {
    await failedAfterMade(attempt, found.refundId, found.reason);
    return found;
  }
  return keepRefund(attempt, found);
};

// why a refund attempt is refused when the provider has no record of it
export const NEVER_MADE = "never_made";

// why the Office is told a refund failed, when the provider made it first;
// a Deposit's give-back attempt keeps it, so it's never asked again
const FAILED_AFTER_MADE = "failed at the provider after it was made";

// why a lapsed credit is stuck when its Bills' Charges have nothing left to
// give any of it back from (#534 F12)
const NOTHING_TO_REFUND_FROM = "nothing_to_refund_from";

// a refund the app couldn't make, as a Stuck Refund records it
type Stuck = {
  kind: RefundAttempt["kind"];
  forId: string;
  // the payment it was to go back to, and its card; none for a credit
  // with nothing to refund it from
  chargeRef: string | null;
  card: Card | null;
  // the card the refund that was refused, or failed, was to: the one
  // `reason` is about, named where `card` can't be (UX review U3)
  failedCard: Card | null;
  // what's owed back now
  cents: number;
  // the provider's code, NOTHING_TO_REFUND_FROM, or none given
  reason: string | null;
  // when the refund that then failed was made; null when refused at once
  madeAt: Date | null;
};

/**
 * A refund the app couldn't make, kept as a Stuck Refund: one per thing
 * owed back while it's open (a Deposit by its own ref), its amount what's
 * owed back: a refusal says all that's left, and a refund made and failed
 * since adds its own to it (review C9, F20); a Job's settling then sets it
 * to what the Job owes back (jobStuck).
 * Only the first tells, so it's told once however often it's tried again
 * (#534 N6): the urgent refund_failed signal, with the caller's `context`,
 * for the Office to give it back another way; and the Client's email that
 * it couldn't go through (refundBouncedEmail). Not emailed: a Bill's refund
 * refused at once, the Office's own press, which its dialog tells, and a
 * credit with nothing to refund it from, as nothing bounced. Written apart,
 * as refund attempts are, so the caller rolling back can't lose it; the
 * email isn't undone by one either (#534 part 2b).
 */
const stuck = async (s: Stuck, context: Context) => {
  const owner = await refundOwner(apart, s.kind, s.forId);
  const [row] = await apart
    .insert(stuckRefunds)
    .values({
      kind: s.kind,
      forId: s.forId,
      clientId: owner?.client.id ?? null,
      chargeRef: s.chargeRef,
      card: s.card,
      amountCents: s.cents,
      reason: s.reason,
      madeAt: s.madeAt,
      since: clock.now(),
    })
    .onConflictDoUpdate(
      s.kind === "deposit"
        ? {
            target: [stuckRefunds.forId, stuckRefunds.chargeRef],
            targetWhere: sql`${stuckRefunds.resolvedAt} is null and ${stuckRefunds.kind} = 'deposit'`,
            set: { amountCents: s.cents },
          }
        : {
            target: [stuckRefunds.kind, stuckRefunds.forId],
            targetWhere: sql`${stuckRefunds.resolvedAt} is null and ${stuckRefunds.kind} <> 'deposit'`,
            set: {
              amountCents: s.madeAt
                ? sql`${stuckRefunds.amountCents} + excluded.amount_cents`
                : s.cents,
            },
          },
    )
    // a row inserted, not one updated: the first time it's stuck
    .returning({ first: sql<boolean>`xmax = 0` });
  if (!row!.first) return;
  // which thing, and all it owes back, in the one place (review F23)
  monitoring.signal("refund_failed", {
    ...context,
    kind: s.kind,
    forId: s.forId,
    owedCents: s.cents,
  });
  if (
    !owner ||
    (s.kind === "bill" && !s.madeAt) ||
    s.reason === NOTHING_TO_REFUND_FROM
  ) {
    return;
  }
  await notify(`Refund bounced notice for ${s.kind} ${s.forId}`, () =>
    email.send({
      to: owner.to,
      ...refundBouncedEmail(owner.client.preferredLanguage, {
        name: owner.client.name,
        for: owner.for,
        cents: s.cents,
        card: s.card,
        failedCard: s.failedCard,
        reason: s.reason,
        madeAt: s.madeAt,
      }),
    }),
  );
};

// something owed back that no Charge has anything left to give it back
// from: stuck, for the Office alone, as nothing bounced (#534 F12)
export const nothingToRefundFrom = (
  kind: RefundAttempt["kind"],
  forId: string,
  cents: number,
) =>
  stuck(
    {
      kind,
      forId,
      chargeRef: null,
      card: null,
      failedCard: null,
      cents,
      reason: NOTHING_TO_REFUND_FROM,
      madeAt: null,
    },
    { kind, forId, cents, reason: NOTHING_TO_REFUND_FROM },
  );

// the app gave back all that was owed after all: its Stuck Refund, if
// any, closes, and the next one is told afresh; a Deposit's by its ref
const unstuck = (
  kind: RefundAttempt["kind"],
  forId: string,
  ref: string | null = null,
) =>
  apart
    .update(stuckRefunds)
    .set({ resolvedAt: clock.now() })
    .where(
      and(
        eq(stuckRefunds.kind, kind),
        eq(stuckRefunds.forId, forId),
        ...(kind === "deposit" ? [eq(stuckRefunds.chargeRef, ref!)] : []),
        isNull(stuckRefunds.resolvedAt),
      ),
    );

/**
 * A Job's Stuck Refund, once its settling has moved what it could: only
 * the settling knows what the Job still owes back, however it was given
 * (a refund call, or one whose lost reply it found). Owing nothing back,
 * it closes; still owed, its amount is what's owed (review C7, C8, C9;
 * F19, F20). Not while a refund's outcome isn't known.
 */
export const jobStuck = async (
  jobId: string,
  owedCents: number,
): Promise<boolean> => {
  if (owedCents >= 0) {
    await unstuck("job", jobId);
    return false;
  }
  const open = await apart
    .update(stuckRefunds)
    .set({ amountCents: -owedCents })
    .where(
      and(
        eq(stuckRefunds.kind, "job"),
        eq(stuckRefunds.forId, jobId),
        isNull(stuckRefunds.resolvedAt),
      ),
    )
    .returning({ id: stuckRefunds.id });
  return open.length > 0;
};

// the card a Charge, or a Deposit's charge attempt by its ref, was taken
// from
const cardOfCharge = async (chargeId: string | null) =>
  chargeId
    ? ((
        await apart
          .select({ card: charges.card })
          .from(charges)
          .where(eq(charges.id, chargeId))
      )[0]?.card ?? null)
    : null;
// the card a Deposit was taken from, which its refund goes back to
export const cardOfDeposit = async (ref: string) =>
  (
    await apart
      .select({ card: chargeAttempts.card })
      .from(chargeAttempts)
      .where(eq(chargeAttempts.gatewayRef, ref))
  )[0]?.card ?? null;

// a refund to one card, refused or failed on it
const oneCard = async (card: Promise<Card | null>) => {
  const c = await card;
  return { card: c, failedCard: c };
};

// a Deposit taken for a Quote that booked nothing and not given back,
// refused, or made and failed since (`madeAt`)
const depositStuck = async (
  attempt: Pick<RefundAttempt, "chargeRef" | "forId" | "amountCents">,
  reason: string | null,
  madeAt: Date | null,
) =>
  stuck(
    {
      kind: "deposit",
      forId: attempt.forId,
      chargeRef: attempt.chargeRef,
      ...(await oneCard(cardOfDeposit(attempt.chargeRef))),
      cents: attempt.amountCents,
      reason,
      madeAt,
    },
    {
      chargeId: attempt.chargeRef,
      quoteId: attempt.forId,
      cents: attempt.amountCents,
      reason: madeAt ? FAILED_AFTER_MADE : reason,
    },
  );

// a Refund recorded, then failed: one of ours is stuck, by the attempt
// that made it; one made in the dashboard, or with no attempt, was a
// discount undone or ours from before attempts were kept, and is only
// signalled (ADR-0023)
const refundFailed = async (
  refund: typeof refunds.$inferSelect,
  reason: string | null,
) => {
  const context = {
    chargeId: refund.chargeId,
    cents: refund.amountCents,
    atProvider: refund.atProvider,
    reason: FAILED_AFTER_MADE,
  };
  const [attempt] = refund.atProvider
    ? []
    : await apart
        .select()
        .from(refundAttempts)
        .where(eq(refundAttempts.gatewayRef, refund.gatewayRef));
  if (!attempt) {
    monitoring.signal("refund_failed", context);
    return;
  }
  await stuck(
    {
      kind: attempt.kind,
      forId: attempt.forId,
      chargeRef: attempt.chargeRef,
      ...(await oneCard(cardOfCharge(refund.chargeId))),
      cents: refund.amountCents,
      reason,
      madeAt: refund.refundedAt,
    },
    context,
  );
};

// A refund of ours the provider made, and failed since, that no Refund
// records yet: its reply was lost, or its transaction rolled back (#534,
// F7). Its attempt is made, and its Refund recorded as failed, so it counts
// for nothing and its Charge isn't refunded again (ADR-0023); the write
// that records it tells the Office, so told twice it's one failure. Kept
// outside the caller's transaction, as what the provider said is.
// A Deposit's give-back has no Refund: its attempt keeps the failure, and
// the Office is told which Quote's it was (#534 critical review C3). Its
// charge attempt is kept, whether or not its reply came (C6, C8). `reason`
// is the provider's, for the Client's email
const failedAfterMade = async (
  attempt: RefundAttempt,
  refundId: string,
  reason: string | null,
) => {
  if (attempt.kind === "deposit") {
    const [changed] = await apart
      .update(refundAttempts)
      .set({
        status: "refused",
        reason: FAILED_AFTER_MADE,
        gatewayRef: refundId,
      })
      .where(
        and(
          eq(refundAttempts.id, attempt.id),
          ne(refundAttempts.status, "refused"),
        ),
      )
      .returning();
    if (changed) await depositStuck(attempt, reason, attempt.askedAt);
    await markKept(attempt.chargeRef);
    return;
  }
  // its failed Refund first: an attempt made with no Refund yet would read
  // as given back to a try between the two writes (#534 review F7)
  const [recorded] = await apart
    .insert(refunds)
    .values({ ...refundOf(attempt, refundId), failedAt: clock.now() })
    .onConflictDoNothing({ target: refunds.gatewayRef })
    .returning();
  await apart
    .update(refundAttempts)
    .set({ status: "made", gatewayRef: refundId })
    .where(eq(refundAttempts.id, attempt.id));
  if (recorded) await refundFailed(recorded, reason);
  // a caller's transaction recorded it first, made: it failed all the same
  else await markRefundFailed(refundId, reason);
};

// a refund attempt we never heard the end of, or that gave back money no
// Refund records yet. Never a Deposit's give-back, which has no Refund: its
// charge attempt, open till it's given back, holds its Quote instead
// (giveBackDeposit)
const isOpenRefund = (tx: Tx | typeof db) =>
  and(
    ne(refundAttempts.kind, "deposit"),
    or(
      eq(refundAttempts.status, "pending"),
      and(
        eq(refundAttempts.status, "made"),
        notExists(
          tx
            .select({ one: sql`1` })
            .from(refunds)
            .where(eq(refunds.gatewayRef, refundAttempts.gatewayRef)),
        ),
      ),
    ),
  );

// the open refund attempts for something
const openRefundAttempts = (tx: Tx | typeof db, forId: string) =>
  tx
    .select()
    .from(refundAttempts)
    .where(and(eq(refundAttempts.forId, forId), isOpenRefund(tx)))
    .orderBy(refundAttempts.askedAt);

// the Refund a refund attempt made: every kind's but a Deposit's, as an
// unbooked Deposit has no Charge
const refundOf = (attempt: RefundAttempt, refundId: string) => ({
  chargeId: attempt.chargeId!,
  item: attempt.item,
  jobId: attempt.jobId,
  creditBillId: attempt.creditBillId,
  amountCents: attempt.amountCents,
  gatewayRef: refundId,
  refundedAt: attempt.askedAt,
});

const recordRefund = (
  tx: Tx | typeof db,
  attempt: RefundAttempt,
  refundId: string,
) => tx.insert(refunds).values(refundOf(attempt, refundId));

/**
 * What earlier refunds for something gave back that no Refund records yet,
 * recorded now, in cents; and whether one may still give it back
 * (`unknown`), which holds it, as an open Charge attempt does: nothing
 * else that moves money on it starts meanwhile (the one rule, #534)
 */
export const recordGivenEarlier = async (tx: Tx | typeof db, forId: string) => {
  let given = 0;
  // the Charges it gave back from
  const from: string[] = [];
  for (const attempt of await openRefundAttempts(tx, forId)) {
    const outcome = await refundOutcomeOf(attempt);
    if (!outcome) return { given, from, unknown: true };
    if (outcome.ok) {
      await recordRefund(tx, attempt, outcome.refundId);
      given += attempt.amountCents;
      from.push(attempt.chargeId!);
    }
  }
  return { given, from, unknown: false };
};

// what a refund gives back for, and how its Refund is recorded
type RefundFor = {
  // a Job, a Bill paid twice or a Bill's credit (refundKind); a Deposit's
  // is given back whole, by giveBackDeposit
  kind: Exclude<RefundAttempt["kind"], "deposit">;
  // the Job, the Charge paid twice, or the Bill whose credit it is: a
  // later try for the same thing finds what an earlier one gave back
  for: string;
  // the one change to the price it gives back for, by name, if it is
  item?: ChargeItem | null;
  // when `from` are Bills' Charges: the Job it gives back for, or the Bill
  // whose credit it is
  jobId?: string | null;
  creditBillId?: string | null;
  // what the caller gives back after this call, from these Charges, and
  // won't try once this one is refused: a refusal is stuck for it too, so
  // the Client is told all that's owed back, and to which card (#534 part
  // 2b's review F15)
  after?: { cents: number; from: Pick<Charge, "card">[] };
};

/**
 * What each Charge can still give back, by its id: its amount less its
 * Refunds not failed, whatever they were for. One whose refund failed after
 * it was made can't give back any more: the card behind it is gone, so the
 * Office gives it back another way. The one rule, for refunding and for
 * what a Bill's page offers to refund (#534 F4)
 */
export const refundableOf = (
  from: Pick<Charge, "id" | "amountCents">[],
  given: Pick<
    typeof refunds.$inferSelect,
    "chargeId" | "amountCents" | "failedAt"
  >[],
) =>
  new Map(
    from.map((charge) => {
      const its = given.filter((r) => r.chargeId === charge.id);
      if (its.some((r) => r.failedAt)) return [charge.id, 0];
      const back = its.reduce((sum, r) => sum + r.amountCents, 0);
      return [charge.id, Math.max(charge.amountCents - back, 0)];
    }),
  );

// the parts a refund of `amount` takes from these Charges: latest first,
// each only as far as it can (refundableOf). refundFrom gives them, and a
// screen says them before it's pressed (#534's critical review C15)
export const refundParts = (
  from: Charge[],
  given: Parameters<typeof refundableOf>[1],
  amount: number,
) => {
  const refundable = refundableOf(from, given);
  const latestFirst = [...from].sort(
    (a, b) =>
      b.chargedAt.getTime() - a.chargedAt.getTime() ||
      b.createdAt.getTime() - a.createdAt.getTime(),
  );
  const parts: { charge: Charge; cents: number }[] = [];
  let left = amount;
  for (const charge of latestFirst) {
    if (left <= 0) break;
    const cents = Math.min(left, refundable.get(charge.id)!);
    if (cents <= 0) continue;
    parts.push({ charge, cents });
    left -= cents;
  }
  return parts;
};

/**
 * What a refund came to: how much it gave back; whether the provider
 * turned the last ask down at once, and why (its code, or null), which is
 * the provider refusing our request, never the card's bank, which refuses
 * later (refund.failed); and whether one may still give money back, its
 * outcome not known yet
 */
export type Refunded = {
  given: number;
  refused: { reason: string | null } | null;
  unknown: boolean;
  // the card what it gave went back to (refundedTo)
  to: Card | null;
};

/**
 * Gives back up to `amount` from these Charges, latest first, each only as
 * far as it can (refundableOf), and records each Refund. What an earlier
 * try for the same thing gave back unrecorded is recorded first, and counts
 * towards `amount`. Stops at the first refund that fails, or whose outcome
 * isn't known yet, so trying again later takes up from there.
 */
export const refundFrom = async (
  tx: Tx | typeof db,
  from: Charge[],
  amount: number,
  {
    kind,
    for: forId,
    item = null,
    jobId = null,
    creditBillId = null,
    after = { cents: 0, from: [] },
  }: RefundFor,
): Promise<Refunded> => {
  if (amount <= 0) {
    return { given: 0, refused: null, unknown: false, to: null };
  }
  const earlier = await recordGivenEarlier(tx, forId);
  let left = Math.max(amount - earlier.given, 0);
  const givenFrom = [...earlier.from];
  const answer = async (
    refused: Refunded["refused"] = null,
    unknown = false,
  ): Promise<Refunded> => {
    // all that was owed is given back after all: a Stuck Refund for it
    // closes. Not by a call for less than all, as one the caller follows
    // with another (`after`) is (review F7); a Job's is its settling's,
    // as only it knows what the Job still owes (jobStuck)
    if (left === 0 && !unknown && after.cents === 0 && kind !== "job") {
      await unstuck(kind, forId);
    }
    const cards =
      givenFrom.length === 0
        ? []
        : await tx
            .select({ card: charges.card })
            .from(charges)
            .where(inArray(charges.id, givenFrom));
    return { given: amount - left, refused, unknown, to: refundedTo(cards) };
  };
  // it may yet be given, so nothing more is meanwhile
  if (earlier.unknown) return answer(null, true);
  if (left === 0 || from.length === 0) return answer();

  const parts = refundParts(
    from,
    await tx
      .select()
      .from(refunds)
      .where(
        inArray(
          refunds.chargeId,
          from.map((c) => c.id),
        ),
      ),
    left,
  );

  for (const [i, { charge, cents: part }] of parts.entries()) {
    const [attempt] = await apart
      .insert(refundAttempts)
      .values({
        kind,
        forId,
        chargeId: charge.id,
        chargeRef: charge.gatewayRef,
        amountCents: part,
        item,
        jobId,
        creditBillId,
        askedAt: clock.now(),
      })
      .returning();
    const refunded = await askRefund(attempt!);
    if (!refunded) return answer(null, true);
    if (!refunded.ok) {
      // one made and failed since was told as it was heard. Stuck for all
      // still owed back, this part, the parts after it and the caller's
      // next call, on the card they'd all have gone to (review F15)
      if (refunded.reason !== FAILED_AFTER_MADE) {
        await stuck(
          {
            kind,
            forId,
            chargeRef: charge.gatewayRef,
            card: refundedTo([
              ...parts.slice(i).map((p) => p.charge),
              ...(after.cents > 0 ? after.from : []),
            ]),
            failedCard: charge.card,
            cents: left + after.cents,
            reason: refunded.reason || null,
            madeAt: null,
          },
          { chargeId: charge.id, cents: part, reason: refunded.reason },
        );
      }
      return answer({ reason: refunded.reason || null });
    }
    await recordRefund(tx, attempt!, refunded.refundId);
    givenFrom.push(charge.id);
    left -= part;
  }
  return answer();
};

// what the open refund attempts for something asked for, in cents: what a
// lost press asked, so the Clock can finish it (#534 critical review C1)
export const openRefundCents = async (tx: Tx | typeof db, forId: string) =>
  (await openRefundAttempts(tx, forId)).reduce(
    (sum, a) => sum + a.amountCents,
    0,
  );

/**
 * Records the refunds of a Charge that were made in the payment provider's
 * dashboard, not by us, each once, as the counted refunded_at_provider
 * signal says. The Client owes that much less: settling never charges it
 * back (refundedAtProvider). A payment we have no Charge for is only
 * signalled. Returns those recorded now, with their Charge, so the Client
 * can be told (#534 P4).
 */
export const recordRefundsAtProvider = async (gatewayChargeId: string) => {
  const [found] = await db
    .select({
      charge: charges,
      twice: sql<boolean>`${paidTwice(db, charges.id)}`,
    })
    .from(charges)
    .where(eq(charges.gatewayRef, gatewayChargeId));
  const told: { charge: Charge; cents: number; twice: boolean }[] = [];
  if (!found) {
    monitoring.signal("refunded_at_provider", { ref: gatewayChargeId });
    return told;
  }
  const { charge } = found;
  for (const refund of await paymentGateway.refundsElsewhere(gatewayChargeId)) {
    const recorded = await db
      .insert(refunds)
      .values({
        chargeId: charge.id,
        amountCents: refund.amount,
        gatewayRef: refund.refundId,
        refundedAt: refund.at,
        atProvider: true,
      })
      // told of before, or one of ours made before they were marked
      .onConflictDoNothing({ target: refunds.gatewayRef })
      .returning({ id: refunds.id });
    if (recorded.length > 0) {
      monitoring.signal("refunded_at_provider", {
        chargeId: charge.id,
        cents: refund.amount,
      });
      told.push({ charge, cents: refund.amount, twice: found.twice });
    }
  }
  return told;
};

// what the refunds made in the provider's dashboard took off what a
// Client owes: a discount, never charged back
export const refundedAtProvider = (
  given: { amountCents: number; atProvider: boolean }[],
) =>
  given.filter((r) => r.atProvider).reduce((sum, r) => sum + r.amountCents, 0);

/**
 * A refund of Charge `chargeRef` the provider made, then failed (#241): it
 * counts for nothing from now on, as the money wasn't given back. One made
 * in the dashboard was a discount, now undone; one of ours leaves the Job
 * (or the Bill's credit) owed back again, which the urgent refund_failed
 * signal tells the Office to give another way, as settling won't refund
 * that Charge again. Told twice, it's one failure. One of ours no Refund
 * records yet is found by its attempt: by the refund's id, or, its reply
 * lost, by looking up those still open on that Charge (#534, F7); one
 * whose lookup can't be made yet is left to the Clock's, which tells it.
 */
export const recordRefundFailed = async (
  gatewayRefundId: string,
  chargeRef: string,
  reason: string | null,
) => {
  if (await markRefundFailed(gatewayRefundId, reason)) return;
  const [known] = await db
    .select({ id: refunds.id })
    .from(refunds)
    .where(eq(refunds.gatewayRef, gatewayRefundId));
  if (known || (await failedOfOurs(gatewayRefundId, chargeRef, reason))) {
    return;
  }
  // not one we recorded: for us to look into
  monitoring.signal("refund_failed", { ref: gatewayRefundId });
};

// a recorded Refund failed: it counts for nothing, a credit's amount is
// owed back on its Bill again, and the Office is told. One guarded write,
// so told once whichever path gets there first: the webhook, or
// failedAfterMade finding the Refund a caller's transaction committed
// meanwhile (#534 critical review C10). Whether it marked one
const markRefundFailed = async (
  gatewayRefundId: string,
  reason: string | null,
) => {
  const [failed] = await apart
    .update(refunds)
    .set({ failedAt: clock.now() })
    .where(
      and(eq(refunds.gatewayRef, gatewayRefundId), isNull(refunds.failedAt)),
    )
    .returning();
  if (!failed) return false;
  if (failed.creditBillId) {
    await apart
      .update(bills)
      .set({
        creditRefundedCents: sql`${bills.creditRefundedCents} - ${failed.amountCents}`,
        creditRefundedAt: null,
      })
      .where(eq(bills.id, failed.creditBillId));
  }
  await refundFailed(failed, reason);
  return true;
};

// whether refund `refundId`, failed, is one of our attempts on that Charge
// that no Refund records, and if so records it (failedAfterMade); true too
// while one of them can't be looked up yet
const failedOfOurs = async (
  refundId: string,
  chargeRef: string,
  reason: string | null,
) => {
  const [made] = await db
    .select()
    .from(refundAttempts)
    .where(eq(refundAttempts.gatewayRef, refundId));
  if (made) {
    await failedAfterMade(made, refundId, reason);
    return true;
  }
  const pending = await db
    .select()
    .from(refundAttempts)
    .where(
      and(
        eq(refundAttempts.chargeRef, chargeRef),
        eq(refundAttempts.status, "pending"),
      ),
    );
  let unknown = false;
  for (const attempt of pending) {
    const outcome = await refundOutcomeOf(attempt);
    if (outcome === null) unknown = true;
    else if (!outcome.ok && outcome.refundId === refundId) return true;
  }
  return unknown;
};

/**
 * What waits on payments asked for before `before` that are still open:
 * the Jobs, Bills and Quotes Charge attempts were for, and the Jobs,
 * Charges paid twice and Bills the Office refunded that refund attempts
 * were for. A credit's refunds are left to the run that refunds lapsed
 * credits, which tries them again anyway.
 */
export const openBefore = async (before: Date) => {
  const charging = await db
    .selectDistinct({ kind: chargeAttempts.kind, forId: chargeAttempts.forId })
    .from(chargeAttempts)
    .where(and(lte(chargeAttempts.askedAt, before), isOpen(db)));
  const refunding = await db
    .selectDistinct({ kind: refundAttempts.kind, forId: refundAttempts.forId })
    .from(refundAttempts)
    .where(and(lte(refundAttempts.askedAt, before), isOpenRefund(db)));
  const of = (kinds: ChargeAttempt["kind"][]) =>
    charging.filter((a) => kinds.includes(a.kind)).map((a) => a.forId);
  const refundingFor = (kind: RefundAttempt["kind"]) =>
    refunding.filter((r) => r.kind === kind).map((r) => r.forId);
  return {
    jobs: [...of(["balance", "fee"]), ...refundingFor("job")],
    bills: of(["bill"]),
    quotes: of(["deposit"]),
    charges: refundingFor("paid_twice"),
    billRefunds: refundingFor("bill"),
  };
};

// whether a Charge is a second payment on its Bill, given back as paid
// twice or being given (#534 F12): no Bill refund takes from it, and what
// goes back of it isn't the Bill's. The one rule its readers share (F20)
export const paidTwice = (tx: Tx | typeof db, chargeId: AnyColumn | SQL) =>
  exists(
    tx
      .select({ one: sql`1` })
      .from(refundAttempts)
      .where(
        and(
          eq(refundAttempts.kind, "paid_twice"),
          eq(refundAttempts.forId, chargeId),
        ),
      ),
  );

// what's back of what each Bill took, or of its credit (BillSummary
// billRefundedCents), and what's owed of it again (refundOwedCents), the
// Office's to give back another way: one of our refunds that failed after
// it was made (a dashboard one failing undoes a discount, so nothing's owed:
// ADR-0023), and what's still on a second payment whose giving back was
// refused or failed. The one rule for both, read by the badge and Office >
// Bill's alert (#534's review F24). And what's back of it that no Job's
// ledger counts (`outside`): the Office's "Refund this bill" or the
// provider's dashboard, not a correction's refund for one of its Jobs
// (refunds.jobId), which the Job's ledger has already (#534's critical
// review C14). By its id
export const billRefundedOf = async (
  of: Pick<Bill, "id" | "totalCents" | "creditRefundedCents">[],
  tx: Tx | typeof db = db,
) => {
  const ids = of.map((b) => b.id);
  const rows =
    ids.length === 0
      ? []
      : await tx
          .select({
            billId: charges.billId,
            cents: sql<number>`coalesce(sum(${refunds.amountCents}), 0)::int`,
            failed: sql<boolean>`${refunds.failedAt} is not null`,
            twice: sql<boolean>`${paidTwice(tx, charges.id)}`,
            forJob: sql<boolean>`${refunds.jobId} is not null`,
          })
          .from(refunds)
          .innerJoin(charges, eq(charges.id, refunds.chargeId))
          .where(
            and(inArray(charges.billId, ids), isNull(refunds.creditBillId)),
          )
          // by position: the three flags, as Postgres groups by an
          // output's place
          .groupBy(charges.billId, sql`3`, sql`4`, sql`5`);
  // per Charge: what of ours failed, what's been given back, and whether a
  // second payment's giving back was refused or failed
  const owing =
    ids.length === 0
      ? []
      : await tx
          .select({
            billId: charges.billId,
            amountCents: charges.amountCents,
            twice: sql<boolean>`${paidTwice(tx, charges.id)}`,
            failedOursCents: sql<number>`coalesce(sum(${refunds.amountCents}) filter (where ${refunds.failedAt} is not null and not ${refunds.atProvider}), 0)::int`,
            madeCents: sql<number>`coalesce(sum(${refunds.amountCents}) filter (where ${refunds.failedAt} is null), 0)::int`,
            givingBackStuck: sql<boolean>`(bool_or(${refunds.failedAt} is not null) or ${exists(
              tx
                .select({ one: sql`1` })
                .from(refundAttempts)
                .where(
                  and(
                    eq(refundAttempts.kind, "paid_twice"),
                    eq(refundAttempts.forId, charges.id),
                    eq(refundAttempts.status, "refused"),
                  ),
                ),
            )})`,
          })
          .from(charges)
          .leftJoin(
            refunds,
            and(eq(refunds.chargeId, charges.id), isNull(refunds.creditBillId)),
          )
          .where(inArray(charges.billId, ids))
          .groupBy(charges.id);
  const sum = (
    billId: string,
    failed: boolean,
    twice?: boolean,
    forJob?: boolean,
  ) =>
    rows
      .filter(
        (r) =>
          r.billId === billId &&
          r.failed === failed &&
          (twice === undefined || r.twice === twice) &&
          (forJob === undefined || r.forJob === forJob),
      )
      .reduce((total, r) => total + r.cents, 0);
  return {
    back: (bill: Pick<Bill, "id" | "totalCents" | "creditRefundedCents">) =>
      bill.totalCents < 0
        ? bill.creditRefundedCents
        : sum(bill.id, false, false),
    outside: (bill: Pick<Bill, "id">) => sum(bill.id, false, false, false),
    owed: (bill: Pick<Bill, "id">) =>
      owing
        .filter((c) => c.billId === bill.id)
        .reduce(
          (total, c) =>
            total +
            (c.twice
              ? c.givingBackStuck
                ? Math.max(0, c.amountCents - c.madeCents)
                : 0
              : c.failedOursCents),
          0,
        ),
  };
};
