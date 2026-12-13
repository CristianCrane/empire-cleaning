import { readdirSync, readFileSync } from "node:fs";
import Stripe from "stripe";
import { describe, expect, test, vi } from "vitest";
import { testMonitoring } from "../../../tests/harness.ts";
import { API_VERSION, StripePaymentGateway } from "./stripe.ts";

const WEBHOOK_SECRET = "whsec_fake";

// the real adapter, with Stripe's client answering as told
const gateway = () => {
  const stripe = new StripePaymentGateway({
    secretKey: "sk_test_fake",
    publishableKey: "pk_test_fake",
    webhookSecret: WEBHOOK_SECRET,
  });
  return { stripe, client: stripe["stripe"] };
};

// what Stripe really sent, recorded in a sandbox (tests/contract/
// record-stripe.ts, whose header says how)
const RECORDINGS = new URL(
  "../../../tests/stripe-recordings/",
  import.meta.url,
);
const recorded = <T = Record<string, unknown>>(name: string): T =>
  JSON.parse(readFileSync(new URL(`${name}.json`, RECORDINGS), "utf8")) as T;

// Replies recorded at another API version are what Stripe no longer sends
// us. The events say which version they were sent at, and one run records
// every reply, so the events stand for them all.
test("the recordings are at the API version the adapter pins", () => {
  const versions = readdirSync(RECORDINGS)
    .map((file) => file.replace(/\.json$/, ""))
    .flatMap((name) => {
      const { api_version } = recorded<{ api_version?: string }>(name);
      return api_version ? [{ name, api_version }] : [];
    });

  expect(versions).not.toEqual([]);
  expect(
    versions.filter(({ api_version }) => api_version !== API_VERSION),
    `recordings at another version than ${API_VERSION}: record them again on this branch, with Actions → Record Stripe → Run workflow, or gh workflow run record-stripe.yml --ref <branch>`,
  ).toEqual([]);
});

const charge = (stripe: StripePaymentGateway) =>
  stripe.charge({
    payerId: "cus_1",
    paymentMethodId: "pm_1",
    amount: 4200,
    description: "Balance",
    idempotencyKey: "balance:1",
  });

// which signal what Stripe refuses is (ADR-0007)
describe("Stripe's refusals", () => {
  test("a declined card is charge_declined, counted", async () => {
    const { stripe, client } = gateway();
    const declined = recorded<{ decline_code: string }>(
      "declined-charge-error",
    );
    vi.spyOn(client.paymentIntents, "create").mockRejectedValue(
      Stripe.errors.StripeError.generate(declined as never),
    );

    expect(await charge(stripe)).toEqual({
      status: "failed",
      reason: declined.decline_code,
    });
    expect(testMonitoring().counts).toEqual([
      expect.objectContaining({ name: "charge_declined" }),
    ]);
    expect(testMonitoring().signals).toEqual([]);
  });

  test("one of our requests is payment_gateway_error, urgent", async () => {
    const { stripe, client } = gateway();
    vi.spyOn(client.refunds, "create").mockRejectedValue(
      new Stripe.errors.StripeInvalidRequestError({
        type: "invalid_request_error",
        message: "No such payment_intent: 'pi_1'",
        code: "resource_missing",
      }),
    );

    const refunded = await stripe.refund({
      chargeId: "pi_1",
      amount: 1000,
      idempotencyKey: "refund:1",
    });

    expect(refunded).toEqual({ ok: false, reason: "resource_missing" });
    expect(testMonitoring().signals).toEqual([
      expect.objectContaining({
        name: "payment_gateway_error",
        urgency: "urgent",
        context: expect.objectContaining({ what: "a refund" }),
      }),
    ]);
  });

  // made by the SDK, not sent by Stripe, so not recorded. It may have been
  // done all the same, so it isn't a refusal: the caller asks again (ADR-0022)
  test.each([
    [
      "the connection failed",
      new Stripe.errors.StripeConnectionError({
        type: "api_error",
        message: "An error occurred with our connection to Stripe.",
      }),
    ],
    [
      "Stripe erred",
      new Stripe.errors.StripeAPIError({
        type: "api_error",
        message: "Something went wrong on Stripe's end.",
      }),
    ],
  ])("when %s, it throws", async (_, error) => {
    const { stripe, client } = gateway();
    vi.spyOn(client.paymentIntents, "create").mockRejectedValue(error);
    vi.spyOn(client.refunds, "create").mockRejectedValue(error);

    await expect(charge(stripe)).rejects.toBe(error);
    await expect(
      stripe.refund({ chargeId: "pi_1", amount: 1000, idempotencyKey: "r" }),
    ).rejects.toBe(error);
  });

  // #534, F8: a 429 is Stripe not doing it yet, as we're over its rate or
  // another request holds the object (https://docs.stripe.com/rate-limits),
  // and the SDK makes every 429 this one error. Read as a refusal, the
  // Client's card read declined and nothing asked again
  test.each([
    [
      "limits our rate",
      "rate_limit",
      "Too many requests hit the API too quickly.",
    ],
    [
      "can't get at the object",
      "lock_timeout",
      "This object cannot be accessed right now because another API request or Stripe process is currently accessing it.",
    ],
  ])("when Stripe %s, it throws", async (_, code, message) => {
    const { stripe, client } = gateway();
    const error = Stripe.errors.StripeError.generate({
      statusCode: 429,
      type: "invalid_request_error",
      code,
      message,
    } as never);
    vi.spyOn(client.paymentIntents, "create").mockRejectedValue(error);
    vi.spyOn(client.refunds, "create").mockRejectedValue(error);

    expect(error).toBeInstanceOf(Stripe.errors.StripeRateLimitError);
    await expect(charge(stripe)).rejects.toBe(error);
    await expect(
      stripe.refund({ chargeId: "pi_1", amount: 1000, idempotencyKey: "r" }),
    ).rejects.toBe(error);
  });

  // #534, N8: Stripe turning down our key, or what it may do, is ours to
  // fix, not the Client's card. Read as a refusal, their card read declined
  // and they were emailed to change it. Stripe took nothing, so it throws,
  // as for an outage: the payment waits, the Clock asks again once it's
  // fixed, and the caller signals it urgently meanwhile
  test.each([
    [
      "our key is refused",
      new Stripe.errors.StripeAuthenticationError({
        type: "invalid_request_error",
        message: "Invalid API Key provided: sk_test_****",
      }),
    ],
    [
      "our key may not do it",
      new Stripe.errors.StripePermissionError({
        type: "invalid_request_error",
        message: "The provided key does not have the required permissions.",
      }),
    ],
  ])("when %s, it throws", async (_, error) => {
    const { stripe, client } = gateway();
    vi.spyOn(client.paymentIntents, "create").mockRejectedValue(error);
    vi.spyOn(client.refunds, "create").mockRejectedValue(error);

    await expect(charge(stripe)).rejects.toBe(error);
    await expect(
      stripe.payBill({
        payerId: "cus_1",
        source: { token: "ctoken_1" },
        again: null,
        amount: 4200,
        description: "Bill EC-000001",
        reference: "bill_1",
        idempotencyKey: "bill:1",
      }),
    ).rejects.toBe(error);
    await expect(
      stripe.refund({ chargeId: "pi_1", amount: 1000, idempotencyKey: "r" }),
    ).rejects.toBe(error);
  });
});

// #241, finding 3: no test card does this, so a bank debit's PaymentIntent,
// recorded processing as only a bank debit is in test mode, stands in for a
// card's
describe("an off-session Charge still processing", () => {
  test("isn't a decline: it's finishing, and says which payment to ask after", async () => {
    const { stripe, client } = gateway();
    const processing = recorded<{ id: string }>("processing-payment-intent");
    vi.spyOn(client.paymentIntents, "create").mockResolvedValue(
      processing as never,
    );

    expect(await charge(stripe)).toMatchObject({
      status: "finishing",
      ref: processing.id,
    });
  });
});

// telling a refund made in Stripe's dashboard from ours (ADR-0021)
describe("refunds made elsewhere", () => {
  test("ours are marked as made here", async () => {
    const { stripe, client } = gateway();
    const refund = recorded<{ id: string }>("refund");
    const create = vi
      .spyOn(client.refunds, "create")
      .mockResolvedValue(refund as never);

    expect(
      await stripe.refund({
        chargeId: "pi_1",
        amount: 1000,
        idempotencyKey: "refund:1",
      }),
    ).toEqual({ ok: true, refundId: refund.id });
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: { made_by: "app", idempotency_key: "refund:1" },
      }),
      { idempotencyKey: "refund:1" },
    );
  });

  test("are a Charge's refunds not made here, as far as they've gone through or are on their way", async () => {
    const { stripe, client } = gateway();
    type Refund = {
      id: string;
      status: string;
      amount: number;
      created: number;
      metadata: Record<string, string>;
    };
    const refunds = recorded<Refund[]>("refunds-list");
    const list = vi.spyOn(client.refunds, "list").mockReturnValue({
      autoPagingToArray: async () => refunds,
    } as never);
    const by = (status: string, ours = false) =>
      refunds.find(
        (r) => r.status === status && (r.metadata.made_by === "app") === ours,
      )!;
    const elsewhere = (r: Refund) => ({
      refundId: r.id,
      amount: r.amount,
      at: new Date(r.created * 1000),
    });

    const found = await stripe.refundsElsewhere("pi_1");

    expect(found).toEqual(
      expect.arrayContaining([
        elsewhere(by("succeeded")),
        elsewhere(by("pending")),
      ]),
    );
    expect(found).toHaveLength(2);
    // ours and the failed one aren't
    expect(by("succeeded", true)).toBeDefined();
    expect(by("failed")).toBeDefined();
    expect(list).toHaveBeenCalledWith({ payment_intent: "pi_1", limit: 100 });
  });
});

// what each webhook Stripe sends means, as recorded
describe("Stripe's webhooks", () => {
  const parsed = (name: string) => {
    const { stripe } = gateway();
    const event = recorded<{ data: { object: Record<string, unknown> } }>(name);
    const payload = JSON.stringify(event);
    return {
      object: event.data.object,
      event: stripe.parseEvent(Buffer.from(payload), {
        "stripe-signature": Stripe.webhooks.generateTestHeaderString({
          payload,
          secret: WEBHOOK_SECRET,
        }),
      }),
    };
  };
  const idOf = (ref: unknown) =>
    typeof ref === "string" ? ref : (ref as { id: string }).id;

  test("a Deposit that succeeded, by PaymentIntent or SetupIntent", () => {
    for (const name of [
      "event-deposit-succeeded",
      "event-setup-deposit-succeeded",
    ]) {
      const { object, event } = parsed(name);
      expect(event).toEqual({ kind: "deposit_succeeded", ref: object.id });
    }
  });

  test("a Bill payment that succeeded or failed, with what it's for", () => {
    for (const [name, kind] of [
      ["event-bill-payment-succeeded", "bill_payment_succeeded"],
      ["event-bill-payment-failed", "bill_payment_failed"],
    ]) {
      const { object, event } = parsed(name!);
      expect(event).toEqual({
        kind,
        ref: object.id,
        reference: (object.metadata as { reference: string }).reference,
      });
    }
  });

  test("a Charge refunded, or a refund on its way that went through", () => {
    for (const name of ["event-charge-refunded", "event-refund-went-through"]) {
      const { object, event } = parsed(name);
      expect(event).toEqual({
        kind: "charge_refunded",
        chargeId: idOf(object.payment_intent),
      });
    }
  });

  test("a refund that failed after it was made", () => {
    const { object, event } = parsed("event-refund-failed");

    expect(event).toEqual({
      kind: "refund_failed",
      chargeId: idOf(object.payment_intent),
      refundId: object.id,
      reason: "expired_or_canceled_card",
    });
  });

  test("a dispute", () => {
    const { object, event } = parsed("event-dispute-created");

    expect(event).toEqual({
      kind: "dispute_opened",
      chargeId: idOf(object.payment_intent),
    });
  });

  test("anything else is nothing we act on", () => {
    expect(parsed("event-customer-created").event).toBeNull();
  });
});
