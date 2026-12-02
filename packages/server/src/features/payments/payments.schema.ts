import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { timestamps } from "../../db/timestamps.ts";
import { bills } from "../bills/bills.schema.ts";
import { clients } from "../clients/clients.schema.ts";
import type { Card } from "@empire-cleaning/models";
import type { ReportedChange } from "../completion/completion.schema.ts";
import { jobs } from "../jobs/jobs.schema.ts";
import { servicePlans } from "../service-plans/service-plans.schema.ts";

// the one change to a Job's price a payment moved for: approved, its price
// corrected, or taken off
export type ChargeItem = ReportedChange & {
  how: "approved" | "corrected" | "taken_off";
};

// the Client as the payment provider knows them, made the first time they
// pay or save a card; their Payment Methods are kept with it
export const payers = pgTable("payers", {
  clientId: uuid("client_id")
    .primaryKey()
    .references(() => clients.id, { onDelete: "cascade" }),
  // the Payment Gateway's id for them, opaque to us
  gatewayRef: text("gateway_ref").notNull().unique(),
  ...timestamps,
});

// A Client's saved means of payment: one each, a new one replacing the last.
// The card itself lives with the payment provider (ADR-0004); we hold only
// its reference and how to describe it.
export const paymentMethods = pgTable("payment_methods", {
  clientId: uuid("client_id")
    .primaryKey()
    .references(() => clients.id, { onDelete: "cascade" }),
  // the Payment Gateway's id for it, opaque to us
  gatewayRef: text("gateway_ref").notNull(),
  // its brand and last 4, worded as they're read ("Visa ending 4242")
  brand: text("brand").notNull(),
  last4: text("last4").notNull(),
  savedAt: timestamp("saved_at", { withTimezone: true }).notNull(),
  // when they agreed, saving it, to later Charges without them there: the
  // Balance, and late-cancellation or No Access fees
  consentedAt: timestamp("consented_at", { withTimezone: true }).notNull(),
  ...timestamps,
});

// the Deposit at acceptance, or the Balance once Completed, which may be
// taken in parts: at completion, then as the Client approves increases; or
// the fee for a Late Cancellation or No Access of a plan Job, which has no
// Deposit of its own to keep; or a weekly Bill (ADR-0016)
export const chargeKind = pgEnum("charge_kind", [
  "deposit",
  "balance",
  "fee",
  "bill",
]);

// money taken from a Client's Payment Method, for a Job, or a Service Plan's
// Deposit, which is held for the plan's life and counts towards no Job's
// price until the plan Ends (#15), or a Bill
export const charges = pgTable(
  "charges",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    jobId: uuid("job_id").references(() => jobs.id, { onDelete: "restrict" }),
    servicePlanId: uuid("service_plan_id").references(() => servicePlans.id, {
      onDelete: "restrict",
    }),
    billId: uuid("bill_id").references(() => bills.id, {
      onDelete: "restrict",
    }),
    kind: chargeKind("kind").notNull(),
    amountCents: integer("amount_cents").notNull(),
    // the one change to the price it was for ("Inside the fridge", "1 more
    // hour"), when it was taken for one: kept, as the Adjustment may later be
    // taken off, and worded as it's read (#395)
    item: jsonb("item").$type<ChargeItem>(),
    // the Payment Gateway's id for it, for refunds
    gatewayRef: text("gateway_ref").notNull(),
    // the card it was taken from, so a refund names where it goes back to
    // (#534 F14); null on Charges taken before it was kept
    card: jsonb("card").$type<Card>(),
    chargedAt: timestamp("charged_at", { withTimezone: true }).notNull(),
    ...timestamps,
  },
  (t) => [
    index("charges_job_id_idx").on(t.jobId),
    index("charges_service_plan_id_idx").on(t.servicePlanId),
    index("charges_bill_id_idx").on(t.billId),
    // for exactly one of them
    check(
      "charges_job_or_service_plan_or_bill",
      sql`num_nonnulls(${t.jobId}, ${t.servicePlanId}, ${t.billId}) = 1`,
    ),
  ],
);

// money given back from a Charge: a negative Balance, a correction, an
// undone completion, or one made in the payment provider's dashboard. One
// from a Bill's Charge may be for one of its Jobs, settled on its own once
// weekly billing no longer takes it (#241)
export const refunds = pgTable(
  "refunds",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    chargeId: uuid("charge_id")
      .notNull()
      .references(() => charges.id, { onDelete: "restrict" }),
    amountCents: integer("amount_cents").notNull(),
    // as a Charge's: the one change to the price it gave back for
    item: jsonb("item").$type<ChargeItem>(),
    // the Job a Bill's Charge was refunded for, which it billed: it counts
    // against what Bills took for that Job. Never set on a Job's own
    jobId: uuid("job_id").references(() => jobs.id, { onDelete: "restrict" }),
    // the Bill whose credit it gave back, when no Bill followed (ADR-0016)
    creditBillId: uuid("credit_bill_id").references(() => bills.id, {
      onDelete: "restrict",
    }),
    // the Payment Gateway's id for it; each is recorded once
    gatewayRef: text("gateway_ref").notNull(),
    refundedAt: timestamp("refunded_at", { withTimezone: true }).notNull(),
    // made in the provider's dashboard, not by us: the Client owes that much
    // less, so it's never charged back (refundedAtProvider)
    atProvider: boolean("at_provider").notNull().default(false),
    // when the provider told us it failed after all, as some do once made
    // (#241): the money wasn't given back, so it counts for nothing
    failedAt: timestamp("failed_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    index("refunds_charge_id_idx").on(t.chargeId),
    index("refunds_job_id_idx").on(t.jobId),
    uniqueIndex("refunds_gateway_ref_idx").on(t.gatewayRef),
  ],
);

// how asking the provider for a payment went: pending until its reply
// comes, which it may never; processing while the provider has it on its
// way; approving while the Client's bank asks them to approve a Deposit,
// until it's booked, called off or refused (#534); taken; failed, as when
// declined, called off or never made; given back, as a Deposit nothing
// was booked for; or kept, a Deposit whose give-back the provider made and
// failed since, so the money's still with the business and the Office was
// told (#534 critical review C8): closed, as given back is, but never read
// as refunded
export const chargeAttemptStatus = pgEnum("charge_attempt_status", [
  "pending",
  "processing",
  "approving",
  "taken",
  "failed",
  "given_back",
  "kept",
]);

// Every payment asked of the provider for a Job, a Bill or a Quote's
// Deposit, committed before it's asked, so a retry after a lost reply or a
// rolled-back transaction finds what was taken instead of taking it again
// (#241). One that took money is done once a Charge records it.
export const chargeAttempts = pgTable(
  "charge_attempts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: chargeKind("kind").notNull(),
    // the Job, Bill or Quote it's for, as `kind` says
    forId: uuid("for_id").notNull(),
    // the provider call and what it was asked with, to ask again just so
    // while it's what the caller would ask now: as much, on the same card
    // (ADR-0022)
    request: jsonb("request").notNull(),
    status: chargeAttemptStatus("status").notNull().default("pending"),
    amountCents: integer("amount_cents").notNull(),
    // the Payment Gateway's id for the payment, once known
    gatewayRef: text("gateway_ref"),
    // the card it was taken from, once taken, for its Charge
    card: jsonb("card").$type<Card>(),
    reason: text("reason"),
    // by the Clock: the provider forgets its key a day later
    askedAt: timestamp("asked_at", { withTimezone: true }).notNull(),
    // when it was last sent to the provider: asked again within the day,
    // each send may still be running there for a while after
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull(),
    // when a Deposit taken but not booked was given back, by the Clock's
    // time: the Office's record of it (#534)
    givenBackAt: timestamp("given_back_at", { withTimezone: true }),
    // when it was found taken or failed, by the Clock: a Bill's pages date
    // a page payment that didn't go through by it
    endedAt: timestamp("ended_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [index("charge_attempts_for_idx").on(t.kind, t.forId)],
);

// how asking the provider for a refund went: pending until its reply comes,
// which it may never; made; or refused, as when it fails or was never made
export const refundAttemptStatus = pgEnum("refund_attempt_status", [
  "pending",
  "made",
  "refused",
]);

// what a refund gives back for: a Job (what was paid for it, from its own
// Charges or the Bills that billed it), a Bill paid twice (the second
// payment, all of it), a Bill's credit no later Bill took, a Deposit
// taken for a Quote that booked nothing, which has no Charge, or what the
// Office gave back of a paid Bill (ADR-0038)
export const refundKind = pgEnum("refund_kind", [
  "job",
  "paid_twice",
  "credit",
  "deposit",
  "bill",
]);

// Every refund we ask of the provider, committed before it's asked, as a
// Charge attempt is (ADR-0022): a retry after a lost reply or a rolled-back
// transaction records what was given back instead of giving it again. One
// that was made is done once a Refund records it, or, a Deposit's, once its
// Charge attempt is marked given back. No references: it's written outside
// the transaction that holds the Job or Bill it's for, which a reference's
// check would wait on.
export const refundAttempts = pgTable(
  "refund_attempts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: refundKind("kind").notNull(),
    // the Job, the Bill paid twice's Charge, the Bill whose credit it is,
    // or the Quote, as `kind` says
    forId: uuid("for_id").notNull(),
    // the Charge it's from; none for a Deposit's
    chargeId: uuid("charge_id"),
    // the Payment Gateway's id for the payment it gives back
    chargeRef: text("charge_ref").notNull(),
    amountCents: integer("amount_cents").notNull(),
    // as its Refund will have them
    item: jsonb("item").$type<ChargeItem>(),
    jobId: uuid("job_id"),
    creditBillId: uuid("credit_bill_id"),
    status: refundAttemptStatus("status").notNull().default("pending"),
    // the Payment Gateway's id for the refund, once made
    gatewayRef: text("gateway_ref"),
    reason: text("reason"),
    // not found a quarter hour after it was asked, it was never made
    // (mayStillBeMade)
    askedAt: timestamp("asked_at", { withTimezone: true }).notNull(),
    ...timestamps,
  },
  (t) => [
    index("refund_attempts_for_idx").on(t.forId),
    index("refund_attempts_charge_ref_idx").on(t.chargeRef),
    // one Deposit's give-back at a time: two callers at once would ask
    // twice, and the second, refused, would send the Office to refund by
    // hand what was given back (#534 critical review C4)
    uniqueIndex("refund_attempts_deposit_idx")
      .on(t.chargeRef)
      .where(sql`${t.kind} = 'deposit' and ${t.status} <> 'refused'`),
  ],
);

// A Stuck Refund: money of ours owed back to a Client that the app
// couldn't give, refused at once, failed after it was made, or a lapsed
// credit with nothing to refund it from (GLOSSARY; #534 part 2b). One open
// per thing owed back, whatever Charge was tried: its first insert tells
// the Office and emails the Client, so each is told once. Resolved once a
// later refund gives it all. No references, as refund attempts have none:
// it's written apart, while its caller may hold the Client's row.
export const stuckRefunds = pgTable(
  "stuck_refunds",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: refundKind("kind").notNull(),
    // as a refund attempt's
    forId: uuid("for_id").notNull(),
    clientId: uuid("client_id"),
    // the payment whose refund was turned down, and the card the whole of
    // it would go back to (models' refundedTo over the payments it'd come
    // from); none for a credit with nothing to refund it from
    chargeRef: text("charge_ref"),
    card: jsonb("card").$type<Card>(),
    // what's owed back now
    amountCents: integer("amount_cents").notNull(),
    // the provider's code (failure_reason, or its error's at once),
    // FAILED_AFTER_MADE, NOTHING_TO_REFUND_FROM, or none given
    reason: text("reason"),
    // when the refund that then failed was made; none when refused at once
    madeAt: timestamp("made_at", { withTimezone: true }),
    since: timestamp("since", { withTimezone: true }).notNull(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    ...timestamps,
  },
  // one open per thing owed back: a Deposit is its own, as a Quote can
  // take more than one (ADR-0023; review F18)
  (t) => [
    uniqueIndex("stuck_refunds_open_idx")
      .on(t.kind, t.forId)
      .where(sql`${t.resolvedAt} is null and ${t.kind} <> 'deposit'`),
    uniqueIndex("stuck_refunds_open_deposit_idx")
      .on(t.forId, t.chargeRef)
      .where(sql`${t.resolvedAt} is null and ${t.kind} = 'deposit'`),
  ],
);

export type Charge = typeof charges.$inferSelect;
export type RefundAttempt = typeof refundAttempts.$inferSelect;
export type ChargeAttempt = typeof chargeAttempts.$inferSelect;
export type PaymentMethodRow = typeof paymentMethods.$inferSelect;

// a saved Payment Method's card
export const cardIn = ({
  brand,
  last4,
}: Pick<PaymentMethodRow, "brand" | "last4">): Card => ({
  brand,
  last4,
});
