import { formats } from "@empire-cleaning/models";
import { describe, expect, test } from "vitest";
import { eq } from "drizzle-orm";
import type {
  AcceptOutcome,
  CleanerJob,
  ClientJob,
  ClientJobDetail,
  ClientPayment,
  ClientPastJob,
  CompletionInput,
  Condition,
  JobPayOutcome,
  NeedsAttentionItem,
  OfficeJob,
  OfficeQuote,
  PriceList,
  ScheduleDay,
  SignedInAccount,
} from "@empire-cleaning/models";
import { db } from "#db";
import { confirmAssignment, offerAssignment } from "#features/assignments";
import { chaseProposedAdjustments, completeJob } from "#features/completion";
import { chargeAttempts, settleOpenPayments } from "#features/payments";
import { properties } from "#features/properties";
import { createStaff } from "#features/staff";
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
  setService,
  signInAsOffice,
  staffMember,
  submit,
} from "../../../tests/fixtures.ts";
import { SEEDED } from "#features/services";

const { formatMoney } = formats.en;

// the test clock starts at 4am on Monday 5 January 2026 in New York. Jobs
// here are at 9am on Monday the 12th (14:00 UTC), with "Inside the oven" on
// the Quote; tests complete them at 11am that day.
const MONDAY_11AM = new Date("2026-01-12T16:00:00Z");

// the placeholder Price List: $55 an hour, tax 8.875%. Half an hour's Add-on
// is $27.50 + $2.44 tax; an extra hour is $55 + $4.88.
const HALF_HOUR_ADD_ON = 2994;
const EXTRA_HOUR = 5988;
// what "Inside the oven" added to the Deep Clean quoted, tax included: half
// an hour more takes the price to the whole dollar $28 higher
const QUOTED_OVEN = 2800 + 249;

const keyOf = (list: PriceList, name: string) =>
  list.addOns.find((a) => a.name === name)!.key;

type Booked = {
  office: Agent;
  client: Agent;
  cory: Awaited<ReturnType<typeof staffMember>> & { agent: Agent };
  jobId: string;
  quote: OfficeQuote;
  list: PriceList;
};

/**
 * Casey's Deep Clean, Quoted with "Inside the oven" for one Cleaner, Cory,
 * accepted with a card entered there and then, and Cory Confirmed on it.
 */
const bookedJob = async ({
  crewSize = 1,
  depositPercent = 25,
  beforeQuote = async (_office: Agent): Promise<unknown> => undefined,
} = {}): Promise<Booked> => {
  const office = await signInAsOffice();
  await beforeQuote(office);
  const cory = await staffMember("Cory Cleaner");
  await staffMember("Dee Cleaner");
  const list = (await office.get("/api/price-list").expect(200))
    .body as PriceList;

  const { body } = await submit(guestAsk()).expect(201);
  const draft = (
    await office.post(`/api/quotes/${body.id}/revisions`).send({}).expect(201)
  ).body as OfficeQuote;
  await office
    .patch(`/api/quotes/${draft.id}/draft`)
    .send({
      addOns: [keyOf(list, "Inside the oven")],
      crewSize,
      depositPercent,
      validityDays: 7,
      proposedStart: { date: "2026-01-12", time: "09:00" },
      overrides: {},
    })
    .expect(200);
  const quote = (await office.post(`/api/quotes/${draft.id}/send`).expect(200))
    .body as OfficeQuote;

  const client = await signIn(casey.email);
  const outcome = (
    await client
      .post(`/api/quotes/mine/${quote.id}/accept`)
      .send({
        revisionId: quote.offer!.id,
        serviceKey: SEEDED.deep,
        paymentToken: testPayments().paymentToken(),
      })
      .expect(200)
  ).body as AcceptOutcome;
  expect(outcome.status).toBe("accepted");
  const [job] = (await client.get("/api/jobs/mine").expect(200))
    .body as ClientJob[];

  await office
    .post(`/api/jobs/${job!.id}/assignments`)
    .send({ staffId: cory.id })
    .expect(201);
  const agent = await cory.signIn();
  await confirmOffer(agent, job!.id);

  testClock().set(MONDAY_11AM);
  return {
    office,
    client,
    cory: { ...cory, agent },
    jobId: job!.id,
    quote,
    list,
  };
};

const deepOf = (quote: OfficeQuote) =>
  quote.offer!.options.find((o) => o.serviceKey === SEEDED.deep)!;

const complete = (
  agent: Agent,
  jobId: string,
  input: Partial<CompletionInput> = {},
) =>
  agent
    .post(`/api/assignments/mine/${jobId}/complete`)
    .send({ condition: "moderate", reports: [], ...input });

const officeJob = async (office: Agent, jobId: string) =>
  (await office.get(`/api/jobs/${jobId}`).expect(200)).body as OfficeJob;

const clientJob = async (client: Agent, jobId: string) =>
  (await client.get(`/api/jobs/mine/${jobId}`).expect(200))
    .body as ClientJobDetail;

const needsAttention = async (office: Agent) =>
  (await office.get("/api/dashboard/needs-attention").expect(200))
    .body as NeedsAttentionItem[];

const amounts = () => testPayments().charges.map((c) => c.amount);
const refunded = () => testPayments().refunds.map((r) => r.amount);

describe("completing a Job", () => {
  test("is only for a Cleaner Confirmed on it", async () => {
    const { office, jobId } = await bookedJob();
    const dee = await signIn("dee@example.com");

    await complete(dee, jobId).expect(404);
    await complete(office, jobId).expect(403);
    await api()
      .post(`/api/assignments/mine/${jobId}/complete`)
      .send({ condition: "moderate", reports: [] })
      .expect(401);
  });

  test("waits for the Cleaner to Confirm, the whole crew to be Confirmed, and the Job to start", async () => {
    const { office, cory, jobId } = await bookedJob({ crewSize: 2 });

    // it needs a second Cleaner: Unassigned
    const unassigned = await complete(cory.agent, jobId).expect(409);
    expect(unassigned.body.message).toMatch(
      /not everyone on this job has confirmed it/i,
    );
    expect(
      (
        (await cory.agent.get(`/api/assignments/mine/${jobId}`))
          .body as CleanerJob
      ).canComplete,
    ).toBe(false);

    // Eve is Offered it, before the Job, but hasn't Confirmed
    testClock().set(new Date("2026-01-12T13:00:00Z"));
    const eve = await staffMember("Eve Cleaner");
    await office
      .post(`/api/jobs/${jobId}/assignments`)
      .send({ staffId: eve.id })
      .expect(201);
    const asEve = await eve.signIn();
    expect((await complete(asEve, jobId).expect(409)).body.message).toMatch(
      /Confirm this job first./,
    );
    await confirmOffer(asEve, jobId);

    // not before it starts
    testClock().set(new Date("2026-01-12T13:59:00Z"));
    expect((await complete(cory.agent, jobId).expect(409)).body.message).toBe(
      "This job hasn't started yet.",
    );
    testClock().set(new Date("2026-01-12T14:00:00Z"));
    expect(
      (
        (await cory.agent.get(`/api/assignments/mine/${jobId}`))
          .body as CleanerJob
      ).canComplete,
    ).toBe(true);
    await complete(cory.agent, jobId).expect(200);
  });

  test("charges the Balance, emails a receipt and records the Condition", async () => {
    const { office, cory, jobId, quote } = await bookedJob();
    const deep = deepOf(quote);

    const seen = (
      await complete(cory.agent, jobId, { condition: "heavy" }).expect(200)
    ).body as CleanerJob;

    expect(seen).toMatchObject({
      outcome: "completed",
      canComplete: false,
      completion: {
        completedAt: MONDAY_11AM.toISOString(),
        completedBy: { name: "Cory Cleaner", you: true },
        condition: "heavy",
        reports: [],
      },
    });
    // the Deposit, then the rest
    expect(amounts()).toEqual([
      deep.depositCents,
      deep.totalCents - deep.depositCents,
    ]);

    const job = await officeJob(office, jobId);
    expect(job.status).toBe("completed");
    expect(job.completion).toMatchObject({
      completedBy: { id: cory.id, name: "Cory Cleaner" },
      condition: "heavy",
      adjustments: [],
    });
    expect(job.payment).toMatchObject({
      quotedCents: deep.totalCents,
      adjustmentsCents: 0,
      totalCents: deep.totalCents,
      paidCents: deep.totalCents,
      owedCents: 0,
      paymentMethod: "Test card ending 4242",
      unpaid: null,
    });
    const [property] = await db
      .select()
      .from(properties)
      .where(eq(properties.id, job.property.id));
    expect(property!.condition).toBe("heavy");

    const receipt = testEmail().lastTo(casey.email);
    expect(receipt.subject).toBe("Your clean is done: your receipt");
    expect(receipt.text).toContain(
      `http://localhost:5173/portal/jobs/${jobId}`,
    );
    expect(receipt.text).toMatch(/We've charged \$[\d,.]+ to your Test card/);
    // nothing changed the price: the total alone
    expect(receipt.text).not.toContain("Quoted price");

    // the Schedule shows it done
    const [monday] = (
      await office
        .get("/api/schedule?from=2026-01-12&to=2026-01-12")
        .expect(200)
    ).body as ScheduleDay[];
    expect(monday!.jobs.find((j) => j.id === jobId)?.status).toBe("completed");

    // and once only
    expect((await complete(cory.agent, jobId).expect(409)).body.message).toBe(
      "This clean is already done.",
    );
  });
});

describe("Adjustments", () => {
  test("take a quoted Add-on that wasn't done off at once, at what it added to the quoted price", async () => {
    const { cory, client, jobId, quote, list } = await bookedJob();
    const deep = deepOf(quote);

    await complete(cory.agent, jobId, {
      reports: [
        {
          kind: "add_on_not_done",
          addOnKey: keyOf(list, "Inside the oven"),
          reason: "The oven was in use",
        },
      ],
    }).expect(200);

    expect(amounts()[1]).toBe(
      deep.totalCents - QUOTED_OVEN - deep.depositCents,
    );
    const { completion } = await clientJob(client, jobId);
    expect(completion!.adjustments).toEqual([
      expect.objectContaining({
        kind: "add_on_not_done",
        addOnName: "Inside the oven",
        reason: "The oven was in use",
        status: "applied",
        totalCents: -QUOTED_OVEN,
      }),
    ]);
    expect(deep.addOns).toEqual([
      expect.objectContaining({ totalCents: QUOTED_OVEN }),
    ]);
    expect(testEmail().lastTo(casey.email).text).toContain("Quoted price");
    expect(testEmail().lastTo(casey.email).text).toContain(
      "Inside the oven, not done: -$30.49",
    );
  });

  test("take nothing off for a quoted Add-on not done when the price was the Minimum Charge", async () => {
    const { cory, jobId, quote, list } = await bookedJob({
      beforeQuote: (office) =>
        setService(office, "deep", { minimumChargeCents: 50_000 }),
    });
    const deep = deepOf(quote);

    await complete(cory.agent, jobId, {
      reports: [
        {
          kind: "add_on_not_done",
          addOnKey: keyOf(list, "Inside the oven"),
          reason: "The oven was in use",
        },
      ],
    }).expect(200);

    expect(deep.priceCents).toBe(50_000);
    expect(amounts()[1]).toBe(deep.totalCents - deep.depositCents);
  });

  test("refund a negative Balance", async () => {
    const { cory, jobId, quote, list } = await bookedJob({
      depositPercent: 100,
    });

    await complete(cory.agent, jobId, {
      reports: [
        {
          kind: "add_on_not_done",
          addOnKey: keyOf(list, "Inside the oven"),
          reason: "No access to the kitchen",
        },
      ],
    }).expect(200);

    expect(amounts()).toEqual([deepOf(quote).totalCents]);
    expect(refunded()).toEqual([QUOTED_OVEN]);
    expect(testEmail().lastTo(casey.email).text).toContain(
      "We've refunded $30.49",
    );
  });

  test("are priced from the Price List, never by the Cleaner, and increases wait for the Office", async () => {
    const { office, cory, client, jobId, quote, list } = await bookedJob();
    const deep = deepOf(quote);

    await complete(cory.agent, jobId, {
      reports: [
        {
          kind: "add_on_done",
          addOnKey: keyOf(list, "Inside the fridge"),
          reason: "The Client asked on the day",
        },
        { kind: "extra_time", hours: 1, reason: "Heavy grease in the kitchen" },
      ],
    }).expect(200);

    // charged at the quoted price meanwhile
    expect(amounts()[1]).toBe(deep.totalCents - deep.depositCents);
    const job = await officeJob(office, jobId);
    expect(job.completion!.adjustments).toEqual([
      expect.objectContaining({
        kind: "add_on_done",
        addOnName: "Inside the fridge",
        status: "reported",
        workedOutCents: 2750,
        totalCents: HALF_HOUR_ADD_ON,
      }),
      expect.objectContaining({
        kind: "extra_time",
        hours: 1,
        status: "reported",
        workedOutCents: 5500,
        totalCents: EXTRA_HOUR,
      }),
    ]);
    expect(await needsAttention(office)).toContainEqual(
      expect.objectContaining({
        kind: "adjustments_reported",
        since: MONDAY_11AM.toISOString(),
        count: 2,
      }),
    );

    // the Cleaner sees what they reported, but never a price
    const seen = (await cory.agent.get(`/api/assignments/mine/${jobId}`))
      .body as CleanerJob;
    expect(seen.completion!.reports).toHaveLength(2);
    expect(JSON.stringify(seen)).not.toMatch(/cents|price/i);

    // and the Client sees nothing still with the Office
    expect((await clientJob(client, jobId)).completion!.adjustments).toEqual(
      [],
    );
  });

  test("refuse Add-ons that can't be reported that way", async () => {
    const { cory, jobId, list } = await bookedJob();
    const oven = keyOf(list, "Inside the oven");
    const fridge = keyOf(list, "Inside the fridge");

    const onQuote = await complete(cory.agent, jobId, {
      reports: [{ kind: "add_on_done", addOnKey: oven, reason: "x" }],
    }).expect(409);
    expect(onQuote.body.message).toBe("That extra can't be added to this job.");
    const notOnQuote = await complete(cory.agent, jobId, {
      reports: [{ kind: "add_on_not_done", addOnKey: fridge, reason: "x" }],
    }).expect(409);
    expect(notOnQuote.body.message).toBe("That extra isn't on this job.");
    await complete(cory.agent, jobId, {
      reports: [{ kind: "extra_time", hours: 0.3, reason: "x" }],
    }).expect(400);
    await complete(cory.agent, jobId, {
      reports: [{ kind: "extra_time", hours: 1, reason: " " }],
    }).expect(400);
  });

  test("can only add an Add-on that goes with the Job's Service", async () => {
    const { cory, jobId, list } = await bookedJob({
      beforeQuote: async (office) => {
        const current = (await office.get("/api/price-list").expect(200))
          .body as PriceList;
        await office
          .put("/api/price-list")
          .send({
            ...current,
            addOns: current.addOns.map((a) =>
              a.name === "Inside the fridge"
                ? { ...a, serviceKeys: [SEEDED.standard] }
                : a,
            ),
          })
          .expect(200);
      },
    });

    const mine = (await cory.agent.get(`/api/assignments/mine/${jobId}`))
      .body as CleanerJob;
    expect(mine.reportable!.others.map((a) => a.name)).not.toContain(
      "Inside the fridge",
    );
    const refused = await complete(cory.agent, jobId, {
      reports: [
        {
          kind: "add_on_done",
          addOnKey: keyOf(list, "Inside the fridge"),
          reason: "Asked on the day",
        },
      ],
    }).expect(409);
    expect(refused.body.message).toBe("That extra can't be added to this job.");
  });

  test("proposed by the Office are charged once the Client approves, with a receipt", async () => {
    const { office, cory, client, jobId, quote, list } = await bookedJob();
    const deep = deepOf(quote);
    await complete(cory.agent, jobId, {
      reports: [
        {
          kind: "add_on_done",
          addOnKey: keyOf(list, "Inside the fridge"),
          reason: "The Client asked on the day",
        },
        { kind: "extra_time", hours: 1, reason: "Heavy grease" },
      ],
    }).expect(200);
    const [fridge, time] = (await officeJob(office, jobId)).completion!
      .adjustments;

    // only Office Staff review them
    await client
      .post(`/api/jobs/${jobId}/adjustments/${time!.id}/propose`)
      .send({})
      .expect(403);

    // at the worked-out price
    await office
      .post(`/api/jobs/${jobId}/adjustments/${time!.id}/propose`)
      .send({})
      .expect(200);
    const proposal = testEmail().lastTo(casey.email);
    expect(proposal.subject).toBe(
      "Please approve a price change on your clean",
    );
    expect(proposal.text).toContain("1 more hour (Heavy grease)");
    expect(proposal.text).toContain("$59.88");
    // true however the Client pays: by card, or on a weekly Bill (#244 #5)
    expect(proposal.text).toContain(
      "you only pay it if you approve it. Please approve or decline it by",
    );
    expect(proposal.text).toContain(`/portal/jobs/${jobId}`);

    // at a price the Office sets, which needs a reason
    await office
      .post(`/api/jobs/${jobId}/adjustments/${fridge!.id}/propose`)
      .send({ priceCents: 2000 })
      .expect(400);
    const after = (
      await office
        .post(`/api/jobs/${jobId}/adjustments/${fridge!.id}/propose`)
        .send({ priceCents: 2000, reason: "Goodwill" })
        .expect(200)
    ).body as OfficeJob;
    expect(after.completion!.adjustments[0]).toMatchObject({
      status: "proposed",
      priceCents: 2000,
      taxCents: 178,
      totalCents: 2178,
      officeReason: "Goodwill",
      lapsesAt: "2026-01-19T16:00:00.000Z",
    });
    await office
      .post(`/api/jobs/${jobId}/adjustments/${fridge!.id}/propose`)
      .send({})
      .expect(409);

    const past = (await client.get("/api/jobs/mine/past").expect(200))
      .body as ClientPastJob[];
    expect(past).toEqual([
      expect.objectContaining({
        id: jobId,
        status: "completed",
        skipped: false,
        feeCents: 0,
        // what each is, what it adds and by when, for their Home to say
        waiting: [
          expect.objectContaining({
            id: fridge!.id,
            kind: "add_on_done",
            addOnName: "Inside the fridge",
            totalCents: 2178,
            lapsesAt: "2026-01-19T16:00:00.000Z",
          }),
          expect.objectContaining({
            id: time!.id,
            kind: "extra_time",
            hours: 1,
            totalCents: 5988,
          }),
        ],
        noAccess: null,
        unpaid: null,
      }),
    ]);

    // approving charges it, declining doesn't
    const approved = (
      await client
        .post(`/api/jobs/mine/${jobId}/adjustments/${time!.id}/approve`)
        .expect(200)
    ).body as ClientJobDetail;
    expect(amounts().at(-1)).toBe(EXTRA_HOUR);
    expect(approved.completion!.payment).toMatchObject({
      totalCents: deep.totalCents + EXTRA_HOUR,
      owedCents: 0,
    });
    expect(testEmail().lastTo(casey.email).subject).toBe(
      "Your receipt for a price change",
    );
    await client
      .post(`/api/jobs/mine/${jobId}/adjustments/${fridge!.id}/decline`)
      .expect(200);
    await client
      .post(`/api/jobs/mine/${jobId}/adjustments/${fridge!.id}/approve`)
      .expect(409);
    expect(amounts()).toHaveLength(3);
  });

  test("the Office dismisses are never shown to the Client or charged", async () => {
    const { office, cory, client, jobId } = await bookedJob();
    await complete(cory.agent, jobId, {
      reports: [{ kind: "extra_time", hours: 0.5, reason: "Ran over" }],
    }).expect(200);
    const [time] = (await officeJob(office, jobId)).completion!.adjustments;

    await office
      .post(`/api/jobs/${jobId}/adjustments/${time!.id}/dismiss`)
      .send({ reason: "Our estimate was short" })
      .expect(200);

    // when, for the Office's History to say
    expect(
      (await officeJob(office, jobId)).completion!.adjustments[0],
    ).toMatchObject({
      status: "dismissed",
      dismissedAt: testClock().now().toISOString(),
    });
    expect((await clientJob(client, jobId)).completion!.adjustments).toEqual(
      [],
    );
    expect(await needsAttention(office)).not.toContainEqual(
      expect.objectContaining({ kind: "adjustments_reported" }),
    );
    expect(amounts()).toHaveLength(2);
  });

  test("lapse after 7 days unanswered, with a reminder 2 days before", async () => {
    const { office, cory, client, jobId } = await bookedJob();
    await complete(cory.agent, jobId, {
      reports: [{ kind: "extra_time", hours: 1, reason: "Ran over" }],
    }).expect(200);
    const [time] = (await officeJob(office, jobId)).completion!.adjustments;
    await office
      .post(`/api/jobs/${jobId}/adjustments/${time!.id}/propose`)
      .send({})
      .expect(200);
    const sent = testEmail().sent.length;

    testClock().set(new Date("2026-01-17T15:59:00Z"));
    await chaseProposedAdjustments();
    expect(testEmail().sent).toHaveLength(sent);

    testClock().set(new Date("2026-01-17T16:00:00Z"));
    await chaseProposedAdjustments();
    await chaseProposedAdjustments();
    expect(testEmail().sent).toHaveLength(sent + 1);
    expect(testEmail().lastTo(casey.email).subject).toBe(
      "Reminder: please approve a price change on your clean",
    );

    testClock().set(new Date("2026-01-19T16:00:00Z"));
    // too late, even before the timer lapses it
    expect(
      (
        await client
          .post(`/api/jobs/mine/${jobId}/adjustments/${time!.id}/approve`)
          .expect(409)
      ).body.message,
    ).toBe("It wasn't answered in time, so you won't pay it.");
    await chaseProposedAdjustments();
    expect(
      (await clientJob(client, jobId)).completion!.adjustments[0]!.status,
    ).toBe("lapsed");
    expect(amounts()).toHaveLength(2);
  });
});

describe("an Unpaid Job", () => {
  test("is one whose Balance couldn't be charged: the Client is emailed and the Office told", async () => {
    const { office, cory, client, jobId, quote } = await bookedJob();
    const deep = deepOf(quote);
    testPayments().failCharges("card_declined");

    await complete(cory.agent, jobId).expect(200);

    const job = await officeJob(office, jobId);
    expect(job.payment).toMatchObject({
      owedCents: deep.totalCents - deep.depositCents,
      unpaid: {
        since: MONDAY_11AM.toISOString(),
        kind: "declined",
        why: null,
      },
    });
    expect(testEmail().lastTo(casey.email).subject).toBe(
      "We couldn't take your payment",
    );
    expect(await needsAttention(office)).toContainEqual(
      expect.objectContaining({
        kind: "job_unpaid",
        since: MONDAY_11AM.toISOString(),
        unpaid: "declined",
        owedCents: deep.totalCents - deep.depositCents,
      }),
    );
    expect(
      ((await client.get("/api/jobs/mine/past")).body as ClientPastJob[])[0]!
        .unpaid,
    ).toMatchObject({ kind: "declined" });

    // retrying with the same card still fails
    expect(
      (await client.post(`/api/jobs/mine/${jobId}/balance/retry`).expect(409))
        .body.message,
    ).toMatch(/still didn't go through/);
  });

  test("is retried when the Client saves a new Payment Method", async () => {
    const { office, cory, client, jobId, quote } = await bookedJob();
    const deep = deepOf(quote);
    testPayments().failCharges();
    await complete(cory.agent, jobId).expect(200);
    testPayments().failCharges(null);

    const form = (await client.post("/api/payment-methods/mine/card-form"))
      .body as { secret: string };
    await client
      .put("/api/payment-methods/mine")
      .send({ token: form.secret })
      .expect(200);

    expect(amounts()).toEqual([
      deep.depositCents,
      deep.totalCents - deep.depositCents,
    ]);
    expect((await officeJob(office, jobId)).payment!.unpaid).toBe(null);
    expect(await needsAttention(office)).not.toContainEqual(
      expect.objectContaining({ kind: "job_unpaid" }),
    );
    // its price didn't change, so nothing says it did
    const told = testEmail().lastTo(casey.email);
    expect(told.subject).toBe("Your payment went through");
    expect(told.text).toContain(
      `We've charged ${formatMoney(deep.totalCents - deep.depositCents)} to your`,
    );
    expect(told.text).not.toContain("corrected");
  });

  test("can be retried by the Client or the Office", async () => {
    const { office, cory, client, jobId } = await bookedJob();
    testPayments().failCharges();
    await complete(cory.agent, jobId).expect(200);
    testPayments().failCharges(null);

    await client.post(`/api/jobs/mine/${jobId}/balance/retry`).expect(200);
    expect((await clientJob(client, jobId)).completion!.payment.unpaid).toBe(
      null,
    );
    // nothing left to retry
    await office.post(`/api/jobs/${jobId}/balance/retry`).expect(200);
    expect(amounts()).toHaveLength(2);
  });

  // #241, finding 1
  // #533: no form pays a Job by hand, and the Client's try again waits on
  // the charge, as every retry does (chargeSaved). Meanwhile it's no error:
  // the clean says it's still going through, as a Bill does (#508's review
  // F26)
  test("is one whose Balance is still processing, and the Client trying again takes nothing more until it's through", async () => {
    const { office, cory, client, jobId, quote } = await bookedJob();
    const deep = deepOf(quote);
    testPayments().failCharges("processing");
    await complete(cory.agent, jobId).expect(200);
    testPayments().failCharges(null);
    expect((await officeJob(office, jobId)).payment!.unpaid).toMatchObject({
      kind: "waiting",
    });
    const asked = testPayments().paymentAttempts.length;

    const still = (
      await client.post(`/api/jobs/mine/${jobId}/balance/retry`).expect(200)
    ).body as JobPayOutcome;
    expect(still).toMatchObject({
      status: "done",
      job: { payment: { unpaid: { kind: "waiting" } } },
    });
    expect(testPayments().paymentAttempts).toHaveLength(asked);

    testPayments().clearCharges();
    await client.post(`/api/jobs/mine/${jobId}/balance/retry`).expect(200);
    expect(testPayments().paymentAttempts).toHaveLength(asked);
    expect(amounts()).toEqual([
      deep.depositCents,
      deep.totalCents - deep.depositCents,
    ]);
  });

  // the card was tried again, but the provider left the charge processing:
  // it may yet be taken or declined, so it's neither said to be paid nor an
  // error, and once through it's paid (#508's review F26)
  test("is one the Client's try again leaves processing, said to be going through, not paid", async () => {
    const { office, cory, client, jobId, quote } = await bookedJob();
    const deep = deepOf(quote);
    testPayments().failCharges();
    await complete(cory.agent, jobId).expect(200);
    testPayments().failCharges("processing");

    const tried = (
      await client.post(`/api/jobs/mine/${jobId}/balance/retry`).expect(200)
    ).body as JobPayOutcome;

    expect(tried).toMatchObject({
      status: "done",
      job: { payment: { unpaid: { kind: "waiting" } } },
    });

    testPayments().clearCharges();
    testClock().advance({ minutes: 15 });
    await settleOpenPayments();
    expect((await officeJob(office, jobId)).payment!.unpaid).toBe(null);
    expect(amounts()).toEqual([
      deep.depositCents,
      deep.totalCents - deep.depositCents,
    ]);
  });

  test("is one whose Balance the provider took but whose reply was lost, and retrying it takes nothing more", async () => {
    const { office, cory, client, jobId, quote } = await bookedJob();
    const deep = deepOf(quote);
    testPayments().loseNextReply();

    await complete(cory.agent, jobId).expect(200);
    expect((await officeJob(office, jobId)).payment!.unpaid).toMatchObject({
      kind: "waiting",
    });

    await client.post(`/api/jobs/mine/${jobId}/balance/retry`).expect(200);
    expect(amounts()).toEqual([
      deep.depositCents,
      deep.totalCents - deep.depositCents,
    ]);
    expect((await officeJob(office, jobId)).payment).toMatchObject({
      owedCents: 0,
      unpaid: null,
    });
  });

  // #241: nobody has to try again
  test("is one whose Balance reply was lost: a quarter of an hour on, open payments settle it once, and the Client is told", async () => {
    const { office, cory, jobId, quote } = await bookedJob();
    const deep = deepOf(quote);
    testPayments().loseNextReply();
    await complete(cory.agent, jobId).expect(200);

    await settleOpenPayments();
    expect((await officeJob(office, jobId)).payment!.unpaid).not.toBeNull();

    testClock().advance({ minutes: 15 });
    await settleOpenPayments();
    await settleOpenPayments();
    expect(amounts()).toEqual([
      deep.depositCents,
      deep.totalCents - deep.depositCents,
    ]);
    expect((await officeJob(office, jobId)).payment).toMatchObject({
      owedCents: 0,
      unpaid: null,
    });
    expect(testEmail().lastTo(casey.email).subject).toBe(
      "Your payment went through",
    );
  });

  test("is one Unpaid while the provider was down: open payments charge it once it's back", async () => {
    const { office, cory, jobId } = await bookedJob();
    testPayments().goDown();
    await complete(cory.agent, jobId).expect(200);
    testPayments().goDown(false);
    // nothing for the Client to do: we try again ourselves
    const emails = testEmail().to(casey.email);
    expect(emails.map((e) => e.subject)).not.toContain(
      "We couldn't take your payment",
    );
    expect(emails.at(-1)!.text).not.toContain("update your card");

    testClock().advance({ minutes: 15 });
    await settleOpenPayments();
    expect((await officeJob(office, jobId)).payment).toMatchObject({
      owedCents: 0,
      unpaid: null,
    });
    expect(amounts()).toHaveLength(2);
  });

  // #534, F13: a retry sent the attempt's request again, which names the
  // card it was first asked on. One that named another card isn't sent
  // again: a quarter hour after it was last sent, so it can't still be
  // running at the provider, it's looked up, and the card saved now is
  // asked (https://docs.stripe.com/error-low-level#content-errors)
  test("is one Unpaid while the provider was down, then charged on the card the Client saves, a quarter hour after it was last tried", async () => {
    const { cory, client, jobId } = await bookedJob();
    testPayments().goDown();
    await complete(cory.agent, jobId).expect(200);
    testClock().advance({ minutes: 15 });
    // the Clock sends it again, on the card it was asked on, and still
    // hears nothing
    await settleOpenPayments();
    testPayments().goDown(false);
    const before = testPayments().charges.length;

    testClock().advance({ minutes: 5 });
    const form = (
      await client.post("/api/payment-methods/mine/card-form").expect(200)
    ).body as { secret: string };
    testPayments().fillCardForm(form.secret, "mastercard");
    await client
      .put("/api/payment-methods/mine")
      .send({ token: form.secret })
      .expect(200);
    expect(testPayments().charges).toHaveLength(before);

    testClock().advance({ minutes: 10 });
    await settleOpenPayments();
    const saved = testPayments().paymentMethods.at(-1)!;
    expect(testPayments().charges.slice(before)).toEqual([
      expect.objectContaining({ paymentMethodId: saved.paymentMethodId }),
    ]);
  });

  test("is one declined once the provider is back: the Client is told then", async () => {
    const { cory, jobId } = await bookedJob();
    testPayments().goDown();
    await complete(cory.agent, jobId).expect(200);
    testPayments().goDown(false);
    testPayments().failCharges();

    testClock().advance({ minutes: 15 });
    await settleOpenPayments();
    expect(testEmail().lastTo(casey.email).subject).toBe(
      "We couldn't take your payment",
    );
  });

  test("is one declined: open payments leave it for a new card", async () => {
    const { office, cory, jobId } = await bookedJob();
    testPayments().failCharges();
    await complete(cory.agent, jobId).expect(200);
    testPayments().failCharges(null);

    testClock().advance({ minutes: 15 });
    await settleOpenPayments();
    expect((await officeJob(office, jobId)).payment!.unpaid).toMatchObject({
      kind: "declined",
    });
    expect(amounts()).toHaveLength(1);
  });

  // #241, finding 5
  test("is one whose settling failed: it's Completed all the same, and retrying takes the Balance once", async () => {
    const { office, cory, jobId, quote } = await bookedJob();
    const deep = deepOf(quote);

    await refusingInserts("charges", () =>
      complete(cory.agent, jobId).expect(200),
    );
    const job = await officeJob(office, jobId);
    expect(job.status).toBe("completed");
    expect(job.payment!.unpaid).not.toBeNull();
    expect(testEmail().lastTo(casey.email).subject).toMatch(/receipt/i);

    await office.post(`/api/jobs/${jobId}/balance/retry`).expect(200);
    expect(amounts()).toEqual([
      deep.depositCents,
      deep.totalCents - deep.depositCents,
    ]);
    expect((await officeJob(office, jobId)).payment).toMatchObject({
      owedCents: 0,
      unpaid: null,
    });
  });

  test("includes one whose approved increase couldn't be charged", async () => {
    const { office, cory, client, jobId } = await bookedJob();
    await complete(cory.agent, jobId, {
      reports: [{ kind: "extra_time", hours: 1, reason: "Ran over" }],
    }).expect(200);
    const [time] = (await officeJob(office, jobId)).completion!.adjustments;
    await office
      .post(`/api/jobs/${jobId}/adjustments/${time!.id}/propose`)
      .send({})
      .expect(200);
    testPayments().failCharges();

    const after = (
      await client
        .post(`/api/jobs/mine/${jobId}/adjustments/${time!.id}/approve`)
        .expect(200)
    ).body as ClientJobDetail;

    expect(after.completion!.payment).toMatchObject({
      owedCents: EXTRA_HOUR,
      unpaid: { kind: "declined" },
    });
  });
});

// #534 Q7: the Balance, charged without the Client there, that their bank
// wants them to approve, which they do on the Job's page
describe("a Job's payment the Client's bank wants them to approve", () => {
  // Casey's clean, done, with a card saved whose bank always asks
  const doneOnApprovalCard = async () => {
    const booked = await bookedJob();
    const form = (
      await booked.client
        .post("/api/payment-methods/mine/card-form")
        .expect(200)
    ).body as { secret: string };
    testPayments().fillCardForm(form.secret, "alwaysApproval");
    await booked.client
      .put("/api/payment-methods/mine")
      .send({ token: form.secret })
      .expect(200);
    await complete(booked.cory.agent, booked.jobId).expect(200);
    const deep = deepOf(booked.quote);
    return {
      ...booked,
      deep,
      pay: () =>
        booked.client
          .post(`/api/jobs/mine/${booked.jobId}/balance/retry`)
          .expect(200)
          .then((r) => r.body as JobPayOutcome),
      finish: (approved: boolean) =>
        booked.client
          .post(`/api/jobs/mine/${booked.jobId}/balance/finish`)
          .send({ approved })
          .expect(200)
          .then((r) => r.body as ClientJobDetail),
      // not approved: nothing taken, said so, as a Bill's page says it
      refuse: () =>
        booked.client
          .post(`/api/jobs/mine/${booked.jobId}/balance/finish`)
          .send({ approved: false })
          .expect(409)
          .then((r) => r.body as { message: string; kind?: string }),
    };
  };

  test("is Unpaid for them to approve, emailed so, and paid once they approve it on its page", async () => {
    const { office, jobId, deep, pay, finish } = await doneOnApprovalCard();
    expect((await officeJob(office, jobId)).payment!.unpaid).toMatchObject({
      kind: "approve",
      why: null,
    });
    const told = testEmail().lastTo(casey.email);
    expect(told.subject).toBe("Please approve your payment");
    expect(told.html).toContain(">Approve payment<");
    const asked = testPayments().paymentAttempts.length;

    // the payment their bank stopped, confirmed again with them there
    expect(await pay()).toEqual({
      status: "needs_approval",
      secret: expect.any(String),
    });
    expect(testPayments().paymentAttempts).toHaveLength(asked);

    const paid = await finish(true);
    expect(paid.completion!.payment.unpaid).toBe(null);
    expect(amounts()).toEqual([
      deep.depositCents,
      deep.totalCents - deep.depositCents,
    ]);
  });

  test("turned down at their bank, takes nothing and is called off, and the next press starts afresh", async () => {
    const { office, jobId, deep, pay, finish, refuse } =
      await doneOnApprovalCard();
    const first = await pay();
    if (first.status !== "needs_approval") throw new Error("not asked");
    testPayments().requireApproval("refused");
    // still owed from when their bank first asked, and turned down when
    // they said no, as the Office reads it (#534's UX review U18, critical
    // review C13)
    const { since } = (await officeJob(office, jobId)).payment!.unpaid!;
    testClock().advance({ hours: 3 });

    expect(await refuse()).toEqual({
      message:
        "Your payment wasn't approved, so nothing was taken. Please try again, or use another card.",
      kind: "approve",
    });
    expect((await officeJob(office, jobId)).payment!.unpaid).toMatchObject({
      kind: "refused",
      since,
      refusedAt: testClock().now().toISOString(),
    });
    expect(amounts()).toEqual([deep.depositCents]);
    expect(testPayments().canceled).toContain(
      first.secret.replace(/_secret$/, ""),
    );

    testPayments().requireApproval(null);
    const asked = testPayments().paymentAttempts.length;
    const again = await pay();
    expect(again).toEqual({
      status: "needs_approval",
      secret: expect.any(String),
    });
    expect(again).not.toEqual(first);
    expect(testPayments().paymentAttempts).toHaveLength(asked + 1);
    expect((await finish(true)).completion!.payment.unpaid).toBe(null);
    expect(amounts()).toEqual([
      deep.depositCents,
      deep.totalCents - deep.depositCents,
    ]);
  });

  // C10 in critical-review-payment-truth.md: a declined Job's retry is one
  // made with them there, which their bank may now ask them to approve.
  // Days on, it's still owed from the decline, as the lists sort it (C13)
  test("tried again days after a decline, then turned down at their bank, says it was refused, still owed from the decline", async () => {
    const { office, cory, client, jobId, quote } = await bookedJob();
    testPayments().failCharges();
    await complete(cory.agent, jobId).expect(200);
    testPayments().failCharges(null);
    const declined = (await officeJob(office, jobId)).payment!.unpaid!;
    expect(declined.kind).toBe("declined");
    testClock().advance({ days: 3 });
    testPayments().savedCardsAsk();

    const asked = (
      await client.post(`/api/jobs/mine/${jobId}/balance/retry`).expect(200)
    ).body as JobPayOutcome;
    expect(asked.status).toBe("needs_approval");
    testPayments().requireApproval("refused");
    const refused = await client
      .post(`/api/jobs/mine/${jobId}/balance/finish`)
      .send({ approved: false })
      .expect(409);

    expect(refused.body).toEqual({
      message:
        "Your payment wasn't approved, so nothing was taken. Please try again, or use another card.",
      kind: "approve",
    });
    expect((await officeJob(office, jobId)).payment!.unpaid).toMatchObject({
      kind: "refused",
      since: declined.since,
      refusedAt: testClock().now().toISOString(),
    });
    expect(amounts()).toEqual([deepOf(quote).depositCents]);
  });

  // critical review C14: turned down, then days on tried again on its page.
  // While their bank asks again, nobody has turned anything down since, so
  // the Office still reads the day they said no, not when it was owed
  test("turned down at their bank, then days on tried again and left, is still dated from the day they said no", async () => {
    const { office, jobId, pay, refuse } = await doneOnApprovalCard();
    testClock().advance({ days: 1 });
    const first = await pay();
    if (first.status !== "needs_approval") throw new Error("not asked");
    testPayments().requireApproval("refused");
    await refuse();
    const refused = (await officeJob(office, jobId)).payment!.unpaid!;
    expect(refused).toMatchObject({
      kind: "refused",
      refusedAt: testClock().now().toISOString(),
    });

    testClock().advance({ days: 2 });
    testPayments().requireApproval("pending");
    expect((await pay()).status).toBe("needs_approval");
    expect((await officeJob(office, jobId)).payment!.unpaid).toMatchObject({
      kind: "refused",
      refusedAt: refused.refusedAt,
    });

    // left, the Clock calls it off and asks their bank again without them,
    // so it's theirs to approve once more (C12)
    testClock().advance({ minutes: 20 });
    await settleOpenPayments();
    expect((await officeJob(office, jobId)).payment!.unpaid).toMatchObject({
      kind: "approve",
    });
  });

  test("left waiting on their bank, is held a quarter hour, then the Office's retry asks again", async () => {
    const { office, jobId, deep, pay } = await doneOnApprovalCard();
    await pay();
    testPayments().requireApproval("pending");
    const asked = testPayments().paymentAttempts.length;

    await office.post(`/api/jobs/${jobId}/balance/retry`);
    expect(testPayments().paymentAttempts).toHaveLength(asked);
    expect((await officeJob(office, jobId)).payment!.unpaid).toMatchObject({
      kind: "approve",
    });

    testClock().advance({ minutes: 16 });
    await office.post(`/api/jobs/${jobId}/balance/retry`);
    expect(testPayments().paymentAttempts).toHaveLength(asked + 1);
    expect((await officeJob(office, jobId)).payment!.unpaid).toMatchObject({
      kind: "approve",
    });
    expect(amounts()).toEqual([deep.depositCents]);
  });

  test("left waiting on their bank, is paid by a card they save a quarter hour on", async () => {
    const { office, client, jobId, deep, pay } = await doneOnApprovalCard();
    await pay();
    testPayments().requireApproval("pending");

    testClock().advance({ minutes: 16 });
    const form = (
      await client.post("/api/payment-methods/mine/card-form").expect(200)
    ).body as { secret: string };
    await client
      .put("/api/payment-methods/mine")
      .send({ token: form.secret })
      .expect(200);

    expect((await officeJob(office, jobId)).payment!.unpaid).toBe(null);
    expect(amounts()).toEqual([
      deep.depositCents,
      deep.totalCents - deep.depositCents,
    ]);
  });
});

describe("Office Staff correcting a completion", () => {
  test("change an Adjustment's price, charging or refunding the difference", async () => {
    const { office, cory, jobId, list } = await bookedJob();
    await complete(cory.agent, jobId, {
      reports: [
        {
          kind: "add_on_not_done",
          addOnKey: keyOf(list, "Inside the oven"),
          reason: "Oven in use",
        },
      ],
    }).expect(200);
    const [oven] = (await officeJob(office, jobId)).completion!.adjustments;

    await office
      .patch(`/api/jobs/${jobId}/adjustments/${oven!.id}`)
      .send({ priceCents: 1000 })
      .expect(400);
    // a smaller reduction: the Client pays the difference
    const after = (
      await office
        .patch(`/api/jobs/${jobId}/adjustments/${oven!.id}`)
        .send({ priceCents: 1000, reason: "Part of it was done" })
        .expect(200)
    ).body as OfficeJob;

    expect(after.completion!.adjustments[0]).toMatchObject({
      priceCents: -1000,
      taxCents: -89,
      totalCents: -1089,
      officeReason: "Part of it was done",
    });
    expect(amounts().at(-1)).toBe(QUOTED_OVEN - 1089);
    expect(testEmail().lastTo(casey.email).subject).toBe(
      "We've corrected the price of your clean",
    );
  });

  test("lower an approved increase but never raise it", async () => {
    const { office, cory, client, jobId } = await bookedJob();
    await complete(cory.agent, jobId, {
      reports: [{ kind: "extra_time", hours: 1, reason: "Ran over" }],
    }).expect(200);
    const [time] = (await officeJob(office, jobId)).completion!.adjustments;
    await office
      .post(`/api/jobs/${jobId}/adjustments/${time!.id}/propose`)
      .send({})
      .expect(200);
    await client
      .post(`/api/jobs/mine/${jobId}/adjustments/${time!.id}/approve`)
      .expect(200);

    await office
      .patch(`/api/jobs/${jobId}/adjustments/${time!.id}`)
      .send({ priceCents: 6000, reason: "More" })
      .expect(409);
    await office
      .patch(`/api/jobs/${jobId}/adjustments/${time!.id}`)
      .send({ priceCents: 2750, reason: "Half was our fault" })
      .expect(200);
    expect(refunded()).toEqual([EXTRA_HOUR - 2994]);

    // the Client's Payments page names what each was for
    const history = (await client.get("/api/payments/mine").expect(200))
      .body as ClientPayment[];
    expect(history.find((p) => p.kind === "adjustment")).toMatchObject({
      amountCents: EXTRA_HOUR,
      item: "1 more hour",
    });
    expect(history.find((p) => p.kind === "refund")).toMatchObject({
      amountCents: -(EXTRA_HOUR - 2994),
      item: "1 more hour, price corrected",
    });
  });

  test("remove an Adjustment", async () => {
    const { office, cory, jobId, list } = await bookedJob();
    await complete(cory.agent, jobId, {
      reports: [
        {
          kind: "add_on_not_done",
          addOnKey: keyOf(list, "Inside the oven"),
          reason: "Wrong Job",
        },
      ],
    }).expect(200);
    const [oven] = (await officeJob(office, jobId)).completion!.adjustments;

    await office
      .delete(`/api/jobs/${jobId}/adjustments/${oven!.id}`)
      .expect(200);

    expect(amounts().at(-1)).toBe(QUOTED_OVEN);
    expect((await officeJob(office, jobId)).completion!.adjustments).toEqual(
      [],
    );
  });

  test("correct the Condition reported", async () => {
    const { office, cory, jobId } = await bookedJob();
    await complete(cory.agent, jobId, { condition: "heavy" }).expect(200);

    const after = (
      await office
        .patch(`/api/jobs/${jobId}/completion`)
        .send({ condition: "light" })
        .expect(200)
    ).body as OfficeJob;

    expect(after.completion!.condition).toBe("light");
    const [property] = await db
      .select()
      .from(properties)
      .where(eq(properties.id, after.property.id));
    expect(property!.condition).toBe("light");
  });

  test("undo it, refunding all but the Deposit, so it can be completed again", async () => {
    const { office, cory, client, jobId, quote } = await bookedJob();
    const deep = deepOf(quote);
    await complete(cory.agent, jobId, { condition: "heavy" }).expect(200);

    const after = (
      await office.delete(`/api/jobs/${jobId}/completion`).expect(200)
    ).body as OfficeJob;

    expect(after).toMatchObject({ status: "booked", completion: null });
    expect(refunded()).toEqual([deep.totalCents - deep.depositCents]);
    const [property] = await db
      .select()
      .from(properties)
      .where(eq(properties.id, after.property.id));
    expect(property!.condition).toBe("moderate");
    expect(testEmail().lastTo(casey.email).subject).toBe(
      "A correction to your clean",
    );
    expect((await clientJob(client, jobId)).status).toBe("booked");

    await complete(cory.agent, jobId).expect(200);
    expect(amounts().at(-1)).toBe(deep.totalCents - deep.depositCents);
  });

  // #534, F1: owing nothing now, the Job is never settled through
  // chargeSaved, so what the lost reply took is never found or given back
  test("undo one whose Balance reply was lost, and what it took is given back", async () => {
    const { office, cory, jobId, quote } = await bookedJob();
    const deep = deepOf(quote);
    testPayments().loseNextReply();
    await complete(cory.agent, jobId).expect(200);
    await office.delete(`/api/jobs/${jobId}/completion`).expect(200);

    testClock().advance({ minutes: 15 });
    await settleOpenPayments();
    await settleOpenPayments();
    expect(amounts()).toEqual([
      deep.depositCents,
      deep.totalCents - deep.depositCents,
    ]);
    expect(refunded()).toEqual([deep.totalCents - deep.depositCents]);
  });

  // #534, review F10: the Clock sent it again a minute ago, so it may still
  // be on its way, however long since it was first asked
  test("undo one whose Balance the Clock sent again, unheard, and it waits a quarter hour from that send", async () => {
    const { office, cory, jobId, quote } = await bookedJob();
    const deep = deepOf(quote);
    testPayments().goDown();
    await complete(cory.agent, jobId).expect(200);
    testClock().advance({ minutes: 15 });
    await settleOpenPayments();
    testPayments().goDown(false);
    const balance = async () =>
      (
        await db
          .select()
          .from(chargeAttempts)
          .where(eq(chargeAttempts.forId, jobId))
      ).at(-1)!;
    expect((await balance()).status).toBe("pending");

    testClock().advance({ minutes: 1 });
    await office.delete(`/api/jobs/${jobId}/completion`).expect(200);
    expect((await balance()).status).toBe("pending");

    testClock().advance({ minutes: 15 });
    await settleOpenPayments();
    expect(await balance()).toMatchObject({
      status: "failed",
      reason: "never_made",
    });
    expect(amounts()).toEqual([deep.depositCents]);
    expect(refunded()).toEqual([]);
  });

  // #534, F3: the retry finds the lost top-up, counts it as covering the
  // smaller price, and keeps the difference
  test("lower an approved increase whose charge reply was lost, refunding the difference", async () => {
    const { office, cory, client, jobId } = await bookedJob();
    await complete(cory.agent, jobId, {
      reports: [{ kind: "extra_time", hours: 1, reason: "Ran over" }],
    }).expect(200);
    const [time] = (await officeJob(office, jobId)).completion!.adjustments;
    await office
      .post(`/api/jobs/${jobId}/adjustments/${time!.id}/propose`)
      .send({})
      .expect(200);
    testPayments().loseNextReply();
    await client
      .post(`/api/jobs/mine/${jobId}/adjustments/${time!.id}/approve`)
      .expect(200);

    await office
      .patch(`/api/jobs/${jobId}/adjustments/${time!.id}`)
      .send({ priceCents: 2750, reason: "Half was our fault" })
      .expect(200);

    expect(amounts().at(-1)).toBe(EXTRA_HOUR);
    expect(refunded()).toEqual([EXTRA_HOUR - HALF_HOUR_ADD_ON]);
    expect((await officeJob(office, jobId)).payment!.owedCents).toBe(0);
  });

  // #534, the one rule: a refund nobody heard the end of may have given the
  // money back. Charging meanwhile counted it as still held, so the Client
  // paid the raise less what that refund then gave back too
  test("raise the price while a refund's reply was lost: the charge waits for it, and takes the whole raise", async () => {
    const { office, cory, client, jobId, list } = await bookedJob();
    await complete(cory.agent, jobId, {
      reports: [
        { kind: "extra_time", hours: 1, reason: "Ran over" },
        {
          kind: "add_on_not_done",
          addOnKey: keyOf(list, "Inside the oven"),
          reason: "Oven in use",
        },
      ],
    }).expect(200);
    const adjustments = (await officeJob(office, jobId)).completion!
      .adjustments;
    const time = adjustments.find((a) => a.kind === "extra_time")!;
    const oven = adjustments.find((a) => a.kind === "add_on_not_done")!;
    await office
      .post(`/api/jobs/${jobId}/adjustments/${time.id}/propose`)
      .send({})
      .expect(200);
    await client
      .post(`/api/jobs/mine/${jobId}/adjustments/${time.id}/approve`)
      .expect(200);
    testPayments().loseNextReply();
    await office
      .patch(`/api/jobs/${jobId}/adjustments/${time.id}`)
      .send({ priceCents: 2750, reason: "Half was our fault" })
      .expect(200);
    const before = amounts().length;

    await office
      .delete(`/api/jobs/${jobId}/adjustments/${oven.id}`)
      .expect(200);
    testClock().advance({ minutes: 15 });
    await settleOpenPayments();
    await settleOpenPayments();

    expect(refunded()).toEqual([EXTRA_HOUR - HALF_HOUR_ADD_ON]);
    expect(amounts().slice(before)).toEqual([QUOTED_OVEN]);
    expect((await officeJob(office, jobId)).payment!.owedCents).toBe(0);
  });

  // a refund we owe them, unheard while the provider is down, holds the
  // Job's money; it doesn't make the Client owe us (#534 critical review C8)
  test("lower the price while the provider is down: the Job owes nothing, so it isn't Unpaid while the refund waits", async () => {
    const { office, cory, client, jobId } = await bookedJob();
    await complete(cory.agent, jobId, {
      reports: [{ kind: "extra_time", hours: 1, reason: "Ran over" }],
    }).expect(200);
    const [time] = (await officeJob(office, jobId)).completion!.adjustments;
    await office
      .post(`/api/jobs/${jobId}/adjustments/${time!.id}/propose`)
      .send({})
      .expect(200);
    await client
      .post(`/api/jobs/mine/${jobId}/adjustments/${time!.id}/approve`)
      .expect(200);
    testPayments().goDown();
    await office
      .patch(`/api/jobs/${jobId}/adjustments/${time!.id}`)
      .send({ priceCents: 2750, reason: "Half was our fault" })
      .expect(200);
    expect((await officeJob(office, jobId)).payment!.unpaid).toBe(null);

    testClock().advance({ minutes: 15 });
    await settleOpenPayments();

    expect((await officeJob(office, jobId)).payment!.unpaid).toBe(null);
    testPayments().goDown(false);
    testClock().advance({ minutes: 15 });
    await settleOpenPayments();
    expect(refunded()).toEqual([EXTRA_HOUR - HALF_HOUR_ADD_ON]);
    expect((await officeJob(office, jobId)).payment!.unpaid).toBe(null);
  });

  test("is only for Office Staff", async () => {
    const { cory, client, jobId } = await bookedJob();
    await complete(cory.agent, jobId).expect(200);

    await client.delete(`/api/jobs/${jobId}/completion`).expect(403);
    await cory.agent
      .patch(`/api/jobs/${jobId}/completion`)
      .send({ condition: "light" })
      .expect(403);
  });
});

describe("a Property's Condition", () => {
  // Casey's home with two Jobs, at 9am on Mondays 12 and 19 January, Cory
  // Confirmed on both; the clock is left at 11am on the 19th, and goes on a
  // minute with each completion
  const twoJobs = async () => {
    const office = await signInAsOffice();
    const me = (await office.get("/api/me").expect(200))
      .body as SignedInAccount;
    const cory = await staffMember("Cory Cleaner");
    const earlier = await acceptedJob({
      startsAt: "2026-01-12T14:00:00Z",
      byAccountId: me.id,
    });
    const later = await acceptedJob({
      startsAt: "2026-01-19T14:00:00Z",
      byAccountId: me.id,
    });
    expect(later.propertyId).toBe(earlier.propertyId);
    for (const job of [earlier, later]) {
      const offered = await offerAssignment(job.id, cory.id, me.id);
      await confirmAssignment(cory.id, offered.assignments[0]!.id);
    }
    testClock().set(new Date("2026-01-19T16:00:00Z"));
    // each a minute after the last, so their order is plain
    const done = (job: { id: string }, condition: Condition) => {
      testClock().advance({ minutes: 1 });
      return completeJob(cory.id, job.id, { condition, reports: [] });
    };
    const conditionNow = async () =>
      (
        await db
          .select()
          .from(properties)
          .where(eq(properties.id, earlier.propertyId))
      )[0]!.condition;
    return { office, earlier, later, done, conditionNow };
  };

  test("stays the latest Job's when an earlier one is completed late", async () => {
    const { earlier, later, done, conditionNow } = await twoJobs();
    await done(later, "light");

    await done(earlier, "heavy");

    expect(await conditionNow()).toBe("light");
  });

  test("stays the latest Job's when an earlier one is corrected, and follows the latest's correction", async () => {
    const { office, earlier, later, done, conditionNow } = await twoJobs();
    await done(earlier, "heavy");
    await done(later, "light");

    await office
      .patch(`/api/jobs/${earlier.id}/completion`)
      .send({ condition: "moderate" })
      .expect(200);
    expect(await conditionNow()).toBe("light");

    await office
      .patch(`/api/jobs/${later.id}/completion`)
      .send({ condition: "heavy" })
      .expect(200);
    expect(await conditionNow()).toBe("heavy");
  });

  test("stays the latest Job's when an earlier one is undone, and is the one before it once the latest is", async () => {
    const { office, earlier, later, done, conditionNow } = await twoJobs();
    await done(later, "light");
    // completed late, so it reported after the later one
    await done(earlier, "heavy");

    await office.delete(`/api/jobs/${later.id}/completion`).expect(200);
    expect(await conditionNow()).toBe("heavy");

    await done(later, "light");
    await office.delete(`/api/jobs/${earlier.id}/completion`).expect(200);
    expect(await conditionNow()).toBe("light");
  });

  test("is the one the Client stated since the Job before, once the latest is undone", async () => {
    const { office, earlier, later, done, conditionNow } = await twoJobs();
    await done(earlier, "light");
    const client = await signIn(casey.email);
    await submit(
      {
        serviceKey: SEEDED.standard,
        property: { existing: earlier.propertyId },
        condition: "heavy",
        wantsRegularService: false,
      },
      client,
    ).expect(201);
    expect(await conditionNow()).toBe("heavy");
    await done(later, "moderate");

    await office.delete(`/api/jobs/${later.id}/completion`).expect(200);

    expect(await conditionNow()).toBe("heavy");
  });
});

describe("a Client's past Jobs", () => {
  test("are their own Completed Jobs, latest first, each with its receipt", async () => {
    const { cory, client, jobId, quote } = await bookedJob();
    expect((await client.get("/api/jobs/mine/past").expect(200)).body).toEqual(
      [],
    );
    await complete(cory.agent, jobId).expect(200);

    const past = (await client.get("/api/jobs/mine/past").expect(200))
      .body as ClientPastJob[];
    expect(past).toEqual([
      expect.objectContaining({
        id: jobId,
        completedAt: MONDAY_11AM.toISOString(),
        totalCents: deepOf(quote).totalCents,
        unpaid: null,
        waiting: [],
      }),
    ]);
    const detail = await clientJob(client, jobId);
    expect(detail.completion).not.toHaveProperty("completedBy");
    expect(detail.completion!.payment.charges.map((c) => c.kind)).toEqual([
      "deposit",
      "balance",
    ]);

    // nobody else's
    await createStaff({
      name: "Someone Else",
      email: "else@example.com",
      roles: ["cleaner"],
    });
    const other = await signIn("else@example.com");
    await other.get(`/api/jobs/mine/${jobId}`).expect(403);
  });
});

// #534 proofs (N1): red on main, not for merging. Stripe is asked inside the
// transaction that holds the Job, on a pool of 10 connections, with
// stripe-node's defaults (80 s a try, 2 retries). Requests for that Job wait
// on its lock, each holding a connection, so one slow Stripe call can leave
// nothing for anyone else
describe("#534 proofs", () => {
  test("N1: one slow Stripe call on a Job doesn't stall another Client's request", async () => {
    const { office, cory, client, jobId } = await bookedJob();
    testPayments().failCharges();
    await complete(cory.agent, jobId).expect(200);
    testPayments().failCharges(null);

    // Stripe is slow: the next charge hangs, holding the Job
    const held = testPayments().holdNextCharge();
    const first = office.post(`/api/jobs/${jobId}/balance/retry`).then(
      (r) => r,
      (e) => e,
    );
    await held.reached;
    // the Client and the Office press Try again meanwhile, as people do
    // when nothing seems to happen
    const presses = Array.from({ length: 10 }, (_, i) =>
      (i % 2
        ? office.post(`/api/jobs/${jobId}/balance/retry`)
        : client.post(`/api/jobs/mine/${jobId}/balance/retry`)
      ).then(
        (r) => r,
        (e) => e,
      ),
    );
    await new Promise((resolve) => setTimeout(resolve, 300));

    // someone else entirely asks for the price list
    const unrelated = api()
      .get("/api/services/on-offer")
      .then((r) => `answered ${r.status}`);
    const verdict = await Promise.race([
      unrelated,
      new Promise((resolve) =>
        setTimeout(() => resolve("still waiting after 1.5 s"), 1500),
      ),
    ]);
    held.release();
    await Promise.all([first, ...presses, unrelated]);

    expect(verdict).toMatch(/^answered/);
  });
});
