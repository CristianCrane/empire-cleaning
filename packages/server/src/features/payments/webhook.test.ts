import { describe, expect, test, vi } from "vitest";
import type { ClientPayment, SignedInAccount } from "@empire-cleaning/models";
import { cancelJob, cancelTermsOf } from "#features/cancellation";
import { eq } from "drizzle-orm";
import { apart, db } from "#db";
import { paymentOf, settleJob, undoCompletion } from "#features/completion";
import { jobs } from "#features/jobs";
import { refundAttempts, refunds } from "./payments.schema.ts";
import { FAKE_SIGNATURE } from "../../../tests/fakes/payment-gateway.ts";
import {
  api,
  signIn,
  testEmail,
  testMonitoring,
  testPayments,
} from "../../../tests/harness.ts";
import {
  acceptedJob,
  casey,
  completedFirstClean,
  signInAsOffice,
  staffMember,
} from "../../../tests/fixtures.ts";

const webhook = (event: unknown) =>
  api()
    .post("/api/payments/webhook")
    .set("content-type", "application/json")
    .set("x-fake-signature", FAKE_SIGNATURE)
    .send(JSON.stringify(event));

const officeAccount = async () => {
  const office = await signInAsOffice();
  return (await office.get("/api/me").expect(200)).body as SignedInAccount;
};

const historyOf = async (address: string) => {
  const client = await signIn(address);
  return (await client.get("/api/payments/mine").expect(200))
    .body as ClientPayment[];
};

// Casey's Deep Clean at 9am on Monday 12 January, with its Deposit taken,
// and a Cleaner free that day
const bookedJob = async (byAccountId: string) => {
  await staffMember("Cory Cleaner");
  return acceptedJob({ startsAt: "2026-01-12T14:00:00Z", byAccountId });
};

// the Office cancels the Job at the Client's word, for no fee, so all its
// Deposit is refunded
const cancelledFree = (jobId: string, byAccountId: string) =>
  cancelJob(jobId, {
    by: "client",
    feeCents: 0,
    reason: null,
    byAccountId,
    byClient: false,
  });

// someone refunds `amount` of a Charge in the provider's dashboard, and the
// provider tells us
const refundAtProvider = async (chargeId: string, amount: number) => {
  testPayments().refundAtProvider(chargeId, amount);
  await webhook({ kind: "charge_refunded", chargeId }).expect(200);
};

describe("what the provider tells us of Charges (ADR-0007)", () => {
  test("a dispute is the urgent dispute_opened signal", async () => {
    await webhook({ kind: "dispute_opened", chargeId: "pi_1" }).expect(200);

    expect(testMonitoring().signals).toEqual([
      { name: "dispute_opened", urgency: "urgent", context: { ref: "pi_1" } },
    ]);
  });

  test("a refund of a payment we have no Charge for is only counted", async () => {
    await webhook({ kind: "charge_refunded", chargeId: "pi_1" }).expect(200);

    expect(testMonitoring().counts).toEqual([
      { name: "refunded_at_provider", context: { ref: "pi_1" } },
    ]);
    expect(testMonitoring().signals).toEqual([]);
  });
});

// the Office giving money back by hand, as a goodwill gesture (ADR-0021)
describe("a refund made in the provider's dashboard", () => {
  test("is recorded against its Charge once, however often we're told, and counted", async () => {
    const me = await officeAccount();
    const { job } = await completedFirstClean({ byAccountId: me.id });
    const balance = testPayments().charges[1]!;

    await refundAtProvider(balance.chargeId, 2000);
    await webhook({ kind: "charge_refunded", chargeId: balance.chargeId });

    const history = await historyOf(casey.email);
    expect(history.filter((p) => p.kind === "refund")).toEqual([
      expect.objectContaining({
        amountCents: -2000,
        job: expect.objectContaining({ id: job.id }),
      }),
    ]);
    expect(testMonitoring().counts).toEqual([
      {
        name: "refunded_at_provider",
        context: { chargeId: expect.any(String), cents: 2000 },
      },
    ]);
    expect(testMonitoring().signals).toEqual([]);
  });

  test("is a discount: settling the Job again charges nothing back", async () => {
    const me = await officeAccount();
    const { job } = await completedFirstClean({ byAccountId: me.id });
    const balance = testPayments().charges[1]!;
    await refundAtProvider(balance.chargeId, 2000);

    const settled = await settleJob(job.id);

    expect(settled).toMatchObject({ chargedCents: 0, refundedCents: 0 });
    expect(testPayments().charges).toHaveLength(2);
  });

  test("of part of a Deposit, leaves only the rest to give back when cancelling free", async () => {
    const me = await officeAccount();
    const job = await bookedJob(me.id);
    const deposit = testPayments().charges[0]!;
    await refundAtProvider(deposit.chargeId, 1000);

    expect((await cancelTermsOf(job))!.client).toMatchObject({
      feeCents: 0,
      refundCents: deposit.amount - 1000,
    });
    await cancelledFree(job.id, me.id);

    expect(testPayments().refunds.map((r) => r.amount)).toEqual([
      deposit.amount - 1000,
    ]);
  });

  test("isn't recorded again when it's one of ours", async () => {
    const me = await officeAccount();
    const job = await bookedJob(me.id);
    const deposit = testPayments().charges[0]!;
    await cancelledFree(job.id, me.id);

    await webhook({ kind: "charge_refunded", chargeId: deposit.chargeId });

    const history = await historyOf(casey.email);
    expect(history.filter((p) => p.kind === "refund")).toHaveLength(1);
    expect(testMonitoring().counted("refunded_at_provider")).toEqual([]);
  });
});

// #241, finding 6: Stripe can report a refund made, then fail it
describe("a refund that fails after it's made", () => {
  const failed = async (refundId: string) =>
    webhook(testPayments().failRefund(refundId)).expect(200);
  const ledgerOf = async (jobId: string) => {
    const [row] = await db.select().from(jobs).where(eq(jobs.id, jobId));
    return paymentOf(row!);
  };

  test("in the dashboard undoes the discount, and the Office is told", async () => {
    const me = await officeAccount();
    const { job } = await completedFirstClean({ byAccountId: me.id });
    const balance = testPayments().charges[1]!;
    const refundId = testPayments().refundAtProvider(balance.chargeId, 2000);
    await webhook({ kind: "charge_refunded", chargeId: balance.chargeId });

    await failed(refundId);
    // told again, as Stripe does once it's failed
    await webhook({ kind: "charge_refunded", chargeId: balance.chargeId });

    expect(
      (await historyOf(casey.email)).filter((p) => p.kind === "refund"),
    ).toEqual([]);
    expect(await ledgerOf(job.id)).toMatchObject({
      owedCents: 0,
      charges: expect.arrayContaining([
        expect.objectContaining({ kind: "balance", refundedCents: 0 }),
      ]),
    });
    expect(testMonitoring().signalled("refund_failed")).toEqual([
      expect.objectContaining({
        urgency: "urgent",
        context: expect.objectContaining({ cents: 2000, atProvider: true }),
      }),
    ]);
    expect(await settleJob(job.id)).toMatchObject({
      chargedCents: 0,
      refundedCents: 0,
    });
  });

  test("of ours, counts as not given back, isn't tried again from that Charge, and the Office is told", async () => {
    const me = await officeAccount();
    const job = await bookedJob(me.id);
    const deposit = testPayments().charges[0]!;
    await cancelledFree(job.id, me.id);
    const [refund] = testPayments().refunds;

    await webhook(
      testPayments().failRefund(refund!.refundId, "expired_or_canceled_card"),
    ).expect(200);

    expect(await ledgerOf(job.id)).toMatchObject({
      owedCents: -deposit.amount,
      refundStuck: true,
    });
    // the Client is told it didn't reach them, why, and to call (#534
    // part 2b)
    const bounced = () =>
      testEmail()
        .to(casey.email)
        .filter((m) => m.subject === "Your refund couldn't go through");
    expect(bounced()).toHaveLength(1);
    expect(bounced()[0]!.text).toMatch(
      /On .*January 5.*, we refunded \$[\d.]+ for your clean to your Test card ending 4242, but it didn't reach you\. That card has expired or been closed\./,
    );
    expect(testMonitoring().signalled("refund_failed")).toEqual([
      expect.objectContaining({
        urgency: "urgent",
        context: expect.objectContaining({
          cents: deposit.amount,
          atProvider: false,
        }),
      }),
    ]);
    await settleJob(job.id);
    expect(testPayments().refunds).toHaveLength(1);
    // told twice, it's one failure
    await failed(refund!.refundId);
    expect(testMonitoring().signalled("refund_failed")).toHaveLength(1);
    expect(bounced()).toHaveLength(1);
  });

  // refunds-batch-4c's critical review, diff pass: a Stuck Refund closes
  // only once all that's owed is given back (ADR-0041). Settling again
  // gives back what the Deposit can, less than the failed refund, as the
  // Balance's Charge gives nothing more once its refund failed
  test("of ours, given back in part by a later settling, is still stuck for the rest", async () => {
    const me = await officeAccount();
    const { job } = await completedFirstClean({ byAccountId: me.id });
    const [deposit, balance] = testPayments().charges;
    // Mark not done: the Balance is given back, the Deposit kept
    await undoCompletion(job.id);
    const [refund] = testPayments().refunds;
    expect(refund!.amount).toBe(balance!.amount);
    expect(deposit!.amount).toBeLessThan(balance!.amount);
    await webhook(
      testPayments().failRefund(refund!.refundId, "expired_or_canceled_card"),
    ).expect(200);
    expect(await ledgerOf(job.id)).toMatchObject({
      owedCents: -balance!.amount,
      refundStuck: true,
    });

    await settleJob(job.id);

    // the Deposit went back; the rest of the Balance is still owed
    expect(testPayments().refunds.map((r) => r.amount)).toEqual([
      balance!.amount,
      deposit!.amount,
    ]);
    expect(await ledgerOf(job.id)).toMatchObject({
      owedCents: -(balance!.amount - deposit!.amount),
      refundStuck: true,
    });
  });

  // refunds-batch-4c's critical review, recheck 1: jobStuck sets a Job's
  // Stuck Refund from the ledger settleJob read before its refund calls.
  // An earlier refund's failure, heard while those calls are out, opens the
  // row apart (refundFailed), and the stale ledger then closes it
  test("failing while a later settling is giving back more, is still stuck", async () => {
    const me = await officeAccount();
    const { job } = await completedFirstClean({ byAccountId: me.id });
    const [deposit, balance] = testPayments().charges;
    // Mark not done: the Balance is given back
    await undoCompletion(job.id);
    const [first] = testPayments().refunds;
    expect(first!.amount).toBe(balance!.amount);

    // cancelled by us, for no fee: the Deposit is given back too, and the
    // Balance's refund fails at the card's bank while that call is out
    const gateway = testPayments();
    const refund = gateway.refund.bind(gateway);
    vi.spyOn(gateway, "refund").mockImplementationOnce(async (input) => {
      await webhook(
        gateway.failRefund(first!.refundId, "expired_or_canceled_card"),
      ).expect(200);
      return refund(input);
    });
    await cancelJob(job.id, {
      by: "empire",
      feeCents: 0,
      reason: null,
      byAccountId: me.id,
      byClient: false,
    });
    // and settling again has nothing left to give it back from, so
    // nothing opens it again
    await settleJob(job.id);

    expect(testPayments().refunds.map((r) => r.amount)).toEqual([
      balance!.amount,
      deposit!.amount,
    ]);
    // the Balance never reached the Client, and they were told so
    expect(testMonitoring().signalled("refund_failed")).toHaveLength(1);
    expect(await ledgerOf(job.id)).toMatchObject({
      owedCents: -balance!.amount,
      refundStuck: true,
    });
  });

  // refunds-batch-4c's critical review, diff pass: a refund whose reply
  // was lost, found on a later settling, gives back all that's owed, so
  // its Stuck Refund closes there (survey Design 4: "in refundFrom or
  // recordGivenEarlier"), as settling then has nothing left to refund
  test("refused, then given back in full by one whose reply was lost, is stuck no more", async () => {
    const me = await officeAccount();
    const { job } = await completedFirstClean({ byAccountId: me.id });
    testPayments().failRefunds("charge_disputed");
    await undoCompletion(job.id);
    expect(await ledgerOf(job.id)).toMatchObject({ refundStuck: true });
    testPayments().failRefunds(null);
    testPayments().loseNextReply();
    await settleJob(job.id);
    expect(testPayments().refunds).toHaveLength(1);

    // the next settling finds it made
    await settleJob(job.id);

    expect(testPayments().refunds).toHaveLength(1);
    expect(await ledgerOf(job.id)).toMatchObject({
      owedCents: 0,
      refundStuck: false,
    });
  });

  // and so a later refund of the same Job, refused, is news: the Office and
  // the Client are told of it
  test("refused, given back in full by one whose reply was lost, then a later refund refused, tells that one", async () => {
    const me = await officeAccount();
    const { job } = await completedFirstClean({ byAccountId: me.id });
    testPayments().failRefunds("charge_disputed");
    await undoCompletion(job.id);
    testPayments().failRefunds(null);
    testPayments().loseNextReply();
    await settleJob(job.id);
    await settleJob(job.id);
    const told = testMonitoring().signalled("refund_failed").length;

    // cancelled by us, for no fee: its Deposit is owed back too, refused
    testPayments().failRefunds("charge_disputed");
    await cancelJob(job.id, {
      by: "empire",
      feeCents: 0,
      reason: null,
      byAccountId: me.id,
      byClient: false,
    });
    testPayments().failRefunds(null);

    // the Deposit's refund was asked, and turned down
    expect(
      (
        await db
          .select({ status: refundAttempts.status })
          .from(refundAttempts)
          .where(eq(refundAttempts.forId, job.id))
      ).map((a) => a.status),
    ).toEqual(["refused", "made", "refused"]);
    expect(await ledgerOf(job.id)).toMatchObject({ refundStuck: true });
    expect(testMonitoring().signalled("refund_failed")).toHaveLength(told + 1);
  });

  // critical review C10 (refunds batch 4, recheck 3): refundFrom's
  // keepRefund writes the attempt made, apart, then records its Refund in
  // the caller's transaction. A refund.failed landing before that commits
  // finds no Refund (Read Committed sees only committed rows), finds the
  // attempt by its ref, and failedAfterMade's insert waits on the
  // uncommitted Refund, then does nothing (ON CONFLICT DO NOTHING, as
  // Postgres's transaction-iso page says). The harness has one connection,
  // so the webhook's two reads of refunds (its marking and its lookup) are
  // made to miss, as they would then; the rest runs as is
  test("of ours, failed before its Refund's transaction commits, counts as not given back and is told", async () => {
    const me = await officeAccount();
    const job = await bookedJob(me.id);
    const deposit = testPayments().charges[0]!;
    await cancelledFree(job.id, me.id);
    const [refund] = testPayments().refunds;

    const select = db.select.bind(db);
    let missed = 0;
    // its marking misses, through whichever pool it goes
    for (const pool of [db, apart]) {
      const update = pool.update.bind(pool);
      vi.spyOn(pool, "update").mockImplementation(((table: never) =>
        missed === 0 && table === refunds
          ? ((missed = 1),
            { set: () => ({ where: () => ({ returning: async () => [] }) }) })
          : update(table)) as never);
    }
    vi.spyOn(db, "select").mockImplementation(((fields: never) => {
      const query = select(fields);
      if (missed !== 1) return query;
      return {
        from: (table: never) => {
          if (table !== refunds) return query.from(table);
          missed = 2;
          return { where: async () => [] };
        },
      };
    }) as never);
    await failed(refund!.refundId);
    vi.restoreAllMocks();

    expect({
      missed,
      owed: (await ledgerOf(job.id)).owedCents,
      told: testMonitoring().signalled("refund_failed").length,
    }).toEqual({ missed: 2, owed: -deposit.amount, told: 1 });
  });

  // #534, F7: a retry asked again with the same key, and the provider
  // replayed its first reply, the refund made, after it had failed
  test("of ours whose reply was lost counts as not given back once it's found", async () => {
    const me = await officeAccount();
    const job = await bookedJob(me.id);
    const deposit = testPayments().charges[0]!;
    testPayments().loseNextReply();
    await cancelledFree(job.id, me.id);
    const [refund] = testPayments().refunds;

    await failed(refund!.refundId);
    // the event found the refund the lost reply was for, so settling again
    // gives nothing back again
    await settleJob(job.id);

    expect(testPayments().refunds).toHaveLength(1);
    expect(await ledgerOf(job.id)).toMatchObject({
      owedCents: -deposit.amount,
    });
    expect(testMonitoring().signalled("refund_failed")).toEqual([
      expect.objectContaining({
        urgency: "urgent",
        context: expect.objectContaining({
          cents: deposit.amount,
          atProvider: false,
        }),
      }),
    ]);
  });

  test("of ours whose reply was lost, found failed before we're told, is told once", async () => {
    const me = await officeAccount();
    const job = await bookedJob(me.id);
    const deposit = testPayments().charges[0]!;
    testPayments().loseNextReply();
    await cancelledFree(job.id, me.id);
    const [refund] = testPayments().refunds;

    // it fails at the provider, and the Clock looks it up before the
    // provider's event arrives
    const event = testPayments().failRefund(refund!.refundId);
    await settleJob(job.id);
    await webhook(event).expect(200);

    expect(testPayments().refunds).toHaveLength(1);
    expect(await ledgerOf(job.id)).toMatchObject({
      owedCents: -deposit.amount,
    });
    expect(testMonitoring().signalled("refund_failed")).toHaveLength(1);
  });
});
