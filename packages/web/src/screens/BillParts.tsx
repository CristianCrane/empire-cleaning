import {
  CLIENT_TO_APPROVE,
  asksTheClient,
  catalog,
  firstNameOf,
  type Language,
  onItsPage,
  refundedAll,
  refundRefusals,
} from "@empire-cleaning/models";
import {
  Ban,
  Banknote,
  CalendarDays,
  CalendarRange,
  CreditCard,
  FileText,
  MapPin,
  Printer,
  TriangleAlert,
} from "lucide-react";
import type {
  BillRefund,
  BillSummary,
  BillView,
} from "@empire-cleaning/models";
import {
  IconTile,
  Link,
  StatusBadge,
  Logo,
  Fact,
  DetailsCard,
  Facts,
  factColumns,
  type PageAction,
} from "@empire-cleaning/ui";
import { useRouter } from "@tanstack/react-router";
import { Fragment, type ReactNode } from "react";
import { type AppHref, linkTo } from "../links.ts";
import { clientName, lineOf } from "./format.ts";
import { type Said, saidWith, useSaid } from "./words.ts";

// in the screen's language: the Office's English, the portal's its
// Client's (ADR-0025). Where the Office and the Client read it differently,
// the Office's is English beside it
const words = catalog({
  en: {
    cancelled: "Cancelled",
    due: "Due",
    credit: "Credit",
    nothingToPay: "Nothing to pay",
    paid: "Paid",
    weekOf: (day: string) => `Week of ${day}`,
    creditOf: (amount: string) => `${amount} credit`,
    dueBy: (day: string) => `due by ${day}`,
    fromYourCard: "From your card, automatically",
    // while their bank wants them to approve it, or once they turned it
    // down there: it's taken only when they do (#534's UX review U10)
    onceApproved: "From your card, once you approve it",
    paidOn: (day: string) => `Paid ${day}`,
    refunded: "Refunded",
    // a refund's row under the total, and where the money went (#534's
    // design review U15)
    refundedOn: (day: string) => `Refunded ${day}`,
    creditRefunded: (bill: string, day: string) =>
      `Credit from bill ${bill} refunded ${day}`,
    toYour: (card: string) => `to your ${card}`,
    toPaidWith: "to the card you paid with",
    // under two or more refunds to one card, said once (#534's UX review
    // U10)
    backTo: (to: string) => `Each went back ${to}.`,
    creditOffYour: "Nothing to pay: the credit comes off your next bill",
    wasCancelled: "Nothing to pay: it was cancelled",
    notPaidBy: (day: string) => `Not paid by ${day}`,
    didntGo: (day: string) => `Payment didn't go through ${day}`,
    notPaidYet: "Not paid yet",
    // one the payment service is trying again, which we see to: the badge
    // says it's pending; "started", as "tried" reads as failed
    notYet: (day: string) => `Payment started ${day}`,
    toPayBy: (day: string) => `To pay by ${day}`,
    toBeCharged: "To be charged to your card",
    offYourNext: "Comes off your next bill",
    cancelledOn: (day: string) => `Cancelled ${day}`,
    details: "Bill details",
    week: "Week",
    weekRange: (from: string, to: string) => `${from} to ${to}`,
    covers: "The week it covers",
    made: "Made",
    howPaid: "How it's paid",
    // the Client reads it on that page (#534's UX review U15); the Office
    // reads where the Client pays it. By card while it's to pay; once paid,
    // only where, true of one paid by bank debit before #562 too
    onThisPage: "On this page, by card",
    paidHere: "On this page",
    // a payment Office Staff recorded with no note of how (U5)
    another: "Another way",
    // on paper, where "this page" is the sheet in hand: the Bill's address,
    // and what's done there (#562's UX review U1)
    online: "Online",
    payOnline: "Pay online, by card",
    billedTo: "Billed to",
    whatFor: "What it's for",
    refunds: "Refunds",
    taxIncluded: "Tax included",
    print: "Print",
  },
  es: {
    cancelled: "Cancelada",
    // not "Pendiente", which reads as Pago pendiente, a payment on its way
    // (#534's UX review U13): what's to pay, as Payments' card says it
    due: "Por pagar",
    credit: "Crédito",
    nothingToPay: "Nada que pagar",
    paid: "Pagada",
    weekOf: (day: string) => `Semana del ${day}`,
    creditOf: (amount: string) => `${amount} de crédito`,
    dueBy: (day: string) => `vence el ${day}`,
    fromYourCard: "De su tarjeta, automáticamente",
    onceApproved: "De su tarjeta, una vez que lo apruebe",
    paidOn: (day: string) => `Pagada el ${day}`,
    refunded: "Devuelta",
    refundedOn: (day: string) => `Devuelto el ${day}`,
    creditRefunded: (bill: string, day: string) =>
      `Crédito de la factura ${bill} devuelto el ${day}`,
    toYour: (card: string) => `a su ${card}`,
    toPaidWith: "a la tarjeta con la que pagó",
    backTo: (to: string) => `Cada devolución fue ${to}.`,
    creditOffYour:
      "Nada que pagar: el crédito se descuenta de su próxima factura",
    wasCancelled: "Nada que pagar: se canceló",
    notPaidBy: (day: string) => `Venció el ${day} sin pagarse`,
    didntGo: (day: string) => `El pago no pasó el ${day}`,
    notPaidYet: "Aún no se ha pagado",
    notYet: (day: string) => `Pago iniciado el ${day}`,
    // on the day is on time (a Bill is late once its due date has passed)
    toPayBy: (day: string) => `Vence el ${day}`,
    toBeCharged: "Se cobrará a su tarjeta",
    offYourNext: "Se descuenta de su próxima factura",
    cancelledOn: (day: string) => `Cancelada el ${day}`,
    details: "Detalles de la factura",
    week: "Semana",
    weekRange: (from: string, to: string) => `Del ${from} al ${to}`,
    covers: "La semana que cubre",
    made: "Emitida",
    howPaid: "Cómo se paga",
    onThisPage: "En esta página, con tarjeta",
    paidHere: "En esta página",
    another: "De otra forma",
    online: "En línea",
    payOnline: "Pague en línea, con tarjeta",
    billedTo: "Facturada a",
    whatFor: "Para qué es",
    refunds: "Devoluciones",
    taxIncluded: "Impuestos incluidos",
    print: "Imprimir",
  },
});
type T = Said & { w: (typeof words)["en"] };

// Weekly Bills (ADR-0016), as the Office and the Client both see them

// where a Bill stands: what's left to do about it, or how it ended
export function BillStatusBadge({
  bill,
  forClient = false,
}: {
  bill: Pick<
    BillSummary,
    | "status"
    | "unpaid"
    | "paying"
    | "totalCents"
    | "billRefundedCents"
    | "refundOwedCents"
  >;
  forClient?: boolean;
}) {
  const { w, p, unpaid, paymentPending } = useSaid(words);
  if (bill.status === "void") return <StatusBadge>{w.cancelled}</StatusBadge>;
  // all it took, or all its credit, is back: nothing left to do, as a
  // cancelled one (option A, #534); part back still reads Paid, its rows
  // under its total saying how much
  if (refundedAll(bill)) return <StatusBadge>{w.refunded}</StatusBadge>;
  // a refund that failed waits on the Office, to give back another way: the
  // state waiting on its reader, not Paid's all-clear (#534's UX review U1).
  // The Client's page drops a failed refund (ADR-0023)
  if (!forClient && bill.refundOwedCents > 0)
    return <StatusBadge tone="warning">Refund failed</StatusBadge>;
  // one we try again ourselves waits on us (ADR-0022), as a clean's does,
  // as the Client does nothing in it (#534's UX review U1). So does a state
  // this page doesn't know, as from a server deployed apart: never Paid
  // (#562's critical review C2)
  if (
    (bill.status !== "due" && bill.status !== "paid") ||
    (bill.unpaid && !asksTheClient(bill.unpaid.kind))
  )
    return <StatusBadge tone="info">{paymentPending}</StatusBadge>;
  // the Client's bank wants them to approve its payment (#534 Q7): theirs
  // to do, on its page, and no failure, as a clean's says. Once they've
  // turned it down ("refused"), nothing waits on their bank: it's Unpaid,
  // below (#534's UX review U1)
  if (bill.unpaid?.kind === "approve" && bill.paying?.status !== "failed")
    return (
      <StatusBadge tone="warning">
        {forClient ? p.needsApproval : CLIENT_TO_APPROVE}
      </StatusBadge>
    );
  // the Client's last payment on its page didn't go through, as a card we
  // charged that was declined: one event, one badge, however it's paid.
  // One their bank asks them to approve is still Due, theirs to finish
  if (bill.unpaid || bill.paying?.status === "failed")
    return <StatusBadge tone="danger">{unpaid}</StatusBadge>;
  if (bill.status === "due")
    return <StatusBadge tone="warning">{w.due}</StatusBadge>;
  if (bill.totalCents < 0) return <StatusBadge>{w.credit}</StatusBadge>;
  return (
    <StatusBadge tone="success">
      {bill.totalCents === 0 ? w.nothingToPay : w.paid}
    </StatusBadge>
  );
}

// "Week of Mon, Jan 5"
export const billWeek = (
  lang: Language,
  bill: Pick<BillSummary, "weekStart">,
) => {
  const { w, formatDay } = saidWith(lang, words);
  return w.weekOf(formatDay(bill.weekStart));
};

// how a Bill reads in a list: its total, and when it's due or how it was paid
export const billLine = (lang: Language, bill: BillSummary) => {
  const { w, formatDay, formatMoney } = saidWith(lang, words);
  return lineOf([
    billWeek(lang, bill),
    bill.totalCents < 0
      ? w.creditOf(formatMoney(-bill.totalCents))
      : formatMoney(bill.totalCents),
    bill.status === "due" &&
      bill.payment === "on_page" &&
      bill.totalCents > 0 &&
      w.dueBy(formatDay(bill.dueOn)),
  ]);
};

// when it was paid, however it was, as its How it's paid fact says how
// (#562's UX review U5); or, with nothing to pay, why
const paidWhen = (t: T, bill: BillView, forClient: boolean) => {
  const { w } = t;
  if (bill.paidVia === "nothing_due")
    return bill.totalCents < 0
      ? forClient
        ? w.creditOffYour
        : "Nothing to pay: the credit comes off their next bill"
      : w.nothingToPay;
  return bill.paidAt ? w.paidOn(t.dayOf(bill.paidAt)) : w.paid;
};

// where it stands now, in a line under its total
const nowLine = (t: T, bill: BillView, forClient: boolean) => {
  const { w } = t;
  if (bill.status === "void") return w.wasCancelled;
  if (bill.unpaid)
    return bill.unpaid.kind === "late"
      ? w.notPaidBy(t.formatDay(bill.dueOn))
      : // its alert says why: the Client's bank wants them to approve it;
        // once they turned it down, its badge says Unpaid, and nothing
        // more is worth a line (#534's UX review U15)
        bill.unpaid.kind === "approve"
        ? w.notPaidYet
        : bill.unpaid.kind === "refused"
          ? null
          : asksTheClient(bill.unpaid.kind)
            ? w.didntGo(t.dayOf(bill.unpaid.since))
            : // to the minute for the Office, whose alert says it usually
              // takes under half an hour, so Olive can tell when it's stuck
              // (#534's UX review U9)
              w.notYet(
                forClient
                  ? t.dayOf(bill.unpaid.since)
                  : t.formatDateTime(bill.unpaid.since),
              );
  if (bill.status === "due")
    return bill.payment === "on_page"
      ? w.toPayBy(t.formatDay(bill.dueOn))
      : forClient
        ? w.toBeCharged
        : "To be charged to their card";
  // a state this page doesn't know: its badge says pending (C2)
  if (bill.status !== "paid") return null;
  // a credit refunded comes off no bill: its rows say where it went
  if (bill.totalCents < 0)
    return bill.billRefundedCents > 0
      ? null
      : forClient
        ? w.offYourNext
        : "Comes off their next bill";
  return paidWhen(t, bill, forClient);
};

// the last fact, on a cancelled Bill: when and why. Where any other
// stands, its line under the total says (nowLine), and why a payment
// didn't go through, its page's alert
const cancelledFact = (t: T, bill: BillView) =>
  bill.status === "void" && {
    icon: Ban,
    label: t.w.cancelled,
    value: t.w.cancelledOn(t.dayOf(bill.voidedAt!)),
    line: bill.voidReason ?? t.w.cancelled,
  };

// how it's paid, or once paid, how it was; none with nothing to pay, as
// the line under its total says why. On paper "this page" is the sheet in
// hand, so one still to pay on its page gives its address, and one paid
// there says online (#562's UX review U1)
const howPaidFact = (
  t: T,
  bill: BillView,
  forClient: boolean,
  address: ReactNode,
) => {
  const { w } = t;
  const fact = (value: ReactNode, line?: ReactNode, icon = CreditCard) => (
    <Fact key="paid" icon={icon} label={w.howPaid} value={value} line={line} />
  );
  const screenOrPaper = (screen: string, paper: ReactNode) => (
    <>
      <span className="print:hidden">{screen}</span>
      <span className="hidden print:inline">{paper}</span>
    </>
  );
  const automatic = forClient
    ? w.fromYourCard
    : "From their card, automatically";
  if (bill.status === "paid")
    switch (bill.paidVia) {
      case "page":
        return fact(
          screenOrPaper(forClient ? w.paidHere : "On its page", w.online),
        );
      case "charge":
        return fact(automatic);
      // a cheque or cash, as the Office's Record a payment draws it, not a
      // card (#562's UX review U8)
      case "outside":
        return fact(bill.paymentNote ?? w.another, undefined, Banknote);
      default:
        return false;
    }
  if (bill.unpaid && onItsPage(bill.unpaid.kind))
    return fact(
      forClient ? w.onceApproved : "From their card, once they approve it",
    );
  if (bill.paidVia === "charge" || bill.payment !== "on_page")
    return fact(automatic);
  return fact(
    screenOrPaper(forClient ? w.onThisPage : "On its page, by card", address),
    screenOrPaper(w.howPaid, w.payOnline),
  );
};

// a refund's row under a Bill's total, its amount in the figures' column
// as every line above it has (#534's path map; the coordinator's read of
// the after-shots): money back is signed, as the Deposit's line is; one
// that moved nothing (turned down, failed, still going; the Office's
// alone) is plain and muted, so it never reads as money back. One owed
// again (it failed, or a second payment's wasn't given back) is a warning
// row with its mark, as it waits on the Office (#534 UX U2)
// where a refund went, as its row or the line under the rows says
const refundTo = (t: T, r: BillRefund, forClient: boolean) =>
  r.card
    ? forClient
      ? t.w.toYour(t.card(r.card))
      : `to ${t.card(r.card)}`
    : forClient
      ? t.w.toPaidWith
      : "to the card it was paid with";

// `toBelow`: where it went is said once under the rows, not on each;
// `who`, the Client's first name, as the Office's alerts name them (#534's
// UX review U12). One that failed says "failed", as the badge and the
// alert do (U13); whether it's owed, and so a warning, is the server's
// `owed`, the rule the badge and the alert read (#534's review F28). A
// credit's is the Client's credit again (markRefundFailed; C12)
const refundRow = (
  t: T,
  r: BillRefund,
  forClient: boolean,
  toBelow: boolean,
  who: string,
): { label: string; back: boolean; owed: boolean } => {
  const { w, dayOf } = t;
  const day = dayOf(r.at);
  const to = refundTo(t, r, forClient);
  if (r.kind === "paidAgain")
    return r.state === "going"
      ? {
          label: `Paid again ${day}: giving it back is going through`,
          back: false,
          owed: false,
        }
      : {
          label: `Paid again ${day}: giving it back failed`,
          back: false,
          owed: r.owed,
        };
  switch (r.state) {
    case "made":
      return {
        label: `${
          r.kind === "credit" && r.creditFrom
            ? w.creditRefunded(r.creditFrom, day)
            : w.refundedOn(day)
        }${toBelow ? "" : `, ${to}`}`,
        back: true,
        owed: false,
      };
    case "going":
      return {
        label: `Refund ${day}, going through`,
        back: false,
        owed: false,
      };
    case "failed":
      return r.kind === "credit"
        ? {
            label: `Refund ${day} failed, so it's ${who}'s credit again`,
            back: false,
            owed: false,
          }
        : { label: `Refund ${day} failed`, back: false, owed: r.owed };
    case "refused": {
      const why = r.reason ? refundRefusals[r.reason]?.why(who) : undefined;
      return {
        label: `Refund ${day} turned down by Stripe${why ? `: ${why}` : ""}`,
        back: false,
        owed: false,
      };
    }
  }
};

/**
 * A Bill in full, its details card, read like an invoice (UX pass, #96):
 * what it comes to, large, and where that stands (how it was paid, once
 * it is); its week, when it was made, how it's paid, and when and why it
 * was voided; then each line with its amount, the tax in it and the total,
 * under a divider. A line for a Job links to it. Prints as it reads, under
 * BillLetterhead.
 */
export function BillDetail({
  bill,
  forClient,
  jobHref,
}: {
  bill: BillView;
  forClient: boolean;
  jobHref: (jobId: string) => AppHref;
}) {
  const t = useSaid(words);
  const { w, p, dayOf, formatDay, formatMoney, taxIncludedOf, total } = t;
  const credit = bill.totalCents < 0;
  const standing = cancelledFact(t, bill);
  // two or more refunds made to one card say it once, under them
  const made = bill.refunds.filter(
    (r) => r.state === "made" && r.kind !== "paidAgain",
  );
  const tos = new Set(made.map((r) => refundTo(t, r, forClient)));
  const backTo = made.length > 1 && tos.size === 1 ? [...tos][0]! : null;
  const row = "flex items-start justify-between gap-6";
  // where it's paid, for its page on paper: its page by the number printed
  // large above, as its own address carries a 36-character id to type
  // exactly, and Payments names only the soonest Bill due (#562's UX
  // review U6; the route goes on to its page). Too long for its line (the
  // real host, printed from a phone), it breaks after a slash, never inside
  // the number
  const folders = `${window.location.host}${
    useRouter().buildLocation(
      linkTo({ to: "/portal/bills/$billId", params: { billId: bill.number } }),
    ).href
  }`.split("/");
  const address = (
    <>
      {folders.slice(0, -1).map((folder, i) => (
        <Fragment key={i}>
          {folder}/<wbr />
        </Fragment>
      ))}
      <span className="whitespace-nowrap">{folders.at(-1)}</span>
    </>
  );
  // the week, when made, where when said, how it's paid, and how it stands
  // when said
  const facts = [
    <Fact
      key="week"
      icon={CalendarRange}
      label={w.week}
      value={w.weekRange(formatDay(bill.weekStart), formatDay(bill.weekEnd))}
      line={w.covers}
    />,
    <Fact
      key="made"
      icon={CalendarDays}
      label={w.made}
      value={dayOf(bill.madeAt)}
    />,
    // its cleans' home, when all at one and it's worth saying; else
    // each row says its own (#534's UX review U8)
    bill.home && (
      <Fact key="where" icon={MapPin} label={p.where} value={bill.home} />
    ),
    howPaidFact(t, bill, forClient, address),
    standing && (
      <Fact
        key="standing"
        icon={standing.icon}
        label={standing.label}
        value={
          <span className="[overflow-wrap:anywhere]">{standing.value}</span>
        }
        line={standing.line}
      />
    ),
  ].filter(Boolean);

  return (
    <DetailsCard
      label={w.details}
      tile={<IconTile icon={FileText} size="lg" />}
      kicker={taxIncludedOf(credit ? w.credit : total)}
      title={
        <span
          className={`tabular-nums ${bill.status === "void" ? "text-fg-muted line-through" : ""}`}
        >
          {formatMoney(Math.abs(bill.totalCents))}
        </span>
      }
      line={nowLine(t, bill, forClient)}
    >
      {/* as many columns as its facts take, so none sits alone in a part
          of a row (#534's UX review U20) */}
      <Facts columns={factColumns(facts.length)}>{facts}</Facts>
      <div className="flex flex-col gap-3 border-t border-border pt-4">
        {/* the tax is said by the total's label and its own line below */}
        <p className="font-semibold text-fg">{w.whatFor}</p>
        {/* within 28rem, beside their labels, as a clean's receipt holds
            its figures (#534's UX review U13) */}
        <div className="flex max-w-md flex-col">
          {bill.lines.map((line, i) => (
            <div
              key={i}
              className={`${row} border-b border-border py-3 first:pt-0`}
            >
              <span className="min-w-0 [overflow-wrap:anywhere]">
                {line.jobId ? (
                  <Link
                    href={jobHref(line.jobId)}
                    className="print:text-fg print:no-underline"
                  >
                    {line.label}
                  </Link>
                ) : (
                  line.label
                )}
              </span>
              <span className="tabular-nums">
                {formatMoney(line.amountCents)}
              </span>
            </div>
          ))}
          <div className={`${row} pt-3 text-fg-muted`}>
            <span>{w.taxIncluded}</span>
            <span className="tabular-nums">{formatMoney(bill.taxCents)}</span>
          </div>
          <div className={`${row} pt-1 font-semibold`}>
            <span>{credit ? w.credit : total}</span>
            <span className="tabular-nums">
              {formatMoney(Math.abs(bill.totalCents))}
            </span>
          </div>
        </div>
        {/* what's gone back of it, oldest first, within the figures'
            28rem, under a heading of its own so a refund that moved no
            money doesn't read as one more line of the bill (#534's UX
            review U20): what's left to refund is the Refund dialog's to
            say */}
        {bill.refunds.length > 0 && (
          <div className="flex flex-col gap-3 border-t border-border pt-4">
            <p className="font-semibold text-fg">{w.refunds}</p>
            <div className="flex max-w-md flex-col">
              {bill.refunds.map((r, i) => {
                const { label, back, owed } = refundRow(
                  t,
                  r,
                  forClient,
                  backTo !== null,
                  firstNameOf(bill.client.name),
                );
                return (
                  <div
                    key={i}
                    className={`${row} border-t border-border py-3 last:pb-0 first:border-t-0 first:pt-0 ${owed ? "text-warning-strong" : back ? "" : "text-fg-muted"}`}
                  >
                    <span className="flex min-w-0 items-start gap-2 [overflow-wrap:anywhere]">
                      {owed && (
                        <TriangleAlert
                          aria-hidden
                          size={18}
                          className="mt-0.5 shrink-0"
                        />
                      )}
                      <span>{label}</span>
                    </span>
                    <span className="whitespace-nowrap tabular-nums">
                      {formatMoney(back ? -r.cents : r.cents)}
                    </span>
                  </div>
                );
              })}
              {backTo && (
                <p className="border-t border-border pt-3 text-fg-muted">
                  {w.backTo(backTo)}
                </p>
              )}
            </div>
          </div>
        )}
      </div>
    </DetailsCard>
  );
}

// the Empire Cleaning name heading a Bill on paper, where the app's own is
// left off, and whom it bills, as an invoice says (#562's UX review U2);
// nothing on screen
export function BillLetterhead({ client }: { client: BillSummary["client"] }) {
  const { w } = useSaid(words);
  return (
    <div className="hidden print:block">
      <Logo className="w-32" />
      <p className="mt-4">
        <span className="text-fg-muted">{w.billedTo}</span> {clientName(client)}
      </p>
    </div>
  );
}

// prints the page, a page action: the Bill alone, without the app around
// it
export function usePrintBill(): PageAction {
  return {
    label: useSaid(words).w.print,
    icon: Printer,
    onAction: () => window.print(),
  };
}
