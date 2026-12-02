// runs the real API for the web app's and the landing site's end-to-end tests
// (packages/web/e2e, packages/landing/tests),
// exactly as in production except that email, payments and the clock are the
// same fakes the server tests use; in the sandbox run (packages/web/
// playwright.sandbox.config.ts) payments are the real Stripe adapter in a
// Stripe sandbox (tests/harness.ts). A second, local-only control server lets
// the tests reset state, add Staff, Clients and Jobs, move the clock and read
// the emails that were "sent". Accounts aren't created here: tests sign up, as people do (ADR-0006).
// One slot's API, started with the rest by servers.ts, which sets its
// environment and its database (DB_URL). That database is made while this
// loads, so nothing here may touch it before a test asks something.
import express from "express";
import { desc, eq } from "drizzle-orm";
import type { StaffRole } from "@empire-cleaning/models";
import type { Approval } from "../fakes/payment-gateway.ts";
// keys only: it reads nothing on import
import { SEEDED } from "../../src/features/services/seeded.ts";

import { app, listen } from "../../src/server.ts";
import { recordRefundFailed } from "../../src/features/payments/money.ts";
import env from "../../src/env.ts";
import { createStaff, staff } from "../../src/features/staff/index.ts";
import { createClient } from "../../src/features/clients/index.ts";
import { sendDueReminders } from "../../src/features/jobs/index.ts";
import {
  confirmAssignment,
  offerAssignment,
} from "../../src/features/assignments/index.ts";
import {
  installFakes,
  resetDatabase,
  testClock,
  testEmail,
  testPayments,
} from "../harness.ts";
import {
  acceptedJob,
  billedWeek,
  bookedJob,
  completedFirstClean,
  freshHomes,
  sentServicePlanQuote,
  staffMember,
  startedServicePlan,
} from "../fixtures.ts";
import {
  adjustments,
  chaseProposedAdjustments,
  completeJob,
  proposeAdjustment,
} from "../../src/features/completion/index.ts";
import { recordNoAccess } from "../../src/features/cancellation/index.ts";
import {
  moveJob,
  requestReschedule,
} from "../../src/features/reschedule/index.ts";
import { generateServicePlanJobs } from "../../src/features/service-plans/index.ts";
import { chaseBills } from "../../src/features/bills/index.ts";
import { settleOpenPayments } from "../../src/features/payments/index.ts";
import { bookSiteVisit } from "../../src/features/site-visits/index.ts";
import { properties } from "../../src/features/properties/index.ts";
import { quotes } from "../../src/features/quotes/quotes.schema.ts";
import { db } from "../../src/db/index.ts";
import { API_CLOCK_HEADER } from "./api-clock.ts";
import { accounts } from "../../src/features/auth/auth.schema.ts";

const CONTROL_PORT = Number(process.env.E2E_CONTROL_PORT ?? 3101);

// fresh fakes, whose payments the browser's test form makes: a Bill paid on
// its page is paid by card unless a test says otherwise
installFakes();
await listen(app, env.PORT);
console.log(`e2e API on port ${env.PORT}`);

const control = express();

// the id of the account signed up with `email` (a Staff member's, who must
// have signed up)
const accountIdOf = async (email: string) => {
  const [account] = await db
    .select({ id: accounts.id })
    .from(accounts)
    .where(eq(accounts.email, email));
  return account!.id;
};
control.use(express.json());

// every answer says where the API's clock is as it goes out, after whatever
// the request did to it, so the tests' browsers keep to it
control.use((_req, res, next) => {
  const json = res.json.bind(res);
  res.json = (body) => {
    res.setHeader(API_CLOCK_HEADER, testClock().now().toISOString());
    return json(body);
  };
  next();
});

control.get("/health", (_req, res) => {
  res.json({ status: "ok" });
});

// a clean slate before each test
control.post("/reset", async (_req, res) => {
  installFakes();
  freshHomes();
  await resetDatabase();
  res.json({ status: "ok" });
});

control.post("/staff", async (req, res) => {
  const { email, name, roles } = req.body as {
    email: string;
    name: string;
    roles: StaffRole[];
  };
  res.json(await createStaff({ email, name, roles }));
});

// a Cleaner on Staff from their name (staffMember in tests/fixtures.ts),
// usually free these hours each day, Monday first, when said
control.post("/cleaners", async (req, res) => {
  const { name, usualWeek } = req.body as {
    name: string;
    usualWeek?: number[];
  };
  const { id, email } = await staffMember(name, { usualWeek });
  res.json({ id, email });
});

// a booked Job at a home of its own, straight onto the Schedule
// one of the seeded Services, by its name in SEEDED
control.post("/jobs", async (req, res) => {
  const { service, ...job } = req.body as Parameters<typeof bookedJob>[0] & {
    service?: keyof typeof SEEDED;
  };
  res.json(await bookedJob({ ...job, serviceKey: service && SEEDED[service] }));
});

// a Site Visit booked for the latest Quote at the Property on `street`, for
// the Staff member with `staffEmail`, as Office Staff book one
control.post("/site-visits", async (req, res) => {
  const { street, staffEmail, ...booking } = req.body as {
    street: string;
    staffEmail: string;
    date: string;
    time: string;
    minutes?: number;
  };
  const [quote] = await db
    .select({ id: quotes.id })
    .from(quotes)
    .innerJoin(properties, eq(properties.id, quotes.propertyId))
    .where(eq(properties.street, street))
    .orderBy(desc(quotes.createdAt))
    .limit(1);
  const [member] = await db
    .select({ id: staff.id })
    .from(staff)
    .where(eq(staff.email, staffEmail));
  res.json(
    await bookSiteVisit(
      {
        ...booking,
        minutes: booking.minutes ?? 30,
        quoteId: quote!.id,
        staffId: member!.id,
      },
      null,
    ),
  );
});

// a Deep Clean booked by accepting a Quote, so it has a price: Quoted by the
// Office Staff member with `officeEmail` (who must have signed up), with a
// card saved by the Client and the Deposit taken
control.post("/jobs/accepted", async (req, res) => {
  const { officeEmail, ...job } = req.body as {
    officeEmail: string;
  } & Omit<Parameters<typeof acceptedJob>[0], "byAccountId">;
  res.json(
    await acceptedJob({ ...job, byAccountId: await accountIdOf(officeEmail) }),
  );
});

// a home whose First Clean is Completed, so it can be offered a Service
// Plan: Casey's Deep Clean at 9am on Monday 12 January, Quoted by the Office
// Staff member with `officeEmail` and done by Cory (added here) at 11am,
// where the clock is left
control.post("/first-cleans/completed", async (req, res) => {
  const { officeEmail } = req.body as { officeEmail: string };
  res.json(
    await completedFirstClean({ byAccountId: await accountIdOf(officeEmail) }),
  );
});

// a Service Plan Quote Sent for the home by the Office Staff member with
// `officeEmail`
control.post("/service-plan-quotes", async (req, res) => {
  const { officeEmail, ...plan } = req.body as { officeEmail: string } & Omit<
    Parameters<typeof sentServicePlanQuote>[0],
    "byAccountId"
  >;
  res.json(
    await sentServicePlanQuote({
      ...plan,
      byAccountId: await accountIdOf(officeEmail),
    }),
  );
});

// a Service Plan started at the home from a Quote Sent by the Office Staff
// member with `officeEmail`, who records its acceptance on the saved card
control.post("/service-plans/started", async (req, res) => {
  const { officeEmail, ...plan } = req.body as { officeEmail: string } & Omit<
    Parameters<typeof startedServicePlan>[0],
    "byAccountId"
  >;
  res.json(
    await startedServicePlan({
      ...plan,
      byAccountId: await accountIdOf(officeEmail),
    }),
  );
});

// a Job Offered to a Cleaner, as Office Staff do, and Confirmed
// by them too if `confirmed`
control.post("/jobs/:id/assignments", async (req, res) => {
  const { staffId, confirmed } = req.body as {
    staffId: string;
    confirmed?: boolean;
  };
  const job = await offerAssignment(req.params.id, staffId, "control");
  const assignment = job.assignments.find((a) => a.staff.id === staffId)!;
  if (confirmed) await confirmAssignment(staffId, assignment.id);
  res.json(assignment);
});

// a week billed for Casey, a business now (see billedWeek in fixtures.ts),
// Quoted by the Office Staff member with `officeEmail`
control.post("/bills/billed-week", async (req, res) => {
  const { officeEmail, ...week } = req.body as { officeEmail: string } & Omit<
    Parameters<typeof billedWeek>[0],
    "byAccountId"
  >;
  res.json(
    await billedWeek({ ...week, byAccountId: await accountIdOf(officeEmail) }),
  );
});

// what the server's Bill timer does: a Bill paid on its page and past its
// due date is late, and reminded
control.post("/bills/chase", async (_req, res) => {
  res.json({ sent: await chaseBills() });
});

// what the server's Clock does every 10 minutes: a payment left waiting on
// the Client's bank past its wait is called off, one gone quiet is looked up
control.post("/payments/settle", async (_req, res) => {
  await settleOpenPayments();
  res.json({ status: "ok" });
});

// every Charge is declined with this reason from now on, or left
// processing with "processing", as the provider does; null to stop
control.post("/payments/fail", (req, res) => {
  const { reason } = req.body as { reason: string | null };
  testPayments().failCharges(reason);
  res.json({ status: "ok" });
});

// every refund is turned down at once with this reason from now on; null
// to stop
control.post("/payments/fail-refunds", (req, res) => {
  const { reason } = req.body as { reason: string | null };
  testPayments().failRefunds(reason);
  res.json({ status: "ok" });
});

// the newest refund made fails after all, as one to a closed card does,
// and the provider tells us
control.post("/payments/fail-last-refund", async (_req, res) => {
  const last = testPayments().refunds.at(-1);
  if (!last) throw new Error("no refund to fail");
  const event = testPayments().failRefund(last.refundId);
  if (event.kind === "refund_failed")
    await recordRefundFailed(event.refundId, event.chargeId, event.reason);
  res.json({ status: "ok" });
});

// a card entered in the payment form needs the bank's approval from now on,
// which it then gives ("approved"), refuses or is still waiting on; null to
// stop
control.post("/payments/approval", (req, res) => {
  const { answer } = req.body as { answer: Approval | null };
  testPayments().requireApproval(answer);
  res.json({ status: "ok" });
});

// every card saved so far asks its bank's approval for each payment
control.post("/payments/saved-cards-ask", (_req, res) => {
  testPayments().savedCardsAsk();
  res.json({ status: "ok" });
});

// what the server's reminder timer does (it doesn't run here)
control.post("/reminders", async (_req, res) => {
  res.json({ sent: await sendDueReminders() });
});

// and what its Service Plan timer does
control.post("/service-plans/generate", async (_req, res) => {
  res.json({ generated: await generateServicePlanJobs() });
});

// a Job marked Completed by a Cleaner Confirmed on it, as on
// their phone
control.post("/jobs/:id/complete", async (req, res) => {
  const { staffId, ...input } = req.body as { staffId: string } & Parameters<
    typeof completeJob
  >[2];
  await completeJob(staffId, req.params.id, input);
  res.json({ status: "ok" });
});

// every price change reported on a Job proposed to the Client at its
// worked-out price, as the Office Staff member with `officeEmail` does
control.post("/jobs/:id/propose", async (req, res) => {
  const { officeEmail } = req.body as { officeEmail: string };
  const byAccountId = await accountIdOf(officeEmail);
  const reported = await db
    .select({ id: adjustments.id, status: adjustments.status })
    .from(adjustments)
    .where(eq(adjustments.jobId, req.params.id));
  for (const a of reported.filter((r) => r.status === "reported")) {
    await proposeAdjustment(req.params.id, a.id, {}, byAccountId);
  }
  res.json({ status: "ok" });
});

// No Access recorded by a Cleaner Confirmed on the Job, as on
// their phone
control.post("/jobs/:id/no-access", async (req, res) => {
  const { staffId, reason } = req.body as { staffId: string; reason: string };
  await recordNoAccess(staffId, req.params.id, reason);
  res.json({ status: "ok" });
});

// a Reschedule Request, as the Client sends it from the portal, at the cost
// it has now
control.post("/jobs/:id/reschedule", async (req, res) => {
  const { date, time, cost } = req.body as Parameters<
    typeof requestReschedule
  >[1] & { cost: Parameters<typeof requestReschedule>[2]["cost"] };
  await requestReschedule(
    req.params.id,
    { date, time },
    { cost, byAccountId: null, byClient: true },
  );
  res.json({ status: "ok" });
});

// Office Staff move a booked Job straight to a new time, as from the Schedule
control.post("/jobs/:id/move", async (req, res) => {
  const { date, time } = req.body as { date: string; time: string };
  await moveJob(req.params.id, { date, time });
  res.json({ status: "ok" });
});

// what the server's timer does to increases proposed to Clients
control.post("/adjustments/chase", async (_req, res) => {
  await chaseProposedAdjustments();
  res.json({ status: "ok" });
});

// moves the API's clock, e.g. to a Quote's last two days
control.post("/clock", (req, res) => {
  const { at } = req.body as { at: string };
  testClock().set(new Date(at));
  res.json({ status: "ok" });
});

control.post("/clients", async (req, res) => {
  const { email, name, phone } = req.body as {
    email: string;
    name: string;
    phone?: string;
  };
  res.json(
    await createClient({ email, name, phone: phone ?? "(646) 555-0100" }),
  );
});

// Signs a person in the way the app does (ask for a link, press Sign in on the
// page the emailed link opens) but without a browser, and returns the session cookies. For tests
// whose subject isn't signing in: they start signed in without the form, the
// email and the page loads. The sign-in tests still do all of it for real.
control.post("/sessions", async (req, res) => {
  const { email } = req.body as { email: string };
  const api = `http://localhost:${env.PORT}`;

  const asked = await fetch(`${api}/api/auth/sign-in/magic-link`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: env.CORS_ORIGIN_URL,
    },
    body: JSON.stringify({ email, callbackURL: "/" }),
  });
  if (!asked.ok) throw new Error(`sign-in link refused: ${asked.status}`);

  const link = new URL(
    testEmail()
      .lastTo(email)
      .text.match(/https?:\/\/\S+/)![0],
  );
  const verified = await fetch(
    `${api}/api/auth/magic-link/verify${link.search}`,
    {
      redirect: "manual",
    },
  );
  res.json(
    verified.headers.getSetCookie().map((cookie) => {
      const pair = cookie.split(";")[0]!;
      const at = pair.indexOf("=");
      return { name: pair.slice(0, at), value: pair.slice(at + 1) };
    }),
  );
});

// stands in for a Google sign-in's profile picture landing on the Account
// (the server tests cover the real Google flow)
control.post("/accounts/picture", async (req, res) => {
  const { email, picture } = req.body as { email: string; picture: string };
  await db
    .update(accounts)
    .set({ image: picture })
    .where(eq(accounts.email, email));
  res.json({ status: "ok" });
});

control.get("/emails", (req, res) => {
  res.json(testEmail().to(String(req.query.to)));
});

await listen(control, CONTROL_PORT, "127.0.0.1");
console.log(`e2e control on port ${CONTROL_PORT}`);
// both listening: tells servers.ts this slot is ready
process.send?.("ready");
