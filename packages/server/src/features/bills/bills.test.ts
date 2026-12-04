import { randomUUID } from "node:crypto";
import { describe, expect, test, vi } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import type {
  BillPayOutcome,
  BillSummary,
  BillView,
  ClientBillingSaved,
  OfficeClientView,
  CompletionInput,
  NeedsAttentionItem,
  OfficeServicePlan,
  SignedInAccount,
} from "@empire-cleaning/models";
import {
  HOUR_MS,
  MINUTE_MS,
  clientPayingBill,
  formats,
  paymentNotDone,
  refundedAll,
} from "@empire-cleaning/models";
import { apart, db } from "#db";
import { confirmAssignment, offerAssignment } from "#features/assignments";
import {
  billLines,
  bills,
  chaseBills,
  makeDueBills,
  retryUnpaidBillsFor,
} from "#features/bills";
import { cancelJob } from "#features/cancellation";
import { clients, findClientByEmail } from "#features/clients";
import {
  adjustments,
  answerAdjustment,
  completeJob,
  paymentOf,
  proposeAdjustment,
  removeAdjustment,
  settleJob,
  undoCompletion,
} from "#features/completion";
import { jobs } from "#features/jobs";
import { currentPriceList } from "#features/price-list";
import { properties } from "#features/properties";
import { servicePlans } from "#features/service-plans";
import { SEEDED } from "#features/services";
import { settleOpenPayments } from "#features/payments";
import {
  type Agent,
  api,
  signIn,
  testClock,
  testEmail,
  testMonitoring,
  testPayments,
} from "../../../tests/harness.ts";
import { FAKE_SIGNATURE } from "../../../tests/fakes/payment-gateway.ts";
import { lineLabel } from "./emails.ts";
import { refundFrom } from "../payments/money.ts";
import {
  chargeAttempts,
  charges,
  refunds,
} from "../payments/payments.schema.ts";
import {
  acceptedJob,
  addPremises,
  billedWeek,
  casey,
  signInAsOffice,
  startedServicePlan,
  staffMember,
} from "../../../tests/fixtures.ts";

const { formatMoney } = formats.en;

// The test clock starts at 4am on Monday 5 January 2026 in New York. Casey's
// Deep Clean is at 9am on Wednesday the 7th, done at noon; that week's Bill
// is made on Monday the 12th.
const WEDNESDAY_9AM = "2026-01-07T14:00:00Z";
const WEDNESDAY_NOON = new Date("2026-01-07T17:00:00Z");
const NEXT_MONDAY = new Date("2026-01-12T15:00:00Z");
const BILLING_EMAIL = "accounts@acme.example.com";

const setBilling = (
  office: Agent,
  clientId: string,
  changes: Partial<{
    weekly: boolean;
    payment: "automatic" | "on_page";
    termsDays: number;
    billingEmail: string | null;
  }> = {},
) =>
  office.put(`/api/clients/${clientId}/billing`).send({
    weekly: true,
    payment: "automatic",
    termsDays: 14,
    billingEmail: BILLING_EMAIL,
    ...changes,
  });

/**
 * Casey's Deep Clean on Wednesday, booked with a 25% Deposit and no Add-ons
 * unless `booked` says otherwise, done by Cory at noon; Casey has business
 * premises and is billed weekly, as `billing` sets, from this week. The
 * clock is left at noon on Wednesday.
 */
const billedJob = async (
  billing: Parameters<typeof setBilling>[2] = {},
  reports: CompletionInput["reports"] = [],
  booked: { depositPercent?: number; addOns?: string[] } = {},
) => {
  const office = await signInAsOffice();
  const me = (await office.get("/api/me").expect(200)).body as SignedInAccount;
  const cleaner = await staffMember("Cory Cleaner");
  const job = await acceptedJob({
    startsAt: WEDNESDAY_9AM,
    byAccountId: me.id,
    ...booked,
  });
  const client = (await findClientByEmail(casey.email))!;
  await addPremises(client.id);
  await setBilling(office, client.id, billing).expect(200);

  const offered = await offerAssignment(job.id, cleaner.id, me.id);
  await confirmAssignment(cleaner.id, offered.assignments[0]!.id);
  testClock().set(WEDNESDAY_NOON);
  await completeJob(cleaner.id, job.id, { condition: "moderate", reports });

  const [row] = await db.select().from(jobs).where(eq(jobs.id, job.id));
  const payment = await paymentOf(row!);
  const depositCents = payment.charges[0]!.amountCents;
  return {
    office,
    me,
    clientId: client.id,
    jobId: job.id,
    priceCents: payment.totalCents,
    depositCents,
  };
};

const billsOf = async (office: Agent, clientId: string) =>
  (await office.get(`/api/bills?clientId=${clientId}`).expect(200))
    .body as BillSummary[];

const billOf = async (office: Agent, id: string) =>
  (await office.get(`/api/bills/${id}`).expect(200)).body as BillView;

const webhook = (event: object) =>
  api()
    .post("/api/payments/webhook")
    .set("content-type", "application/json")
    .set("x-fake-signature", FAKE_SIGNATURE)
    .send(JSON.stringify(event));

describe("weekly billing settings", () => {
  test("only a commercial Client can be billed weekly", async () => {
    const office = await signInAsOffice();
    const me = (await office.get("/api/me").expect(200))
      .body as SignedInAccount;
    await staffMember("Cory Cleaner");
    await acceptedJob({ startsAt: WEDNESDAY_9AM, byAccountId: me.id });
    const client = (await findClientByEmail(casey.email))!;

    const before = (await office.get(`/api/clients/${client.id}`).expect(200))
      .body as OfficeClientView;
    expect(before.billing).toMatchObject({
      weeklyFrom: null,
      canBillWeekly: false,
      payment: "automatic",
      termsDays: 14,
    });
    await setBilling(office, client.id).expect(409);

    await addPremises(client.id);
    testClock().set(new Date("2026-01-08T15:00:00Z"));
    const on = (
      await setBilling(office, client.id, {
        payment: "on_page",
        termsDays: 30,
        billingEmail: "Accounts@Acme.example.com",
      }).expect(200)
    ).body as ClientBillingSaved;
    // from the Monday of this week
    expect(on.client.billing).toEqual({
      weeklyFrom: "2026-01-05",
      canBillWeekly: true,
      payment: "on_page",
      termsDays: 30,
      billingEmail: BILLING_EMAIL,
    });

    const off = (
      await setBilling(office, client.id, { weekly: false }).expect(200)
    ).body as ClientBillingSaved;
    expect(off.client.billing.weeklyFrom).toBeNull();
    // nothing was done, so nothing owed is settled
    expect(off.settled).toEqual([]);
    expect(testEmail().to(BILLING_EMAIL)).toEqual([]);
  });
});

describe("making Bills", () => {
  test("a completed Job charges nothing, and goes on Monday's Bill less its Deposit, charged then", async () => {
    const { office, clientId, priceCents, depositCents } = await billedJob();
    // only the Deposit has been taken
    expect(testPayments().charges).toHaveLength(1);
    expect(testEmail().lastTo(casey.email).text).toContain(
      "It goes on your weekly bill.",
    );

    // nothing before the week is over
    testClock().set(new Date("2026-01-11T15:00:00Z"));
    await makeDueBills();
    expect(await billsOf(office, clientId)).toEqual([]);

    testClock().set(NEXT_MONDAY);
    await makeDueBills();
    const [summary] = await billsOf(office, clientId);
    const bill = await billOf(office, summary!.id);
    expect(bill).toMatchObject({
      number: "EC-000001",
      weekStart: "2026-01-05",
      weekEnd: "2026-01-11",
      dueOn: "2026-01-12",
      payment: "automatic",
      status: "paid",
      paidVia: "charge",
      totalCents: priceCents - depositCents,
      unpaid: null,
    });
    expect(bill.lines.map((l) => l.amountCents)).toEqual([
      priceCents,
      -depositCents,
    ]);
    // on its page the Office reads where once, its cleans all at one home,
    // and each line with the short time, one about the clean above saying
    // only what it is (#534's UX review U8, F16); its email has each in
    // full, below
    expect(bill.home).toBe("41-12 Austin St, 4B, Forest Hills, 11375");
    expect(bill.lines.map((l) => l.label)).toEqual([
      "Deep Clean, Wed, Jan 7, 9:00\u00a0AM",
      "Deposit paid",
    ]);
    expect(bill.taxCents).toBeGreaterThan(0);
    expect(testPayments().charges.at(-1)!.amount).toBe(
      priceCents - depositCents,
    );

    const receipt = testEmail().lastTo(BILLING_EMAIL);
    expect(receipt.subject).toBe("Your receipt for bill EC-000001");
    expect(receipt.text).toContain(
      "Week: Monday, January 5 to Sunday, January 11",
    );
    expect(receipt.text).toMatch(
      /Deposit paid: Deep Clean at 41-12 Austin St, .*Wednesday, January 7 at 9:00\u00a0AM/,
    );
    expect(receipt.text).toMatch(
      /Prices include tax: \$[\d,.]+ of the total\./,
    );
    expect(receipt.text).toContain("/portal/bills/");

    // making them again makes and charges nothing twice
    await makeDueBills();
    testClock().advance({ hours: 3 });
    await makeDueBills();
    expect(await billsOf(office, clientId)).toHaveLength(1);
    expect(testPayments().charges).toHaveLength(2);
  });

  test("a Job's payment names the Bills that billed it, and where each stands", async () => {
    const { office, clientId, jobId, priceCents, depositCents } =
      await billedJob();
    const payment = async () => {
      const [row] = await db.select().from(jobs).where(eq(jobs.id, jobId));
      return paymentOf(row!);
    };
    expect((await payment()).bills).toEqual([]);

    testClock().set(NEXT_MONDAY);
    await makeDueBills();
    const [summary] = await billsOf(office, clientId);
    expect((await payment()).bills).toEqual([
      {
        id: summary!.id,
        number: "EC-000001",
        status: "paid",
        unpaid: null,
        paying: null,
        totalCents: priceCents - depositCents,
        billRefundedCents: 0,
        refundOwedCents: 0,
        outsideCents: 0,
        cents: priceCents - depositCents,
        refundedCents: 0,
        leftCents: priceCents - depositCents,
      },
    ]);
  });

  test("goes to the Client's own email with no billing email", async () => {
    await billedJob({ billingEmail: null });
    testClock().set(NEXT_MONDAY);
    await makeDueBills();
    expect(testEmail().lastTo(casey.email).subject).toBe(
      "Your receipt for bill EC-000001",
    );
  });

  test("a Late Cancellation's fee goes on the Bill as a line, its Deposit kept", async () => {
    const office = await signInAsOffice();
    const me = (await office.get("/api/me").expect(200))
      .body as SignedInAccount;
    await staffMember("Cory Cleaner");
    const job = await acceptedJob({
      startsAt: WEDNESDAY_9AM,
      byAccountId: me.id,
    });
    const client = (await findClientByEmail(casey.email))!;
    await addPremises(client.id);
    await setBilling(office, client.id).expect(200);
    const [row] = await db.select().from(jobs).where(eq(jobs.id, job.id));
    const deposit = (await paymentOf(row!)).paidCents;
    testClock().set(new Date("2026-01-07T12:00:00Z"));
    await cancelJob(job.id, {
      by: "client",
      feeCents: deposit,
      reason: null,
      byAccountId: me.id,
      byClient: false,
    });

    // a one-off Job's fee is its Deposit, already taken: nothing to bill
    testClock().set(NEXT_MONDAY);
    await makeDueBills();
    expect(await billsOf(office, client.id)).toEqual([]);
  });

  test("a Bill paid on its page is due after the Client's terms, and can be paid by card", async () => {
    const { office, clientId, priceCents, depositCents } = await billedJob({
      payment: "on_page",
      termsDays: 30,
    });
    testClock().set(NEXT_MONDAY);
    await makeDueBills();
    const [summary] = await billsOf(office, clientId);
    expect(summary).toMatchObject({ status: "due", dueOn: "2026-02-11" });
    // nothing charged
    expect(testPayments().charges).toHaveLength(1);
    const sent = testEmail().lastTo(BILLING_EMAIL);
    expect(sent.subject).toBe("Your bill EC-000001 from Empire Cleaning");
    expect(sent.text).toContain("Due by: Wednesday, February 11");

    const client = await signIn(casey.email);
    const paid = (
      await client
        .post(`/api/bills/mine/${summary!.id}/payment`)
        .send({ token: testPayments().paymentToken() })
        .expect(200)
    ).body as BillPayOutcome;
    expect(paid).toMatchObject({
      status: "done",
      bill: {
        status: "paid",
        paidVia: "page",
        payable: false,
        paying: null,
        // a one-off clean's: no cleaning plan of theirs is on it
        plans: [],
      },
    });
    const taken = testPayments().charges.at(-1)!;
    expect(taken.amount).toBe(priceCents - depositCents);
    expect(testEmail().lastTo(BILLING_EMAIL).subject).toBe(
      "Your receipt for bill EC-000001",
    );

    // the webhook saying so too changes nothing
    await webhook({
      kind: "bill_payment_succeeded",
      ref: taken.chargeId,
      reference: summary!.id,
    }).expect(200);
    expect(testPayments().charges).toHaveLength(2);
    expect(testPayments().refunds).toEqual([]);
  });

  // #241, finding 2: a webhook names the Bill, but only the payments the
  // Client made on it count
  test("a webhook naming a Bill settles only the payments made on it", async () => {
    const office = await signInAsOffice();
    const me = (await office.get("/api/me").expect(200))
      .body as SignedInAccount;
    const { billId, planId } = await billedWeek({
      byAccountId: me.id,
      plan: true,
      failing: true,
    });
    const planStatus = async () =>
      (
        await db
          .select({ status: servicePlans.status })
          .from(servicePlans)
          .where(eq(servicePlans.id, planId!))
      )[0]!.status;
    expect(await planStatus()).toBe("on_hold");

    for (const kind of ["bill_payment_succeeded", "bill_payment_failed"]) {
      await webhook({ kind, ref: "pi_another", reference: billId }).expect(200);
      expect((await billOf(office, billId!)).status).toBe("due");
      expect(await planStatus()).toBe("on_hold");
    }
  });

  test("a card declined on the page says why in plain words, never its code, and the Bill's pages say so", async () => {
    const { office, clientId, jobId } = await billedJob({ payment: "on_page" });
    testClock().set(NEXT_MONDAY);
    await makeDueBills();
    const [{ id }] = (await billsOf(office, clientId)) as [BillSummary];
    const client = await signIn(casey.email);
    const emails = testEmail().sent.length;
    testPayments().failCharges("expired_card");
    const refused = await client
      .post(`/api/bills/mine/${id}/payment`)
      .send({ token: testPayments().paymentToken() })
      .expect(409);
    expect(refused.body.message).toBe(
      "Your payment didn't go through (the card has expired), so nothing was taken. Please try again, or use another card.",
    );
    expect(await billOf(office, id)).toMatchObject({
      status: "due",
      payable: true,
      canCancelOrRecord: true,
      paying: {
        status: "failed",
        at: NEXT_MONDAY.toISOString(),
        why: "the card has expired",
      },
    });
    // the dialog said so: no email
    expect(testEmail().sent).toHaveLength(emails);
    // and the clean it billed says where the Bill stands as its pages do
    const [row] = await db.select().from(jobs).where(eq(jobs.id, jobId));
    expect((await paymentOf(row!)).bills).toEqual([
      expect.objectContaining({
        id,
        unpaid: null,
        paying: {
          status: "failed",
          at: NEXT_MONDAY.toISOString(),
          why: "the card has expired",
        },
      }),
    ]);
  });

  test("two payments pressed at once take the Bill once", async () => {
    const { office, clientId } = await billedJob({ payment: "on_page" });
    testClock().set(NEXT_MONDAY);
    await makeDueBills();
    const [{ id, totalCents }] = (await billsOf(office, clientId)) as [
      BillSummary,
    ];
    const client = await signIn(casey.email);

    const replies = await Promise.all(
      [1, 2].map(() =>
        client
          .post(`/api/bills/mine/${id}/payment`)
          .send({ token: testPayments().paymentToken() }),
      ),
    );

    expect(replies.map((r) => r.status).sort((a, b) => a - b)).toEqual([
      200, 409,
    ]);
    expect(replies.find((r) => r.status === 409)!.body.message).toBe(
      "There's nothing to pay on this bill.",
    );
    expect(
      testPayments().charges.filter((c) => c.amount === totalCents),
    ).toHaveLength(1);
    expect((await billOf(office, id)).status).toBe("paid");
  });

  test("a Client sees only their own Bills", async () => {
    const { office, clientId } = await billedJob();
    testClock().set(NEXT_MONDAY);
    await makeDueBills();
    const [{ id }] = (await billsOf(office, clientId)) as [BillSummary];

    const client = await signIn(casey.email);
    const mine = (await client.get("/api/bills/mine").expect(200))
      .body as BillSummary[];
    expect(mine.map((b) => b.id)).toEqual([id]);
    await client.get(`/api/bills/mine/${id}`).expect(200);
    await client.get(`/api/bills/mine/${randomUUID()}`).expect(404);
    await client.get(`/api/bills/${id}`).expect(403);
  });
});

// #534: a card whose bank asks the Client to approve it (3D Secure) holds
// the Bill until they do, or until it's called off (ADR-0022's one rule)
describe("a Bill payment the Client's bank asks them to approve", () => {
  const onPageBill = async () => {
    const { office, clientId } = await billedJob({ payment: "on_page" });
    testClock().set(NEXT_MONDAY);
    await makeDueBills();
    const [{ id, totalCents }] = (await billsOf(office, clientId)) as [
      BillSummary,
    ];
    const client = await signIn(casey.email);
    return {
      office,
      id,
      totalCents,
      pay: () =>
        client
          .post(`/api/bills/mine/${id}/payment`)
          .send({ token: testPayments().paymentToken() }),
      finish: (approved: boolean) =>
        client.post(`/api/bills/mine/${id}/payment/finish`).send({ approved }),
    };
  };

  test("holds the Bill until they approve it, then is taken once", async () => {
    const { office, id, totalCents, pay, finish } = await onPageBill();
    testPayments().requireApproval("pending");

    expect((await pay().expect(200)).body).toEqual({
      status: "needs_approval",
      secret: expect.any(String),
    });
    const until = new Date(NEXT_MONDAY.getTime() + 15 * MINUTE_MS);
    expect(await billOf(office, id)).toMatchObject({
      status: "due",
      payable: true,
      canCancelOrRecord: false,
      paying: { status: "approving", until: until.toISOString() },
    });
    // Office Staff can't cancel it or record a payment meanwhile
    const refused = await office
      .post(`/api/bills/${id}/void`)
      .send({ reason: "x" })
      .expect(409);
    expect(refused.body.message).toBe(
      clientPayingBill.cancel("Casey", formats.en.formatTime(until)),
    );

    // approved in their bank's app
    testPayments().requireApproval("approved");
    const paid = (await finish(true).expect(200)).body as BillView;

    expect(paid).toMatchObject({
      status: "paid",
      paidVia: "page",
      paying: null,
    });
    expect(
      testPayments().charges.filter((c) => c.amount === totalCents),
    ).toHaveLength(1);
  });

  // ux design review U23 and U25: one never approved, however it ends,
  // took nothing and failed nothing, so the pages read as before it
  // its pages say what became of the latest, not an older failure (#534's
  // UX review U12)
  test("one never approved takes nothing, started over or left, and the pages say it wasn't approved", async () => {
    const { office, id, pay, finish } = await onPageBill();
    // an earlier payment, declined
    testPayments().failCharges("insufficient_funds");
    await pay().expect(409);
    testPayments().failCharges(null);
    expect((await billOf(office, id)).paying).toMatchObject({
      status: "failed",
    });
    const taken = testPayments().charges.length;

    testPayments().requireApproval("pending");
    await pay().expect(200);
    // pressed Pay again: the first is called off, and a new one asked
    await pay().expect(200);
    // they closed their bank's box
    // of kind "approve", for the page to offer it again
    expect((await finish(false).expect(409)).body).toEqual({
      message:
        "Your payment wasn't approved, so nothing was taken. Please try again, or use another card.",
      kind: "approve",
    });
    const notApproved = { status: "notApproved" };
    expect(await billOf(office, id)).toMatchObject({
      status: "due",
      payable: true,
      canCancelOrRecord: true,
      paying: notApproved,
    });

    // one more, left open past the 15 minutes: the Clock calls it off
    await pay().expect(200);
    testClock().advance({ minutes: 20 });
    await settleOpenPayments();
    expect(await billOf(office, id)).toMatchObject({
      status: "due",
      canCancelOrRecord: true,
      paying: notApproved,
    });

    // approved too late, nothing is taken
    testPayments().requireApproval("approved");
    await settleOpenPayments();
    expect(testPayments().charges).toHaveLength(taken);
  });

  test("one left past its 15 minutes is called off when Office Staff cancel the Bill, so nothing is taken", async () => {
    const { office, id, pay } = await onPageBill();
    testPayments().requireApproval("pending");
    await pay().expect(200);
    testClock().advance({ minutes: 16 });
    // before the Clock's sweep, its page frees them, as its alert promised
    // (#534 review F11)
    expect(await billOf(office, id)).toMatchObject({
      canCancelOrRecord: true,
      unpaid: null,
      paying: null,
    });

    await office
      .post(`/api/bills/${id}/void`)
      .send({ reason: "Billed twice" })
      .expect(200);
    // their bank approving it now takes nothing
    testPayments().requireApproval("approved");
    await settleOpenPayments();

    expect((await billOf(office, id)).status).toBe("void");
    expect(testPayments().refunds).toEqual([]);
    expect(testPayments().charges).toHaveLength(1);
  });

  // critical review C1, and #534 F5: an automatic Bill the Client pays on
  // its page meanwhile isn't charged to the card they save
  test("isn't charged to a card saved meanwhile, so it's taken once", async () => {
    const { office, clientId } = await billedJob();
    testPayments().failCharges("expired_card");
    testClock().set(NEXT_MONDAY);
    await makeDueBills();
    testPayments().failCharges(null);
    const [{ id, totalCents }] = (await billsOf(office, clientId)) as [
      BillSummary,
    ];
    const client = await signIn(casey.email);
    testPayments().requireApproval("pending");
    await client
      .post(`/api/bills/mine/${id}/payment`)
      .send({ token: testPayments().paymentToken() })
      .expect(200);
    const asked = testPayments().paymentAttempts.length;

    // they save a new card, which tries their Unpaid Bills again
    await retryUnpaidBillsFor(clientId);
    expect(testPayments().paymentAttempts).toHaveLength(asked);
    // still Unpaid for the card that expired, as nothing more was tried
    expect((await billOf(office, id)).unpaid).toMatchObject({
      kind: "no_card",
      why: "the card has expired",
    });

    // then approve the payment on its page
    testPayments().requireApproval("approved");
    await client
      .post(`/api/bills/mine/${id}/payment/finish`)
      .send({ approved: true })
      .expect(200);
    expect(
      testPayments().charges.filter((c) => c.amount === totalCents),
    ).toHaveLength(1);
    expect(testPayments().refunds).toEqual([]);
  });
});

// a payment on a Bill's page whose end isn't known yet: going through,
// with nothing to do but wait, then settled by the Clock
describe("a Bill payment going through", () => {
  // #534's critical review C6
  test("by a card its bank finishes is pending, then paid once", async () => {
    const { office, clientId } = await billedJob({ payment: "on_page" });
    testClock().set(NEXT_MONDAY);
    await makeDueBills();
    const [{ id, totalCents }] = (await billsOf(office, clientId)) as [
      BillSummary,
    ];
    const client = await signIn(casey.email);

    testPayments().finishCards();
    const going = (
      await client
        .post(`/api/bills/mine/${id}/payment`)
        .send({ token: testPayments().paymentToken() })
        .expect(200)
    ).body as BillPayOutcome;

    expect(going).toMatchObject({
      status: "done",
      bill: {
        status: "due",
        payable: false,
        unpaid: { kind: "waiting", since: NEXT_MONDAY.toISOString() },
        paying: null,
      },
    });

    // its bank's done, and the Clock finds it taken, once
    testPayments().finishCards(false);
    testClock().advance({ minutes: 20 });
    await settleOpenPayments();
    expect(await billOf(office, id)).toMatchObject({
      status: "paid",
      paidVia: "page",
    });
    expect(
      testPayments().charges.filter((c) => c.amount === totalCents),
    ).toHaveLength(1);
  });

  // #534 Q13: neither the browser nor the webhook came back
  test("whose reply never came is pending, then settled by the Clock", async () => {
    const { office, clientId } = await billedJob({ payment: "on_page" });
    testClock().set(NEXT_MONDAY);
    await makeDueBills();
    const [{ id }] = (await billsOf(office, clientId)) as [BillSummary];
    const client = await signIn(casey.email);

    testPayments().loseNextReply();
    const going = (
      await client
        .post(`/api/bills/mine/${id}/payment`)
        .send({ token: testPayments().paymentToken() })
        .expect(200)
    ).body as BillPayOutcome;

    // pending, not paid
    expect(going).toMatchObject({
      status: "done",
      bill: {
        status: "due",
        payable: false,
        unpaid: { kind: "waiting", since: NEXT_MONDAY.toISOString() },
        paying: null,
      },
    });
    expect(await billOf(office, id)).toMatchObject({
      canCancelOrRecord: false,
    });
    // Office Staff can't cancel it while it's still not known: cancelling
    // looks it up first
    testPayments().goDown();
    expect(
      (
        await office
          .post(`/api/bills/${id}/void`)
          .send({ reason: "x" })
          .expect(409)
      ).body.message,
    ).toBe(paymentNotDone.cancel);
    testPayments().goDown(false);

    testClock().advance({ minutes: 20 });
    await settleOpenPayments();
    expect(await billOf(office, id)).toMatchObject({
      status: "paid",
      paidVia: "page",
      unpaid: null,
    });
    expect(testEmail().lastTo(BILLING_EMAIL).subject).toBe(
      "Your receipt for bill EC-000001",
    );
  });

  // critical review C2: its card isn't the saved one, so it's only looked
  // up, never sent again
  test("whose reply never came is never sent again, only looked up", async () => {
    const { office, clientId } = await billedJob();
    testPayments().failCharges();
    testClock().set(NEXT_MONDAY);
    await makeDueBills();
    testPayments().failCharges(null);
    const [{ id }] = (await billsOf(office, clientId)) as [BillSummary];
    const client = await signIn(casey.email);
    testPayments().loseNextReply();
    await client
      .post(`/api/bills/mine/${id}/payment`)
      .send({ token: testPayments().paymentToken() })
      .expect(200);
    const asked = testPayments().paymentAttempts.length;

    await retryUnpaidBillsFor(clientId);

    expect(testPayments().paymentAttempts).toHaveLength(asked);
    expect(await billOf(office, id)).toMatchObject({
      status: "paid",
      paidVia: "page",
    });
  });

  // critical review C3: they were told it was going through, so they're
  // told when it didn't
  test("that never reached the provider is emailed to the Client once found", async () => {
    const { office, clientId } = await billedJob({ payment: "on_page" });
    testClock().set(NEXT_MONDAY);
    await makeDueBills();
    const [{ id }] = (await billsOf(office, clientId)) as [BillSummary];
    const client = await signIn(casey.email);

    testPayments().goDown();
    await client
      .post(`/api/bills/mine/${id}/payment`)
      .send({ token: testPayments().paymentToken() })
      .expect(200);
    testPayments().goDown(false);
    testClock().advance({ minutes: 20 });
    await settleOpenPayments();

    expect(await billOf(office, id)).toMatchObject({
      status: "due",
      payable: true,
      paying: { status: "failed" },
    });
    const told = testEmail().lastTo(BILLING_EMAIL);
    expect(told.subject).toBe(
      "Your payment for bill EC-000001 didn't go through",
    );
    expect(told.text).toContain(
      "Please try again on its page, or use another card.",
    );
  });
});

// #241, finding 8
describe("two servers making the week's Bills at once", () => {
  test("try a declined card once", async () => {
    await billedJob();
    testPayments().failCharges();
    testClock().set(NEXT_MONDAY);
    const before = testPayments().paymentAttempts.length;
    const held = testPayments().holdNextCharge();

    // the first is asking the provider, holding the Bill; the second waits
    // for it
    const first = makeDueBills();
    await held.reached;
    const second = makeDueBills();
    for (let tries = 0; ; tries += 1) {
      const { rows } = await db.execute<{ waiting: number }>(sql`
        select count(*)::int as waiting from pg_stat_activity
        where datname = current_database() and wait_event_type = 'Lock'`);
      if (rows[0]!.waiting > 0) break;
      if (tries > 200) throw new Error("the second never waited for the Bill");
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    held.release();
    await Promise.all([first, second]);

    expect(testPayments().paymentAttempts).toHaveLength(before + 1);
  });
});

// #241, finding 5: one Bill that fails part-way stops no other
describe("a Bill that can't be charged for want of the database", () => {
  test("doesn't stop the week's other Bills, and is charged once on the next run", async () => {
    const office = await signInAsOffice();
    const me = (await office.get("/api/me").expect(200))
      .body as SignedInAccount;
    const { id: coryId } = await staffMember("Cory Cleaner");
    const dana = {
      name: "Dana Client",
      email: "dana@example.com",
      phone: casey.phone,
    };
    for (const [who, startsAt] of [
      [casey, WEDNESDAY_9AM],
      [dana, "2026-01-09T14:00:00Z"],
    ] as const) {
      const job = await acceptedJob({
        startsAt,
        byAccountId: me.id,
        client: who,
      });
      const client = (await findClientByEmail(who.email))!;
      await addPremises(client.id);
      await setBilling(office, client.id, { billingEmail: null }).expect(200);
      const offered = await offerAssignment(job.id, coryId, me.id);
      await confirmAssignment(coryId, offered.assignments[0]!.id);
      testClock().set(new Date(new Date(startsAt).getTime() + 3 * HOUR_MS));
      await completeJob(coryId, job.id, { condition: "moderate", reports: [] });
    }
    // Casey's Bill's Charge can't be recorded
    await db.execute(sql`
      create function refuse_caseys() returns trigger language plpgsql as
      $$ begin
        if exists (select 1 from bills b join clients c on c.id = b.client_id
                   where b.id = new.bill_id and c.email = 'casey@example.com')
        then raise exception 'the database is unwell'; end if;
        return new;
      end $$`);
    await db.execute(sql`
      create trigger refuse_caseys before insert on charges
      for each row execute function refuse_caseys()`);

    testClock().set(NEXT_MONDAY);
    try {
      await makeDueBills();
    } finally {
      await db.execute(sql`drop trigger refuse_caseys on charges`);
      await db.execute(sql`drop function refuse_caseys`);
    }
    const danaId = (await findClientByEmail(dana.email))!.id;
    expect(await billsOf(office, danaId)).toEqual([
      expect.objectContaining({ status: "paid" }),
    ]);
    expect(testEmail().lastTo(dana.email).subject).toMatch(/bill EC-/);

    await makeDueBills();
    const caseyId = (await findClientByEmail(casey.email))!.id;
    const [caseys] = await billsOf(office, caseyId);
    expect(caseys).toMatchObject({ status: "paid" });
    expect(
      testPayments().charges.filter((c) =>
        c.description.endsWith(caseys!.number),
      ),
    ).toHaveLength(1);
  });
});

describe("Unpaid Bills", () => {
  // a weekly plan from Friday the 9th, its first Job done, for a business
  // charged automatically each week
  const planOnBill = async () => {
    const office = await signInAsOffice();
    const me = (await office.get("/api/me").expect(200))
      .body as SignedInAccount;
    const { id: coryId } = await staffMember("Cory Cleaner");
    const first = await acceptedJob({
      startsAt: WEDNESDAY_9AM,
      byAccountId: me.id,
    });
    const offered = await offerAssignment(first.id, coryId, me.id);
    await confirmAssignment(coryId, offered.assignments[0]!.id);
    testClock().set(WEDNESDAY_NOON);
    await completeJob(coryId, first.id, {
      condition: "moderate",
      reports: [],
    });
    const { planId, firstJob } = await startedServicePlan({
      propertyId: first.propertyId,
      byAccountId: me.id,
      startsAt: "2026-01-09T14:00:00Z",
    });
    const client = (await findClientByEmail(casey.email))!;
    await addPremises(client.id);
    await setBilling(office, client.id).expect(200);
    const placed = await offerAssignment(firstJob.id, coryId, me.id);
    await confirmAssignment(coryId, placed.assignments[0]!.id);
    testClock().set(new Date("2026-01-09T17:00:00Z"));
    await completeJob(coryId, firstJob.id, {
      condition: "moderate",
      reports: [],
    });
    return { office, client, planId };
  };

  test("a failed automatic Charge makes the Bill Unpaid and the Client's plan On Hold, until a new card pays it", async () => {
    const { office, client, planId } = await planOnBill();

    testPayments().failCharges();
    testClock().set(NEXT_MONDAY);
    await makeDueBills();
    const [summary] = await billsOf(office, client.id);
    expect(summary).toMatchObject({
      status: "due",
      unpaid: { kind: "declined", why: null },
    });
    const [plan] = await db
      .select()
      .from(servicePlans)
      .where(eq(servicePlans.id, planId));
    expect(plan!.status).toBe("on_hold");
    // the Bill says which plan it holds, at which home, and that it's paused
    expect((await billOf(office, summary!.id)).plans).toEqual([
      {
        id: planId,
        status: "on_hold",
        property: {
          id: expect.any(String),
          street: "41-12 Austin St",
          unit: "4B",
          city: "Forest Hills",
          postcode: "11375",
        },
      },
    ]);
    const notice = testEmail().lastTo(BILLING_EMAIL);
    expect(notice.subject).toBe("We couldn't take payment for bill EC-000001");
    expect(notice.text).toContain(
      "Until it's paid, we won't book more cleans on your plan.",
    );
    expect(
      (await office.get("/api/bills?unpaid=true").expect(200)).body,
    ).toHaveLength(1);
    // the plan says which Bill holds it, and the Office is to chase both
    expect(
      (
        (await office.get(`/api/service-plans/${planId}`).expect(200))
          .body as OfficeServicePlan
      ).unpaidBills,
    ).toEqual([
      {
        billId: summary!.id,
        number: "EC-000001",
        totalCents: summary!.totalCents,
        kind: "declined",
      },
    ]);
    const attention = (
      await office.get("/api/dashboard/needs-attention").expect(200)
    ).body as NeedsAttentionItem[];
    expect(attention).toContainEqual(
      expect.objectContaining({
        kind: "bill_unpaid",
        bill: expect.objectContaining({ id: summary!.id }),
      }),
    );
    expect(attention).toContainEqual(
      expect.objectContaining({
        kind: "plan_on_hold",
        owedCents: 0,
        bills: ["EC-000001"],
      }),
    );

    testPayments().failCharges(null);
    const agent = await signIn(casey.email);
    const form = (
      await agent.post("/api/payment-methods/mine/card-form").expect(200)
    ).body as { secret: string };
    await agent
      .put("/api/payment-methods/mine")
      .send({ token: form.secret })
      .expect(200);
    expect(await billOf(office, summary!.id)).toMatchObject({
      status: "paid",
      paidVia: "charge",
      unpaid: null,
    });
    const [resumed] = await db
      .select()
      .from(servicePlans)
      .where(eq(servicePlans.id, planId));
    expect(resumed!.status).toBe("active");
    expect((await billOf(office, summary!.id)).plans).toMatchObject([
      { id: planId, status: "active" },
    ]);
    expect(testEmail().lastTo(BILLING_EMAIL).text).toContain(
      "Your cleaning plan is back on",
    );
  });

  // #534 Q7: charged without them there, their bank wants them to approve
  // it, which they do on the Bill's page with their saved card
  test("one their bank wants them to approve asks them to, and is paid once they do on its page", async () => {
    const { office, client } = await planOnBill();
    const agent = await signIn(casey.email);
    const form = (
      await agent.post("/api/payment-methods/mine/card-form").expect(200)
    ).body as { secret: string };
    testPayments().fillCardForm(form.secret, "alwaysApproval");
    await agent
      .put("/api/payment-methods/mine")
      .send({ token: form.secret })
      .expect(200);

    testClock().set(NEXT_MONDAY);
    await makeDueBills();
    const [summary] = await billsOf(office, client.id);
    expect(summary).toMatchObject({
      status: "due",
      unpaid: { kind: "approve", why: null },
    });
    const notice = testEmail().lastTo(BILLING_EMAIL);
    expect(notice.subject).toBe(
      "Please approve your payment for bill EC-000001",
    );
    expect(notice.html).toContain(">Approve payment<");
    const asked = testPayments().paymentAttempts.length;

    const outcome = (
      await agent
        .post(`/api/bills/mine/${summary!.id}/payment`)
        .send({})
        .expect(200)
    ).body as BillPayOutcome;
    expect(outcome).toEqual({
      status: "needs_approval",
      secret: expect.any(String),
    });
    // the payment their bank stopped, confirmed again with them there
    expect(testPayments().paymentAttempts).toHaveLength(asked);
    await agent
      .post(`/api/bills/mine/${summary!.id}/payment/finish`)
      .send({ approved: true })
      .expect(200);
    expect(await billOf(office, summary!.id)).toMatchObject({
      status: "paid",
      unpaid: null,
    });
    expect(
      testPayments().charges.filter((c) => c.amount === summary!.totalCents),
    ).toHaveLength(1);
  });

  // critical-review-payment-truth.md C12: one the Client started approving
  // and walked away from (tab closed, phone died) is called off by the
  // Clock. Nobody turned it down: it still waits on their approval, as a
  // Job's does, not "turned down at their bank" (REFUSED)
  test("one their bank wants them to approve, started on its page and left, still reads as theirs to approve once the Clock calls it off", async () => {
    const { office, client } = await planOnBill();
    const agent = await signIn(casey.email);
    const form = (
      await agent.post("/api/payment-methods/mine/card-form").expect(200)
    ).body as { secret: string };
    testPayments().fillCardForm(form.secret, "alwaysApproval");
    await agent
      .put("/api/payment-methods/mine")
      .send({ token: form.secret })
      .expect(200);
    testClock().set(NEXT_MONDAY);
    await makeDueBills();
    const [summary] = await billsOf(office, client.id);
    expect(summary).toMatchObject({ unpaid: { kind: "approve" } });

    // they press Approve payment, their bank's box opens, and they leave
    testPayments().requireApproval("pending");
    await agent
      .post(`/api/bills/mine/${summary!.id}/payment`)
      .send({})
      .expect(200);
    testClock().advance({ minutes: 20 });
    await settleOpenPayments();

    const [after] = await billsOf(office, client.id);
    expect(after).toMatchObject({ status: "due" });
    expect(after!.unpaid!.kind).toBe("approve");
  });

  // #534's review F18 and UX review U18: turned down at their bank on its
  // page, it's theirs to try again, dated from then, as the Office reads
  // when they said no, and still owed from when their bank first asked, as
  // the lists sort it (critical review C13). The provider's webhook can
  // tell us it failed before their browser does, and it reads the same,
  // their browser told it took nothing (#534's review F25)
  test.each([
    ["their browser tells us first", false],
    ["the provider's webhook tells us first", true],
  ])(
    "one their bank wants them to approve, turned down on its page, reads refused from then, still owed from the ask, %s",
    async (_, webhookFirst) => {
      const { office, client } = await planOnBill();
      const agent = await signIn(casey.email);
      const form = (
        await agent.post("/api/payment-methods/mine/card-form").expect(200)
      ).body as { secret: string };
      testPayments().fillCardForm(form.secret, "alwaysApproval");
      await agent
        .put("/api/payment-methods/mine")
        .send({ token: form.secret })
        .expect(200);
      testClock().set(NEXT_MONDAY);
      await makeDueBills();
      const [summary] = await billsOf(office, client.id);
      expect(summary).toMatchObject({ unpaid: { kind: "approve" } });

      testClock().advance({ hours: 3 });
      await agent
        .post(`/api/bills/mine/${summary!.id}/payment`)
        .send({})
        .expect(200);
      testPayments().requireApproval("refused");
      if (webhookFirst) {
        await webhook({
          kind: "bill_payment_failed",
          ref: "its payment",
          reference: summary!.id,
        }).expect(200);
      }
      await agent
        .post(`/api/bills/mine/${summary!.id}/payment/finish`)
        .send({ approved: false })
        .expect(409);

      expect(await billOf(office, summary!.id)).toMatchObject({
        status: "due",
        unpaid: {
          kind: "refused",
          since: summary!.unpaid!.since,
          refusedAt: testClock().now().toISOString(),
        },
      });
    },
  );

  // critical review C14: turned down on its page, then days on tried again
  // and left. Nobody turned anything down since, so the Office's Bill
  // still reads the day they said no, not the day the Clock called the new
  // one off
  test("turned down on its page, then days on tried again and left, is still dated from the day they said no", async () => {
    const { office, client } = await planOnBill();
    const agent = await signIn(casey.email);
    const form = (
      await agent.post("/api/payment-methods/mine/card-form").expect(200)
    ).body as { secret: string };
    testPayments().fillCardForm(form.secret, "alwaysApproval");
    await agent
      .put("/api/payment-methods/mine")
      .send({ token: form.secret })
      .expect(200);
    testClock().set(NEXT_MONDAY);
    await makeDueBills();
    const [summary] = await billsOf(office, client.id);
    testClock().advance({ hours: 3 });
    await agent
      .post(`/api/bills/mine/${summary!.id}/payment`)
      .send({})
      .expect(200);
    testPayments().requireApproval("refused");
    await agent
      .post(`/api/bills/mine/${summary!.id}/payment/finish`)
      .send({ approved: false })
      .expect(409);
    const refusedAt = testClock().now().toISOString();
    expect((await billOf(office, summary!.id)).unpaid).toMatchObject({
      kind: "refused",
      refusedAt,
    });

    testClock().advance({ days: 2 });
    testPayments().requireApproval("pending");
    await agent
      .post(`/api/bills/mine/${summary!.id}/payment`)
      .send({})
      .expect(200);
    testClock().advance({ minutes: 20 });
    await settleOpenPayments();

    expect(await billOf(office, summary!.id)).toMatchObject({
      status: "due",
      unpaid: { kind: "refused", refusedAt },
    });
  });

  // critical review C13: declined, then days later paid on its page and
  // turned down at their bank, it reads refused, as a Job does (C10), and
  // is still owed from the decline
  test("declined, then days later turned down at their bank on its page, reads refused, still owed from the decline", async () => {
    const { office, client } = await planOnBill();
    testPayments().failCharges("insufficient_funds");
    testClock().set(NEXT_MONDAY);
    await makeDueBills();
    testPayments().failCharges(null);
    const [summary] = await billsOf(office, client.id);
    expect(summary).toMatchObject({ unpaid: { kind: "declined" } });

    testClock().advance({ days: 3 });
    testPayments().savedCardsAsk();
    const agent = await signIn(casey.email);
    const asked = (
      await agent
        .post(`/api/bills/mine/${summary!.id}/payment`)
        .send({})
        .expect(200)
    ).body as BillPayOutcome;
    expect(asked.status).toBe("needs_approval");
    testPayments().requireApproval("refused");
    await agent
      .post(`/api/bills/mine/${summary!.id}/payment/finish`)
      .send({ approved: false })
      .expect(409);

    expect(await billOf(office, summary!.id)).toMatchObject({
      status: "due",
      unpaid: {
        kind: "refused",
        since: summary!.unpaid!.since,
        refusedAt: testClock().now().toISOString(),
      },
    });
  });

  // #241: nobody has to try again
  test("one declined once the provider is back says its plan is paused", async () => {
    await planOnBill();
    testPayments().goDown();
    testClock().set(NEXT_MONDAY);
    await makeDueBills();
    // while it's ours to try again, nothing's theirs to pay (#536)
    expect(testEmail().lastTo(BILLING_EMAIL).text).toContain(
      "Until it goes through, we won't book more cleans on your plan.",
    );
    testPayments().goDown(false);
    testPayments().failCharges();

    testClock().advance({ minutes: 15 });
    await settleOpenPayments();
    const notice = testEmail().lastTo(BILLING_EMAIL);
    expect(notice.subject).toBe("We couldn't take payment for bill EC-000001");
    expect(notice.text).toContain(
      "Until it's paid, we won't book more cleans on your plan.",
    );
  });

  test("one declined once the provider is back tells the Client then", async () => {
    const { clientId, office } = await billedJob();
    testPayments().goDown();
    testClock().set(NEXT_MONDAY);
    await makeDueBills();
    testPayments().goDown(false);
    testPayments().failCharges();

    testClock().advance({ minutes: 15 });
    await settleOpenPayments();
    const [summary] = await billsOf(office, clientId);
    expect(summary).toMatchObject({ unpaid: { kind: "declined" } });
    expect(testEmail().lastTo(BILLING_EMAIL).subject).toBe(
      "We couldn't take payment for bill EC-000001",
    );
  });

  test("one Unpaid while the provider was down is charged once it's back", async () => {
    const { office, clientId } = await billedJob();
    testPayments().goDown();
    testClock().set(NEXT_MONDAY);
    await makeDueBills();
    testPayments().goDown(false);
    const [summary] = await billsOf(office, clientId);
    expect(summary).toMatchObject({
      unpaid: {
        kind: "waiting",
        why: "we couldn't reach the payment service",
      },
    });
    // nothing for the Client to do: we try again ourselves
    const made = testEmail().lastTo(BILLING_EMAIL);
    expect(made.subject).toBe("Your bill EC-000001 from Empire Cleaning");
    expect(made.text).not.toContain("update your card");

    testClock().advance({ minutes: 15 });
    await settleOpenPayments();
    expect(await billOf(office, summary!.id)).toMatchObject({
      status: "paid",
      paidVia: "charge",
      unpaid: null,
    });
    expect(testEmail().lastTo(BILLING_EMAIL).subject).toBe(
      "Your receipt for bill EC-000001",
    );
  });

  // #533: paid on its page too, it would be taken twice until a refund
  test("one whose Charge is still processing can't be paid on its page, and is charged once when it goes through", async () => {
    const { office, clientId } = await billedJob();
    testPayments().failCharges("processing");
    testClock().set(NEXT_MONDAY);
    await makeDueBills();
    testPayments().failCharges(null);
    const [{ id, totalCents }] = (await billsOf(office, clientId)) as [
      BillSummary,
    ];
    const client = await signIn(casey.email);

    const pay = () =>
      client
        .post(`/api/bills/mine/${id}/payment`)
        .send({ token: testPayments().paymentToken() });
    const refused = await pay().expect(409);
    expect(refused.body.message).toBe(
      "This bill's payment is pending. Nothing you need to do.",
    );
    const enEspañol = await pay().set("Accept-Language", "es").expect(409);
    expect(enEspañol.body.message).toBe(
      "El pago de esta factura está pendiente. No tiene que hacer nada.",
    );
    // so its page offers no Pay
    expect(
      (await client.get(`/api/bills/mine/${id}`).expect(200)).body,
    ).toMatchObject({ status: "due", payable: false });

    testPayments().clearCharges();
    testClock().advance({ minutes: 15 });
    await settleOpenPayments();
    expect(await billOf(office, id)).toMatchObject({
      status: "paid",
      paidVia: "charge",
    });
    expect(
      testPayments().paymentAttempts.filter((a) => a.amount === totalCents),
    ).toHaveLength(1);
  });

  // #534, F10: and a cheque recorded meanwhile left the lost Charge to give
  // back, or to make, if it never reached the provider; the one rule
  // refuses it
  test("one whose Charge reply was lost can't be paid on its page or by cheque meanwhile, and is found paid once looked up", async () => {
    const { office, clientId } = await billedJob();
    testPayments().loseNextReply();
    testClock().set(NEXT_MONDAY);
    await makeDueBills();
    const lost = testPayments().charges.at(-1)!;
    const [summary] = await billsOf(office, clientId);
    const client = await signIn(casey.email);
    // the lost Charge took it already (#533)
    await client
      .post(`/api/bills/mine/${summary!.id}/payment`)
      .send({ token: testPayments().paymentToken() })
      .expect(409);
    // recording one looks it up first: while it's still not known, no
    testPayments().goDown();
    const refused = await office
      .post(`/api/bills/${summary!.id}/outside-payment`)
      .send({ note: "Cheque 1042" })
      .expect(409);
    expect(refused.body.message).toBe(
      "You can't record a payment on this bill while its payment is going through, which usually takes under half an hour.",
    );
    testPayments().goDown(false);

    // once it can be: it took it
    expect(
      (
        await office
          .post(`/api/bills/${summary!.id}/outside-payment`)
          .send({ note: "Cheque 1042" })
          .expect(409)
      ).body.message,
    ).toBe("This bill is already paid.");
    expect(testPayments().refunds).toEqual([]);
    // no Charge after the lost one
    expect(testPayments().charges.at(-1)).toBe(lost);
    expect(await billOf(office, summary!.id)).toMatchObject({
      status: "paid",
      paidVia: "charge",
    });
  });

  // #534, F4: voided, its Jobs were charged per clean at once, while the
  // Bill's own Charge could still go through; the one rule refuses it
  test("one whose Charge is still going through can't be cancelled until it has", async () => {
    const { office, clientId } = await billedJob();
    testPayments().failCharges("processing");
    testClock().set(NEXT_MONDAY);
    await makeDueBills();
    testPayments().failCharges(null);
    const [{ id, totalCents }] = (await billsOf(office, clientId)) as [
      BillSummary,
    ];
    await setBilling(office, clientId, { weekly: false }).expect(200);
    // its page says so beforehand
    expect(await billOf(office, id)).toMatchObject({
      status: "due",
      canCancelOrRecord: false,
    });

    // and a page opened before is refused
    const refused = await office
      .post(`/api/bills/${id}/void`)
      .send({ reason: "Sent in error" })
      .expect(409);
    expect(refused.body.message).toBe(
      "You can't cancel this bill while its payment is going through, which usually takes under half an hour.",
    );

    // the Bill's Charge goes through, and the Clock records it
    testPayments().clearCharges();
    testClock().advance({ minutes: 15 });
    await settleOpenPayments();
    expect(await billOf(office, id)).toMatchObject({ status: "paid" });
    expect(
      testPayments().charges.filter((c) => c.amount === totalCents),
    ).toHaveLength(1);
    expect(testPayments().refunds).toEqual([]);
  });

  // #534, F9: a lost Balance never looked up was billed again for good, so
  // it's looked up as weekly billing starts; and the 06:55 comment's #1: one
  // still processing was billed too, so the Client was asked for it twice at
  // once, and now waits for the next Bill
  test.each([
    ["whose reply was lost", () => testPayments().loseNextReply(), () => {}],
    [
      "still processing",
      () => testPayments().failCharges("processing"),
      () => testPayments().clearCharges(),
    ],
  ])(
    "a Job whose Balance is going through (%s) as weekly billing starts is asked for once, and on no Bill once taken",
    async (_, leave, goThrough) => {
      const office = await signInAsOffice();
      const me = (await office.get("/api/me").expect(200))
        .body as SignedInAccount;
      const cleaner = await staffMember("Cory Cleaner");
      const job = await acceptedJob({
        startsAt: WEDNESDAY_9AM,
        byAccountId: me.id,
      });
      const client = (await findClientByEmail(casey.email))!;
      await addPremises(client.id);
      const offered = await offerAssignment(job.id, cleaner.id, me.id);
      await confirmAssignment(cleaner.id, offered.assignments[0]!.id);
      testClock().set(WEDNESDAY_NOON);
      leave();
      await completeJob(cleaner.id, job.id, {
        condition: "moderate",
        reports: [],
      });
      testPayments().failCharges(null);
      const [row] = await db.select().from(jobs).where(eq(jobs.id, job.id));
      const { totalCents } = await paymentOf(row!);

      await setBilling(office, client.id).expect(200);
      testClock().set(NEXT_MONDAY);
      await makeDueBills();
      // left off this week's Bill while its Balance may still be taken
      expect(await billsOf(office, client.id)).toEqual([]);
      const asked = [...testPayments().paymentAttempts];
      expect(asked.reduce((s, a) => s + a.amount, 0)).toBe(totalCents);

      goThrough();
      await settleOpenPayments();
      testClock().set(new Date("2026-01-19T15:00:00Z"));
      await makeDueBills();
      // taken by its Balance, it's on no Bill
      expect(await billsOf(office, client.id)).toEqual([]);
      expect(testPayments().paymentAttempts).toEqual(asked);
      expect(testPayments().charges.reduce((s, c) => s + c.amount, 0)).toBe(
        totalCents,
      );
      expect(testPayments().refunds).toEqual([]);
    },
  );

  test("Office Staff can record a payment made another way, which settles it", async () => {
    const { office, clientId } = await billedJob();
    testPayments().failCharges();
    testClock().set(NEXT_MONDAY);
    await makeDueBills();
    const [{ id }] = (await billsOf(office, clientId)) as [BillSummary];

    await office
      .post(`/api/bills/${id}/outside-payment`)
      .send({ note: "" })
      .expect(400);
    const paid = (
      await office
        .post(`/api/bills/${id}/outside-payment`)
        .send({ note: "Cheque 1042" })
        .expect(200)
    ).body as BillView;
    expect(paid).toMatchObject({
      status: "paid",
      paidVia: "outside",
      paymentNote: "Cheque 1042",
      unpaid: null,
    });
    expect(testEmail().lastTo(BILLING_EMAIL).text).toContain(
      "We've received your payment",
    );
    await office
      .post(`/api/bills/${id}/outside-payment`)
      .send({ note: "again" })
      .expect(409);
  });
});

describe("reminders and late Bills", () => {
  // 3pm in New York, or 7am, before reminders go out
  const at = (day: string, time = "20:00") => new Date(`${day}T${time}:00Z`);
  const reminders = () =>
    testEmail()
      .to(BILLING_EMAIL)
      .map((m) => m.subject)
      .filter((s) => s.startsWith("Bill EC-000001 is"));
  // the Office's own copies, in English
  const officeCopies = () =>
    testEmail()
      .to("office@example.com")
      .map((m) => m.subject)
      .filter((s) => s.startsWith("Bill EC-000001 is"));

  test("a Bill paid on its page is reminded 3 days before it's due, on the day, and weekly while late, each once", async () => {
    const { office, clientId } = await billedJob({ payment: "on_page" });
    testClock().set(NEXT_MONDAY);
    await makeDueBills();
    const [{ id }] = (await billsOf(office, clientId)) as [BillSummary];
    expect((await billOf(office, id)).dueOn).toBe("2026-01-26");

    // none until 3 days before, from 8am
    testClock().set(at("2026-01-22"));
    expect(await chaseBills()).toBe(0);
    testClock().set(at("2026-01-23", "12:00"));
    expect(await chaseBills()).toBe(0);

    // an email that fails goes on the next run
    testClock().set(at("2026-01-23"));
    testEmail().failSending();
    expect(await chaseBills()).toBe(0);
    testEmail().sendNormally();
    expect(await chaseBills()).toBe(1);
    expect(await chaseBills()).toBe(0);
    const before = testEmail().lastTo(BILLING_EMAIL);
    expect(before.subject).toBe("Bill EC-000001 is due Monday, January 26");
    expect(before.text).toContain("Due by: Monday, January 26");
    expect(before.html).toContain(`/portal/bills/${id}`);
    // the Office is copied only once it's late
    expect(officeCopies()).toEqual([]);

    testClock().set(at("2026-01-26"));
    await Promise.all([chaseBills(), chaseBills()]);
    expect(reminders()).toEqual([
      "Bill EC-000001 is due Monday, January 26",
      "Bill EC-000001 is due today",
    ]);
    expect((await billOf(office, id)).unpaid).toBeNull();

    // Unpaid from the next day, told so, and under Needs attention
    testClock().set(at("2026-01-27", "06:00"));
    expect(await chaseBills()).toBe(0);
    expect((await billOf(office, id)).unpaid).not.toBeNull();
    testClock().set(at("2026-01-27"));
    expect(await chaseBills()).toBe(1);
    expect(testEmail().lastTo(BILLING_EMAIL).subject).toBe(
      "Bill EC-000001 is overdue",
    );
    expect(officeCopies()).toEqual(["Bill EC-000001 is overdue"]);
    expect((await billOf(office, id)).unpaid).toEqual({
      since: "2026-01-27T05:00:00.000Z",
      kind: "late",
      why: "it wasn't paid by its due date",
    });
    expect(
      (await office.get("/api/dashboard/needs-attention").expect(200))
        .body as NeedsAttentionItem[],
    ).toContainEqual(
      expect.objectContaining({
        kind: "bill_unpaid",
        bill: expect.objectContaining({ id }),
      }),
    );

    // weekly while late
    testClock().set(at("2026-02-01"));
    expect(await chaseBills()).toBe(0);
    testClock().set(at("2026-02-02"));
    expect(await chaseBills()).toBe(1);
    testClock().set(at("2026-02-08"));
    expect(await chaseBills()).toBe(0);
    testClock().set(at("2026-02-09"));
    expect(await chaseBills()).toBe(1);
    expect(testEmail().lastTo(BILLING_EMAIL).subject).toBe(
      "Bill EC-000001 is overdue",
    );
    expect(officeCopies()).toEqual([
      "Bill EC-000001 is overdue",
      "Bill EC-000001 is overdue",
      "Bill EC-000001 is overdue",
    ]);

    // none once it's paid
    const client = await signIn(casey.email);
    await client
      .post(`/api/bills/mine/${id}/payment`)
      .send({ token: testPayments().paymentToken() })
      .expect(200);
    expect((await billOf(office, id)).unpaid).toBeNull();
    testClock().set(at("2026-02-16"));
    expect(await chaseBills()).toBe(0);
    expect(reminders()).toHaveLength(5);
  });

  test("a late Bill reaches a Spanish-reading Client in Spanish, and the Office's copy in English (ADR-0025)", async () => {
    const { clientId } = await billedJob({ payment: "on_page" });
    await db
      .update(clients)
      .set({ preferredLanguage: "es" })
      .where(eq(clients.id, clientId));
    testClock().set(NEXT_MONDAY);
    await makeDueBills();

    testClock().set(at("2026-01-27", "06:00"));
    await chaseBills();
    testClock().set(at("2026-01-27"));
    expect(await chaseBills()).toBe(1);

    const theirs = testEmail().lastTo(BILLING_EMAIL);
    expect(theirs.subject).toBe("La factura EC-000001 está vencida");
    expect(theirs.html).toMatch(/<html[^>]* lang="es"/);
    expect(theirs.text).toContain("venció el lunes, 26 de enero");
    const ours = testEmail().lastTo("office@example.com");
    expect(ours.subject).toBe("Bill EC-000001 is overdue");
    expect(ours.html).toMatch(/<html[^>]* lang="en"/);
    expect(ours.text).toContain("was due by Monday, January 26");
  });

  test("a voided Bill, or one charged automatically, is never reminded", async () => {
    const { office, clientId } = await billedJob({ payment: "on_page" });
    testClock().set(NEXT_MONDAY);
    await makeDueBills();
    const [{ id }] = (await billsOf(office, clientId)) as [BillSummary];
    await office
      .post(`/api/bills/${id}/void`)
      .send({ reason: "Sent to the wrong address" })
      .expect(200);
    for (const day of ["2026-01-23", "2026-01-26", "2026-01-27"]) {
      testClock().set(at(day));
      expect(await chaseBills()).toBe(0);
    }
    expect((await billOf(office, id)).unpaid).toBeNull();

    // the next week's, charged automatically and declined, is Unpaid but
    // not reminded
    await setBilling(office, clientId).expect(200);
    testPayments().failCharges();
    testClock().set(at("2026-01-19"));
    await makeDueBills();
    testClock().set(at("2026-01-26"));
    expect(await chaseBills()).toBe(0);
  });

  test("a late Bill puts the Client's plan On Hold, until a payment Office Staff record lifts it", async () => {
    const office = await signInAsOffice();
    const me = (await office.get("/api/me").expect(200))
      .body as SignedInAccount;
    const { id: coryId } = await staffMember("Cory Cleaner");
    const first = await acceptedJob({
      startsAt: WEDNESDAY_9AM,
      byAccountId: me.id,
    });
    const offered = await offerAssignment(first.id, coryId, me.id);
    await confirmAssignment(coryId, offered.assignments[0]!.id);
    testClock().set(WEDNESDAY_NOON);
    await completeJob(coryId, first.id, {
      condition: "moderate",
      reports: [],
    });
    const { planId, firstJob } = await startedServicePlan({
      propertyId: first.propertyId,
      byAccountId: me.id,
      startsAt: "2026-01-09T14:00:00Z",
    });
    const client = (await findClientByEmail(casey.email))!;
    await addPremises(client.id);
    await setBilling(office, client.id, { payment: "on_page" }).expect(200);
    const placed = await offerAssignment(firstJob.id, coryId, me.id);
    await confirmAssignment(coryId, placed.assignments[0]!.id);
    testClock().set(new Date("2026-01-09T17:00:00Z"));
    await completeJob(coryId, firstJob.id, {
      condition: "moderate",
      reports: [],
    });
    testClock().set(NEXT_MONDAY);
    await makeDueBills();
    const [{ id }] = (await billsOf(office, client.id)) as [BillSummary];
    const planStatus = async () =>
      (
        await db
          .select({ status: servicePlans.status })
          .from(servicePlans)
          .where(eq(servicePlans.id, planId))
      )[0]!.status;

    testClock().set(at("2026-01-26"));
    await chaseBills();
    expect(testEmail().lastTo(BILLING_EMAIL).text).toContain(
      "If it isn't paid by then, your cleaning plan is paused",
    );
    expect(await planStatus()).toBe("active");

    testClock().set(at("2026-01-27"));
    await chaseBills();
    expect(await planStatus()).toBe("on_hold");
    expect(
      (
        (await office.get(`/api/service-plans/${planId}`).expect(200))
          .body as OfficeServicePlan
      ).unpaidBills,
    ).toHaveLength(1);
    expect(testEmail().lastTo(BILLING_EMAIL).text).toContain(
      "Until it's paid, we won't book more cleans on your plan.",
    );

    await office
      .post(`/api/bills/${id}/outside-payment`)
      .send({ note: "Cheque 1042" })
      .expect(200);
    expect(await planStatus()).toBe("active");
    expect(testEmail().lastTo(BILLING_EMAIL).text).toContain(
      "Your cleaning plan is back on",
    );
  });
});

describe("putting Bills right", () => {
  test("an increase approved after the Bill was made goes on the next one, charging nothing itself", async () => {
    const { office, me, clientId, jobId } = await billedJob({}, [
      { kind: "extra_time", hours: 1, reason: "Very dusty" },
    ]);
    testClock().set(NEXT_MONDAY);
    await makeDueBills();
    const [adjustment] = await db
      .select()
      .from(adjustments)
      .where(eq(adjustments.jobId, jobId));
    await proposeAdjustment(jobId, adjustment!.id, {}, me.id);
    await answerAdjustment(clientId, jobId, adjustment!.id, true);
    // the Deposit and the first Bill
    expect(testPayments().charges).toHaveLength(2);

    testClock().advance({ days: 7 });
    await makeDueBills();
    const [next] = await billsOf(office, clientId);
    const view = await billOf(office, next!.id);
    expect(view.weekStart).toBe("2026-01-12");
    expect(view.lines).toHaveLength(1);
    expect(view.lines[0]!.label).toMatch(/^1 more hour: Deep Clean/);
    // worded as it's read: the Client's in Spanish (#395)
    const client = await signIn(casey.email);
    const theirs = (
      await client
        .get(`/api/bills/mine/${next!.id}`)
        .set("Accept-Language", "es")
        .expect(200)
    ).body as BillView;
    expect(theirs.lines[0]!.label).toMatch(/^1 hora más: Limpieza profunda/);
    expect(view.totalCents).toBeGreaterThan(0);
    expect(testPayments().charges.at(-1)!.amount).toBe(view.totalCents);
  });

  test("a voided Bill's lines go on the next one", async () => {
    const { office, clientId, priceCents, depositCents } = await billedJob({
      payment: "on_page",
    });
    testClock().set(NEXT_MONDAY);
    await makeDueBills();
    const [{ id }] = (await billsOf(office, clientId)) as [BillSummary];
    expect(await billOf(office, id)).toMatchObject({ canCancelOrRecord: true });

    const voided = (
      await office
        .post(`/api/bills/${id}/void`)
        .send({ reason: "Sent to the wrong address" })
        .expect(200)
    ).body as BillView;
    expect(voided).toMatchObject({
      status: "void",
      voidReason: "Sent to the wrong address",
      payable: false,
    });
    expect(testEmail().lastTo(BILLING_EMAIL).subject).toBe(
      "Bill EC-000001 is cancelled",
    );
    await office
      .post(`/api/bills/${id}/void`)
      .send({ reason: "x" })
      .expect(409);

    testClock().advance({ days: 7 });
    await makeDueBills();
    const [next] = await billsOf(office, clientId);
    expect(next).toMatchObject({
      number: "EC-000002",
      weekStart: "2026-01-12",
      totalCents: priceCents - depositCents,
    });
  });

  test("a completion undone after billing is a credit on the next Bill, refunded if none follows in 30 days", async () => {
    const { office, clientId, jobId, priceCents, depositCents } =
      await billedJob();
    testClock().set(NEXT_MONDAY);
    await makeDueBills();
    const billed = priceCents - depositCents;

    await undoCompletion(jobId);
    // nothing given back yet: it's for the next Bill
    expect(testPayments().refunds).toEqual([]);

    testClock().advance({ days: 7 });
    await makeDueBills();
    const [credit] = await billsOf(office, clientId);
    const view = await billOf(office, credit!.id);
    expect(view).toMatchObject({
      number: "EC-000002",
      totalCents: -billed,
      status: "paid",
      paidVia: "nothing_due",
    });
    expect(view.lines.every((l) => l.label.startsWith("Corrected:"))).toBe(
      true,
    );
    // and the Client's, in Spanish: the correction and the Deposit it took
    const client = await signIn(casey.email);
    const theirs = (
      await client
        .get(`/api/bills/mine/${credit!.id}`)
        .set("Accept-Language", "es")
        .expect(200)
    ).body as BillView;
    // which say where once, as Casey has her home and her premises, and
    // the Deposit only what it is, under its clean
    expect(theirs.home).toBe("41-12 Austin St, 4B, Forest Hills, 11375");
    expect(theirs.lines.map((l) => l.label).sort()).toEqual([
      "Corrección: Depósito pagado",
      expect.stringMatching(/^Corrección: Limpieza profunda, /),
    ]);
    expect(testEmail().lastTo(BILLING_EMAIL).subject).toBe(
      "Your bill EC-000002: a credit",
    );

    // no Bill follows: there's nothing more to bill
    testClock().advance({ days: 29 });
    await makeDueBills();
    expect(testPayments().refunds).toEqual([]);
    testClock().advance({ days: 1 });
    await makeDueBills();
    expect(testPayments().refunds.map((r) => r.amount)).toEqual([billed]);
    // done as it's refunded, so no later Bill carries it (#534 critical C12)
    const [row] = await db.select().from(bills).where(eq(bills.id, credit!.id));
    expect(row!.creditRefundedAt?.toISOString()).toBe(
      testClock().now().toISOString(),
    );
    expect(testEmail().lastTo(BILLING_EMAIL).subject).toBe(
      "We've refunded your credit from bill EC-000002",
    );
    await makeDueBills();
    expect(testPayments().refunds).toHaveLength(1);
  });

  // #241, finding 6
  test("a lapsed credit's refund that fails after it's made counts as not refunded, and isn't tried again from that Charge", async () => {
    const { office, clientId, jobId } = await billedJob();
    testClock().set(NEXT_MONDAY);
    await makeDueBills();
    await undoCompletion(jobId);
    testClock().advance({ days: 7 });
    await makeDueBills();
    testClock().advance({ days: 30 });
    await makeDueBills();
    const [refund] = testPayments().refunds;

    await api()
      .post("/api/payments/webhook")
      .set("content-type", "application/json")
      .set("x-fake-signature", FAKE_SIGNATURE)
      .send(JSON.stringify(testPayments().failRefund(refund!.refundId)))
      .expect(200);

    const [credit] = await billsOf(office, clientId);
    const [row] = await db.select().from(bills).where(eq(bills.id, credit!.id));
    expect(row).toMatchObject({
      creditRefundedCents: 0,
      creditRefundedAt: null,
    });
    testClock().advance({ days: 7 });
    await makeDueBills();
    expect(testPayments().refunds).toHaveLength(1);
  });

  // #534 critical review C11: refundCredit read the credit, refunded, then
  // wrote what it read plus what it refunded. An earlier refund of the
  // credit failing meanwhile puts its amount back on the Bill, and that
  // write wiped it: the credit read as all refunded with money still owed.
  // The harness has one connection, so the failure's put-back is made
  // inside the refund, as markRefundFailed writes it
  test("a lapsed credit's earlier refund that fails while the rest is refunded is still owed", async () => {
    const { office, clientId, jobId } = await billedJob();
    testClock().set(NEXT_MONDAY);
    await makeDueBills();
    await undoCompletion(jobId);
    testClock().advance({ days: 7 });
    await makeDueBills();
    const [credit] = await billsOf(office, clientId);
    // a dollar of it refunded earlier
    await db
      .update(bills)
      .set({ creditRefundedCents: 100 })
      .where(eq(bills.id, credit!.id));

    const refund = testPayments().refund.bind(testPayments());
    vi.spyOn(testPayments(), "refund").mockImplementationOnce(async (input) => {
      await apart
        .update(bills)
        .set({
          creditRefundedCents: sql`${bills.creditRefundedCents} - 100`,
          creditRefundedAt: null,
        })
        .where(eq(bills.id, credit!.id));
      return refund(input);
    });
    testClock().advance({ days: 30 });
    await makeDueBills();
    vi.restoreAllMocks();

    const [made] = testPayments().refunds;
    const [row] = await db.select().from(bills).where(eq(bills.id, credit!.id));
    expect({
      refunded: row!.creditRefundedCents,
      done: row!.creditRefundedAt,
    }).toEqual({ refunded: made!.amount, done: null });
  });

  // #241, finding 7: one rule for what a Job owes, billed or not
  test("Reductions bigger than the price bill what the Job's own ledger says it owes, never less than nothing", async () => {
    const list = await currentPriceList();
    const [oven, fridge] = ["Inside the oven", "Inside the fridge"].map(
      (name) => list.addOns.find((a) => a.name === name)!,
    );
    const { office, clientId, jobId, priceCents } = await billedJob(
      {},
      [
        { kind: "add_on_not_done", addOnKey: oven!.key, reason: "In use" },
        { kind: "add_on_not_done", addOnKey: fridge!.key, reason: "Full" },
      ],
      { addOns: [oven!.name, fridge!.name] },
    );
    const job = (await office.get(`/api/jobs/${jobId}`).expect(200)).body as {
      completion: { adjustments: { id: string }[] };
    };
    await office
      .patch(
        `/api/jobs/${jobId}/adjustments/${job.completion.adjustments[0]!.id}`,
      )
      .send({ priceCents: priceCents * 2, reason: "Goodwill" })
      .expect(200);
    const ledger = async () => {
      const [row] = await db.select().from(jobs).where(eq(jobs.id, jobId));
      return paymentOf(row!);
    };
    const owed = (await ledger()).owedCents;
    expect((await ledger()).totalCents).toBe(0);

    testClock().set(NEXT_MONDAY);
    await makeDueBills();

    const [summary] = await billsOf(office, clientId);
    const { lines } = await billOf(office, summary!.id);
    expect(lines.reduce((sum, l) => sum + l.amountCents, 0)).toBe(owed);
    expect((await ledger()).owedCents).toBe(0);
  });

  // #241, finding 4
  test("a lapsed credit is refunded from what Bills took, never from a Job's Deposit taken since", async () => {
    const { office, jobId, priceCents, depositCents } = await billedJob();
    const me = (await office.get("/api/me").expect(200))
      .body as SignedInAccount;
    testClock().set(NEXT_MONDAY);
    await makeDueBills();
    const billed = priceCents - depositCents;
    await undoCompletion(jobId);
    testClock().advance({ days: 7 });
    await makeDueBills();

    // another clean booked meanwhile: its Deposit is the latest Charge
    const later = await acceptedJob({
      startsAt: "2026-03-04T15:00:00Z",
      byAccountId: me.id,
    });
    const laterDeposit = testPayments().charges.at(-1)!;
    testClock().advance({ days: 30 });
    await makeDueBills();

    const billCharge = testPayments().charges.find((c) =>
      c.description.endsWith("EC-000001"),
    )!;
    expect(testPayments().refunds).toEqual([
      expect.objectContaining({
        chargeId: billCharge.chargeId,
        amount: billed,
      }),
    ]);
    const charged = testPayments().charges.length;
    await settleJob(later.id);
    expect(testPayments().charges).toHaveLength(charged);
    const [row] = await db.select().from(jobs).where(eq(jobs.id, later.id));
    expect((await paymentOf(row!)).charges).toEqual([
      expect.objectContaining({
        kind: "deposit",
        amountCents: laterDeposit.amount,
        refundedCents: 0,
      }),
    ]);
  });
});

// the Office refunding all or part of a paid Bill to the card it was paid
// with, from its page (ADR-0038, #534)
describe("refunding a paid Bill", () => {
  // Casey's Bill, charged on Monday to her saved card: its page and what's
  // left to refund of it
  const paidBill = async () => {
    const billed = await billedJob();
    testClock().set(NEXT_MONDAY);
    await makeDueBills();
    const [summary] = await billsOf(billed.office, billed.clientId);
    return { ...billed, bill: await billOf(billed.office, summary!.id) };
  };
  const refund = (
    office: Agent,
    bill: BillView,
    cents: number,
    leftCents = bill.refund!.leftCents,
  ) => office.post(`/api/bills/${bill.id}/refund`).send({ cents, leftCents });

  test("part, then the rest, each to the card it was paid with, and the Client is told each", async () => {
    const { office, clientId, bill } = await paidBill();
    const total = bill.totalCents;
    expect(bill.refunds).toEqual([]);
    expect(bill.refund).toMatchObject({ leftCents: total, why: null });
    expect(bill.refund!.card).not.toBeNull();

    const part = (await refund(office, bill, 2000).expect(200)).body;
    expect(part.status).toBe("made");
    expect(part.bill.refunds).toEqual([
      expect.objectContaining({ kind: "refund", cents: 2000, state: "made" }),
    ]);
    expect(part.bill.refund.leftCents).toBe(total - 2000);
    expect(part.bill.billRefundedCents).toBe(2000);
    expect(refundedAll(part.bill)).toBe(false);
    expect(testPayments().refunds.map((r) => r.amount)).toEqual([2000]);
    const told = testEmail().lastTo(BILLING_EMAIL);
    expect(told.subject).toBe("We've refunded $20.00 of bill EC-000001");
    expect(told.text).toContain("to your Test card ending 4242.");

    // the Client reads it on their Bill, with nothing to press
    const client = await signIn(casey.email);
    const theirs = (await client.get(`/api/bills/mine/${bill.id}`).expect(200))
      .body as BillView;
    expect(theirs.refunds).toHaveLength(1);
    expect(theirs.refund).toBeNull();
    await refund(client, part.bill, 100).expect(403);

    const rest = (await refund(office, part.bill, total - 2000).expect(200))
      .body;
    expect(rest.bill.billRefundedCents).toBe(total);
    expect(refundedAll(rest.bill)).toBe(true);
    // nothing more to give back
    expect(rest.bill.refund).toBeNull();
    expect(testPayments().refunds.map((r) => r.amount)).toEqual([
      2000,
      total - 2000,
    ]);
    const [listed] = await billsOf(office, clientId);
    expect(refundedAll(listed!)).toBe(true);
  });

  test("the whole of it at once says it's all back", async () => {
    const { office, bill } = await paidBill();
    await refund(office, bill, bill.totalCents).expect(200);
    const told = testEmail().lastTo(BILLING_EMAIL);
    expect(told.subject).toBe("We've refunded bill EC-000001");
    expect(told.text).toContain(
      `We've refunded bill EC-000001, ${formatMoney(bill.totalCents)}, to your Test card ending 4242.`,
    );
  });

  // the figures the Office's Job page and the Client's receipt show, the
  // server's, so no screen works them out (empire/money-maths)
  test("the Job's payment says what's back of its Bill outside its ledger, and what's left of each part", async () => {
    const { office, bill, jobId, depositCents } = await paidBill();
    const payment = async () => {
      const [row] = await db.select().from(jobs).where(eq(jobs.id, jobId));
      return paymentOf(row!);
    };
    const share = bill.totalCents;
    expect(await payment()).toMatchObject({
      charges: [{ kind: "deposit", refundedCents: 0, leftCents: depositCents }],
      chargesRefundedCents: 0,
      refundedCents: 0,
      outsideCents: 0,
      bills: [{ cents: share, refundedCents: 0, leftCents: share }],
    });

    await refund(office, bill, 2000).expect(200);
    // the Office's refund of the Bill is no part of the Job's ledger
    expect(await payment()).toMatchObject({
      refundedCents: 0,
      outsideCents: 2000,
      bills: [{ outsideCents: 2000, leftCents: share }],
    });
  });

  // what Bills took for the clean is their shares less every refund given
  // for it, one from a Bill no longer on its ledger too. The app doesn't
  // void a Bill that isn't due (voidBill refuses), so the state is made by hand: it
  // pins why billedCents isn't the Bills' leftCents added up (money-lint's
  // change review F10)
  test("a refund given for the clean still counts once its Bill is off the ledger", async () => {
    const { office, bill, jobId } = await paidBill();
    await refund(office, bill, 2000).expect(200);
    const [charge] = await db
      .select()
      .from(charges)
      .where(eq(charges.billId, bill.id));
    await db.insert(refunds).values({
      chargeId: charge!.id,
      amountCents: 1500,
      jobId,
      gatewayRef: `re_${randomUUID()}`,
      refundedAt: new Date(),
    });
    const payment = async () => {
      const [row] = await db.select().from(jobs).where(eq(jobs.id, jobId));
      return paymentOf(row!);
    };
    const on = await payment();
    expect(on.billedCents).toBe(bill.totalCents - 1500);
    expect(on.bills).toEqual([
      expect.objectContaining({ leftCents: bill.totalCents - 1500 }),
    ]);

    await db.update(bills).set({ status: "void" }).where(eq(bills.id, bill.id));
    const off = await payment();
    expect(off.bills).toEqual([]);
    expect(off.billedCents).toBe(-1500);
    expect(off.owedCents).toBe(on.owedCents + bill.totalCents);
  });

  // a correction to the clean on a later Bill is a share of less than none:
  // nothing of it came back outside, so it takes nothing off what the first
  // Bill gave back (money-lint's change review F14)
  test("a later Bill's correction to the clean leaves what's back outside at the first Bill's", async () => {
    const { office, bill, jobId, clientId } = await paidBill();
    await refund(office, bill, 2000).expect(200);
    const [first] = await db.select().from(bills).where(eq(bills.id, bill.id));
    const [later] = await db
      .insert(bills)
      .values({
        clientId,
        weekStart: "2099-01-05",
        madeAt: new Date(),
        payment: first!.payment,
        dueOn: "2099-01-05",
        totalCents: 1000,
        taxCents: 0,
      })
      .returning();
    await db.insert(billLines).values([
      {
        billId: later!.id,
        position: 0,
        jobId,
        key: "correction",
        amountCents: -500,
        taxCents: 0,
      },
      {
        billId: later!.id,
        position: 1,
        jobId: null,
        key: "fee",
        amountCents: 1500,
        taxCents: 0,
      },
    ]);
    const [row] = await db.select().from(jobs).where(eq(jobs.id, jobId));
    const payment = await paymentOf(row!);
    expect(payment.bills).toEqual([
      expect.objectContaining({ id: bill.id, outsideCents: 2000 }),
      expect.objectContaining({ id: later!.id, cents: -500, outsideCents: 0 }),
    ]);
    expect(payment.outsideCents).toBe(2000);
  });

  // the same on the app's own path: Jen gives back $20 of the Bill, then
  // marks the clean not done; next week's Bill takes it off beside another
  // clean of Casey's, and the clean is done again (critical review C8)
  test("what's back outside stays the first Bill's after the clean is undone and done again beside another", async () => {
    const { office, me, bill, jobId } = await paidBill();
    await refund(office, bill, 2000).expect(200);
    const [done] = await db.select().from(jobs).where(eq(jobs.id, jobId));
    const cleanerId = done!.completedBy!;
    // another clean that week, with no Deposit and add-ons, so the Bill is
    // owed
    const other = await acceptedJob({
      startsAt: "2026-01-14T14:00:00Z",
      byAccountId: me.id,
      depositPercent: 0,
      serviceKey: SEEDED.standard,
      addOns: [
        "Inside the oven",
        "Inside the fridge",
        "Inside the cabinets",
        "Interior windows",
      ],
    });
    const offered = await offerAssignment(other.id, cleanerId, me.id);
    await confirmAssignment(cleanerId, offered.assignments[0]!.id);
    await undoCompletion(jobId);
    testClock().set(new Date("2026-01-14T17:00:00Z"));
    await completeJob(cleanerId, other.id, {
      condition: "moderate",
      reports: [],
    });
    testClock().set(new Date("2026-01-19T15:00:00Z"));
    await makeDueBills();
    await completeJob(cleanerId, jobId, { condition: "moderate", reports: [] });

    const [row] = await db.select().from(jobs).where(eq(jobs.id, jobId));
    const payment = await paymentOf(row!);
    expect(payment.bills.map((b) => b.outsideCents)).toEqual([2000, 0]);
    expect(payment.bills[1]!.cents).toBeLessThan(0);
    expect(payment.outsideCents).toBe(2000);
  });

  test("more than is left, or after it changed, moves nothing and says why", async () => {
    const { office, bill } = await paidBill();
    const over = await refund(office, bill, bill.totalCents + 1).expect(400);
    expect(JSON.stringify(over.body)).toContain(
      `Enter an amount up to ${formatMoney(bill.totalCents)}.`,
    );
    const stale = await refund(office, bill, 100, bill.totalCents - 1).expect(
      409,
    );
    expect(stale.body.message).toBe(
      "Something changed just then. Please check it and try again.",
    );
    expect(testPayments().refunds).toEqual([]);
  });

  test("one not paid has nothing to refund", async () => {
    const { office, clientId } = await billedJob({ payment: "on_page" });
    testClock().set(NEXT_MONDAY);
    await makeDueBills();
    const [summary] = await billsOf(office, clientId);
    const due = await billOf(office, summary!.id);
    expect(due.refund).toBeNull();
    await office
      .post(`/api/bills/${due.id}/refund`)
      .send({ cents: 100, leftCents: 0 })
      .expect(409);
    expect(testPayments().refunds).toEqual([]);
  });

  test("turned down by the provider says why and what to do, and moves nothing", async () => {
    const { office, bill } = await paidBill();
    testPayments().failRefunds("charge_disputed");
    const refused = await refund(office, bill, 2000).expect(409);
    expect(refused.body.message).toMatch(/^Stripe turned this refund down: /);
    testPayments().failRefunds(null);

    const after = await billOf(office, bill.id);
    expect(after.refunds).toEqual([
      expect.objectContaining({ cents: 2000, state: "refused" }),
    ]);
    expect(after.billRefundedCents).toBe(0);
    // and it can be tried again
    expect(after.refund).toMatchObject({
      leftCents: bill.totalCents,
      why: null,
    });
    expect(
      testEmail()
        .to(BILLING_EMAIL)
        .filter((e) => e.subject.startsWith("We've refunded")),
    ).toEqual([]);
  });

  test("one whose reply was lost is going through, then finished by the Clock and told once", async () => {
    const { office, bill } = await paidBill();
    testPayments().loseNextReply();
    const going = (await refund(office, bill, 2000).expect(200)).body;
    expect(going.status).toBe("going");
    expect(going.bill.refund.why).toBe(
      "A refund on this bill is going through.",
    );
    expect(going.bill.refunds).toEqual([
      expect.objectContaining({ cents: 2000, state: "going" }),
    ]);
    // a second press waits on it
    await refund(office, going.bill, 100, bill.totalCents).expect(409);

    testClock().advance({ minutes: 16 });
    await settleOpenPayments();
    await settleOpenPayments();
    const done = await billOf(office, bill.id);
    expect(done.billRefundedCents).toBe(2000);
    expect(done.refund).toMatchObject({
      leftCents: bill.totalCents - 2000,
      why: null,
    });
    expect(testPayments().refunds.map((r) => r.amount)).toEqual([2000]);
    expect(
      testEmail()
        .to(BILLING_EMAIL)
        .filter((e) => e.subject === "We've refunded $20.00 of bill EC-000001"),
    ).toHaveLength(1);
  });

  test("one that fails after it's made is owed again, and that card is refunded no more", async () => {
    const { office, bill } = await paidBill();
    await refund(office, bill, 2000).expect(200);
    const [made] = testPayments().refunds;
    await webhook(testPayments().failRefund(made!.refundId)).expect(200);

    const after = await billOf(office, bill.id);
    expect(after.billRefundedCents).toBe(0);
    expect(after.refunds).toEqual([
      expect.objectContaining({ cents: 2000, state: "failed", owed: true }),
    ]);
    expect(after.refund!.why).toBe("A refund to this card failed.");
    expect(after.refundOwedCents).toBe(2000);
    await refund(office, after, 100).expect(409);
  });

  test("one made in the provider's dashboard tells the Client once", async () => {
    const { office, bill } = await paidBill();
    const paying = testPayments().charges.at(-1)!;
    testPayments().refundAtProvider(paying.chargeId, 1500);
    await webhook({
      kind: "charge_refunded",
      chargeId: paying.chargeId,
    }).expect(200);
    await webhook({
      kind: "charge_refunded",
      chargeId: paying.chargeId,
    }).expect(200);

    expect(
      testEmail()
        .to(BILLING_EMAIL)
        .filter((e) => e.subject === "We've refunded $15.00 of bill EC-000001"),
    ).toHaveLength(1);
    expect((await billOf(office, bill.id)).billRefundedCents).toBe(1500);
  });
});

describe("switching weekly billing off", () => {
  const switchOff = async (office: Agent, clientId: string) =>
    (await setBilling(office, clientId, { weekly: false }).expect(200))
      .body as ClientBillingSaved;

  test("charges what isn't billed yet per Job, and tells the Client and the Office what it charged", async () => {
    const { office, clientId, jobId, priceCents, depositCents } =
      await billedJob();
    expect(testPayments().charges).toHaveLength(1);

    const { settled } = await switchOff(office, clientId);
    const owed = priceCents - depositCents;
    expect(testPayments().charges.at(-1)!.amount).toBe(owed);
    expect(settled).toEqual([
      {
        jobId,
        label: expect.stringMatching(/^Deep Clean at .*, Wednesday, January 7/),
        chargedCents: owed,
        refundedCents: 0,
        unpaidCents: null,
      },
    ]);
    const notice = testEmail().lastTo(BILLING_EMAIL);
    expect(notice.subject).toBe("You're now charged per clean");
    expect(notice.text).toContain(
      `${settled[0]!.label}: charged ${formatMoney(owed)}`,
    );
    expect(notice.text).toContain("Bills already sent still need paying");

    testClock().set(NEXT_MONDAY);
    await makeDueBills();
    expect(await billsOf(office, clientId)).toEqual([]);
  });

  // #241, finding 10: what a Bill took for a Job is given back from the
  // Bill's Charge, never from the Job's Deposit
  describe("then correcting a Job a paid Bill charged", () => {
    const deposit = () => testPayments().charges[0]!;
    const billCharge = () =>
      testPayments().charges.find((c) => c.description.endsWith("EC-000001"))!;

    test("taking an Adjustment off refunds it from the Bill's Charge", async () => {
      const { office, me, clientId, jobId } = await billedJob({}, [
        { kind: "extra_time", hours: 1, reason: "Very dusty" },
      ]);
      const [extra] = await db
        .select()
        .from(adjustments)
        .where(eq(adjustments.jobId, jobId));
      await proposeAdjustment(jobId, extra!.id, {}, me.id);
      await answerAdjustment(clientId, jobId, extra!.id, true);
      testClock().set(NEXT_MONDAY);
      await makeDueBills();
      await switchOff(office, clientId);

      await removeAdjustment(jobId, extra!.id);

      expect(testPayments().refunds).toEqual([
        expect.objectContaining({
          chargeId: billCharge().chargeId,
          amount: extra!.totalCents,
        }),
      ]);
      const [row] = await db.select().from(jobs).where(eq(jobs.id, jobId));
      const payment = await paymentOf(row!);
      expect(payment.owedCents).toBe(0);
      // the Bill it went on says what it gave back, all of it the Job's
      // ledger's: nothing a later correction gives back again (#534's
      // critical review C14)
      expect(payment.bills).toEqual([
        expect.objectContaining({
          number: "EC-000001",
          refundedCents: extra!.totalCents,
          billRefundedCents: extra!.totalCents,
          outsideCents: 0,
        }),
      ]);
      // settling again gives nothing more back
      await settleJob(jobId);
      expect(testPayments().refunds).toHaveLength(1);
    });

    test("undoing its completion refunds the Bill, and keeps the Deposit", async () => {
      const { office, clientId, jobId, priceCents, depositCents } =
        await billedJob();
      testClock().set(NEXT_MONDAY);
      await makeDueBills();
      await switchOff(office, clientId);

      await undoCompletion(jobId);

      expect(testPayments().refunds).toEqual([
        expect.objectContaining({
          chargeId: billCharge().chargeId,
          amount: priceCents - depositCents,
        }),
      ]);
      expect(
        testPayments().refunds.some((r) => r.chargeId === deposit().chargeId),
      ).toBe(false);
    });

    test("undoing a plan Job's completion refunds the Bill", async () => {
      const office = await signInAsOffice();
      const me = (await office.get("/api/me").expect(200))
        .body as SignedInAccount;
      const { clientId, billId } = await billedWeek({
        byAccountId: me.id,
        plan: true,
      });
      const view = await billOf(office, billId!);
      const planLines = view.lines.filter((l) =>
        l.label.startsWith("Standard Clean"),
      );
      const planJobId = planLines[0]!.jobId!;
      await switchOff(office, clientId);

      await undoCompletion(planJobId);

      expect(testPayments().refunds).toEqual([
        expect.objectContaining({
          chargeId: billCharge().chargeId,
          amount: planLines.reduce((sum, l) => sum + l.amountCents, 0),
        }),
      ]);
      const [row] = await db.select().from(jobs).where(eq(jobs.id, planJobId));
      expect((await paymentOf(row!)).owedCents).toBe(0);
    });
  });

  test("refunds what a Job no longer owes", async () => {
    const oven = (await currentPriceList()).addOns.find(
      (a) => a.name === "Inside the oven",
    )!;
    const { office, clientId } = await billedJob(
      {},
      [{ kind: "add_on_not_done", addOnKey: oven.key, reason: "In use" }],
      { depositPercent: 100, addOns: [oven.name] },
    );
    // its Deposit covered more than it now owes, but that's for the Bill
    expect(testPayments().refunds).toEqual([]);

    const { settled } = await switchOff(office, clientId);
    const [refund] = testPayments().refunds;
    expect(refund!.amount).toBeGreaterThan(0);
    expect(settled).toMatchObject([
      { chargedCents: 0, refundedCents: refund!.amount, unpaidCents: null },
    ]);
    expect(testEmail().lastTo(BILLING_EMAIL).text).toContain(
      `refunded ${formatMoney(refund!.amount)}`,
    );
  });

  // a plan's clean, billed weekly, done and not yet billed, as Casey is
  // switched to being charged per clean and `fail` makes its Charge fail
  const switchedOffUnpaid = async (fail: () => void) => {
    const office = await signInAsOffice();
    const me = (await office.get("/api/me").expect(200))
      .body as SignedInAccount;
    const { id: coryId } = await staffMember("Cory Cleaner");
    const first = await acceptedJob({
      startsAt: WEDNESDAY_9AM,
      byAccountId: me.id,
    });
    const offered = await offerAssignment(first.id, coryId, me.id);
    await confirmAssignment(coryId, offered.assignments[0]!.id);
    testClock().set(WEDNESDAY_NOON);
    await completeJob(coryId, first.id, {
      condition: "moderate",
      reports: [],
    });
    // a weekly plan from Friday the 9th, its first clean billed weekly
    const { planId, firstJob } = await startedServicePlan({
      propertyId: first.propertyId,
      byAccountId: me.id,
      startsAt: "2026-01-09T14:00:00Z",
    });
    const client = (await findClientByEmail(casey.email))!;
    await addPremises(client.id);
    await setBilling(office, client.id).expect(200);
    const placed = await offerAssignment(firstJob.id, coryId, me.id);
    await confirmAssignment(coryId, placed.assignments[0]!.id);
    testClock().set(new Date("2026-01-09T17:00:00Z"));
    await completeJob(coryId, firstJob.id, {
      condition: "moderate",
      reports: [],
    });

    fail();
    const { settled } = await switchOff(office, client.id);
    return { settled, firstJob, planId };
  };

  test("a Charge that fails leaves the Job Unpaid and the plan On Hold, and says so", async () => {
    const { settled, firstJob, planId } = await switchedOffUnpaid(() =>
      testPayments().failCharges(),
    );
    // the first Job was paid in full when it was done, so only the plan's
    // is settled
    expect(settled).toEqual([
      expect.objectContaining({
        jobId: firstJob.id,
        chargedCents: 0,
        unpaidCents: expect.any(Number),
      }),
    ]);
    const [job] = await db.select().from(jobs).where(eq(jobs.id, firstJob.id));
    expect(job!.unpaidSince).not.toBeNull();
    const [plan] = await db
      .select()
      .from(servicePlans)
      .where(eq(servicePlans.id, planId));
    expect(plan!.status).toBe("on_hold");

    const notice = testEmail().lastTo(BILLING_EMAIL);
    expect(notice.subject).toBe("We couldn't take payment for your cleans");
    expect(notice.text).toContain(
      `couldn't take ${formatMoney(settled[0]!.unpaidCents!)}`,
    );
    expect(notice.text).toContain("update your card");
    expect(notice.text).toContain(
      "Until it's paid, we won't book more cleans on your plan.",
    );
    expect(notice.html).toContain("/portal/payment-method");
  });

  // the card page leaves out a payment their bank wants them to approve,
  // so its button opens the clean, to approve it there (#534 review F17)
  test("a Charge their bank wants them to approve emails a button to approve it on its clean", async () => {
    const { firstJob } = await switchedOffUnpaid(() =>
      testPayments().savedCardsAsk(),
    );

    const notice = testEmail().lastTo(BILLING_EMAIL);
    expect(notice.text).toContain(
      "Your bank wants you to approve it first. Please approve it on its page.",
    );
    expect(notice.html).toContain(`/portal/jobs/${firstJob.id}`);
    expect(notice.html).toContain("Approve payment");
    expect(notice.html).not.toContain("/portal/payment-method");
  });

  test("with nothing owed, sends nothing about money", async () => {
    const { office, clientId } = await billedJob({ payment: "on_page" });
    testClock().set(NEXT_MONDAY);
    await makeDueBills();
    const sent = testEmail().to(BILLING_EMAIL).length;
    const charged = testPayments().charges.length;

    // the Job is on Monday's Bill, which stays due
    const { settled } = await switchOff(office, clientId);
    expect(settled).toEqual([]);
    expect(testPayments().charges).toHaveLength(charged);
    expect(testEmail().to(BILLING_EMAIL)).toHaveLength(sent);
  });

  test("voiding a Bill afterwards charges its Jobs per Job, and says what it charged", async () => {
    const { office, clientId, priceCents, depositCents } = await billedJob({
      payment: "on_page",
    });
    testClock().set(NEXT_MONDAY);
    await makeDueBills();
    const [{ id }] = (await billsOf(office, clientId)) as [BillSummary];
    await switchOff(office, clientId);

    await office
      .post(`/api/bills/${id}/void`)
      .send({ reason: "Sent to the wrong address" })
      .expect(200);
    const owed = priceCents - depositCents;
    expect(testPayments().charges.at(-1)!.amount).toBe(owed);
    const notice = testEmail().lastTo(BILLING_EMAIL);
    expect(notice.subject).toBe("Bill EC-000001 is cancelled");
    expect(notice.text).toContain(
      "Here's what we've done about each clean on it instead",
    );
    expect(notice.text).toContain(`charged ${formatMoney(owed)}`);
  });
});

// a Bill's page names each clean's time short, and its home on its row only
// when its cleans were at more than one home, as billView says (for the
// Office, or a Client with more than one; #534's UX review U8, F16); a row
// about the clean above says only what it is; its email in full
describe("a Bill's lines", () => {
  const line = {
    key: "price",
    corrected: false,
    fee: null,
    change: null,
    clean: {
      service: { name: "Deep Clean", nameEs: "Limpieza profunda" },
      address: "41-12 Austin St, 4B, Forest Hills, 11375",
      startsAt: new Date(WEDNESDAY_9AM),
    },
    creditFrom: null,
    amountCents: 26947,
  };

  test("a line about the clean the row above names says only what it is, and in full in an email", () => {
    const deposit = { ...line, key: "deposit", amountCents: -5000 };
    expect(lineLabel("en", deposit, { home: false, named: true })).toBe(
      "Deposit paid",
    );
    expect(lineLabel("es", deposit, { home: false, named: true })).toBe(
      "Depósito pagado",
    );
    expect(lineLabel("en", deposit, { home: false })).toBe(
      "Deposit paid: Deep Clean, Wed, Jan 7, 9:00\u00a0AM",
    );
    expect(lineLabel("en", deposit)).toMatch(
      /^Deposit paid: Deep Clean at 41-12 Austin St, 4B, Forest Hills, 11375, Wednesday/,
    );
  });

  test("name a clean's home on its page only when asked, and in full in an email", () => {
    expect(lineLabel("en", line, { home: false })).toBe(
      "Deep Clean, Wed, Jan 7, 9:00\u00a0AM",
    );
    expect(lineLabel("en", line, { home: true })).toBe(
      "Deep Clean at 41-12 Austin St, 4B, Forest Hills, 11375, Wed, Jan 7, 9:00\u00a0AM",
    );
    expect(lineLabel("en", line)).toBe(
      "Deep Clean at 41-12 Austin St, 4B, Forest Hills, 11375, Wednesday, January 7 at 9:00\u00a0AM",
    );
  });

  test("a Client with one property reads no where, and with two, and the Office, read it once", async () => {
    const { office, clientId } = await billedJob();
    testClock().set(NEXT_MONDAY);
    await makeDueBills();
    const [bill] = await billsOf(office, clientId);
    const client = await signIn(casey.email);
    const mine = async () =>
      (await client.get(`/api/bills/mine/${bill!.id}`).expect(200))
        .body as BillView;
    // a home and premises: the Bill's cleans, all at the home, name it once
    const both = await mine();
    expect(both.home).toBe("41-12 Austin St, 4B, Forest Hills, 11375");
    expect(both.lines.map((l) => l.label).sort()).toEqual([
      "Deep Clean, Wed, Jan 7, 9:00\u00a0AM",
      "Deposit paid",
    ]);
    // one property, as a business with only its premises has: the
    // fixture's clean is at a home, so its premises go
    await db.delete(properties).where(eq(properties.kind, "commercial"));

    const theirs = await mine();
    expect(theirs.home).toBeNull();
    expect(theirs.lines.map((l) => l.label).sort()).toEqual([
      "Deep Clean, Wed, Jan 7, 9:00\u00a0AM",
      "Deposit paid",
    ]);
    const ours = await billOf(office, bill!.id);
    expect(ours.home).toBe("41-12 Austin St, 4B, Forest Hills, 11375");
  });
});

// Critical review C5 (bill-pay-once, diff): a payment the Client made on a
// Bill's page before its due date, still going through when the date
// passes (its reply lost, and the provider not reached since: an outage, or
// a key it refuses, which now waits, N8), was told them as "going through,
// nothing to do". The Clock's late sweep doesn't know of it: it makes the
// Bill late, pauses their plan, and emails them, and the Office, that it's
// unpaid, while its page says Payment pending and offers no Pay.
describe("a Bill paid on its page before its due date, still going through after it (critical review C5)", () => {
  test("isn't made late, nor its plan paused, nor its Client chased", async () => {
    const office = await signInAsOffice();
    const me = (await office.get("/api/me").expect(200))
      .body as SignedInAccount;
    const { billId, planId } = await billedWeek({
      byAccountId: me.id,
      payment: "on_page",
      billingEmail: BILLING_EMAIL,
      plan: true,
    });
    const { dueOn } = await billOf(office, billId!);
    const planStatus = async () =>
      (
        await db
          .select({ status: servicePlans.status })
          .from(servicePlans)
          .where(eq(servicePlans.id, planId!))
      )[0]!.status;

    // the afternoon it's due, the Client pays it on its page; the reply is
    // lost, and the provider isn't reached again for a while
    testClock().set(new Date(`${dueOn}T20:00:00Z`));
    const client = await signIn(casey.email);
    testPayments().loseNextReply();
    await client
      .post(`/api/bills/mine/${billId}/payment`)
      .send({ token: testPayments().paymentToken() })
      .expect(200);
    testPayments().goDown();
    const emails = testEmail().sent.length;

    // the next morning, the Clock's sweeps run
    const [y, m, d] = dueOn.split("-").map(Number);
    const next = new Date(Date.UTC(y!, m! - 1, d! + 1, 15));
    testClock().set(next);
    await settleOpenPayments();
    await chaseBills();

    const view = await billOf(office, billId!);
    // its page says it's pending, nothing to do
    expect(view.unpaid).toMatchObject({ kind: "waiting" });
    // so it isn't made late, its plan isn't paused, and nobody is chased
    const [row] = await db.select().from(bills).where(eq(bills.id, billId!));
    expect.soft(row!.unpaidReason).toBeNull();
    expect.soft(await planStatus()).toBe("active");
    expect
      .soft(
        testEmail()
          .sent.slice(emails)
          .map((e) => e.subject),
      )
      .toEqual([]);
  });
});

// A weekly Client's Your card and Payments (#499, #508): its Try this card
// again, the Bill's own payment with their saved card (POST
// /api/bills/mine/:id/payment, no token), and what's taken next (GET
// /api/payments/mine/next)
describe("a weekly Client's retry and next Bill", () => {
  // Casey's Bill, charged automatically on Monday the 12th and declined
  const declinedBill = async () => {
    const billed = await billedJob();
    testPayments().failCharges();
    testClock().set(NEXT_MONDAY);
    await makeDueBills();
    const [summary] = await billsOf(billed.office, billed.clientId);
    expect(summary).toMatchObject({
      status: "due",
      payment: "automatic",
      unpaid: { kind: "declined" },
    });
    testPayments().failCharges(null);
    return { ...billed, id: summary!.id, totalCents: summary!.totalCents };
  };

  test("trying their saved card again takes a declined weekly Bill", async () => {
    const { office, id, totalCents } = await declinedBill();
    const client = await signIn(casey.email);
    const before = testPayments().charges.length;

    const res = await client
      .post(`/api/bills/mine/${id}/payment`)
      .send({})
      .expect(200);

    expect(testPayments().charges.length).toBe(before + 1);
    expect(testPayments().charges.at(-1)!.amount).toBe(totalCents);
    expect(res.body).toMatchObject({
      status: "done",
      bill: { status: "paid" },
    });
    // charged to their saved card, not paid "on this page", wherever they
    // pressed (#508's UX review U16)
    expect(await billOf(office, id)).toMatchObject({
      status: "paid",
      paidVia: "charge",
    });
  });

  // critical review C17: a card typed on the Bill's page that their bank
  // approved after the page closed, then recorded by Your card's saved-card
  // press, was paid "on this page", not "charged to your card": paidVia
  // says where the money came from, not which button found it
  test("a typed card approved meanwhile reads paid on this page, whichever press records it", async () => {
    const { office, id, totalCents } = await declinedBill();
    const client = await signIn(casey.email);
    testPayments().requireApproval("pending");
    await client
      .post(`/api/bills/mine/${id}/payment`)
      .send({ token: testPayments().paymentToken() })
      .expect(200);
    // approved in their bank's app, but the page was closed
    testPayments().requireApproval("approved");

    // Your card's Try this card again
    await client.post(`/api/bills/mine/${id}/payment`).send({}).expect(200);

    // taken once, by the typed card their bank approved
    expect(
      testPayments().charges.filter((c) => c.amount === totalCents),
    ).toHaveLength(1);
    expect(await billOf(office, id)).toMatchObject({
      status: "paid",
      paidVia: "page",
    });
  });

  // the card was tried, but the provider left the charge processing: it
  // may yet be taken or declined, so it's neither said to be paid nor not
  // tried (critical diff review C7, #508's review F26)
  test("a try the provider leaves processing isn't said to be paid", async () => {
    const { office, id } = await declinedBill();
    const client = await signIn(casey.email);
    testPayments().failCharges("processing");

    const res = await client
      .post(`/api/bills/mine/${id}/payment`)
      .send({})
      .expect(200);

    expect(res.body).toMatchObject({ status: "done", bill: { status: "due" } });
    expect(await billOf(office, id)).toMatchObject({ status: "due" });

    // once it goes through, it's paid, by the charge it was, not "on this
    // page" (U16)
    testPayments().clearCharges();
    testClock().advance({ minutes: 15 });
    await settleOpenPayments();
    expect(await billOf(office, id)).toMatchObject({
      status: "paid",
      paidVia: "charge",
    });
  });

  // a saved card declined again says so in a card's words, as Your card
  // and a clean's page say it (#508's review F27)
  test("a saved card declined again says what to do with the card", async () => {
    const { id } = await declinedBill();
    const client = await signIn(casey.email);
    testPayments().failCharges("insufficient_funds");

    const res = await client
      .post(`/api/bills/mine/${id}/payment`)
      .send({})
      .expect(409);

    expect(res.body.message).toBe(
      "The payment still didn't go through (there wasn't enough money in the account). Please update your card, or use another one.",
    );
  });

  // saving a card tries it too, and says what it took
  test("saving a card takes a declined weekly Bill, and says so", async () => {
    const { id, totalCents } = await declinedBill();
    const client = await signIn(casey.email);

    const form = (
      await client.post("/api/payment-methods/mine/card-form").expect(200)
    ).body as { secret: string };

    const res = await client
      .put("/api/payment-methods/mine")
      .send({ token: form.secret })
      .expect(200);

    expect(res.body).toMatchObject({
      took: [{ kind: "bill", id, cents: totalCents }],
      goingThrough: [],
    });
  });

  // a clean done Wednesday is owed till Monday's Bill, with no booked Job,
  // no Bill and nothing Unpaid: what's taken next is that Bill, for what
  // makeBill will put on it
  test("a weekly Client's done clean is the next Bill's, before it's made", async () => {
    const { clientId, jobId, priceCents, depositCents } = await billedJob();
    const client = await signIn(casey.email);

    const theirs = await db
      .select({ status: jobs.status })
      .from(jobs)
      .innerJoin(properties, eq(properties.id, jobs.propertyId))
      .where(eq(properties.clientId, clientId));
    expect(theirs.filter((j) => j.status === "booked")).toEqual([]);
    expect((await client.get("/api/bills/mine").expect(200)).body).toEqual([]);
    const [past] = (await client.get("/api/jobs/mine/past").expect(200))
      .body as { id: string; unpaid: unknown; owedCents: number }[];
    expect(past).toMatchObject({ id: jobId, unpaid: null, owedCents: 0 });

    expect(
      (await client.get("/api/payments/mine/next").expect(200)).body,
    ).toEqual({
      kind: "bill",
      billOn: "2026-01-12",
      cents: priceCents - depositCents,
      payment: "automatic",
    });

    // and Monday's run charges exactly that
    testClock().set(NEXT_MONDAY);
    await makeDueBills();
    expect(testPayments().charges.at(-1)!.amount).toBe(
      priceCents - depositCents,
    );
  });

  // a booked clean whose week's Bill run has gone goes on the next Monday's
  // Bill: what's taken next never names a Monday gone
  test("a clean marked done after its week's Bill run is on the next Monday's", async () => {
    const office = await signInAsOffice();
    const me = (await office.get("/api/me").expect(200))
      .body as SignedInAccount;
    const cleaner = await staffMember("Cory Cleaner");
    const job = await acceptedJob({
      startsAt: WEDNESDAY_9AM,
      byAccountId: me.id,
    });
    const found = (await findClientByEmail(casey.email))!;
    await addPremises(found.id);
    await setBilling(office, found.id).expect(200);
    const offered = await offerAssignment(job.id, cleaner.id, me.id);
    await confirmAssignment(cleaner.id, offered.assignments[0]!.id);

    // Monday the 12th: still booked, so no Bill
    testClock().set(NEXT_MONDAY);
    await makeDueBills();
    expect(await billsOf(office, found.id)).toEqual([]);

    // Tuesday the 13th, still booked: the next Bill is the 19th's
    testClock().set(new Date("2026-01-13T15:00:00Z"));
    const client = await signIn(casey.email);
    expect(
      (await client.get("/api/payments/mine/next").expect(200)).body,
    ).toMatchObject({ kind: "billedClean", billOn: "2026-01-19" });

    // marked done Wednesday the 14th, it's on the 19th's Bill
    testClock().set(new Date("2026-01-14T17:00:00Z"));
    await completeJob(cleaner.id, job.id, {
      condition: "moderate",
      reports: [],
    });
    testClock().set(new Date("2026-01-19T15:00:00Z"));
    await makeDueBills();
    const [bill] = await billsOf(office, found.id);
    expect(bill).toMatchObject({ weekStart: "2026-01-12" });
    expect((await billOf(office, bill!.id)).lines[0]!.jobId).toBe(job.id);
  });
});

// a Bill refunded, then what's around it: a clean put right after, a press
// whose record was lost, one sent twice, a second payment given back, and
// Bills with nothing to refund (#534's critical review C1, C2, C6, C8, and
// its change review F12, F19, F22)
describe("a refunded Bill and what's around it", () => {
  const paidBill = async () => {
    const billed = await billedJob();
    testClock().set(NEXT_MONDAY);
    await makeDueBills();
    const [summary] = await billsOf(billed.office, billed.clientId);
    return { ...billed, bill: await billOf(billed.office, summary!.id) };
  };
  const refund = (office: Agent, bill: BillView, cents: number) =>
    office
      .post(`/api/bills/${bill.id}/refund`)
      .send({ cents, leftCents: bill.refund!.leftCents })
      .expect(200);
  test("what Jen gives back of a Bill is what its clean's corrections would give back again (C3, C14)", async () => {
    const { office, jobId, bill } = await paidBill();
    await refund(office, bill, 2000);
    const [row] = await db.select().from(jobs).where(eq(jobs.id, jobId));
    expect((await paymentOf(row!)).bills).toEqual([
      expect.objectContaining({
        refundedCents: 0,
        billRefundedCents: 2000,
        outsideCents: 2000,
      }),
    ]);
  });

  // what Mark not done says it refunds is what it refunds (critical review
  // C15, UX review U16, change review F31)
  test.each([
    // the whole Bill: only the Deposit is left to give; $20: what's left of
    // the Bill's Charge, then $20 of the Deposit (change review F32)
    [
      "the whole Bill",
      (total: number) => total,
      { backCents: 8982, depositCents: 8982 },
    ],
    [
      "less of it than the Deposit",
      () => 2000,
      { backCents: 26947, depositCents: 2000 },
    ],
  ])(
    "billed per clean, after Jen refunds %s, the undo's refund is told as it's given",
    async (_, cents, told) => {
      const { office, clientId, jobId, bill } = await paidBill();
      await refund(office, bill, cents(bill.totalCents));
      await setBilling(office, clientId, { weekly: false }).expect(200);
      const [row] = await db.select().from(jobs).where(eq(jobs.id, jobId));
      const payment = await paymentOf(row!);
      const [deposit] = await db
        .select()
        .from(charges)
        .where(and(eq(charges.jobId, jobId), eq(charges.kind, "deposit")));
      const before = (await db.select().from(refunds)).map((r) => r.id);
      await undoCompletion(jobId);
      const made = (await db.select().from(refunds)).filter(
        (r) => !before.includes(r.id),
      );
      expect(payment.undo).toEqual(told);
      expect(payment.undo).toEqual({
        backCents: made.reduce((sum, r) => sum + r.amountCents, 0),
        depositCents: made
          .filter((r) => r.chargeId === deposit!.id)
          .reduce((sum, r) => sum + r.amountCents, 0),
      });
    },
  );

  // what Bills took is given back from their Charges, never from the
  // Deposit (#241), even when the Bill's Charge turns the refund down: its
  // part stays owed for the next settling (critical review C20)
  test("billed per clean, when the Bill's Charge turns a refund down, Mark not done keeps the Deposit", async () => {
    const { office, clientId, jobId, bill } = await paidBill();
    await setBilling(office, clientId, { weekly: false }).expect(200);
    const [row] = await db.select().from(jobs).where(eq(jobs.id, jobId));
    expect((await paymentOf(row!)).undo).toEqual({
      backCents: bill.totalCents,
      depositCents: 0,
    });
    const [deposit] = await db
      .select()
      .from(charges)
      .where(and(eq(charges.jobId, jobId), eq(charges.kind, "deposit")));
    // Casey disputed the Bill's Charge: Stripe turns its refund down
    const gateway = testPayments();
    const refundOf = gateway.refund.bind(gateway);
    const spy = vi
      .spyOn(gateway, "refund")
      .mockImplementation(async (input) =>
        input.chargeId === deposit!.gatewayRef
          ? refundOf(input)
          : { ok: false, reason: "charge_disputed" },
      );
    try {
      await undoCompletion(jobId);
    } finally {
      spy.mockRestore();
    }
    expect(gateway.refunds).toEqual([]);
  });

  // the clean undone, a week's Bill made, then done again and billed
  const undoneAndRedone = async (jobId: string) => {
    const [done] = await db.select().from(jobs).where(eq(jobs.id, jobId));
    await undoCompletion(jobId);
    testClock().advance({ days: 7 });
    await makeDueBills();
    await completeJob(done!.completedBy!, jobId, {
      condition: "moderate",
      reports: [],
    });
    testClock().advance({ days: 7 });
    await makeDueBills();
  };

  test("a clean undone and done again after its whole Bill was refunded charges nothing more (C6)", async () => {
    const { office, jobId, bill } = await paidBill();
    await refund(office, bill, bill.totalCents);
    await undoneAndRedone(jobId);
    // the undo's credit and the redo's charge cancel out
    expect(testPayments().charges.map((c) => c.amount)).toEqual([
      testPayments().charges[0]!.amount,
      bill.totalCents,
    ]);
  });

  test("a clean undone and done again after a $20 refund keeps the $20 given back (C6)", async () => {
    const { office, clientId, jobId, bill } = await paidBill();
    await refund(office, bill, 2000);
    await undoneAndRedone(jobId);
    const back = testPayments().refunds.reduce((sum, r) => sum + r.amount, 0);
    const paid = testPayments()
      .charges.slice(1)
      .reduce((sum, c) => sum + c.amount, 0);
    const owing = (await billsOf(office, clientId))
      .filter((b) => b.status === "due")
      .reduce((sum, b) => sum + b.totalCents, 0);
    expect({ net: paid - back, owing }).toEqual({
      net: bill.totalCents - 2000,
      owing: 0,
    });
  });

  test("a refund Stripe made whose record was lost reads as a refund going through, not a payment (C8)", async () => {
    const { office, bill } = await paidBill();
    const paying = await db
      .select()
      .from(charges)
      .where(eq(charges.billId, bill.id));
    // Stripe made it, but the transaction never committed: its attempt is
    // made, with no Refund recorded, till the Clock records it
    await db
      .transaction(async (tx) => {
        await refundFrom(tx, paying, 5000, { kind: "bill", for: bill.id });
        throw new Error("the commit never happened");
      })
      .catch(() => undefined);
    expect(testPayments().refunds.map((r) => r.amount)).toEqual([5000]);

    const page = await billOf(office, bill.id);
    expect(page.refund).toMatchObject({
      held: "refunding",
      why: "A refund on this bill is going through.",
    });
    expect(page.refunds).toEqual([
      expect.objectContaining({ kind: "refund", cents: 5000, state: "going" }),
    ]);
  });

  test("a press that never reached Stripe is asked again by the Clock, and told once (C1)", async () => {
    const { office, bill } = await paidBill();
    testPayments().goDown();
    const going = (await refund(office, bill, 2000)).body;
    expect(going.status).toBe("going");
    testPayments().goDown(false);
    expect(testPayments().refunds).toEqual([]);
    testClock().advance({ minutes: 20 });
    await settleOpenPayments();
    await settleOpenPayments();
    expect(testPayments().refunds.map((r) => r.amount)).toEqual([2000]);
    expect(
      testEmail()
        .to(BILLING_EMAIL)
        .filter((e) => e.subject.startsWith("We've refunded")),
    ).toHaveLength(1);
  });

  test("the same press sent twice gives back once (C2)", async () => {
    const { office, bill } = await paidBill();
    const body = { cents: 5000, leftCents: bill.refund!.leftCents };
    await office.post(`/api/bills/${bill.id}/refund`).send(body).expect(200);
    await office.post(`/api/bills/${bill.id}/refund`).send(body).expect(409);
    expect(testPayments().refunds.map((r) => r.amount)).toEqual([5000]);
  });

  // a second payment taken on a paid Bill is given back as paid twice
  // (settleBill): set up here as settleBill leaves it
  const paidTwice = async (
    billId: string,
    cents: number,
    { inDashboard = true } = {},
  ) => {
    const chargeId = `ch_twice_${randomUUID()}`;
    testPayments().charges.push({
      payerId: "payer",
      paymentMethodId: null,
      amount: cents,
      description: "a second payment",
      chargeId,
    });
    const [second] = await db
      .insert(charges)
      .values({
        billId,
        kind: "bill",
        amountCents: cents,
        gatewayRef: chargeId,
        chargedAt: testClock().now(),
      })
      .returning();
    // Stripe turns the give-back down, so the Office gives it back in
    // Stripe's dashboard (F19)
    testPayments().failRefunds("balance_insufficient");
    await refundFrom(db, [second!], cents, {
      kind: "paid_twice",
      for: second!.id,
    });
    testPayments().failRefunds(null);
    if (inDashboard) testPayments().refundAtProvider(chargeId, cents);
    return chargeId;
  };

  test("a second payment given back is neither refunded by the Bill's refund nor told as one (F12, F19)", async () => {
    const { office, bill } = await paidBill();
    const second = await paidTwice(bill.id, bill.totalCents);
    // the provider tells us of it: not the Bill's refund
    await webhook({ kind: "charge_refunded", chargeId: second }).expect(200);

    const after = await billOf(office, bill.id);
    expect(after.billRefundedCents).toBe(0);
    // given back in the dashboard: nothing's owed, and no row asks for it,
    // though our own give-back was turned down first (F24, F28)
    expect(after.refundOwedCents).toBe(0);
    expect(after.refunds).toEqual([]);
    expect(after.refund).toMatchObject({
      leftCents: bill.totalCents,
      why: null,
    });
    // Jen's refund takes from the first payment only
    await refund(office, after, bill.totalCents);
    const first = testPayments().charges.at(-2)!.chargeId;
    expect(testPayments().refunds.map((r) => [r.chargeId, r.amount])).toEqual([
      [first, bill.totalCents],
    ]);
    expect(refundedAll(await billOf(office, bill.id))).toBe(true);
    expect(
      testEmail()
        .to(BILLING_EMAIL)
        .map((e) => e.subject)
        .filter((s) => s.startsWith("We've refunded")),
    ).toEqual(["We've refunded bill EC-000001"]);
  });

  test("a second payment whose giving back was turned down is owed back, on the badge and the alert alike (F24)", async () => {
    const { office, bill } = await paidBill();
    await paidTwice(bill.id, 4000, { inDashboard: false });
    const after = await billOf(office, bill.id);
    expect(after.refundOwedCents).toBe(4000);
    // and on its row (F28)
    expect(after.refunds).toEqual([
      expect.objectContaining({ kind: "paidAgain", owed: true }),
    ]);
  });

  test("one made in Stripe's dashboard that fails isn't owed back: a discount undone (F24, ADR-0023)", async () => {
    const { office, bill } = await paidBill();
    const paying = testPayments().charges.at(-1)!;
    const refundId = testPayments().refundAtProvider(paying.chargeId, 1500);
    await webhook({
      kind: "charge_refunded",
      chargeId: paying.chargeId,
    }).expect(200);
    await webhook(testPayments().failRefund(refundId)).expect(200);
    const after = await billOf(office, bill.id);
    expect(after.refunds).toEqual([
      expect.objectContaining({ cents: 1500, state: "failed", owed: false }),
    ]);
    expect(after.refundOwedCents).toBe(0);
  });

  test("one with a second payment going through offers no refund till it's done (O9, F22)", async () => {
    const { office, bill } = await paidBill();
    // a second payment on it whose reply hasn't come back
    await db.insert(chargeAttempts).values({
      kind: "bill",
      forId: bill.id,
      request: { call: "bill" },
      amountCents: bill.totalCents,
      askedAt: testClock().now(),
      sentAt: testClock().now(),
    });
    const page = await billOf(office, bill.id);
    expect(page.refund).toMatchObject({
      held: "paying",
      why: "A payment on this bill is going through.",
    });
    await office
      .post(`/api/bills/${bill.id}/refund`)
      .send({ cents: 1000, leftCents: bill.refund!.leftCents })
      .expect(409);
    expect(testPayments().refunds).toEqual([]);
  });

  test("one paid another way offers no refund (F22)", async () => {
    const { office, clientId } = await billedJob({ payment: "on_page" });
    testClock().set(NEXT_MONDAY);
    await makeDueBills();
    const [summary] = await billsOf(office, clientId);
    await office
      .post(`/api/bills/${summary!.id}/outside-payment`)
      .send({ note: "Cheque 1042" })
      .expect(200);
    const cheque = await billOf(office, summary!.id);
    expect(cheque.status).toBe("paid");
    expect(cheque.refund).toBeNull();
    await office
      .post(`/api/bills/${summary!.id}/refund`)
      .send({ cents: 100, leftCents: 0 })
      .expect(409);
    expect(testPayments().refunds).toEqual([]);
  });

  test("a cancelled one offers no refund (F22)", async () => {
    const { office, clientId } = await billedJob({ payment: "on_page" });
    testClock().set(NEXT_MONDAY);
    await makeDueBills();
    const [summary] = await billsOf(office, clientId);
    await office
      .post(`/api/bills/${summary!.id}/void`)
      .send({ reason: "Billed by mistake" })
      .expect(200);
    const voided = await billOf(office, summary!.id);
    expect(voided.status).toBe("void");
    expect(voided.refund).toBeNull();
  });
});

// #534's path map C7: a payment on its page whose reply is lost holds the
// Bill a while, and the Client's page says it's pending, asking nothing of
// them (standing's "waiting"), never a plain Due (change review F21)
test("a payment on its page whose reply was lost reads as waiting, asking nothing of the Client", async () => {
  const { office, clientId } = await billedJob({ payment: "on_page" });
  testClock().set(NEXT_MONDAY);
  await makeDueBills();
  const [summary] = await billsOf(office, clientId);
  const client = await signIn(casey.email);
  testPayments().loseNextReply();
  await client
    .post(`/api/bills/mine/${summary!.id}/payment`)
    .send({ token: testPayments().paymentToken() });
  const theirs = (
    await client.get(`/api/bills/mine/${summary!.id}`).expect(200)
  ).body as BillView;
  expect(theirs).toMatchObject({
    status: "due",
    canCancelOrRecord: false,
    unpaid: { kind: "waiting" },
  });
});

describe("a refund that doesn't go through (#534)", () => {
  const switchOff = async (office: Agent, clientId: string) =>
    setBilling(office, clientId, { weekly: false }).expect(200);

  test("N6: a Job's refund that's refused alerts the Office once, however often it's settled", async () => {
    const { office, clientId, jobId } = await billedJob();
    testClock().set(NEXT_MONDAY);
    await makeDueBills();
    await switchOff(office, clientId);
    testPayments().failRefunds();

    await undoCompletion(jobId);
    const told = testMonitoring().signalled("refund_failed").length;
    expect(told).toBeGreaterThan(0);
    for (let i = 0; i < 3; i++) {
      testClock().advance({ minutes: 10 });
      await settleJob(jobId);
    }

    expect(testMonitoring().signalled("refund_failed")).toHaveLength(told);
  });

  // its Bill-Charges call is for 0 cents, which mustn't count as given back
  // and tell again on the next settle (plan review F7)
  test("N6: an unbilled Job's refused refund alerts the Office once too", async () => {
    const office = await signInAsOffice();
    const me = (await office.get("/api/me").expect(200))
      .body as SignedInAccount;
    const cleaner = await staffMember("Cory Cleaner");
    const job = await acceptedJob({
      startsAt: WEDNESDAY_9AM,
      byAccountId: me.id,
    });
    const offered = await offerAssignment(job.id, cleaner.id, me.id);
    await confirmAssignment(cleaner.id, offered.assignments[0]!.id);
    testClock().set(WEDNESDAY_NOON);
    await completeJob(cleaner.id, job.id, {
      condition: "moderate",
      reports: [],
    });
    testPayments().failRefunds();

    await undoCompletion(job.id);
    const told = testMonitoring().signalled("refund_failed").length;
    expect(told).toBe(1);
    for (let i = 0; i < 3; i++) {
      testClock().advance({ minutes: 10 });
      await settleJob(job.id);
    }

    expect(testMonitoring().signalled("refund_failed")).toHaveLength(told);
  });

  test("F12: a lapsed credit, its Bills paid another way, tells the Office", async () => {
    const { office, clientId, jobId } = await billedJob({ payment: "on_page" });
    testClock().set(NEXT_MONDAY);
    await makeDueBills();
    const [first] = await billsOf(office, clientId);
    await office
      .post(`/api/bills/${first!.id}/outside-payment`)
      .send({ note: "Cheque 1042" })
      .expect(200);
    await undoCompletion(jobId);
    testClock().advance({ days: 7 });
    await makeDueBills();
    expect((await billsOf(office, clientId))[0]!.totalCents).toBeLessThan(0);

    testClock().advance({ days: 31 });
    await makeDueBills();

    expect(testPayments().refunds).toEqual([]);
    expect(testMonitoring().signalled("refund_failed")).toHaveLength(1);
  });
});
