import { describe, expect, test } from "vitest";
import type {
  ClientPastJob,
  CleanerJob,
  CleanerJobs,
  ClientJob,
  ClientJobDetail,
  OfficeJob,
  ScheduleDay,
  SignedInAccount,
} from "@empire-cleaning/models";
import {
  type Agent,
  api,
  signIn,
  testClock,
  testEmail,
  refusingInserts,
  testPayments,
} from "../../../tests/harness.ts";
import {
  acceptedJob,
  casey,
  confirmOffer,
  guestAsk,
  signInAsOffice,
  staffMember,
  submit,
} from "../../../tests/fixtures.ts";

// the test clock starts at 4am on Monday 5 January 2026 in New York. Jobs
// here are at 9am on Monday the 12th (14:00 UTC), so cancelling is free
// until 9am on Sunday the 11th, that minute included (ADR-0010).
const STARTS_AT = "2026-01-12T14:00:00Z";
const FREE_UNTIL = "2026-01-11T14:00:00.000Z";
const SUNDAY_8_59AM = new Date("2026-01-11T13:59:00Z");
const SUNDAY_9AM = new Date("2026-01-11T14:00:00Z");
const SUNDAY_9_01AM = new Date("2026-01-11T14:01:00Z");
const MONDAY_9_30AM = new Date("2026-01-12T14:30:00Z");

/**
 * Casey's Deep Clean at 9am on Monday the 12th, accepted with a 25% Deposit,
 * with Cory Offered it and Confirmed on it.
 */
const bookedJob = async ({ crewSize = 1 } = {}) => {
  const office = await signInAsOffice();
  const me = (await office.get("/api/me").expect(200)).body as SignedInAccount;
  const cory = await staffMember("Cory Cleaner");
  await staffMember("Dee Cleaner");

  const job = await acceptedJob({
    startsAt: STARTS_AT,
    byAccountId: me.id,
    crewSize,
  });
  await office
    .post(`/api/jobs/${job.id}/assignments`)
    .send({ staffId: cory.id })
    .expect(201);
  const asCory = await signIn(cory.email);
  await confirmOffer(asCory, job.id);

  const client = await signIn(casey.email);
  const deposit = testPayments().charges[0]!.amount;
  return { office, client, asCory, jobId: job.id, deposit };
};

const clientJob = async (client: Agent, jobId: string) =>
  (await client.get(`/api/jobs/mine/${jobId}`).expect(200))
    .body as ClientJobDetail;

const officeJob = async (office: Agent, jobId: string) =>
  (await office.get(`/api/jobs/${jobId}`).expect(200)).body as OfficeJob;

const cancel = (client: Agent, jobId: string, feeCents: number) =>
  client.post(`/api/jobs/mine/${jobId}/cancel`).send({ feeCents });

const noAccess = (
  agent: Agent,
  jobId: string,
  reason = "Nobody home and the gate was locked",
) => agent.post(`/api/assignments/mine/${jobId}/no-access`).send({ reason });

const refunded = () => testPayments().refunds.map((r) => r.amount);

describe("what cancelling costs", () => {
  test("is free, with the Deposit refunded, 24 hours or more ahead", async () => {
    const { client, jobId, deposit } = await bookedJob();
    testClock().set(SUNDAY_9AM);

    expect((await clientJob(client, jobId)).cancelTerms).toEqual({
      by: "client",
      late: false,
      feeCents: 0,
      refundCents: deposit,
      freeUntil: FREE_UNTIL,
    });
  });

  test("is the Deposit less than 24 hours ahead, a Late Cancellation", async () => {
    const { client, office, jobId, deposit } = await bookedJob();
    testClock().set(SUNDAY_9_01AM);

    expect((await clientJob(client, jobId)).cancelTerms).toEqual({
      by: "client",
      late: true,
      feeCents: deposit,
      refundCents: 0,
      freeUntil: FREE_UNTIL,
    });
    // Empire Cleaning cancelling refunds it in full, whenever
    expect((await officeJob(office, jobId)).cancelTerms).toEqual({
      client: expect.objectContaining({ late: true, feeCents: deposit }),
      empire: expect.objectContaining({
        late: false,
        feeCents: 0,
        refundCents: deposit,
      }),
    });
  });

  test("isn't offered to the Client once the Job has started", async () => {
    const { client, office, jobId, deposit } = await bookedJob();
    testClock().set(MONDAY_9_30AM);

    expect((await clientJob(client, jobId)).cancelTerms).toBeNull();
    expect(
      (await cancel(client, jobId, deposit).expect(409)).body.message,
    ).toBe(
      "This clean has already started, so you can't cancel it. Please call us.",
    );
    // in the language the Client's screen is showing (ADR-0025)
    expect(
      (
        await cancel(client, jobId, deposit)
          .set("Accept-Language", "es")
          .expect(409)
      ).body.message,
    ).toBe(
      "Esta limpieza ya empezó, así que no se puede cancelar. Por favor, llámenos.",
    );
    // the Office still can
    expect((await officeJob(office, jobId)).cancelTerms).not.toBeNull();
  });
});

describe("the Client cancelling", () => {
  test("more than 24 hours ahead refunds the Deposit and takes the Job off the Schedule", async () => {
    const { client, office, asCory, jobId, deposit } = await bookedJob();
    testClock().set(SUNDAY_8_59AM);
    const before = (
      await office.get("/api/schedule?from=2026-01-12&to=2026-01-12")
    ).body as ScheduleDay[];

    const seen = (await cancel(client, jobId, 0).expect(200))
      .body as ClientJobDetail;

    expect(seen).toMatchObject({
      status: "cancelled",
      cancelTerms: null,
      cancellation: {
        cancelledAt: SUNDAY_8_59AM.toISOString(),
        by: "client",
        late: false,
        reason: null,
        feeCents: 0,
        payment: { paidCents: 0, owedCents: 0 },
      },
    });
    expect(refunded()).toEqual([deposit]);

    // off the Schedule, its hours free again, and gone from everyone's lists
    const [day] = (
      await office.get("/api/schedule?from=2026-01-12&to=2026-01-12")
    ).body as ScheduleDay[];
    expect(day!.jobs).toEqual([]);
    expect(day!.freeHours).toBeGreaterThan(before[0]!.freeHours);
    expect((await client.get("/api/jobs/mine")).body as ClientJob[]).toEqual(
      [],
    );
    const coryJobs = (await asCory.get("/api/assignments/mine"))
      .body as CleanerJobs;
    expect([...coryJobs.today, ...coryJobs.upcoming]).toEqual([]);
    // the Office still sees it
    expect((await officeJob(office, jobId)).cancellation).toMatchObject({
      by: "client",
      late: false,
    });

    const email = testEmail().lastTo(casey.email);
    expect(email.subject).toBe("Your clean is cancelled");
    expect(email.text).toContain("There's no charge for cancelling.");
    expect(email.text).toMatch(/We've refunded \$[\d.]+ to your Test card/);
    expect(testEmail().lastTo("cory@example.com").text).toMatch(
      /We've cancelled this job\. You don't need to go\.\n\nWhen: .*\nWhere: .*\nService: Deep Clean/,
    );
    expect(testEmail().lastTo("olive@example.com").subject).toBe(
      "Casey Client cancelled a job",
    );
  });

  // refunds-batch-4c's UX review U5: its clean's page leads with calling
  // us, and the bounce email asks it, so the cancellation email doesn't
  // send them to ask for a quote first
  test("whose Deposit's refund is refused says so in its own email, and the cancellation email doesn't ask for a quote", async () => {
    const { client, jobId } = await bookedJob();
    testClock().set(SUNDAY_8_59AM);
    testPayments().failRefunds("lost_or_stolen_card");

    await cancel(client, jobId, 0).expect(200);

    const sent = (subject: string) =>
      testEmail()
        .to(casey.email)
        .find((m) => m.subject === subject)?.text;
    const cancelled = sent("Your clean is cancelled");
    expect(cancelled).toContain("There's no charge for cancelling.");
    expect(cancelled).not.toContain("ask us for a quote");
    expect(sent("Your refund couldn't go through")).toMatch(
      /We tried to refund \$[\d.]+ for your clean to your Test card ending 4242, but it couldn't go through\. That card was reported lost or stolen\./,
    );
  });

  // #241, finding 5
  test("stands when its Refund can't be recorded, leaving the Job Unpaid until a retry gives the Deposit back once", async () => {
    const { client, office, jobId, deposit } = await bookedJob();
    testClock().set(SUNDAY_8_59AM);

    await refusingInserts("refunds", () =>
      cancel(client, jobId, 0).expect(200),
    );
    const job = await officeJob(office, jobId);
    expect(job.status).toBe("cancelled");
    expect(job.payment!.unpaid).not.toBeNull();
    expect(testEmail().lastTo(casey.email).subject).toBe(
      "Your clean is cancelled",
    );

    await office.post(`/api/jobs/${jobId}/balance/retry`).expect(200);
    expect(refunded()).toEqual([deposit]);
    expect((await officeJob(office, jobId)).payment).toMatchObject({
      owedCents: 0,
      unpaid: null,
    });
  });

  test("whose Refund wasn't recorded gives the Deposit back once, retried a day later", async () => {
    const { client, office, jobId, deposit } = await bookedJob();
    testClock().set(SUNDAY_8_59AM);
    await refusingInserts("refunds", () =>
      cancel(client, jobId, 0).expect(200),
    );

    // the provider has long forgotten the refund's key
    testClock().advance({ hours: 25 });
    testPayments().forgetKeys();
    await office.post(`/api/jobs/${jobId}/balance/retry`).expect(200);

    expect(refunded()).toEqual([deposit]);
    expect((await officeJob(office, jobId)).payment).toMatchObject({
      owedCents: 0,
      unpaid: null,
    });
  });

  test("less than 24 hours ahead keeps the Deposit as the fee", async () => {
    const { client, jobId, deposit } = await bookedJob();
    testClock().set(SUNDAY_9_01AM);

    const seen = (await cancel(client, jobId, deposit).expect(200))
      .body as ClientJobDetail;

    expect(seen.cancellation).toMatchObject({
      late: true,
      feeCents: deposit,
      payment: { paidCents: deposit, owedCents: 0 },
    });
    expect(refunded()).toEqual([]);
    expect(testEmail().lastTo(casey.email).text).toContain(
      "is a late cancellation, so your",
    );
    // a one-off clean: Cancelled, not Skipped, with its fee
    const past = (await client.get("/api/jobs/mine/past").expect(200))
      .body as ClientPastJob[];
    expect(past).toEqual([
      expect.objectContaining({
        id: jobId,
        status: "cancelled",
        skipped: false,
        feeCents: deposit,
        unpaid: null,
      }),
    ]);
  });

  test("is refused, not charged, when it has become late since they looked", async () => {
    const { client, jobId, deposit } = await bookedJob();
    testClock().set(SUNDAY_8_59AM);
    const { cancelTerms } = await clientJob(client, jobId);
    expect(cancelTerms!.feeCents).toBe(0);

    testClock().set(SUNDAY_9_01AM);
    const refused = await cancel(client, jobId, 0).expect(409);
    expect(refused.body.message).toBe(
      "Something changed just then. Please check it and try again.",
    );
    expect((await clientJob(client, jobId)).status).toBe("booked");
    await cancel(client, jobId, deposit).expect(200);
  });

  test("is only for the Job's own Client, once", async () => {
    const { office, asCory, jobId } = await bookedJob();
    const other = {
      name: "Ollie Other",
      email: "ollie@example.com",
      phone: "(646) 555-0199",
    };
    await submit(guestAsk({ contact: other })).expect(201);

    await cancel(await signIn(other.email), jobId, 0).expect(404);
    await cancel(asCory, jobId, 0).expect(403);
    await api()
      .post(`/api/jobs/mine/${jobId}/cancel`)
      .send({ feeCents: 0 })
      .expect(401);

    const client = await signIn(casey.email);
    await cancel(client, jobId, 0).expect(200);
    expect((await cancel(client, jobId, 0).expect(409)).body.message).toBe(
      "This clean is already cancelled.",
    );
    await office
      .post(`/api/jobs/${jobId}/cancel`)
      .send({ by: "empire", feeCents: 0 })
      .expect(409);
  });
});

describe("Office Staff cancelling", () => {
  test("on the Client's behalf follows the same policy, without emailing the Office", async () => {
    const { office, jobId, deposit } = await bookedJob();
    testClock().set(SUNDAY_9_01AM);
    const sentToOffice = testEmail().to("olive@example.com").length;

    const job = (
      await office
        .post(`/api/jobs/${jobId}/cancel`)
        .send({ by: "client", feeCents: deposit })
        .expect(200)
    ).body as OfficeJob;

    expect(job.status).toBe("cancelled");
    expect(job.cancellation).toMatchObject({
      by: "client",
      late: true,
      feeCents: deposit,
    });
    expect(refunded()).toEqual([]);
    expect(testEmail().to("olive@example.com")).toHaveLength(sentToOffice);
  });

  test("for Empire Cleaning refunds the Deposit in full, even after the Job has started", async () => {
    const { office, jobId, deposit } = await bookedJob();
    testClock().set(MONDAY_9_30AM);

    const job = (
      await office
        .post(`/api/jobs/${jobId}/cancel`)
        .send({
          by: "empire",
          feeCents: 0,
          reason: "Our crew's van broke down.",
        })
        .expect(200)
    ).body as OfficeJob;

    expect(job.cancellation).toMatchObject({
      by: "empire",
      late: false,
      feeCents: 0,
      reason: "Our crew's van broke down.",
    });
    expect(job.payment).toMatchObject({ paidCents: 0 });
    expect(refunded()).toEqual([deposit]);
    const email = testEmail().lastTo(casey.email);
    expect(email.text).toContain("we've had to cancel your clean.");
    expect(email.text).toContain("Where: 41-12 Austin St");
    expect(email.text).toContain("Our crew's van broke down.");
    expect(email.text).toContain("You won't be charged anything for it.");
  });

  test("is for Office Staff only, saying who it's down to", async () => {
    const { office, client, asCory, jobId } = await bookedJob();

    await client
      .post(`/api/jobs/${jobId}/cancel`)
      .send({ by: "empire", feeCents: 0 })
      .expect(403);
    await asCory
      .post(`/api/jobs/${jobId}/cancel`)
      .send({ by: "empire", feeCents: 0 })
      .expect(403);
    await office
      .post(`/api/jobs/${jobId}/cancel`)
      .send({ feeCents: 0 })
      .expect(400);
  });
});

describe("No Access", () => {
  test("keeps the Deposit as the fee, and the Job isn't Completed", async () => {
    const { office, client, asCory, jobId, deposit } = await bookedJob();
    testClock().set(MONDAY_9_30AM);

    const seen = (await noAccess(asCory, jobId).expect(200)).body as CleanerJob;

    expect(seen).toMatchObject({
      outcome: "no_access",
      canComplete: false,
      canRecordNoAccess: false,
      completion: null,
      noAccess: {
        recordedAt: MONDAY_9_30AM.toISOString(),
        recordedBy: { name: "Cory Cleaner", you: true },
        reason: "Nobody home and the gate was locked",
      },
    });
    expect(refunded()).toEqual([]);
    expect(testPayments().charges.map((c) => c.amount)).toEqual([deposit]);

    const job = await officeJob(office, jobId);
    expect(job).toMatchObject({
      status: "no_access",
      completion: null,
      cancelTerms: null,
      noAccess: { recordedBy: { name: "Cory Cleaner" }, feeCents: deposit },
      payment: { paidCents: deposit, owedCents: 0 },
    });
    expect((await clientJob(client, jobId)).noAccess).toMatchObject({
      feeCents: deposit,
      reason: "Nobody home and the gate was locked",
    });
    // and among their past cleans, for their Home to say that morning
    const past = (await client.get("/api/jobs/mine/past").expect(200))
      .body as ClientPastJob[];
    expect(past).toEqual([
      expect.objectContaining({
        id: jobId,
        status: "no_access",
        servicePlanId: null,
        feeCents: deposit,
        noAccess: {
          recordedAt: MONDAY_9_30AM.toISOString(),
          reason: "Nobody home and the gate was locked",
          feeCents: deposit,
        },
      }),
    ]);
    // the Schedule shows it as No Access
    const [monday] = (
      await office
        .get("/api/schedule?from=2026-01-12&to=2026-01-12")
        .expect(200)
    ).body as ScheduleDay[];
    expect(monday!.jobs.find((j) => j.id === jobId)?.status).toBe("no_access");

    const email = testEmail().lastTo(casey.email);
    expect(email.subject).toBe("We couldn't get in for your clean");
    expect(email.text).toContain('("Nobody home and the gate was locked")');
    expect(email.text).toContain("As with a late cancellation, your");
    expect(testEmail().lastTo("olive@example.com").subject).toBe(
      "Couldn't get in at 41-12 Austin St, 4B, Forest Hills, 11375",
    );

    // and it can't then be Completed, cancelled or recorded again
    await asCory
      .post(`/api/assignments/mine/${jobId}/complete`)
      .send({ condition: "moderate", reports: [] })
      .expect(409);
    await office
      .post(`/api/jobs/${jobId}/cancel`)
      .send({ by: "empire", feeCents: 0 })
      .expect(409);
    expect((await noAccess(asCory, jobId).expect(409)).body.message).toBe(
      "We already know the cleaner couldn't get in.",
    );
  });

  test("is for a Cleaner Confirmed on it, once the Job has started", async () => {
    const { office, client, jobId } = await bookedJob();
    const asDee = await signIn("dee@example.com");

    testClock().set(new Date("2026-01-12T13:59:00Z"));
    const before = (await signIn("cory@example.com"))
      .post(`/api/assignments/mine/${jobId}/no-access`)
      .send({ reason: "Locked out" });
    expect((await before.expect(409)).body.message).toBe(
      "This job hasn't started yet.",
    );

    testClock().set(MONDAY_9_30AM);
    await noAccess(asDee, jobId).expect(404);
    await noAccess(office, jobId).expect(403);
    await noAccess(client, jobId).expect(403);
    const asCory = await signIn("cory@example.com");
    await asCory
      .post(`/api/assignments/mine/${jobId}/no-access`)
      .send({ reason: " " })
      .expect(400);
  });

  // Needs attention drops a Job once it starts (assignments.test.ts)
  test("doesn't wait for the rest of the crew to Confirm", async () => {
    const { asCory, jobId } = await bookedJob({ crewSize: 2 });
    testClock().set(MONDAY_9_30AM);

    const job = (await asCory.get(`/api/assignments/mine/${jobId}`))
      .body as CleanerJob;
    expect(job.canComplete).toBe(false);
    expect(job.canRecordNoAccess).toBe(true);

    await noAccess(asCory, jobId).expect(200);
  });

  test("is refused for an Offered Assignment not yet Confirmed", async () => {
    const { office, jobId } = await bookedJob({ crewSize: 2 });
    const dee = (await office.get(`/api/jobs/${jobId}`)).body as OfficeJob;
    await office
      .post(`/api/jobs/${jobId}/assignments`)
      .send({ staffId: dee.cleaners.find((c) => c.name === "Dee Cleaner")!.id })
      .expect(201);
    testClock().set(MONDAY_9_30AM);

    const asDee = await signIn("dee@example.com");
    expect((await noAccess(asDee, jobId).expect(409)).body.message).toBe(
      "Confirm this job first.",
    );
  });
});
