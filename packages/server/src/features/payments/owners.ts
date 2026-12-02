import { eq } from "drizzle-orm";
import { db, type Tx } from "../../db/index.ts";
import { billNumber } from "../bills/billed-weekly.ts";
import { bills } from "../bills/bills.schema.ts";
import { clients, type Client } from "../clients/clients.schema.ts";
import { jobs } from "../jobs/jobs.schema.ts";
import { properties } from "../properties/properties.schema.ts";
import { quotes } from "../quotes/quotes.schema.ts";
import { cleanOf } from "../services/services.ts";
import type { BouncedFor } from "./emails.ts";
import { charges, type RefundAttempt } from "./payments.schema.ts";

// Only schemas and plain reads are imported here: money.ts calls it, and
// the features that look up a Client their own way import money.ts (#534
// part 2b's review F9)

// a Bill's Client, as its emails reach them: the billing address, if any
export const billClient = async (tx: Tx | typeof db, billId: string) => {
  const [found] = await tx
    .select({ bill: bills, client: clients })
    .from(bills)
    .innerJoin(clients, eq(clients.id, bills.clientId))
    .where(eq(bills.id, billId));
  return (
    found && { ...found, to: found.client.billingEmail ?? found.client.email }
  );
};

/**
 * Whose money a refund gives back, by what it's for (refundKind and its
 * forId), and how an email names what it was for: a Job's and a Deposit's
 * Client at their email, as their refund emails go; a Bill's, its credit's
 * or its second payment's at the billing address. Null when it's gone.
 */
export const refundOwner = async (
  tx: Tx | typeof db,
  kind: RefundAttempt["kind"],
  forId: string,
): Promise<{ client: Client; to: string | null; for: BouncedFor } | null> => {
  if (kind === "job") {
    const [found] = await tx
      .select({ job: jobs, property: properties, client: clients })
      .from(jobs)
      .innerJoin(properties, eq(properties.id, jobs.propertyId))
      .innerJoin(clients, eq(clients.id, properties.clientId))
      .where(eq(jobs.id, forId));
    if (!found) return null;
    return {
      client: found.client,
      to: found.client.email,
      for: { kind: "job", clean: await cleanOf(found.job, found.property) },
    };
  }
  if (kind === "deposit") {
    const [found] = await tx
      .select({ client: clients })
      .from(quotes)
      .innerJoin(properties, eq(properties.id, quotes.propertyId))
      .innerJoin(clients, eq(clients.id, properties.clientId))
      .where(eq(quotes.id, forId));
    return found
      ? { client: found.client, to: found.client.email, for: { kind } }
      : null;
  }
  // a second payment's Bill is its Charge's
  const billId =
    kind === "paid_twice"
      ? (
          await tx
            .select({ billId: charges.billId })
            .from(charges)
            .where(eq(charges.id, forId))
        )[0]?.billId
      : forId;
  const found = billId && (await billClient(tx, billId));
  if (!found) return null;
  const number = billNumber(found.bill.number);
  return {
    client: found.client,
    to: found.to,
    for:
      kind === "paid_twice" ? { kind: "paidTwice", number } : { kind, number },
  };
};
