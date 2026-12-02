import { useState } from "react";
import { useLoaderData, useRouter } from "@tanstack/react-router";
import { Ban, Banknote, Undo2 } from "lucide-react";
import {
  because,
  asksTheClient,
  clientPayingBill,
  firstNameOf,
  officeFix,
  officeRefused,
  paymentNotDone,
  type BillView,
  type RefundBillOutcome,
  formats,
  messages,
  onItsPage,
  refundRefusals,
} from "@empire-cleaning/models";
import {
  Actions,
  Button,
  Dialog,
  Form,
  Notice,
  NumberField,
  TextField,
  RecordPage,
  type Alert,
  type DialogState,
  type PageAction,
} from "@empire-cleaning/ui";
import { postJson } from "../../api.ts";
import { addressOf, dayOfInstant, dollars, pausedPlans } from "../format.ts";
import { linkTo } from "../../links.ts";
import {
  BillDetail,
  BillLetterhead,
  BillStatusBadge,
  usePrintBill,
} from "../BillParts.tsx";
import { useAction } from "../action.ts";
import { useWhilePaying } from "../paying.ts";
import { clientTrail } from "./trails.ts";

const { formatList, formatMoney, formatShortDay, formatTime } = formats.en;

// why Cancel bill and Record a payment are greyed, while they are: the
// Client's bank asking them to approve their payment on its page; or a
// payment going through
// (ADR-0022's one rule), each in its own words: the menu's short line, and
// each dialog's
const heldBy = (bill: BillView) => {
  if (bill.paying?.status === "approving") {
    const first = firstNameOf(bill.client.name);
    const until = formatTime(bill.paying.until);
    return {
      item: clientPayingBill.item(first),
      cancel: clientPayingBill.cancel(first, until),
      record: clientPayingBill.record(first, until),
    };
  }
  return paymentNotDone;
};

// one weekly Bill for the Office (ADR-0016), a Record (docs/ux.md): the
// whole Bill as the Client sees it, where it stands, and while it's due,
// voiding it (cancelling, on screen) or recording a payment made another
// way. Once its payment didn't go through or it's late, recording one is
// the page's next step (the `ui` skill), unless it's a payment we try
// again ourselves (ADR-0022). While a payment on it may still take the
// money, both are greyed, and its alert says why (canCancelOrRecord, the
// server's answer); while the Client's bank asks them to
// approve theirs, the page looks again, so it frees them once that's over
export function BillScreen() {
  const bill = useLoaderData({ from: "/office/bills/$billId" });
  const router = useRouter();
  const due = bill.status === "due";
  const print = usePrintBill();
  const held = !bill.canCancelOrRecord;
  const why = heldBy(bill).item;
  useWhilePaying(bill.paying?.status === "approving" ? bill.paying : null, () =>
    router.invalidate(),
  );
  const record: PageAction | false = due && {
    label: "Record a payment",
    icon: Banknote,
    isDisabled: held,
    why,
    dialog: (state) => <RecordPayment bill={bill} {...state} />,
  };
  // one their bank wants them to approve, or that they turned down there,
  // is theirs, as the Office's Job says: nothing next here (#534's UX
  // review U2)
  const theirs = !!bill.unpaid && onItsPage(bill.unpaid.kind);
  const next =
    due &&
    ((!!bill.unpaid && asksTheClient(bill.unpaid.kind) && !theirs) ||
      bill.paying?.status === "failed");

  return (
    <>
      <BillLetterhead client={bill.client} />
      <RecordPage
        trail={[...clientTrail(bill.client), { label: `Bill ${bill.number}` }]}
        title={`Bill ${bill.number}`}
        status={<BillStatusBadge bill={bill} />}
        next={(next && record) || undefined}
        actions={[
          !next && record,
          print,
          due && {
            label: "Cancel bill",
            icon: Ban,
            danger: true,
            isDisabled: held,
            why,
            dialog: (state) => <VoidBill bill={bill} {...state} />,
          },
          // a paid Bill's card payment, all or part of it back (ADR-0038):
          // greyed, with why, while a refund or payment on it is going
          // through, or a refund to its card didn't go through
          !!bill.refund && {
            label: "Refund this bill",
            icon: Undo2,
            danger: true,
            isDisabled: !!bill.refund.why,
            why: bill.refund.why ?? undefined,
            dialog: (state) => <RefundBill bill={bill} {...state} />,
          },
        ]}
        alerts={[standing(bill), ...refundAlerts(bill)]}
        details={
          <BillDetail
            bill={bill}
            forClient={false}
            jobHref={(jobId) =>
              linkTo({ to: "/office/jobs/$jobId", params: { jobId } })
            }
          />
        }
      />
    </>
  );
}

// what's left to do about it, if anything
function standing(bill: BillView): Alert | null {
  if (bill.status !== "due") return null;
  const name = firstNameOf(bill.client.name);
  // the Client approving their payment with their bank, which waits on
  // them, till `until`
  if (bill.paying?.status === "approving") {
    return {
      key: "approving",
      tone: "warning",
      children: `${clientPayingBill.page(bill.client.name, formatTime(bill.paying.until))}${plansPaused(bill, `${name}'s`)}`,
    };
  }
  // over why it's unpaid, if it is: it's being tried now, and Office Staff
  // can do nothing about it until then (UX review U7)
  if (!bill.canCancelOrRecord) {
    return {
      key: "paymentNotDone",
      tone: "info",
      children: `${paymentNotDone.page}${plansPaused(bill, "the client's")}`,
    };
  }
  // the Client's last payment on its page didn't go through, as they were
  // told (when, and why), and what's next: theirs to try again, or, once
  // late, our weekly reminder. Before the due date it pauses no plan of
  // theirs, so no plan line: one another Bill paused is that Bill's to say
  if (bill.paying?.status === "failed") {
    const { at, why } = bill.paying;
    const late = bill.unpaid?.kind === "late";
    return {
      key: "failed",
      tone: "danger",
      children: `The client's payment didn't go through on ${formatShortDay(dayOfInstant(at))}${because(why)}. ${late ? `${officeFix.late}${plansPaused(bill, "the client's")}` : "They can try again on their bill's page."}`,
    };
  }
  // their last one on its page never approved (by their bank, or they
  // left it), so it took nothing, as the Client's page says (#534's UX review U12); once
  // late, that's the news
  if (bill.paying?.status === "notApproved" && !bill.unpaid) {
    return {
      key: "notApproved",
      tone: "info",
      children: `The client's payment on ${formatShortDay(dayOfInstant(bill.paying.at))} wasn't approved, so nothing was taken. They can try again on their bill's page.`,
    };
  }
  // the Client's bank wants them to approve its payment (#534 Q7): theirs
  // to do on its page, as we've emailed them, and no failure; once they
  // turned it down there, theirs to try again
  if (bill.unpaid && onItsPage(bill.unpaid.kind)) {
    const refused = bill.unpaid.kind === "refused";
    // turned down, red as its badge, Unpaid, in the Office's Job's words
    // (#534's review F21)
    return {
      key: "unpaid",
      tone: refused ? "danger" : "warning",
      children: (
        <p>
          <strong>
            {refused
              ? `${name}'s payment for this bill wasn't approved at their bank on ${formatShortDay(dayOfInstant(bill.unpaid.refusedAt ?? bill.unpaid.since))}.`
              : `${name}'s bank wants them to approve this bill's payment.`}
          </strong>{" "}
          {/* the Client's page for it, not this one Jen reads (#534's UX
              review U22, as U19 on the Job) */}
          {refused
            ? officeRefused("their bill's page")
            : "None of it was taken. We've emailed them to approve it on their bill's page."}
          {plansPaused(bill, `${name}'s`)}
        </p>
      ),
    };
  }
  if (bill.unpaid) {
    const { kind, why } = bill.unpaid;
    // when is the line under its total's (UX review U5)
    return {
      key: "unpaid",
      tone: asksTheClient(kind) ? "danger" : "info",
      children: `${
        kind === "late"
          ? `It wasn't paid by its due date.`
          : asksTheClient(kind)
            ? `Its payment didn't go through${because(why)}.`
            : `Its payment hasn't gone through yet${because(why)}.`
      } ${officeFix[kind]}${plansPaused(bill, "the client's")}`,
    };
  }
  // one simply due says when by in its line, and how it's paid in its facts
  return null;
}

// what a paid Bill's refunds ask of the Office, or tell it (#534's path
// map O7, O8, O9; design review U1, U4, U16): money owed again, which Jen
// gives back another way (2b's "Refunded by hand" clears it); a refund
// going through; a second payment going through, given back on its own
function refundAlerts(bill: BillView): (Alert | false)[] {
  const name = firstNameOf(bill.client.name);
  // the rows under the total say which and when; the alert says what it
  // comes to and what's hers to do, once (#534's UX review U3), a warning
  // as it waits on her (U2): the server's figure, the badge's too (F24)
  const owed = bill.refundOwedCents;
  const going = bill.refunds.filter(
    (r) => r.kind !== "paidAgain" && r.state === "going",
  );
  return [
    owed > 0 && {
      key: "refundFailed",
      tone: "warning",
      children: (
        <>
          <strong>
            Refunding {formatMoney(owed)} to {name} failed.
          </strong>{" "}
          Give it back another way.
        </>
      ),
    },
    going.length > 0 && {
      key: "refunding",
      tone: "info",
      children: `A ${formatMoney(going.reduce((sum, r) => sum + r.cents, 0))} refund on this bill is going through, which usually takes under half an hour. This page shows it once it's done.`,
    },
    bill.status === "paid" &&
      bill.refund?.held === "paying" && {
        key: "paying",
        tone: "info",
        children:
          "A second payment on this bill is going through. If it takes the money, it's given back on its own.",
      },
  ];
}

// which of the client's cleaning plans it keeps paused, by their homes, as
// the Office's Needs attention names them; `whose`, the client as the
// alert's lead names them ("Casey's", "the client's"; #534's review F19);
// the Bill's own home, its Where fact, once (#534's UX review U6); nothing
// when it holds none
function plansPaused(bill: BillView, whose: string) {
  const homes = pausedPlans(bill.plans).map((p) => addressOf(p.property));
  if (homes.length === 0) return "";
  if (homes.length > 1)
    return ` Until it's paid, ${whose} cleaning plans at ${formatList(homes)} are paused.`;
  return ` Until it's paid, ${whose} cleaning plan at ${homes[0] === bill.home ? "this home" : homes[0]} is paused.`;
}

// a short note, required, sent with the action; the API's message shown if
// it's turned down, once the page has reloaded: a page opened before our
// card payment started greys the dialog's button then, and says why
function useBillAction(bill: BillView, path: string, done: string) {
  const action = useAction("That didn't work. Please try again.", {
    reloadOnFailure: true,
  });
  const run = async (body: Record<string, unknown>, close: () => void) => {
    const ok = await action.run(
      () => postJson<BillView>(`/api/bills/${bill.id}/${path}`, body),
      done,
    );
    if (ok) close();
  };
  return { ...action, run };
}

// a cheque or bank transfer the Client paid, which settles the Bill
function RecordPayment({ bill, ...state }: { bill: BillView } & DialogState) {
  const action = useBillAction(bill, "outside-payment", "Payment recorded");
  return (
    <Dialog title="Record a payment" {...state}>
      {({ close }) => (
        <Form
          validationErrors={action.fieldErrors}
          onSubmit={(e) => {
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            void action.run({ note: form.get("note") }, close);
          }}
        >
          <p>
            For {formatMoney(bill.totalCents)} paid another way. It marks the
            bill paid, and we email {firstNameOf(bill.client.name)} a receipt.
            {/* the card payment waiting on them, which took nothing, so
                they're never asked twice (#534's UX review U11) */}
            {bill.unpaid &&
              onItsPage(bill.unpaid.kind) &&
              ` ${firstNameOf(bill.client.name)} won't be asked to approve the card payment any more, and none of it was taken.`}
          </p>
          <TextField
            label="How it was paid"
            name="note"
            description="For example, cheque 1042 or a bank transfer on Jan 14."
            isRequired
            autoFocus
          />
          <WhyNot bill={bill} problem={action.problem} what="record" />
          <Actions>
            <Button variant="quiet" onPress={close}>
              Cancel
            </Button>
            <Button
              type="submit"
              isPending={action.isPending}
              isDisabled={!bill.canCancelOrRecord}
            >
              Record payment
            </Button>
          </Actions>
        </Form>
      )}
    </Dialog>
  );
}

// a Bill that shouldn't have gone out: what was on it goes on the next one
function VoidBill({ bill, ...state }: { bill: BillView } & DialogState) {
  const action = useBillAction(bill, "void", "Bill cancelled");
  return (
    <Dialog title={`Cancel bill ${bill.number}?`} role="alertdialog" {...state}>
      {({ close }) => (
        <Form
          validationErrors={action.fieldErrors}
          onSubmit={(e) => {
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            void action.run({ reason: form.get("reason") }, close);
          }}
        >
          <p>
            There'll be nothing to pay on it, and we tell the client. Anything
            on it still owed goes on their next bill, or is charged per job if
            they're no longer billed weekly.
          </p>
          <TextField
            label="Why it's cancelled"
            name="reason"
            description="The client sees this."
            isRequired
            autoFocus
          />
          <WhyNot bill={bill} problem={action.problem} what="cancel" />
          <Actions>
            <Button variant="quiet" onPress={close}>
              Keep it
            </Button>
            <Button
              type="submit"
              variant="danger"
              isPending={action.isPending}
              isDisabled={!bill.canCancelOrRecord}
            >
              Cancel bill
            </Button>
          </Actions>
        </Form>
      )}
    </Dialog>
  );
}

// all or part of what a paid Bill took, back to the card it was paid with
// (ADR-0038; #534's path map D1-D8). The amount starts at what's left to
// give back, and starts there again whenever the page finds that changed.
// The server refuses one made from a page that's out of date (C2), said
// in warning as a wait is, the page reloading under it. A reply that's
// lost closes it: the page's alert says it's going through
function RefundBill({ bill, ...state }: { bill: BillView } & DialogState) {
  const action = useAction("That didn't work. Please try again.", {
    reloadOnFailure: true,
  });
  const left = bill.refund?.leftCents ?? 0;
  const [amount, setAmount] = useState(left / 100);
  // what's typed, before it commits on blur, so the button names it
  const [typed, setTyped] = useState(left / 100);
  const [from, setFrom] = useState(left);
  if (from !== left) {
    setFrom(left);
    setAmount(left / 100);
    setTyped(left / 100);
  }
  const cents = Number.isNaN(typed) ? 0 : Math.round(typed * 100);
  const over = cents > left;
  const can = cents > 0 && !over;
  // Stripe turned this press down for a reason pressing again can't change
  // (a dispute), so the button greys with it (#534's UX review U5): read
  // from a row this press added, never an older one, as a press that failed
  // for another reason adds none (#534's critical review C13)
  const [rowsAtPress, setRowsAtPress] = useState(bill.refunds.length);
  const last = bill.refunds.at(-1);
  const stuck =
    !!action.problem &&
    bill.refunds.length > rowsAtPress &&
    last?.state === "refused" &&
    !!last.reason &&
    refundRefusals[last.reason]?.again === false;
  const held = bill.refund?.why;
  const card = bill.refund?.card;
  return (
    <Dialog title={`Refund bill ${bill.number}`} {...state}>
      {({ close }) => (
        <Form
          validationErrors={action.fieldErrors}
          onSubmit={(e) => {
            e.preventDefault();
            if (!can || held) return;
            setRowsAtPress(bill.refunds.length);
            void action
              .run(
                () =>
                  postJson<RefundBillOutcome>(`/api/bills/${bill.id}/refund`, {
                    cents,
                    leftCents: left,
                  }),
                (outcome) => (outcome.status === "made" ? "Refund made" : ""),
              )
              .then((ok) => ok && close());
          }}
        >
          <p>
            It goes back to the {card ? messages.en.card(card) : "card"} it was
            paid with, and we email {firstNameOf(bill.client.name)}.
            {bill.billRefundedCents > 0 &&
              ` ${formatMoney(bill.billRefundedCents)} of it has gone back already.`}
          </p>
          <NumberField
            label="Amount"
            name="cents"
            formatOptions={dollars}
            minValue={0}
            value={amount}
            onChange={setAmount}
            onType={setTyped}
            autoFocus
            description={
              left < Math.abs(bill.totalCents) && !over
                ? `Up to ${formatMoney(left)}`
                : undefined
            }
            isInvalid={over}
            errorMessage={`Enter an amount up to ${formatMoney(left)}.`}
          />
          {held ? (
            <Notice tone={bill.refund?.held === "failed" ? "danger" : "info"}>
              {held}
            </Notice>
          ) : (
            action.problem && (
              <Notice
                tone={action.problemKind === "changed" ? "warning" : "danger"}
              >
                {action.problem}
              </Notice>
            )
          )}
          <Actions>
            <Button variant="quiet" onPress={close}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant="danger"
              isPending={action.isPending}
              isDisabled={!can || !!held || stuck}
            >
              {can ? `Refund ${formatMoney(cents)}` : "Refund"}
            </Button>
          </Actions>
        </Form>
      )}
    </Dialog>
  );
}

// why a dialog's action can't be done: while a payment may still take the
// money, or the Client's bank asks them to approve theirs, the server's
// words for it, in the tone of the page's alert for the same wait: info
// for one on us (UX review U4), warning for one on the Client (#534's UX
// review U4), whether a press
// was refused or the page caught up first (it reloads when its tab is
// shown again, and looks again while the Client approves theirs); else why
// a press was refused, but not a refusal for what held it once that's
// over, as it's untrue then and the button is back on (design review, a
// dialog left open). What held it is kept as it was said, as the Client's
// approving names a time that's gone once it's over
function WhyNot({
  bill,
  problem,
  what,
}: {
  bill: BillView;
  problem?: string;
  what: "cancel" | "record";
}) {
  const held = heldBy(bill)[what];
  const [said, setSaid] = useState<string>();
  if (!bill.canCancelOrRecord && said !== held) setSaid(held);
  if (!bill.canCancelOrRecord) {
    return (
      <Notice tone={bill.paying?.status === "approving" ? "warning" : "info"}>
        {held}
      </Notice>
    );
  }
  return problem && problem !== held && problem !== said ? (
    <Notice tone="danger">{problem}</Notice>
  ) : null;
}
