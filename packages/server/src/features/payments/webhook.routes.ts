import express, { Router } from "express";
import { monitoring } from "../../services/monitoring/index.ts";
import { paymentGateway } from "../../services/payment-gateway/index.ts";
import { settleBill, tellBillRefunded } from "../bills/bills.ts";
import { notify } from "../../services/email/index.ts";
import { recordRefundFailed, recordRefundsAtProvider } from "./money.ts";
import { finalizeDeposit } from "../quotes/accept.ts";

// What the payment provider tells us happened, e.g. a Deposit that succeeded
// after the Client's browser lost its connection. It reads the raw body, to
// check the provider's signature, so it's mounted before express.json().
export const webhookRouter = Router();

webhookRouter.post(
  "/",
  express.raw({ type: "application/json" }),
  async (req, res) => {
    let event;
    try {
      event = paymentGateway.parseEvent(req.body as Buffer, req.headers);
    } catch {
      res.status(400).json({ message: "Invalid signature" });
      return;
    }

    switch (event?.kind) {
      case "deposit_succeeded":
        // books it if the browser hasn't already; a no-op if it has
        await finalizeDeposit(event.ref);
        break;
      // a Bill paid on its page: a card the browser may not have told us
      // of, or one its bank finished later; the ledger reads it from the
      // provider, not from the event
      case "bill_payment_succeeded":
      case "bill_payment_failed":
        if (event.reference) await settleBill(event.reference, null);
        break;
      // ours, or one made in the provider's dashboard, which is recorded,
      // and the Client told of one off a Bill's payment, as of the Office's
      // own (#534 P4); never of a second payment given back, which isn't
      // the Bill's refund (F19)
      case "charge_refunded":
        for (const { charge, cents, twice } of await recordRefundsAtProvider(
          event.chargeId,
        )) {
          if (!charge.billId || twice) continue;
          const billId = charge.billId;
          await notify(`Refund notice for Bill ${billId}`, () =>
            tellBillRefunded(billId, cents, charge.card),
          );
        }
        break;
      // ours, or one made in the dashboard, made and then failed
      case "refund_failed":
        await recordRefundFailed(event.refundId, event.chargeId, event.reason);
        break;
      case "dispute_opened":
        monitoring.signal("dispute_opened", { ref: event.chargeId });
        break;
      // an event we don't act on
      case undefined:
        break;
    }
    res.json({ received: true });
  },
);
