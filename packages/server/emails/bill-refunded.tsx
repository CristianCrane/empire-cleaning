import { billRefundedEmail } from "../src/features/bills/emails.ts";
import { preview } from "../src/services/email/preview.tsx";
import { client, jobId, lang } from "./samples.ts";

export default preview(
  billRefundedEmail(lang, {
    name: client.name,
    billId: jobId,
    number: "EC-000123",
    cents: 2000,
    totalCents: 12000,
    card: { brand: "Visa", last4: "4242" },
  }),
);
