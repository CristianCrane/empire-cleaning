import { refundBouncedEmail } from "../src/features/payments/emails.ts";
import { preview } from "../src/services/email/preview.tsx";
import { clean, client, lang } from "./samples.ts";

export default preview(
  refundBouncedEmail(lang, {
    name: client.name,
    for: { kind: "job", clean },
    cents: 4000,
    card: { brand: "Visa", last4: "4242" },
    failedCard: { brand: "Visa", last4: "4242" },
    reason: "expired_or_canceled_card",
    madeAt: null,
  }),
);
