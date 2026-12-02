import type {
  Card,
  CardForm,
  Language,
  PaymentForm,
} from "@empire-cleaning/models";
import env from "../../env.ts";
import { StripePaymentGateway } from "./stripe.ts";

// A provider-neutral seam (ADR-0004): nothing past it knows which provider is
// behind it, beyond which browser form to show. Amounts are integer minor
// units (cents); every id is an opaque string. Calls that move money take an
// idempotency key, so a retry never takes or gives it twice.

export type SavedPaymentMethod = {
  paymentMethodId: string;
  // its brand and last 4, for people to know it by
  card: Card;
};

// where a payment made with the Client there comes from: what they just
// entered in the browser's payment form (a Deposit's also saves it for
// later), or a Payment Method they saved before
export type PaymentSource = { token: string } | { paymentMethodId: string };

export type DepositInput = {
  payerId: string;
  source: PaymentSource;
  // 0 takes nothing, and only saves the Payment Method
  amount: number;
  description: string;
  idempotencyKey: string;
};

// How a payment stands, as the provider says, whichever call made it: a
// Deposit or a Bill paid on its page, with the Client there, or a Charge to
// a saved card without them (#534, one status from the provider to the
// screen).
// - taken: the money's ours, or the card's saved (a 0 Deposit)
// - approving: the Client's bank wants them to approve it in the browser
//   (e.g. 3D Secure) with `secret`; then paymentOutcome(ref) says how it
//   ended. It can still be called off
// - finishing: going through, with nothing more to ask of anyone, and too
//   far on to call off: rare for a card, whose bank settles it soon
// - failed: never taken, and why. A Charge the Client's bank wants them
//   there to approve (APPROVE) leaves its payment open for that, as `ref`,
//   for an `again` to confirm with them on the page (#534 Q7)
export type PaymentResult =
  | {
      status: "taken";
      // null when nothing was taken (a 0 Deposit)
      chargeId: string | null;
      // set when the source was entered just now, and so saved by this
      saved: SavedPaymentMethod | null;
      // the card the money was taken from, so a refund can name where it
      // goes back to (#534 F14); null when nothing was taken
      card: Card | null;
    }
  | { status: "approving"; ref: string; secret: string }
  | { status: "finishing"; ref: string }
  | { status: "failed"; reason: string; ref?: string };

// why a Charge to a saved card wasn't taken when the Client's bank wants
// them there to approve it (e.g. 3D Secure), as the provider says it
export const APPROVE = "authentication_required";

export type ChargeInput = {
  payerId: string;
  paymentMethodId: string;
  amount: number;
  description: string;
  idempotencyKey: string;
};

// a Job's payment the Client makes on its page, from their saved card, as
// when their bank wants them to approve it: `again`, a Charge it wanted
// approved, which is confirmed with them there if it still can be, as the
// provider advises (https://docs.stripe.com/payments/save-and-reuse), or
// else a new payment is
export type JobInput = ChargeInput & { again: string | null };

export type RefundInput = {
  chargeId: string;
  amount: number;
  idempotencyKey: string;
};

// how to find a Charge asked for before: by its id, once known, or else by
// the idempotency key it was asked with, at or after `since`, or on the
// earlier payment it was asked to approve `again` (JobInput)
export type ChargeLookup = {
  payerId: string;
  idempotencyKey: string;
  chargeId: string | null;
  since: Date;
  again: string | null;
};

// a refund made, or refused; one refundOutcome finds made and failed
// since also carries its id (#534, F7)
export type RefundResult =
  | { ok: true; refundId: string }
  | { ok: false; reason: string; refundId?: string };

// how to find a refund asked for before: by the idempotency key it was
// asked with, among its Charge's
export type RefundLookup = { chargeId: string; idempotencyKey: string };

// a refund of a Charge that wasn't made by refund(), e.g. in the provider's
// dashboard
export type RefundElsewhere = { refundId: string; amount: number; at: Date };

// a Bill the Client pays on its page (ADR-0016), by a card entered just now
// in the browser's payment form, which saves nothing, or
// by their saved card, `again` as a Job's (JobInput); `reference` is ours
// (the Bill), and comes back in its events
export type BillInput = {
  payerId: string;
  source: PaymentSource;
  again: string | null;
  amount: number;
  description: string;
  reference: string;
  idempotencyKey: string;
};

// a webhook request's headers, as Express gives them
export type EventHeaders = Record<string, string | string[] | undefined>;

// what the provider tells us happened, in our own terms
export type PaymentEvent =
  | { kind: "deposit_succeeded"; ref: string }
  | { kind: "bill_payment_succeeded"; ref: string; reference: string }
  | { kind: "bill_payment_failed"; ref: string; reference: string }
  // a Charge's refunds changed: one was made, or one on its way went through
  | { kind: "charge_refunded"; chargeId: string }
  // a refund, ours or one made in the dashboard, failed after it was made:
  // the money wasn't given back
  | {
      kind: "refund_failed";
      chargeId: string;
      refundId: string;
      // why, as the provider says (failure_reason), if it does
      reason: string | null;
    }
  | { kind: "dispute_opened"; chargeId: string };

// why a payment waiting on the Client's bank is called off: they tried
// again, they declined the Quote it was for, or nobody came back to it
export type CallingOff = "client_retried" | "client_declined" | "abandoned";

export interface PaymentGateway {
  // which browser form takes a payment, for the web app to show
  paymentForm(): PaymentForm;
  // the Client as the provider knows them; created once per Client
  createPayer(input: {
    clientId: string;
    name: string;
    // none for a Client the Office entered without one (#34)
    email: string | null;
    // their Preferred Language, which the provider's own pages and emails
    // follow (ADR-0025)
    language: Language;
  }): Promise<{ payerId: string }>;
  // the Client's Preferred Language changed, by them or the Office
  setPayerLanguage(payerId: string, language: Language): Promise<void>;
  // a browser form that only saves a Payment Method, taking nothing
  startCardForm(payerId: string): Promise<CardForm>;
  // keeps what that form set up; throws PaymentMethodError if it wasn't
  savePaymentMethod(input: {
    payerId: string;
    token: string;
  }): Promise<SavedPaymentMethod>;
  // the Deposit, with the Client there to approve it if their bank asks
  takeDeposit(input: DepositInput): Promise<PaymentResult>;
  // a Bill paid on its page, likewise
  payBill(input: BillInput): Promise<PaymentResult>;
  // a Job's payment on its page, from the saved card, likewise
  payJob(input: JobInput): Promise<PaymentResult>;
  // how a payment made with the Client there, that needed approval or was
  // finishing, stands now, with the card it saved
  paymentOutcome(ref: string): Promise<PaymentResult>;
  // calls off a payment waiting on the Client's bank, or one it refused, so
  // it's never taken, or a 0% Deposit's card save, so it's never saved, as
  // `why` says.
  // Throws if it can't be (taken, or a card's still processing): then
  // paymentOutcome(ref) says how it stands
  cancelPayment(ref: string, why: CallingOff): Promise<void>;
  // a later Charge to a saved Payment Method, without the Client there
  charge(input: ChargeInput): Promise<PaymentResult>;
  // how any payment stands whose reply never came, or that was finishing,
  // with no card read as saved (paymentOutcome reads that); null if the
  // provider never made it. Asks afresh, unlike repeating its idempotency
  // key, which only replays the first reply
  chargeOutcome(lookup: ChargeLookup): Promise<PaymentResult | null>;
  refund(input: RefundInput): Promise<RefundResult>;
  // a refund whose reply never came, as the provider has it now; null if it
  // was never made. Asks afresh, as chargeOutcome does
  refundOutcome(lookup: RefundLookup): Promise<RefundResult | null>;
  // a Charge's refunds made outside the app, as far as they've gone through
  // or are on their way
  refundsElsewhere(chargeId: string): Promise<RefundElsewhere[]>;
  // checks a webhook really came from the provider (throws if not) and says
  // what it means; null for events we don't act on
  parseEvent(body: Buffer, headers: EventHeaders): PaymentEvent | null;
}

// the provider refused a form's result, e.g. it was never completed; the
// message is for the logs, and payments.ts words it for the Client
export class PaymentMethodError extends Error {}

let current: PaymentGateway = new StripePaymentGateway({
  secretKey: env.STRIPE_SECRET_KEY,
  publishableKey: env.STRIPE_PUBLISHABLE_KEY,
  webhookSecret: env.STRIPE_WEBHOOK_SECRET,
});

export const paymentGateway: PaymentGateway = {
  paymentForm: () => current.paymentForm(),
  createPayer: (input) => current.createPayer(input),
  setPayerLanguage: (payerId, language) =>
    current.setPayerLanguage(payerId, language),
  startCardForm: (payerId) => current.startCardForm(payerId),
  savePaymentMethod: (input) => current.savePaymentMethod(input),
  takeDeposit: (input) => current.takeDeposit(input),
  payBill: (input) => current.payBill(input),
  payJob: (input) => current.payJob(input),
  paymentOutcome: (ref) => current.paymentOutcome(ref),
  cancelPayment: (ref, why) => current.cancelPayment(ref, why),
  charge: (input) => current.charge(input),
  chargeOutcome: (lookup) => current.chargeOutcome(lookup),
  refund: (input) => current.refund(input),
  refundOutcome: (lookup) => current.refundOutcome(lookup),
  refundsElsewhere: (chargeId) => current.refundsElsewhere(chargeId),
  parseEvent: (body, headers) => current.parseEvent(body, headers),
};

// tests swap in a fake
export const setPaymentGateway = (next: PaymentGateway) => {
  current = next;
};
