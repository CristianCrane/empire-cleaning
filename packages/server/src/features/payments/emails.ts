import {
  business,
  catalog,
  dayOf,
  type BillPayment,
  type Card,
  type Language,
  formats,
  messages,
  firstNameOf,
} from "@empire-cleaning/models";
import {
  button,
  cleanDetails,
  greeting,
  paragraph,
  type Clean,
  type Email,
} from "../../services/email/blocks.ts";

const words = catalog({
  en: {
    subject: "Add a card for Empire Cleaning",
    // the rest of a clean: on its week's Bill, `billed` saying how that's
    // paid, or charged when it's done
    needCard: (billed: string | null) =>
      `To book your clean we need a card on file. ${billed ? `We take the deposit when you book, and the rest ${billed}.` : "We take the deposit when you book, and the rest when the clean is done."} You add it yourself.`,
    signInWith: (email: string) =>
      `Sign in with this email address (${email}) to add it:`,
    addCard: "Add a card",
  },
  es: {
    subject: "Agregue una tarjeta para Empire Cleaning",
    needCard: (billed: string | null) =>
      `Para reservar su limpieza necesitamos una tarjeta guardada. ${billed ? `Cobramos el depósito al reservar, y el resto ${billed}.` : "Cobramos el depósito al reservar, y el resto cuando la limpieza esté terminada."} La agrega usted.`,
    signInWith: (email: string) =>
      `Inicie sesión con este correo (${email}) para agregarla:`,
    addCard: "Agregar una tarjeta",
  },
});

// A plain link: it carries no sign-in power (ADR-0006). The rest of a
// clean is charged when it's done, or goes on its week's Bill (ADR-0016).
export const paymentMethodLinkEmail = (
  lang: Language,
  {
    name,
    email,
    weeklyBill,
  }: {
    name: string;
    email: string;
    weeklyBill: BillPayment | null;
  },
): Email => {
  const w = words[lang];
  const { billPaid, NEVER_SEE_CARD, ON_WEEKS_BILL } = messages[lang];
  return {
    lang,
    subject: w.subject,
    blocks: [
      greeting(firstNameOf(name)),
      paragraph(
        `${w.needCard(weeklyBill && `${ON_WEEKS_BILL}, ${billPaid[weeklyBill]}`)} ${NEVER_SEE_CARD}`,
      ),
      paragraph(w.signInWith(email)),
      button(w.addCard, "/portal/payment-method"),
    ],
  };
};

const cardWords = catalog({
  en: { CARD: "card" },
  es: { CARD: "tarjeta" },
});

// a Client's card as an email names it ("Visa ending 4242"), or "card"
// where none is saved to name it by
export const cardOf = (lang: Language, card: Card | null) =>
  card ? messages[lang].card(card) : cardWords[lang].CARD;

// what a refund that didn't reach the Client was for, as its email names it
export type BouncedFor =
  | { kind: "job"; clean: Clean }
  | { kind: "deposit" }
  | { kind: "bill"; number: string }
  | { kind: "credit"; number: string }
  | { kind: "paidTwice"; number: string };

const bouncedWords = catalog({
  en: {
    subject: "Your refund couldn't go through",
    forWhat: (f: BouncedFor) =>
      f.kind === "job"
        ? "for your clean"
        : f.kind === "deposit"
          ? "for your deposit"
          : f.kind === "bill"
            ? `of bill ${f.number}`
            : f.kind === "credit"
              ? `of your credit on bill ${f.number}`
              : "for your second payment",
    // a second payment is given back unasked, so its email says why first
    PAID_TWICE: (number: string) => `You paid bill ${number} twice.`,
    // refused at once: nothing moved
    tried: (amount: string, what: string, to: string) =>
      `We tried to refund ${amount} ${what} ${to}, but it couldn't go through.`,
    // made, then failed at the card's bank days later; the date leads, so
    // it can't read as the day they paid (UX review U3)
    madeThenFailed: (amount: string, what: string, to: string, on: string) =>
      `On ${on}, we refunded ${amount} ${what} ${to}, but it didn't reach you.`,
    // why, only where the Client knows it or can act on it: Stripe's
    // failure_reason (https://docs.stripe.com/api/refunds/object) or, refused
    // at once, its error code (https://docs.stripe.com/refunds#failed-refunds),
    // of the card it's about: "That card", or, when the refund was to more
    // than one, the one it failed on (UX review U3)
    why: {
      expired_or_canceled_card: (card: string) =>
        `${card} has expired or been closed.`,
      lost_or_stolen_card: (card: string) =>
        `${card} was reported lost or stolen.`,
      charge_for_pending_refund_disputed: () =>
        "The payment is in dispute with your bank.",
      charge_disputed: () => "The payment is in dispute with your bank.",
    } as Record<string, (card: string) => string>,
    THAT_CARD: "That card",
    yourCard: (card: string) => `Your ${card}`,
    TO_CARDS: "to the cards you paid with",
    // no promise of how it comes back: the app may yet give it back on
    // its own (#534 part 2b's design review U1)
    ASK: "Please give us a call so we can sort it out.",
  },
  es: {
    subject: "Su reembolso no se pudo completar",
    forWhat: (f: BouncedFor) =>
      f.kind === "job"
        ? "por su limpieza"
        : f.kind === "deposit"
          ? "por su depósito"
          : f.kind === "bill"
            ? `de la factura ${f.number}`
            : f.kind === "credit"
              ? `de su crédito en la factura ${f.number}`
              : "por su segundo pago",
    PAID_TWICE: (number: string) =>
      `Usted pagó la factura ${number} dos veces.`,
    tried: (amount: string, what: string, to: string) =>
      `Intentamos reembolsarle ${amount} ${what} ${to}, pero no se pudo completar.`,
    madeThenFailed: (amount: string, what: string, to: string, on: string) =>
      `El ${on} le reembolsamos ${amount} ${what} ${to}, pero no le llegó.`,
    why: {
      expired_or_canceled_card: (card: string) =>
        `${card} venció o fue cancelada.`,
      lost_or_stolen_card: (card: string) =>
        `${card} fue reportada como perdida o robada.`,
      charge_for_pending_refund_disputed: () =>
        "El pago está en disputa con su banco.",
      charge_disputed: () => "El pago está en disputa con su banco.",
    } as Record<string, (card: string) => string>,
    THAT_CARD: "Esa tarjeta",
    yourCard: (card: string) => `Su ${card}`,
    TO_CARDS: "a las tarjetas con las que pagó",
    ASK: "Por favor, llámenos para resolverlo.",
  },
});

// A refund of ours that didn't reach the Client: refused at once, or made
// and then failed (`madeAt`). Sent once per thing owed back, when we learn
// it (the Stuck Refund's first insert); what they can do is call us, so
// that's its one button (#534 part 2b)
export const refundBouncedEmail = (
  lang: Language,
  {
    name,
    for: what,
    cents,
    card,
    failedCard,
    reason,
    madeAt,
  }: {
    name: string;
    for: BouncedFor;
    cents: number;
    // the card it all goes back to (refundedTo), or none: from several
    card: Card | null;
    // the card it was refused or failed on
    failedCard: Card | null;
    reason: string | null;
    madeAt: Date | null;
  },
): Email => {
  const w = bouncedWords[lang];
  const { formatMoney, formatLongDay } = formats[lang];
  const amount = formatMoney(cents);
  // to more than one card, it says so, and names the one that failed
  const several = card ? null : failedCard;
  const to = several ? w.TO_CARDS : messages[lang].refundTo(card);
  const lead = madeAt
    ? w.madeThenFailed(
        amount,
        w.forWhat(what),
        to,
        formatLongDay(dayOf(madeAt)),
      )
    : w.tried(amount, w.forWhat(what), to);
  const why =
    reason &&
    w.why[reason]?.(
      several ? w.yourCard(messages[lang].card(several)) : w.THAT_CARD,
    );
  return {
    lang,
    subject: w.subject,
    blocks: [
      greeting(firstNameOf(name)),
      paragraph(
        [
          ...(what.kind === "paidTwice" ? [w.PAID_TWICE(what.number)] : []),
          lead,
          ...(why ? [why] : []),
        ].join(" "),
      ),
      // what happened, which clean, what to do, then the button, as every
      // clean email reads (U2)
      ...(what.kind === "job" ? [cleanDetails(lang, what.clean)] : []),
      paragraph(w.ASK),
      button(
        messages[lang].callUs(business.phone.display),
        business.phone.href,
      ),
    ],
  };
};
