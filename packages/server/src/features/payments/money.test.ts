import { describe, expect, test } from "vitest";
import { eq } from "drizzle-orm";
import type { SignedInAccount } from "@empire-cleaning/models";
import { db } from "#db";
import { findClientByEmail } from "#features/clients";
import {
  testClock,
  testEmail,
  testMonitoring,
  testPayments,
} from "../../../tests/harness.ts";
import {
  acceptedJob,
  casey,
  signInAsOffice,
  staffMember,
} from "../../../tests/fixtures.ts";
import { jobs } from "#features/jobs";
import { paymentOf, settleJob } from "../completion/balance.ts";
import {
  chargeOpen,
  chargeSaved,
  PROCESSING,
  recordRefundFailed,
  refundableOf,
  jobStuck,
  refundFrom,
} from "./money.ts";
import { paymentMethodOf } from "./payments.ts";
import {
  charges,
  payers,
  refundAttempts,
  refunds,
  stuckRefunds,
} from "./payments.schema.ts";

// Casey's Deep Clean, accepted by the Office with a 25% Deposit taken from
// Casey's saved card, with a cleaner free to do it
const booked = async () => {
  const office = await signInAsOffice();
  const me = (await office.get("/api/me").expect(200)).body as SignedInAccount;
  await staffMember("Cory Cleaner");
  const job = await acceptedJob({
    startsAt: "2026-01-07T14:00:00Z",
    byAccountId: me.id,
  });
  const client = (await findClientByEmail(casey.email))!;
  const method = (await paymentMethodOf(client.id))!;
  return { job, client, method };
};

const chargesOf = (jobId: string) =>
  db.select().from(charges).where(eq(charges.jobId, jobId));

const refundsOf = (chargeId: string) =>
  db.select().from(refunds).where(eq(refunds.chargeId, chargeId));

describe("charging a saved Payment Method", () => {
  test("takes the money and records the Charge", async () => {
    const { job, client, method } = await booked();

    const result = await db.transaction((tx) =>
      chargeSaved(tx, {
        client,
        source: method,
        amount: 4200,
        description: "Balance",
        for: { jobId: job.id, kind: "balance" },
      }),
    );

    expect(result.ok).toBe(true);
    const balance = (await chargesOf(job.id)).find((c) => c.kind === "balance");
    // with the card it came from, for a refund to name (#534 F14)
    expect(balance).toMatchObject({
      amountCents: 4200,
      card: { brand: "Test card", last4: "4242" },
    });
    expect(testPayments().charges.at(-1)).toMatchObject({
      amount: 4200,
      paymentMethodId: method.gatewayRef,
      description: "Balance",
    });
  });

  test.each([
    ["no Payment Method is saved", "no Payment Method is saved"],
    ["declined", "card_declined"],
    ["the provider unreachable", "the payment provider couldn't be reached"],
  ])("records nothing, and says why, with %s", async (scenario, reason) => {
    const { job, client, method } = await booked();
    const before = (await chargesOf(job.id)).length;
    if (scenario === "declined") testPayments().failCharges();
    if (scenario === "the provider unreachable") testPayments().goDown();

    const result = await db.transaction((tx) =>
      chargeSaved(tx, {
        client,
        source: scenario === "no Payment Method is saved" ? null : method,
        amount: 4200,
        description: "Balance",
        for: { jobId: job.id, kind: "balance" },
      }),
    );

    expect(result).toEqual({ ok: false, reason });
    expect(await chargesOf(job.id)).toHaveLength(before);
  });

  // #241, finding 5
  test("for a Client the provider doesn't know yet, while it can't be reached, says so rather than throwing", async () => {
    const { job, client, method } = await booked();
    await db.delete(payers).where(eq(payers.clientId, client.id));
    testPayments().goDown();

    const result = await db.transaction((tx) =>
      chargeSaved(tx, {
        client,
        source: method,
        amount: 4200,
        description: "Balance",
        for: { jobId: job.id, kind: "balance" },
      }),
    );

    expect(result).toEqual({
      ok: false,
      reason: "the payment provider couldn't be reached",
    });
  });

  test("an unreachable provider is the urgent payment_gateway_error signal (ADR-0007)", async () => {
    const { job, client, method } = await booked();
    testPayments().goDown();

    await db.transaction((tx) =>
      chargeSaved(tx, {
        client,
        source: method,
        amount: 4200,
        description: "Balance",
        for: { jobId: job.id, kind: "balance" },
      }),
    );

    expect(testMonitoring().signalled("payment_gateway_error")).toEqual([
      expect.objectContaining({
        urgency: "urgent",
        context: expect.objectContaining({
          what: `a Charge for balance ${job.id}`,
        }),
      }),
    ]);
  });
});

// #241, finding 1: whatever happens after the provider takes the money, a
// retry never takes it twice
describe("charging again after the provider took the money", () => {
  const balance = (
    { job, client, method }: Awaited<ReturnType<typeof booked>>,
    amount = 4200,
  ) =>
    db.transaction((tx) =>
      chargeSaved(tx, {
        client,
        source: method,
        amount,
        description: "Balance",
        for: { jobId: job.id, kind: "balance" },
      }),
    );
  const takenAtProvider = () =>
    testPayments().charges.filter((c) => c.description === "Balance");
  const balancesOf = async (jobId: string) =>
    (await chargesOf(jobId)).filter((c) => c.kind === "balance");

  test("when the transaction it was taken in rolls back, it's recorded, not taken again", async () => {
    const was = await booked();

    await expect(
      db.transaction(async (tx) => {
        await chargeSaved(tx, {
          client: was.client,
          source: was.method,
          amount: 4200,
          description: "Balance",
          for: { jobId: was.job.id, kind: "balance" },
        });
        throw new Error("the commit failed");
      }),
    ).rejects.toThrow("the commit failed");
    expect(await balancesOf(was.job.id)).toEqual([]);

    expect(await balance(was)).toMatchObject({ ok: true });
    expect(takenAtProvider()).toHaveLength(1);
    expect(await balancesOf(was.job.id)).toMatchObject([{ amountCents: 4200 }]);
  });

  test("when its reply is lost, it's not charged, and a retry finds what was taken", async () => {
    const was = await booked();
    testPayments().loseNextReply();

    expect(await balance(was)).toEqual({
      ok: false,
      reason: "the payment provider couldn't be reached",
    });
    expect(await balancesOf(was.job.id)).toEqual([]);

    expect(await balance(was)).toMatchObject({ ok: true });
    expect(takenAtProvider()).toHaveLength(1);
    // found later, it still knows the card
    expect(await balancesOf(was.job.id)).toMatchObject([
      { amountCents: 4200, card: { last4: "4242" } },
    ]);
  });

  test("a retry a day later, once the provider has forgotten the key, finds it too", async () => {
    const was = await booked();
    testPayments().loseNextReply();
    await balance(was);

    testClock().advance({ hours: 25 });
    testPayments().forgetKeys();
    expect(await balance(was)).toMatchObject({ ok: true });

    expect(takenAtProvider()).toHaveLength(1);
    expect(await balancesOf(was.job.id)).toMatchObject([{ amountCents: 4200 }]);
  });

  test("what was taken counts towards what's charged now, and only the rest is taken", async () => {
    const was = await booked();
    testPayments().loseNextReply();
    await balance(was, 4200);

    // the Balance went up meanwhile
    expect(await balance(was, 5000)).toMatchObject({ ok: true });

    expect(takenAtProvider().map((c) => c.amount)).toEqual([4200, 800]);
    expect((await balancesOf(was.job.id)).map((c) => c.amountCents)).toEqual(
      expect.arrayContaining([4200, 800]),
    );
  });

  // #534, F2: the Job reads paid while it still owes the rest, so nothing
  // tells the Client or tries again
  test("what was taken counts, but a declined rest is still owed", async () => {
    const was = await booked();
    testPayments().loseNextReply();
    await balance(was, 4200);

    // the Balance went up meanwhile, and the card is declined now
    testPayments().failCharges();
    expect(await balance(was, 5000)).toMatchObject({ ok: false });

    expect(takenAtProvider().map((c) => c.amount)).toEqual([4200]);
  });

  // critical review C15: one taken, then one still processing. Settling
  // records the first before it stops at the second, and counts it as
  // taken, so what it says is still owed is what Payments reads after, not
  // the first counted again as still going through
  test("settling counts one taken before one still processing as taken", async () => {
    const was = await booked();
    testPayments().loseNextReply();
    await balance(was, 4200);
    // the rest asked in a transaction that rolls back: 4200 taken, with no
    // Charge, and 800 processing, asked after it
    testClock().advance({ minutes: 1 });
    testPayments().failCharges(PROCESSING);
    await expect(
      db.transaction(async (tx) => {
        await chargeSaved(tx, {
          client: was.client,
          source: was.method,
          amount: 5000,
          description: "Balance",
          for: { jobId: was.job.id, kind: "balance" },
        });
        throw new Error("the commit failed");
      }),
    ).rejects.toThrow("the commit failed");

    const settled = await settleJob(was.job.id);

    expect(await balancesOf(was.job.id)).toMatchObject([{ amountCents: 4200 }]);
    expect(settled).toMatchObject({ chargedCents: 4200, failure: PROCESSING });
    const [job] = await db.select().from(jobs).where(eq(jobs.id, was.job.id));
    expect(settled.leftCents).toBe((await paymentOf(job!)).owedCents);
  });

  test("a declined attempt is over: the next try asks the card again", async () => {
    const was = await booked();
    testPayments().failCharges();
    expect((await balance(was)).ok).toBe(false);
    testPayments().failCharges(null);

    expect(await balance(was)).toMatchObject({ ok: true });

    expect(takenAtProvider()).toHaveLength(1);
    expect(testPayments().paymentAttempts.slice(-2)).toHaveLength(2);
  });
});

// what refunds in these tests give back for: the Job the Charges are for
const forJob = (taken: { jobId: string | null }[]) => ({
  kind: "job" as const,
  for: taken[0]!.jobId!,
});

describe("refunding from Charges", () => {
  // the Deposit, then a $100 Balance an hour later
  const twoCharges = async () => {
    const { job, client, method } = await booked();
    testClock().advance({ hours: 1 });
    await db.transaction((tx) =>
      chargeSaved(tx, {
        client,
        source: method,
        amount: 10000,
        description: "Balance",
        for: { jobId: job.id, kind: "balance" },
      }),
    );
    const taken = await chargesOf(job.id);
    const deposit = taken.find((c) => c.kind === "deposit")!;
    const balance = taken.find((c) => c.kind === "balance")!;
    return { taken, deposit, balance };
  };

  test("gives back from the latest Charge first, then the one before", async () => {
    const { taken, deposit, balance } = await twoCharges();

    const { given } = await refundFrom(db, taken, 10000 + 100, forJob(taken));

    expect(given).toBe(10100);
    expect(await refundsOf(balance.id)).toMatchObject([{ amountCents: 10000 }]);
    expect(await refundsOf(deposit.id)).toMatchObject([{ amountCents: 100 }]);
  });

  test("gives back only what hasn't been refunded already", async () => {
    const { taken, deposit, balance } = await twoCharges();
    await refundFrom(db, taken, 6000, forJob(taken));

    const { given } = await refundFrom(db, taken, 5000, forJob(taken));

    expect(given).toBe(5000);
    expect(await refundsOf(balance.id)).toMatchObject([
      { amountCents: 6000 },
      { amountCents: 4000 },
    ]);
    expect(await refundsOf(deposit.id)).toMatchObject([{ amountCents: 1000 }]);
  });

  test("never gives back more than was charged", async () => {
    const { taken, deposit, balance } = await twoCharges();

    const { given } = await refundFrom(db, taken, 1_000_000, forJob(taken));

    expect(given).toBe(balance.amountCents + deposit.amountCents);
  });

  // looked up, never asked again under its key (#534, F7): not found, it
  // may still be on its way for a quarter hour, and after that it was never
  // made, so it's asked afresh
  test("stops at a refund that fails, and a later try takes up from there once it can't still be made", async () => {
    const { taken, balance } = await twoCharges();
    testPayments().goDown();

    expect((await refundFrom(db, taken, 3000, forJob(taken))).given).toBe(0);
    expect(await refundsOf(balance.id)).toEqual([]);

    testPayments().goDown(false);
    expect((await refundFrom(db, taken, 3000, forJob(taken))).given).toBe(0);
    testClock().advance({ minutes: 15 });
    expect((await refundFrom(db, taken, 3000, forJob(taken))).given).toBe(3000);
    expect(await refundsOf(balance.id)).toMatchObject([{ amountCents: 3000 }]);
  });

  // #534, the one rule: one that may have given the money back holds the
  // Job it's for till it's found, as a Charge's attempt does
  test("a refund whose reply was lost holds the Job, till a later try finds it", async () => {
    const { taken, balance } = await twoCharges();
    testPayments().loseNextReply();

    expect(await refundFrom(db, taken, 3000, forJob(taken))).toEqual({
      given: 0,
      refused: null,
      unknown: true,
      to: null,
    });
    expect(await chargeOpen(forJob(taken).for)).toBe(true);

    expect((await refundFrom(db, taken, 3000, forJob(taken))).given).toBe(3000);
    expect(await chargeOpen(forJob(taken).for)).toBe(false);
    expect(await refundsOf(balance.id)).toMatchObject([{ amountCents: 3000 }]);
  });

  test("a refund that fails is the urgent refund_failed signal (ADR-0007)", async () => {
    const { taken, balance } = await twoCharges();
    testPayments().failRefunds("insufficient_funds");

    expect(await refundFrom(db, taken, 3000, forJob(taken))).toEqual({
      given: 0,
      refused: { reason: "insufficient_funds" },
      unknown: false,
      to: null,
    });

    expect(testMonitoring().signalled("refund_failed")).toEqual([
      {
        name: "refund_failed",
        urgency: "urgent",
        context: {
          chargeId: balance.id,
          cents: 3000,
          reason: "insufficient_funds",
          kind: "job",
          forId: forJob(taken).for,
          owedCents: 3000,
        },
      },
    ]);
  });

  // refunds-batch-4c's UX review U3: refused on one of two cards, the
  // email can't say "the card you paid with", and names the one refused
  test("a refund refused on one of two cards names the cards, and the one it was refused on", async () => {
    const { deposit, balance } = await twoCharges();
    await db
      .update(charges)
      .set({ card: { brand: "Mastercard", last4: "4444" } })
      .where(eq(charges.id, balance.id));
    testPayments().failRefunds("lost_or_stolen_card");

    await refundFrom(
      db,
      await chargesOf(deposit.jobId!),
      10100,
      forJob([deposit]),
    );

    const told = testEmail().lastTo(casey.email).text;
    expect(told).toMatch(
      /We tried to refund \$101\.00 for your clean to the cards you paid with, but it couldn't go through\. Your Mastercard ending 4444 was reported lost or stolen\./,
    );
  });

  // refunds-batch-4c's critical review: a Job gives back from the same
  // Charge more than once (each change that lowers its price), so a
  // refusal of a later refund is news, though one before it was refused
  // and given since. "Told once" keyed on (kind, forId, chargeRef) alone
  // would tell neither the Office nor the Client of this one
  test("a later refund of the same Job from the same Charge, refused, is told again", async () => {
    const { taken, balance } = await twoCharges();
    testPayments().failRefunds("insufficient_funds");
    expect((await refundFrom(db, taken, 1000, forJob(taken))).given).toBe(0);
    testPayments().failRefunds(null);
    expect((await refundFrom(db, taken, 1000, forJob(taken))).given).toBe(1000);
    // its settling, owing nothing back now, closes its Stuck Refund
    await jobStuck(forJob(taken).for, 0);

    // the price lowered again: 500 more owed back, from the same Charge
    testPayments().failRefunds("charge_disputed");
    expect((await refundFrom(db, taken, 500, forJob(taken))).refused).toEqual({
      reason: "charge_disputed",
    });

    // the refusal before it is for the same thing and the same Charge
    const attempts = await db
      .select()
      .from(refundAttempts)
      .where(eq(refundAttempts.forId, forJob(taken).for))
      .orderBy(refundAttempts.askedAt, refundAttempts.createdAt);
    expect(
      attempts.map((a) => [a.kind, a.chargeRef, a.status, a.reason]),
    ).toEqual([
      ["job", balance.gatewayRef, "refused", "insufficient_funds"],
      ["job", balance.gatewayRef, "made", null],
      ["job", balance.gatewayRef, "refused", "charge_disputed"],
    ]);
    expect(
      testMonitoring()
        .signalled("refund_failed")
        .map((s) => s.context.reason),
    ).toEqual(["insufficient_funds", "charge_disputed"]);
  });

  // refunds-batch-4c's critical review: a refusal is kept apart from its
  // caller's transaction, so it stands, and counts as told, though the
  // caller rolls back before it can tell the Client
  test("a refused refund's attempt stands though its caller's transaction rolls back", async () => {
    const { taken, balance } = await twoCharges();
    testPayments().failRefunds("charge_disputed");

    await expect(
      db.transaction(async (tx) => {
        const refunded = await refundFrom(tx, taken, 1000, forJob(taken));
        expect(refunded.refused).toEqual({ reason: "charge_disputed" });
        throw new Error("the caller fails after the refund, before telling");
      }),
    ).rejects.toThrow("the caller fails");

    expect(
      await db
        .select({
          status: refundAttempts.status,
          reason: refundAttempts.reason,
        })
        .from(refundAttempts)
        .where(eq(refundAttempts.chargeRef, balance.gatewayRef)),
    ).toEqual([{ status: "refused", reason: "charge_disputed" }]);
  });

  // refunds-batch-4c's critical review, diff pass: a Stuck Refund's amount
  // is all that's owed back (survey Design 2, 11), so one failing after it
  // was made, while one refused since is stuck, adds to it, not replaces it
  test("a refund that fails later, while a later one is stuck, keeps both owed on the Stuck Refund", async () => {
    const { taken, balance } = await twoCharges();
    // 3000 given back, then 2000 more owed back, refused at once
    expect((await refundFrom(db, taken, 3000, forJob(taken))).given).toBe(3000);
    const [made] = testPayments().refunds;
    testPayments().failRefunds("charge_disputed");
    expect((await refundFrom(db, taken, 2000, forJob(taken))).given).toBe(0);
    testPayments().failRefunds(null);

    // the first fails at the card's bank days later
    const event = testPayments().failRefund(
      made!.refundId,
      "expired_or_canceled_card",
    );
    if (event.kind !== "refund_failed") throw new Error(event.kind);
    await recordRefundFailed(event.refundId, balance.gatewayRef, event.reason);

    // nothing of the 5000 reached the Client
    expect(
      await db
        .select({ cents: stuckRefunds.amountCents })
        .from(stuckRefunds)
        .where(eq(stuckRefunds.forId, forJob(taken).for)),
    ).toEqual([{ cents: 3000 + 2000 }]);
  });
});

// the one rule for what a Charge can still give back (#534 F4), which a
// Bill's page offers and refunding takes
describe("what a Charge can still give back", () => {
  const charge = { id: "c1", amountCents: 12000 };
  const refund = (amountCents: number, failedAt: Date | null = null) => ({
    chargeId: "c1",
    amountCents,
    failedAt,
  });

  test("its amount, less its refunds of any kind", () => {
    expect(refundableOf([charge], [refund(2000), refund(500)])).toEqual(
      new Map([["c1", 9500]]),
    );
  });

  test("nothing once a refund of it failed after it was made: the card behind it is gone", () => {
    expect(
      refundableOf([charge], [refund(2000, new Date("2026-12-01"))]),
    ).toEqual(new Map([["c1", 0]]));
  });
});

// #241: a refund the provider made, but that we never recorded, is found
// on the next try instead of given again, however much later
describe("refunding again after the provider made the refund", () => {
  const givenAtProvider = () => testPayments().refunds.map((r) => r.amount);

  test("when the transaction it was made in rolled back, a day later", async () => {
    const { job, client, method } = await booked();
    await db.transaction((tx) =>
      chargeSaved(tx, {
        client,
        source: method,
        amount: 10000,
        description: "Balance",
        for: { jobId: job.id, kind: "balance" },
      }),
    );
    const taken = await chargesOf(job.id);
    await expect(
      db.transaction(async (tx) => {
        await refundFrom(tx, taken, 3000, forJob(taken));
        throw new Error("the commit failed");
      }),
    ).rejects.toThrow("the commit failed");

    testClock().advance({ hours: 25 });
    testPayments().forgetKeys();
    expect((await refundFrom(db, taken, 3000, forJob(taken))).given).toBe(3000);

    expect(givenAtProvider()).toEqual([3000]);
    const balance = taken.find((c) => c.kind === "balance")!;
    expect(await refundsOf(balance.id)).toMatchObject([{ amountCents: 3000 }]);
  });

  test("when its reply was lost, nothing more is given until it's known", async () => {
    const { job } = await booked();
    const taken = await chargesOf(job.id);
    testPayments().loseNextReply();

    expect((await refundFrom(db, taken, 1000, forJob(taken))).given).toBe(0);
    testClock().advance({ hours: 25 });
    testPayments().forgetKeys();
    expect((await refundFrom(db, taken, 1000, forJob(taken))).given).toBe(1000);

    expect(givenAtProvider()).toEqual([1000]);
  });
});
