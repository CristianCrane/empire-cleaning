import type { AdjustmentKind, Card, UnpaidKind } from "../index.ts";
import { formats } from "../format.ts";
import { catalog } from "../language.ts";

// What the server and the screens both say about paying: a card, a payment,
// a refund, and the price changes found when a clean is done
// (docs/ux-words.md, Words)

type Changed = {
  kind: AdjustmentKind;
  addOnName: string | null;
  hours: number | null;
};

// why a payment didn't go through, as a sentence carries it after what
// failed: " (there wasn't enough money in the account)", or nothing when
// the provider gave no reason we word (the server's whyNotPaid)
export const because = (why: string | null | undefined) =>
  why ? ` (${why})` : "";

const REFUND_TAKES_DAYS = "It can take a few days to reach you.";
const UPDATE_AND_RETRY = "update your card and we'll try again straight away";
// an expired card, or none: the card form's own verb, Save (UX review U10)
const SAVE_AND_RETRY = "save a new card and we'll try again straight away";
const BOOKED_GO_AHEAD =
  "Cleans already booked still go ahead, but we won't book any more.";
const PAUSED_TILL_PAID = "Until it's paid, your cleaning plan is paused.";

const moreHoursEn = (a: Changed) =>
  `${a.hours} ${formats.en.plural(a.hours!, { one: "more hour", other: "more hours" })}`;

const REFUND_TAKES_DAYS_ES = "Puede tardar unos días en llegarle.";
const UPDATE_AND_RETRY_ES =
  "actualice su tarjeta y lo volvemos a intentar enseguida";
const SAVE_AND_RETRY_ES =
  "guarde una tarjeta nueva y lo volvemos a intentar enseguida";
const BOOKED_GO_AHEAD_ES =
  "Las limpiezas ya reservadas siguen en pie, pero no reservaremos más.";
const PAUSED_TILL_PAID_ES =
  "Hasta que se pague, su plan de limpieza está en pausa.";

const moreHoursEs = (a: Changed) =>
  `${a.hours} ${formats.es.plural(a.hours!, { one: "hora más", other: "horas más" })}`;

// a saved card, by its brand and last 4: "Visa ending 4242"; refundTo
// names it the same way (#534 part 2b's review F17)
const cardEn = ({ brand, last4 }: Card) => `${brand} ending ${last4}`;
const cardEs = ({ brand, last4 }: Card) => `${brand} terminada en ${last4}`;
// where a refund goes: the one card the payments it came from used, or
// "the card you paid with" when they recorded none or used two (#534 F14)
const refundToEn = (card: Card | null) =>
  card ? `to your ${cardEn(card)}` : "to the card you paid with";
const refundToEs = (card: Card | null) =>
  card ? `a su ${cardEs(card)}` : "a la tarjeta con la que pagó";

export const payments = catalog({
  en: {
    PRICES_INCLUDE_TAX: "Prices include tax.",
    card: cardEn,
    // a refund, as the Client is told: `amount` already formatted
    REFUND_TAKES_DAYS,
    refundedTo: (amount: string, card: Card | null) =>
      `We've refunded ${amount} ${refundToEn(card)}. ${REFUND_TAKES_DAYS}`,
    refundTo: refundToEn,
    // a refund that couldn't reach the Client: the one thing to do, on the
    // email that tells them and on their clean's page (#534 part 2b)
    callUs: (phone: string) => `Call us at ${phone}`,
    // where a card is typed, as the Client is told
    NEVER_SEE_CARD:
      "It goes straight into our payment service's secure form, so we never see your card number.",
    // what paying with a card, or saving one, agrees to: beside every form
    // that saves one, and quoted in the landing site's Terms of service
    cardConsent: (paying: boolean) =>
      `By ${paying ? "paying" : "saving your card"}, you agree that Empire Cleaning can charge this card for the balance when each clean is done, the deposit amount for a late cancellation or if we couldn't get in, and any weekly bill set to be charged to it.`,
    // a payment we couldn't take, as the Client is told: `amount` already
    // formatted, with what it's for ("$50 for this bill"); `card` null when
    // none is saved; `why` as whyNotPaid gives it
    notTaken: (
      amount: string,
      card: string | null,
      why: string | null = null,
    ) =>
      `We couldn't take ${amount}${card ? ` from your ${card}` : ""}${because(why)}.`,
    // Your card's Try this card again, when it couldn't try (#499)
    couldntRetry: "We couldn't try again. Please try later.",
    // a payment we try again ourselves, pending, as each screen says it
    // under its "Payment pending": all a Client needs (#536)
    NOTHING_TO_DO: "Nothing you need to do.",
    // a clean's payment that didn't go through, as its Client is told, for
    // a sentence to end: `day` already formatted
    cleanNotPaid: (day: string) =>
      `We couldn't take payment for your ${day} clean`,
    // how a Client puts right a payment that didn't go through
    UPDATE_AND_RETRY,
    SAVE_AND_RETRY,
    UPDATE_CARD: "Update your card",
    // a payment their bank wants them to approve, made with them there: on
    // its page, and the button of the email that asks them (#534 Q7)
    APPROVE_PAYMENT: "Approve payment",
    // the email asking for it: `amount` already formatted, with what it's
    // for ("$50 for your clean"); then, before its button, what pressing
    // it does
    approveFirst: (amount: string, card: string) =>
      `Your bank wants you to approve the ${amount} before it's taken from your ${card}. None of it has been taken yet.`,
    PRESS_TO_APPROVE:
      "Press the button below, and your bank will ask you to approve it.",
    // what happens next, once a payment didn't go through, by why
    clientFix: {
      declined: `Please ${UPDATE_AND_RETRY}.`,
      approve:
        "Your bank wants you to approve it first. Please approve it on its page.",
      refused: "Please try again on its page, or use a different card.",
      no_card: `Please ${SAVE_AND_RETRY}.`,
      waiting:
        "We'll try again by ourselves, so there's nothing you need to do.",
      late: "Please pay it on its page.",
    } satisfies Record<UnpaidKind, string>,
    // a Client's cleaning plan, paused while a payment on it is Unpaid, and
    // back on once it's paid: as a rule (the terms, a Bill that would
    // pause it if late), where booked cleans going ahead is a promise
    BOOKED_GO_AHEAD,
    PLAN_PAUSED: `${PAUSED_TILL_PAID} ${BOOKED_GO_AHEAD}`,
    // a plan paused now, wherever it's said: what the pause does, true
    // whether or not any of its cleans are booked (#532's U5), "until it's
    // paid" only when it asks them to pay, else "until it goes through", as
    // Home says it, since "paid" read as theirs to do (#536)
    noMoreCleans: (asks: boolean) =>
      `${asks ? "Until it's paid" : "Until it goes through"}, we won't book more cleans on your plan.`,
    PLAN_BACK_ON:
      "Your cleaning plan is back on, and we'll book your cleans as usual.",
    // a fee for a clean that didn't happen, by the Job's status
    feeName: {
      cancelled: "Late cancellation fee",
      no_access: "Couldn't-get-in fee",
    },
    LATE_MOVE_FEE: "Late move fee",
    // what a price change changed, by name: "Inside the fridge", "1 more
    // hour"
    adjustmentItem: (a: Changed) =>
      a.kind === "extra_time" ? moreHoursEn(a) : a.addOnName!,
    // what was reported: "Inside the oven, not done", "1.5 more hours"
    adjustmentLabel: (a: Changed) =>
      a.kind === "extra_time"
        ? moreHoursEn(a)
        : `${a.addOnName}, ${a.kind === "add_on_done" ? "done on the day" : "not done"}`,
  },
  es: {
    PRICES_INCLUDE_TAX: "Los precios incluyen impuestos.",
    card: cardEs,
    REFUND_TAKES_DAYS: REFUND_TAKES_DAYS_ES,
    refundedTo: (amount: string, card: Card | null) =>
      `Le devolvimos ${amount} ${refundToEs(card)}. ${REFUND_TAKES_DAYS_ES}`,
    refundTo: refundToEs,
    callUs: (phone: string) => `Llámenos al ${phone}`,
    NEVER_SEE_CARD:
      "Se escribe directamente en el formulario seguro de nuestro servicio de pagos, así que nunca vemos el número de su tarjeta.",
    cardConsent: (paying: boolean) =>
      `Al ${paying ? "pagar" : "guardar su tarjeta"}, acepta que Empire Cleaning cobre a esta tarjeta el resto cuando cada limpieza esté terminada, el monto del depósito por una cancelación tardía o si no pudimos entrar, y cualquier factura semanal que se cobre a ella.`,
    couldntRetry: "No pudimos volver a intentarlo. Inténtelo más tarde.",
    notTaken: (
      amount: string,
      card: string | null,
      why: string | null = null,
    ) =>
      `No pudimos cobrar ${amount}${card ? ` de su ${card}` : ""}${because(why)}.`,
    NOTHING_TO_DO: "No tiene que hacer nada.",
    cleanNotPaid: (day: string) =>
      `No pudimos cobrar el pago de su limpieza del ${day}`,
    UPDATE_AND_RETRY: UPDATE_AND_RETRY_ES,
    SAVE_AND_RETRY: SAVE_AND_RETRY_ES,
    UPDATE_CARD: "Actualizar tarjeta",
    APPROVE_PAYMENT: "Aprobar el pago",
    approveFirst: (amount: string, card: string) =>
      `Su banco quiere que apruebe ${amount} antes de cobrarlo de su ${card}. Aún no se ha cobrado nada de este pago.`,
    PRESS_TO_APPROVE:
      "Pulse el botón de abajo, y su banco le pedirá que lo apruebe.",
    clientFix: {
      declined: `Por favor, ${UPDATE_AND_RETRY_ES}.`,
      approve:
        "Su banco quiere que lo apruebe primero. Por favor, apruébelo en la página correspondiente.",
      refused:
        "Por favor, vuelva a intentarlo en la página correspondiente, o use otra tarjeta.",
      no_card: `Por favor, ${SAVE_AND_RETRY_ES}.`,
      waiting:
        "Lo volveremos a intentar nosotros, así que usted no tiene que hacer nada.",
      late: "Por favor, páguela en la página de la factura.",
    },
    BOOKED_GO_AHEAD: BOOKED_GO_AHEAD_ES,
    PLAN_PAUSED: `${PAUSED_TILL_PAID_ES} ${BOOKED_GO_AHEAD_ES}`,
    noMoreCleans: (asks: boolean) =>
      `Hasta que ${asks ? "se pague" : "el pago pase"}, no reservaremos más limpiezas de su plan.`,
    PLAN_BACK_ON:
      "Su plan de limpieza está activo de nuevo, y reservaremos sus limpiezas como siempre.",
    feeName: {
      cancelled: "Cargo por cancelación tardía",
      no_access: "Cargo por no poder entrar",
    },
    LATE_MOVE_FEE: "Cargo por reprogramación tardía",
    adjustmentItem: (a: Changed) =>
      a.kind === "extra_time" ? moreHoursEs(a) : a.addOnName!,
    adjustmentLabel: (a: Changed) =>
      a.kind === "extra_time"
        ? moreHoursEs(a)
        : `${a.addOnName}, ${a.kind === "add_on_done" ? "se hizo ese día" : "no se hizo"}`,
  },
});

// whether a payment that didn't go through asks anything of the Client:
// not one we try again ourselves (ADR-0022), which waits on us. On the
// server and every screen that offers a way to put it right
export const asksTheClient = (kind: UnpaidKind) => kind !== "waiting";

// whether a payment is theirs to settle with their bank on its page (#534
// Q7): to approve, or to try again once they turned it down there. Its
// page's next step, not a card to update, and nothing for the Office to
// try again
export const onItsPage = (kind: UnpaidKind) =>
  kind === "approve" || kind === "refused";

// a payment the Client's bank wants them to approve, as the Office names it
// on a Job's and a Bill's badge and Money (#534 Q7): theirs to do, on its
// page, and no failure
export const CLIENT_TO_APPROVE = "Client to approve";

// what happens next once the Client turned a payment down at their bank,
// as the Office reads it, naming where they try again: "its page" in a
// list, the page by name on that page (#534's UX review U19)
export const officeRefused = (where: string) =>
  `None of it was taken. They can try again on ${where}, or use another card.`;

// what happens next, once a payment didn't go through, as the Office reads
// it, in English (ADR-0025)
export const officeFix: Record<UnpaidKind, string> = {
  declined:
    "We've emailed the client to update their card. Once they do, we try the payment again.",
  approve: "We've emailed the client to approve it on its page.",
  refused: officeRefused("its page"),
  no_card:
    "We've emailed the client to add a card. Once they do, we try the payment again.",
  waiting: "We'll try again by ourselves.",
  late: "We remind the client each week until it's paid.",
};
