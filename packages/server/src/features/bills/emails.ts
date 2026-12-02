import {
  cleanButton,
  cleansButton,
  amounts,
  button,
  details,
  greeting,
  paragraph,
  type Clean,
  type Email,
} from "../../services/email/blocks.ts";
import {
  addDays,
  because,
  asksTheClient,
  catalog,
  type Card,
  inLanguage,
  type Language,
  type UnpaidKind,
  formats,
  messages,
  firstNameOf,
  refundedTo,
} from "@empire-cleaning/models";
import type { Settled } from "../completion/balance.ts";
import { changeLabel, type Changed } from "../completion/emails.ts";
import { cardOf } from "../payments/emails.ts";
import { unpaidKind, whyNotPaid } from "../payments/unpaid.ts";

// what a Bill's Unpaid did to the Client's Service Plan, or will: paused,
// back on, or paused if it isn't paid by its due date
export type PlanNote = "paused" | "back_on" | "pauses_if_late";

export type Occasion =
  | "made"
  | "unpaid"
  | "reminder"
  | "paid"
  | "voided"
  // a payment on its page the Client left going through, which then failed
  | "not_through";

// a Bill, as much of it as its email shows
export type BillToSend = {
  id: string;
  // "EC-000012"
  number: string;
  weekStart: string;
  dueOn: string;
  payment: "automatic" | "on_page";
  status: string;
  // why it's Unpaid, if it is
  unpaid: UnpaidKind | null;
  paidVia: string | null;
  // the Office's, as they wrote it
  voidReason: string | null;
  totalCents: number;
  taxCents: number;
  lines: LineToSay[];
};

// A Bill's line, as its words are made from it (#395): its key, whether it
// corrects an earlier Bill, a fee's Job status, a price change (its Add-on
// in both languages), its Job as an email gives it (none for a credit) and
// the Bill a credit is from
export type LineToSay = {
  key: string;
  corrected: boolean;
  fee: "cancelled" | "no_access" | null;
  change: Changed | null;
  clean: Clean | null;
  creditFrom: string | null;
  amountCents: number;
};

// the words around a line's Job, by what it is
const lineWords = catalog({
  en: {
    corrected: (line: string) => `Corrected: ${line}`,
    FLOOR: "The price can't go below $0",
    DEPOSIT: "Deposit paid",
    PAID: "Already paid",
    credit: (number: string) => `Credit from ${number}`,
  },
  es: {
    corrected: (line: string) => `Corrección: ${line}`,
    FLOOR: "El precio no puede bajar de $0",
    DEPOSIT: "Depósito pagado",
    PAID: "Ya pagado",
    credit: (number: string) => `Crédito de ${number}`,
  },
});

// A line in `lang`, for the Bill's email: "Deep Clean at 41-12 Austin St,
// 4B, Forest Hills, 11375, Monday, January 12 at 9:00 AM", "Inside the
// oven, not done: …", "Corrected: Late cancellation fee: …", "Credit from
// EC-000011". On its page (`onPage`), a row, a Job's are short: "Deep Clean, Mon, Jan 12,
// 9:00 AM", its home when `onPage.home` says (billView: when its Jobs are
// at more than one of the Client's homes; #534's UX review U8, F16). One
// about the Job the row above names (`onPage.named`) says only what it is,
// "Deposit paid", as that row names it (U8)
export const lineLabel = (
  lang: Language,
  line: LineToSay,
  onPage?: { home: boolean; named?: boolean },
) => {
  const w = lineWords[lang];
  const kind = line.key.startsWith("adjustment:") ? "adjustment" : line.key;
  const what = () => jobNamed(lang, { clean: line.clean!, fee: null }, onPage);
  const about = (lead: string) => (onPage?.named ? lead : `${lead}: ${what()}`);
  const said: Record<string, () => string> = {
    price: what,
    adjustment: () => about(changeLabel(lang, line.change!)),
    floor: () => about(w.FLOOR),
    reschedule_fee: () => about(messages[lang].LATE_MOVE_FEE),
    fee: () => jobNamed(lang, { clean: line.clean!, fee: line.fee }, onPage),
    deposit: () => about(w.DEPOSIT),
    paid: () => about(w.PAID),
    credit: () => w.credit(line.creditFrom!),
  };
  const words = said[kind]!();
  return line.corrected ? w.corrected(words) : words;
};

// what a Bill email says, each subject first and then its opening
// paragraphs, in each language
const words = catalog({
  en: {
    // a Bill's subject: "Your bill EC-000012 from Empire Cleaning"
    yourBill: (number: string) => `Your bill ${number} from Empire Cleaning`,
    waiting: (total: string, card: string) =>
      `Here's your bill for the week: ${total}. We'll take it from your ${card} shortly.`,
    // what's owed, as "We couldn't take …" says it
    forBill: (total: string, number: string) => `${total} for bill ${number}`,
    payOnPage: (retry: string) => `Please ${retry}, or pay it on its page.`,
    approveSubject: (number: string) =>
      `Please approve your payment for bill ${number}`,
    creditSubject: (number: string) => `Your bill ${number}: a credit`,
    credit: (amount: string, days: number) =>
      `This week's bill comes to a credit of ${amount}, which comes off your next one. If none follows within ${days} days, we'll refund it.`,
    nothingSubject: (number: string) => `Your bill ${number}`,
    NOTHING: "There's nothing to pay this week.",
    receiptSubject: (number: string) => `Your receipt for bill ${number}`,
    charged: (total: string, card: string) =>
      `Here's your bill for the week. We've charged ${total} to your ${card}.`,
    due: (total: string, by: string) =>
      `Here's your bill for the week: ${total}, due by ${by}. You can pay it by card on its page.`,
    dueOnSubject: (number: string, by: string) => `Bill ${number} is due ${by}`,
    remindDueOn: (number: string, total: string, by: string) =>
      `A reminder that bill ${number}, ${total}, is due by ${by}. You can pay it by card on its page.`,
    dueTodaySubject: (number: string) => `Bill ${number} is due today`,
    remindDueToday: (number: string, total: string) =>
      `A reminder that bill ${number}, ${total}, is due today. You can pay it by card on its page.`,
    overdueSubject: (number: string) => `Bill ${number} is overdue`,
    overdue: (number: string, total: string, by: string) =>
      `Bill ${number}, ${total}, was due by ${by} and hasn't been paid yet. Please pay it by card on its page.`,
    received: (total: string, number: string) =>
      `We've received your payment of ${total} for bill ${number}. Thank you.`,
    paid: (number: string, total: string) =>
      `Thank you: bill ${number} is paid, ${total}.`,
    voidedSubject: (number: string) => `Bill ${number} is cancelled`,
    voided: (number: string) =>
      `We've cancelled bill ${number}, so there's nothing to pay on it.`,
    OWED_NEXT_BILL:
      "Anything on it that's still owed will be on your next bill.",
    OWED_PER_CLEAN:
      "Anything on it that's still owed is charged to your card per clean, as before.",
    notThroughSubject: (number: string) =>
      `Your payment for bill ${number} didn't go through`,
    notThrough: (total: string, number: string, because: string) =>
      `Your payment of ${total} for bill ${number} didn't go through${because}. Please try again on its page, or use another card.`,
    INSTEAD: "Here's what we've done about each clean on it instead:",
    PAUSES_IF_LATE:
      "If it isn't paid by then, your cleaning plan is paused until it is.",
    // the Bill's details and amounts
    BILL: "Bill",
    WEEK: "Week",
    week: (from: string, to: string) => `${from} to ${to}`,
    DUE_BY: "Due by",
    TOTAL: "Total",
    taxIn: (tax: string) => `Prices include tax: ${tax} of the total.`,
    SEE_BILL: "See your bill",
    // a Job, as its Bill's lines name it
    jobAt: (service: string, address: string, when: string) =>
      `${service} at ${address}, ${when}`,
    jobOn: (service: string, when: string) => `${service}, ${when}`,
    // what settling a Job moved
    chargedCents: (amount: string) => `charged ${amount}`,
    refundedCents: (amount: string) => `refunded ${amount}`,
    couldntTake: (amount: string) => `couldn't take ${amount}`,
    takenAndRefunded: (card: string) =>
      `Payments are taken from your ${card}, and refunds go back to it.`,
    taken: (card: string) => `Payments are taken from your ${card}.`,
    // `to`: models' refundTo
    refundsTo: (to: string) => `Refunds go back ${to}.`,
    REFUND_DAYS: "A refund can take a few days to reach you.",
    // "We couldn't take payment …"
    PAYMENT: "payment",
    perClean: {
      unpaidSubject: "We couldn't take payment for your cleans",
      subject: "You're now charged per clean",
      STOPPED:
        "We've stopped billing you weekly, so from now on each clean is charged to your card when it's done. Bills already sent still need paying as before.",
      SETTLED: "Here's what we've settled for cleans no bill has covered yet:",
    },
    creditRefunded: {
      subject: (number: string) =>
        `We've refunded your credit from bill ${number}`,
      what: (number: string, days: number, amount: string) =>
        `No bill has followed bill ${number} in ${days} days, so we've refunded its ${amount} credit to you.`,
      SEE: "See the bill",
    },
    // the Office gave back all or part of a paid Bill (ADR-0038)
    billRefunded: {
      partSubject: (amount: string, number: string) =>
        `We've refunded ${amount} of bill ${number}`,
      allSubject: (number: string) => `We've refunded bill ${number}`,
      part: (amount: string, number: string, to: string) =>
        `We've refunded ${amount} of bill ${number} ${to}.`,
      all: (number: string, amount: string, to: string) =>
        `We've refunded bill ${number}, ${amount}, ${to}.`,
    },
  },
  es: {
    yourBill: (number: string) => `Su factura ${number} de Empire Cleaning`,
    waiting: (total: string, card: string) =>
      `Esta es su factura de la semana: ${total}. La cobraremos a su ${card} en breve.`,
    forBill: (total: string, number: string) =>
      `${total} de la factura ${number}`,
    payOnPage: (retry: string) =>
      `Por favor, ${retry}, o páguela en la página de la factura.`,
    approveSubject: (number: string) =>
      `Por favor, apruebe su pago de la factura ${number}`,
    creditSubject: (number: string) => `Su factura ${number}: un crédito`,
    credit: (amount: string, days: number) =>
      `La factura de esta semana queda en un crédito de ${amount}, que se descuenta de la próxima. Si no llega otra en ${days} días, se lo reembolsaremos.`,
    nothingSubject: (number: string) => `Su factura ${number}`,
    NOTHING: "Esta semana no hay nada que pagar.",
    receiptSubject: (number: string) => `Su recibo de la factura ${number}`,
    charged: (total: string, card: string) =>
      `Esta es su factura de la semana. Cobramos ${total} a su ${card}.`,
    due: (total: string, by: string) =>
      `Esta es su factura de la semana: ${total}, que vence el ${by}. Puede pagarla con tarjeta en la página de la factura.`,
    dueOnSubject: (number: string, by: string) =>
      `La factura ${number} vence el ${by}`,
    remindDueOn: (number: string, total: string, by: string) =>
      `Le recordamos que la factura ${number}, de ${total}, vence el ${by}. Puede pagarla con tarjeta en la página de la factura.`,
    dueTodaySubject: (number: string) => `La factura ${number} vence hoy`,
    remindDueToday: (number: string, total: string) =>
      `Le recordamos que la factura ${number}, de ${total}, vence hoy. Puede pagarla con tarjeta en la página de la factura.`,
    overdueSubject: (number: string) => `La factura ${number} está vencida`,
    overdue: (number: string, total: string, by: string) =>
      `La factura ${number}, de ${total}, venció el ${by} y todavía no se ha pagado. Por favor, páguela con tarjeta en la página de la factura.`,
    received: (total: string, number: string) =>
      `Recibimos su pago de ${total} de la factura ${number}. Gracias.`,
    paid: (number: string, total: string) =>
      `Gracias: la factura ${number} está pagada, ${total}.`,
    voidedSubject: (number: string) => `La factura ${number} está cancelada`,
    voided: (number: string) =>
      `Cancelamos la factura ${number}, así que no hay nada que pagar en ella.`,
    OWED_NEXT_BILL: "Lo que todavía se deba de ella irá en su próxima factura.",
    OWED_PER_CLEAN:
      "Lo que todavía se deba de ella se cobra a su tarjeta por cada limpieza, como antes.",
    notThroughSubject: (number: string) =>
      `Su pago de la factura ${number} no pasó`,
    notThrough: (total: string, number: string, because: string) =>
      `Su pago de ${total} de la factura ${number} no pasó${because}. Vuelva a intentarlo en la página de la factura, o use otra tarjeta.`,
    INSTEAD:
      "Esto es lo que hicimos en cambio con cada limpieza de la factura:",
    PAUSES_IF_LATE:
      "Si no se paga para entonces, su plan de limpieza queda en pausa hasta que se pague.",
    BILL: "Factura",
    WEEK: "Semana",
    week: (from: string, to: string) => `Del ${from} al ${to}`,
    DUE_BY: "Vence",
    TOTAL: "Total",
    taxIn: (tax: string) => `Los precios incluyen impuestos: ${tax} del total.`,
    SEE_BILL: "Ver su factura",
    jobAt: (service: string, address: string, when: string) =>
      `${service} en ${address}, ${when}`,
    jobOn: (service: string, when: string) => `${service}, ${when}`,
    chargedCents: (amount: string) => `se cobraron ${amount}`,
    refundedCents: (amount: string) => `se reembolsaron ${amount}`,
    couldntTake: (amount: string) => `no se pudieron cobrar ${amount}`,
    takenAndRefunded: (card: string) =>
      `Los pagos se cobran a su ${card}, y los reembolsos vuelven a ella.`,
    taken: (card: string) => `Los pagos se cobran a su ${card}.`,
    refundsTo: (to: string) => `Los reembolsos vuelven ${to}.`,
    REFUND_DAYS: "Un reembolso puede tardar unos días en llegarle.",
    PAYMENT: "el pago",
    perClean: {
      unpaidSubject: "No pudimos cobrar el pago de sus limpiezas",
      subject: "Ahora se le cobra por cada limpieza",
      STOPPED:
        "Dejamos de facturarle cada semana, así que a partir de ahora cada limpieza se cobra a su tarjeta cuando está terminada. Las facturas ya enviadas se siguen pagando como antes.",
      SETTLED:
        "Esto es lo que cobramos o reembolsamos por las limpiezas que ninguna factura incluía todavía:",
    },
    creditRefunded: {
      subject: (number: string) =>
        `Le reembolsamos su crédito de la factura ${number}`,
      what: (number: string, days: number, amount: string) =>
        `No llegó ninguna factura después de la factura ${number} en ${days} días, así que le reembolsamos su crédito de ${amount}.`,
      SEE: "Ver la factura",
    },
    billRefunded: {
      partSubject: (amount: string, number: string) =>
        `Le reembolsamos ${amount} de la factura ${number}`,
      allSubject: (number: string) => `Le reembolsamos la factura ${number}`,
      part: (amount: string, number: string, to: string) =>
        `Le reembolsamos ${amount} de la factura ${number} ${to}.`,
      all: (number: string, amount: string, to: string) =>
        `Le reembolsamos la factura ${number}, de ${amount}, ${to}.`,
    },
  },
});

// why the Bill is sent, as its subject and what it says first
const aboutBill = (
  lang: Language,
  bill: BillToSend,
  occasion: Occasion,
  {
    card,
    today,
    billedWeekly,
    creditRefundDays,
    failed,
  }: {
    card: string;
    today: string;
    billedWeekly: boolean;
    creditRefundDays: number;
    failed?: string;
  },
): string[] => {
  const w = words[lang];
  const { billNotPaid, notTaken, UPDATE_AND_RETRY, approveFirst } =
    messages[lang];
  const { formatLongDay, formatMoney } = formats[lang];
  const { number } = bill;
  const total = formatMoney(bill.totalCents);
  const dueOn = formatLongDay(bill.dueOn);
  switch (occasion) {
    // declined on a later try, after the provider kept us waiting: said as
    // a Bill just made and declined is
    case "unpaid":
    case "made":
      // we try again ourselves, so they're only told the Bill
      if (bill.unpaid && !asksTheClient(bill.unpaid)) {
        return [w.yourBill(number), w.waiting(total, card)];
      }
      // charged without them there, their bank wants them to approve it
      // (#534 Q7): the button below is where they do
      if (bill.unpaid === "approve") {
        return [
          w.approveSubject(number),
          `${approveFirst(w.forBill(total, number), card)} ${messages[lang].PRESS_TO_APPROVE}`,
        ];
      }
      if (bill.unpaid) {
        return [
          billNotPaid(number),
          `${notTaken(w.forBill(total, number), card)} ${w.payOnPage(UPDATE_AND_RETRY)}`,
        ];
      }
      if (bill.totalCents < 0) {
        return [
          w.creditSubject(number),
          w.credit(formatMoney(-bill.totalCents), creditRefundDays),
        ];
      }
      if (bill.totalCents === 0) {
        return [w.nothingSubject(number), w.NOTHING];
      }
      return bill.status === "paid"
        ? [w.receiptSubject(number), w.charged(total, card)]
        : [w.yourBill(number), w.due(total, dueOn)];
    case "reminder":
      if (today < bill.dueOn) {
        return [
          w.dueOnSubject(number, dueOn),
          w.remindDueOn(number, total, dueOn),
        ];
      }
      if (today === bill.dueOn) {
        return [w.dueTodaySubject(number), w.remindDueToday(number, total)];
      }
      return [w.overdueSubject(number), w.overdue(number, total, dueOn)];
    case "paid":
      return [
        w.receiptSubject(number),
        bill.paidVia === "outside"
          ? w.received(total, number)
          : w.paid(number, total),
      ];
    case "voided":
      return [
        w.voidedSubject(number),
        `${w.voided(number)}${bill.voidReason ? ` ${bill.voidReason}` : ""}`,
        billedWeekly ? w.OWED_NEXT_BILL : w.OWED_PER_CLEAN,
      ];
    case "not_through": {
      const { why } = whyNotPaid(lang, failed ?? "");
      return [
        w.notThroughSubject(number),
        w.notThrough(total, number, because(why)),
      ];
    }
  }
};

// what the Bill did to their Service Plan, or will: paused now, until
// it's paid, or goes through when it asks nothing of them
const planNoteOf = (lang: Language, note: PlanNote, bill: BillToSend) => {
  const { BOOKED_GO_AHEAD, PLAN_BACK_ON, noMoreCleans } = messages[lang];
  const notes: Record<PlanNote, string> = {
    paused: noMoreCleans(bill.unpaid ? asksTheClient(bill.unpaid) : true),
    back_on: PLAN_BACK_ON,
    pauses_if_late: `${words[lang].PAUSES_IF_LATE} ${BOOKED_GO_AHEAD}`,
  };
  return notes[note];
};

// The whole Bill: its number, week, due date, each line, tax and total, with
// why it's sent (and what it did to their plan, or the Jobs a voided one
// settled) and a link to it in the portal
export const billEmail = (
  lang: Language,
  {
    name,
    bill,
    occasion,
    plan = null,
    settled = [],
    card,
    ...context
  }: {
    name: string;
    bill: BillToSend;
    occasion: Occasion;
    // what it did to their Service Plan
    plan?: PlanNote | null;
    // a voided Bill's Jobs, settled each on its own instead
    settled?: SettledJob[];
    // their Payment Method's card; null when none is saved
    card: Card | null;
    today: string;
    // they're billed weekly still
    billedWeekly: boolean;
    creditRefundDays: number;
    // why a payment on its page failed, as recorded (not_through)
    failed?: string;
  },
): Email => {
  const w = words[lang];
  const { formatLongDay, formatMoney } = formats[lang];
  const [subject, ...about] = aboutBill(lang, bill, occasion, {
    ...context,
    card: cardOf(lang, card),
  });
  const extra = [
    ...(settled.length > 0 ? [w.INSTEAD, ...settledLines(lang, settled)] : []),
    ...(plan ? [planNoteOf(lang, plan, bill)] : []),
  ];
  return {
    lang,
    subject: subject!,
    blocks: [
      greeting(firstNameOf(name)),
      ...[...about, ...extra].map(paragraph),
      details([
        { label: w.BILL, value: bill.number },
        {
          label: w.WEEK,
          value: w.week(
            formatLongDay(bill.weekStart),
            formatLongDay(addDays(bill.weekStart, 6)),
          ),
        },
        ...(bill.payment === "on_page" && bill.totalCents > 0
          ? [{ label: w.DUE_BY, value: formatLongDay(bill.dueOn) }]
          : []),
      ]),
      amounts(
        lang,
        bill.lines.map((l): [string, number] => [
          lineLabel(lang, l),
          l.amountCents,
        ]),
        [w.TOTAL, bill.totalCents],
      ),
      paragraph(w.taxIn(formatMoney(bill.taxCents))),
      button(
        bill.unpaid === "approve" &&
          (occasion === "made" || occasion === "unpaid")
          ? messages[lang].APPROVE_PAYMENT
          : w.SEE_BILL,
        `/portal/bills/${bill.id}`,
      ),
    ],
  };
};

// a Job a Bill no longer takes, settled on its own
export type SettledJob = {
  jobId: string;
  clean: Clean;
  // a fee for a clean that didn't happen, named for why
  fee: "cancelled" | "no_access" | null;
  settled: Settled;
  // what its failed Charge left owing
  unpaidCents: number | null;
};

// a Job, as its lines on a Bill name it, and a fee for one that didn't
// happen: "Deep Clean at 41-12 Austin St, 4B, Forest Hills, 11375, Monday,
// January 12 at 9:00 AM"; on the Bill's page (`onPage`), short, as lineLabel says
export const jobNamed = (
  lang: Language,
  { clean, fee }: { clean: Clean; fee: SettledJob["fee"] },
  onPage?: { home: boolean },
) => {
  const w = words[lang];
  const service = inLanguage(lang, clean.service).name;
  const { formatDateTime, formatWhen } = formats[lang];
  const what = !onPage
    ? w.jobAt(service, clean.address, formatWhen(clean.startsAt))
    : onPage.home
      ? w.jobAt(service, clean.address, formatDateTime(clean.startsAt))
      : w.jobOn(service, formatDateTime(clean.startsAt));
  return fee ? `${messages[lang].feeName[fee]}: ${what}` : what;
};

// the payment that couldn't be taken, one that asks something of them
// first, so the email's fix, its pause line and its button all follow the
// same payment
const failedOf = (settled: SettledJob[]) =>
  settled.find(
    (s) => s.settled.failure && asksTheClient(unpaidKind(s.settled.failure)),
  ) ?? settled.find((s) => s.settled.failure);

// What settling per Job moved, as lines for the Client: each Job with what
// was charged, refunded or couldn't be, then what to do about one that
// couldn't, and what that did to their Service Plan
const settledLines = (lang: Language, settled: SettledJob[]) => {
  const w = words[lang];
  const { clientFix, notTaken, PLAN_BACK_ON, noMoreCleans } = messages[lang];
  const { formatMoney } = formats[lang];
  // payments from the Client's saved card, the same for every Job; a
  // refund to the card its Jobs' refunds all went to, if one (F12)
  const paidWith = settled[0]?.settled.paymentMethod ?? null;
  const card = cardOf(lang, paidWith);
  const back = refundedTo(
    settled
      .filter((s) => s.settled.refundedCents > 0)
      .map((s) => ({ card: s.settled.refundedTo })),
  );
  const lines = [
    settled
      .map((s) => {
        const moved = [
          ...(s.settled.chargedCents > 0
            ? [w.chargedCents(formatMoney(s.settled.chargedCents))]
            : []),
          ...(s.settled.refundedCents > 0
            ? [w.refundedCents(formatMoney(s.settled.refundedCents))]
            : []),
          ...(s.unpaidCents !== null
            ? [w.couldntTake(formatMoney(s.unpaidCents))]
            : []),
        ];
        return `${jobNamed(lang, s)}: ${moved.join(", ")}`;
      })
      .join("\n"),
  ];
  const charged = settled.some((s) => s.settled.chargedCents > 0);
  const refunded = settled.some((s) => s.settled.refundedCents > 0);
  if (charged || refunded) {
    // one card for both, named once (review F24)
    const oneCard =
      charged &&
      refunded &&
      !!paidWith &&
      !!back &&
      refundedTo([{ card: paidWith }, { card: back }]) !== null;
    const what = oneCard
      ? [w.takenAndRefunded(card), w.REFUND_DAYS]
      : [
          ...(charged ? [w.taken(card)] : []),
          ...(refunded
            ? [w.refundsTo(messages[lang].refundTo(back)), w.REFUND_DAYS]
            : []),
        ];
    lines.push(what.join(" "));
  }
  const failed = failedOf(settled);
  if (failed) {
    lines.push(
      `${notTaken(w.PAYMENT, card)} ${clientFix[unpaidKind(failed.settled.failure!)]}`,
    );
  }
  if (settled.some((s) => s.settled.plan === "held")) {
    lines.push(
      noMoreCleans(
        failed ? asksTheClient(unpaidKind(failed.settled.failure!)) : true,
      ),
    );
  } else if (settled.some((s) => s.settled.plan === "resumed")) {
    lines.push(PLAN_BACK_ON);
  }
  return lines;
};

// they're charged per clean again, and what that charged for what no Bill had
// taken yet
export const chargedPerCleanEmail = (
  lang: Language,
  { name, settled }: { name: string; settled: SettledJob[] },
): Email => {
  const w = words[lang].perClean;
  const { PRICES_INCLUDE_TAX, UPDATE_CARD, APPROVE_PAYMENT } = messages[lang];
  const unpaid = settled.some((s) => s.unpaidCents !== null);
  const failed = failedOf(settled);
  const kind = failed && unpaidKind(failed.settled.failure!);
  return {
    lang,
    subject: unpaid ? w.unpaidSubject : w.subject,
    blocks: [
      greeting(firstNameOf(name)),
      ...[
        w.STOPPED,
        w.SETTLED,
        ...settledLines(lang, settled),
        PRICES_INCLUDE_TAX,
      ].map(paragraph),
      // one their bank wants them to approve is approved on its clean's
      // page, as the card page leaves it out (#534 review F17); else a card
      // puts it right, unless we're trying again ourselves
      !unpaid || !kind || !asksTheClient(kind)
        ? cleansButton(lang)
        : kind === "approve"
          ? cleanButton(lang, failed!.jobId, APPROVE_PAYMENT)
          : button(UPDATE_CARD, "/portal/payment-method"),
    ],
  };
};

export const creditRefundedEmail = (
  lang: Language,
  {
    name,
    billId,
    number,
    cents,
    creditRefundDays,
  }: {
    name: string;
    billId: string;
    number: string;
    cents: number;
    creditRefundDays: number;
  },
): Email => {
  const w = words[lang].creditRefunded;
  return {
    lang,
    subject: w.subject(number),
    blocks: [
      greeting(firstNameOf(name)),
      paragraph(
        `${w.what(number, creditRefundDays, formats[lang].formatMoney(cents))} ${messages[lang].REFUND_TAKES_DAYS}`,
      ),
      button(w.SEE, `/portal/bills/${billId}`),
    ],
  };
};

// what the Office gave back of a Bill, and to which card (#534 F14): the
// whole Bill, when this refund is all it took, or a part
export const billRefundedEmail = (
  lang: Language,
  {
    name,
    billId,
    number,
    cents,
    totalCents,
    card,
  }: {
    name: string;
    billId: string;
    number: string;
    cents: number;
    totalCents: number;
    card: Card | null;
  },
): Email => {
  const w = words[lang].billRefunded;
  const { formatMoney } = formats[lang];
  const all = cents >= Math.abs(totalCents);
  const to = messages[lang].refundTo(card);
  return {
    lang,
    subject: all
      ? w.allSubject(number)
      : w.partSubject(formatMoney(cents), number),
    blocks: [
      greeting(firstNameOf(name)),
      paragraph(
        `${
          all
            ? w.all(number, formatMoney(Math.abs(totalCents)), to)
            : w.part(formatMoney(cents), number, to)
        } ${messages[lang].REFUND_TAKES_DAYS}`,
      ),
      button(words[lang].SEE_BILL, `/portal/bills/${billId}`),
    ],
  };
};
