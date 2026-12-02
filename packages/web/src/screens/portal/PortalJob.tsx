import { type ReactNode } from "react";
import { useLoaderData } from "@tanstack/react-router";
import {
  CalendarCheck,
  CalendarClock,
  CalendarSync,
  CirclePlus,
  ClipboardCheck,
  Clock,
  CreditCard,
  KeyRound,
  Phone,
  PiggyBank,
  Receipt as ReceiptIcon,
  CalendarX,
  ClipboardPenLine,
} from "lucide-react";
import type {
  AdjustmentView,
  CancellationTerms,
  ClientJobDetail,
  JobPayment,
} from "@empire-cleaning/models";
import {
  Actions,
  Button,
  DateTile,
  Dialog,
  DialogTrigger,
  Link,
  Notice,
  Fact,
  Figure,
  Figures,
  RecordPage,
  DetailsCard,
  Facts,
  type Alert,
  type DialogState,
  type PageAction,
  Card,
  Section,
} from "@empire-cleaning/ui";
import { postJson } from "../../api.ts";
import { useAction } from "../action.ts";
import { linkTo } from "../../links.ts";
import { requestQuoteHref } from "./whats-next.ts";
import { PickAvailableTime } from "../AvailabilityPicker.tsx";
import {
  ChooseNewTime,
  costForClient,
  freeUntilOf,
} from "../RescheduleParts.tsx";
import { addressOf, wasSkipped } from "../format.ts";
import { type Said, useSaid } from "../words.ts";
import {
  asksTheClient,
  business,
  catalog,
  howLong,
  oneStop,
  stopAfter,
  onItsPage,
  shareLeft,
} from "@empire-cleaning/models";
import { cleanBadge } from "./clean-badge.tsx";
import { BillStatusBadge } from "../BillParts.tsx";
import {
  approveAlert,
  otherCard,
  jobApproval,
  useApprovePayment,
} from "./approve-payment.tsx";

// in the Client's language (ADR-0025)
const words = catalog({
  en: {
    details: "Clean details",
    partOfPlan: "Part of your cleaning plan",
    oneOff: "One-off clean",
    price: "Price",
    withDiscount: (percent: number) =>
      `Price with your ${percent}% plan discount, tax included`,
    taxIncluded: "Price, tax included",
    heldThere: "Its deposit is held there",
    offPrice: "Deposit paid, comes off the price",
    // until when moving it, and cancelling or skipping it, costs nothing
    freeToMoveOr: (skip: boolean) =>
      skip ? "Free to move or skip" : "Free to move or cancel",
    freeToMove: "Free to move",
    freeToCancel: (skip: boolean) => (skip ? "Free to skip" : "Free to cancel"),
    until: (when: string) => `Until ${when}`,
    notSkipped: "Your clean wasn't skipped. Please try again.",
    notCancelled: "Your clean wasn't cancelled. Please try again.",
    feeOnPlan: (where: string) => `The fee ${where}.`,
    chargedToCard: "is charged to your card",
    refundDeposit: (amount: string) => `We'll refund your ${amount} deposit.`,
    skipped: "Your clean is skipped",
    cancelled: "Your clean is cancelled",
    skipThis: "Skip this clean",
    cancelClean: "Cancel clean",
    skipQ: "Skip this clean?",
    cancelQ: "Cancel your clean?",
    serviceAt: (service: string, address: string, when: string) =>
      `${service} at ${address}, ${when}.`,
    keep: "Keep my clean",
    onlyThis: "Only this clean is skipped. Your cleaning plan carries on.",
    notWithdrawn: "Your request wasn't withdrawn. Please try again.",
    withdrawn: "Request withdrawn",
    withdraw: "Withdraw request",
    askedTo: "You've asked to move it to",
    held: (when: string) =>
      ` That time is held for you while we confirm it. Until then, your clean stays booked for ${when}.`,
    sent: "Request sent",
    couldntMove: (when: string) => `We couldn't move it to ${when}.`,
    // `to`: models' refundTo
    refunding: (amount: string, to: string) =>
      `We're refunding ${amount} ${to}.`,
    // an open Stuck Refund: the card's bank turned it down, so the Client
    // calls us, the page's next step (#534 part 2b; UX review U1, U2)
    stuck: (amount: string) =>
      `Your refund of ${amount} couldn't go through. Please give us a call so we can sort it out.`,
    sorry: "We're sorry, we had to cancel this clean.",
    notCharged: "You haven't been charged anything for it.",
    // shown after that day too, so its day ("came on", as "came at" takes
    // a time; Home's cameToday says the time alone, that day)
    teamCame: (when: string, reason: string) =>
      `The crew came on ${when}, but couldn't get in: "${reason}".`,
    answerNotSaved: "Your answer wasn't saved. Please try again.",
    approved: "Approved",
    declined: "Declined",
    review: "Review",
    didMore: "The crew did more than was quoted:",
    // the dialog, titled by what it's for: their reason
    crewSaid: "The crew said:",
    comesTo: "It comes to",
    onlyIfApprove: (day: string) =>
      `, tax included, and you only pay it if you approve it. If we don't hear from you by ${day}, you won't pay it.`,
    approve: (amount: string) => `Approve ${amount}`,
    // what each kind of charge is called; a deposit is the screens' `deposit`
    // the rest, as the quote they accepted called it: "Paid" is the sum's
    charge: { balance: "The rest", fee: "Fee" },
    receipt: "Your receipt",
    doneAt: (when: string) => `Done ${when}.`,
    quoted: "Quoted price",
    depositKept: " (your deposit, kept)",
    // what a charge, or a weekly Bill's Charge, gave back for it
    refunded: (amount: string) => `${amount} refunded`,
    // what a weekly Bill's Charge gave back for this clean alone, apart from
    // what the Bill's own refunds gave back (its badge; #534's U11)
    refundedForClean: (amount: string) => `${amount} refunded for this clean`,
    paid: "Paid",
    notChargedFor: "Not charged:",
    youDeclined: "you declined it",
    notInTime: "not answered in time",
    chargedTo: (card: string) => `Charged to your ${card}.`,
    restOnBill: (amount: string) =>
      `The rest, ${amount}, goes on your weekly bill.`,
    cleanPaid: "Thank you, your clean is paid",
  },
  es: {
    details: "Detalles de la limpieza",
    partOfPlan: "Parte de su plan de limpieza",
    oneOff: "Una sola limpieza",
    price: "Precio",
    withDiscount: (percent: number) =>
      `Precio con su ${percent}% de descuento del plan, impuestos incluidos`,
    taxIncluded: "Precio, impuestos incluidos",
    heldThere: "Su depósito está retenido allí",
    offPrice: "Depósito pagado, se descuenta del precio",
    freeToMoveOr: (skip: boolean) =>
      skip
        ? "Reprogramar o saltar sin cargo"
        : "Reprogramar o cancelar sin cargo",
    freeToMove: "Reprogramar sin cargo",
    freeToCancel: (skip: boolean) =>
      skip ? "Saltar sin cargo" : "Cancelar sin cargo",
    until: (when: string) => `Hasta el ${when}`,
    notSkipped: "No se saltó su limpieza. Vuelva a intentarlo.",
    notCancelled: "No se canceló su limpieza. Vuelva a intentarlo.",
    feeOnPlan: (where: string) => `El cargo ${where}.`,
    chargedToCard: "se cobra a su tarjeta",
    refundDeposit: (amount: string) =>
      `Le devolveremos su depósito de ${amount}.`,
    skipped: "Se saltó su limpieza",
    cancelled: "Se canceló su limpieza",
    skipThis: "Saltar esta limpieza",
    cancelClean: "Cancelar limpieza",
    skipQ: "¿Saltar esta limpieza?",
    cancelQ: "¿Cancelar su limpieza?",
    serviceAt: (service: string, address: string, when: string) =>
      oneStop(`${service} en ${address}, ${when}.`),
    keep: "Mantener mi limpieza",
    onlyThis: "Solo se salta esta limpieza. Su plan de limpieza continúa.",
    notWithdrawn: "No se retiró su solicitud. Vuelva a intentarlo.",
    withdrawn: "Solicitud retirada",
    withdraw: "Retirar solicitud",
    askedTo: "Pidió reprogramarla para el",
    held: (when: string) =>
      oneStop(
        ` Le guardamos esa hora mientras la confirmamos. Hasta entonces, su limpieza sigue reservada para el ${when}.`,
      ),
    sent: "Solicitud enviada",
    couldntMove: (when: string) =>
      oneStop(`No pudimos reprogramarla para el ${when}.`),
    refunding: (amount: string, to: string) =>
      `Le estamos devolviendo ${amount} ${to}.`,
    stuck: (amount: string) =>
      `Su reembolso de ${amount} no se pudo completar. Por favor, llámenos para resolverlo.`,
    sorry: "Lo sentimos, tuvimos que cancelar esta limpieza.",
    notCharged: "No se le cobró nada por ella.",
    teamCame: (when: string, reason: string) =>
      `El equipo llegó el ${when}, pero no pudo entrar: "${reason}".`,
    answerNotSaved: "No se guardó su respuesta. Vuelva a intentarlo.",
    approved: "Aprobado",
    declined: "Rechazado",
    review: "Revisar",
    didMore: "El equipo hizo más de lo cotizado:",
    crewSaid: "El equipo dijo:",
    comesTo: "Son",
    onlyIfApprove: (day: string) =>
      `, impuestos incluidos, y solo lo paga si lo aprueba. Si no sabemos de usted antes del ${day}, no lo pagará.`,
    approve: (amount: string) => `Aprobar ${amount}`,
    charge: { balance: "El resto", fee: "Cargo" },
    receipt: "Su recibo",
    doneAt: (when: string) => oneStop(`Terminada el ${when}.`),
    quoted: "Precio cotizado",
    depositKept: " (su depósito, retenido)",
    refunded: (amount: string) => `${amount} devueltos`,
    refundedForClean: (amount: string) =>
      `${amount} devueltos por esta limpieza`,
    paid: "Pagado",
    notChargedFor: "No cobrado:",
    youDeclined: "lo rechazó",
    notInTime: "no se respondió a tiempo",
    chargedTo: (card: string) => `Cobrado a su ${card}.`,
    restOnBill: (amount: string) =>
      `El resto, ${amount}, va en su factura semanal.`,
    cleanPaid: "Gracias, su limpieza está pagada",
  },
});

// one of the Client's Jobs, a Record (docs/ux.md), from the links in
// their emails: while it's to come, moving or cancelling it; once
// Completed, its receipt; any price change (an Adjustment) proposed to them
// to approve or decline; if it couldn't be charged, the way to pay; and if
// it was Cancelled (Skipped, on a plan) or No Access, what it cost
export function PortalJob() {
  const t = useSaid(words);
  const job = useLoaderData({ from: "/portal/jobs/$jobId" });
  const now = useNow(job);

  return (
    <RecordPage
      trail={[
        { label: t.p.cleans, href: linkTo({ to: "/portal/cleans" }) },
        { label: t.formatDateTime(job.startsAt) },
      ]}
      title={job.serviceName}
      // what waits on them first, in the Cleans list's words
      status={cleanBadge(
        t,
        {
          status: job.status,
          unpaid: job.payment.unpaid?.kind ?? null,
          priceChange: now.proposed.length > 0,
          skipped: wasSkipped(job),
          moveAsked: now.booked && job.rescheduleRequest?.status === "pending",
        },
        true,
      )}
      next={now.next}
      actions={now.actions}
      alerts={now.alerts}
      details={<JobDetails job={job} booked={now.booked} />}
    >
      {job.cancellation ? (
        <Cancelled job={job} />
      ) : (
        job.completion && <Receipt job={job} />
      )}
    </RecordPage>
  );
}

// What the page asks of them now (docs/ux.md, Page structure): its next
// step is the first of these that asks something, the primary: a payment
// their bank wants them to approve, or to put right (unless we try again
// ourselves); a price change to answer,
// the one that lapses first; how we get in, after the crew couldn't; while
// it's booked, a new time. The rest wait behind its arrow, and each alert
// says only why, a price change that isn't the next step keeping its own
// Review. With nothing next (a move asked waits on us; a cancelled clean
// is there to be read), what's left is the page's other actions. With them, the two
// states the page's badge and details read: whether it's still to come,
// and the price changes waiting on them.
function useNow(job: ClientJobDetail): {
  booked: boolean;
  proposed: AdjustmentView[];
  next?: PageAction;
  actions: PageAction[];
  alerts: Alert[];
} {
  const t = useSaid(words);
  const { completion, payment } = job;
  const booked = !completion && !job.cancellation && !job.noAccess;
  const onPlan = job.servicePlanId !== null;
  const moving = useMoving(job);
  const proposed = (completion?.adjustments ?? [])
    .filter((a) => a.status === "proposed")
    .sort((a, b) => a.lapsesAt!.localeCompare(b.lapsesAt!));
  const [first] = proposed;

  // their bank wants them to approve it: here, with them there (#534 Q7);
  // once they turned it down, theirs to try again here
  const refused = payment.unpaid?.kind === "refused";
  const approving = !!payment.unpaid && onItsPage(payment.unpaid.kind);
  const approval = useApprovePayment({
    needed: approving,
    refused,
    ...jobApproval(job.id),
    // taken, or still going through (#508's review F26)
    paid: (now) => (now.payment.unpaid ? t.p.pending : t.w.cleanPaid),
  });
  const approve = approving && approval;
  const updateCard: PageAction | false = !!payment.unpaid &&
    asksTheClient(payment.unpaid.kind) &&
    !approving && {
      label: t.UPDATE_CARD,
      icon: CreditCard,
      href: linkTo({ to: "/portal/payment-method" }),
    };
  // a refund their bank turned down: calling us is theirs to do, as the
  // email that told them says (#534 part 2b, UX review U2)
  const stuck = payment.refundStuck && payment.owedCents < 0;
  const callUs: PageAction | false = stuck && {
    label: t.callUs(business.phone.display),
    icon: Phone,
    externalHref: business.phone.href,
  };
  const review: PageAction | false = !!first && {
    label: t.p.reviewThe(1),
    icon: ClipboardCheck,
    dialog: (state) => <ReviewDialog job={job} adjustment={first} {...state} />,
  };
  const getIn: PageAction | false = !!job.noAccess && {
    label: t.p.checkGetIn,
    icon: KeyRound,
    href: linkTo({
      to: "/portal/properties/$propertyId",
      params: { propertyId: job.property.id },
    }),
  };
  // the server sends no terms while a move is asked, or once it can't be
  const move: PageAction | false = booked &&
    !!job.rescheduleTerms && {
      label: t.pickNewTime,
      icon: CalendarClock,
      dialog: (state) => (
        <ChooseNewTime
          job={job}
          terms={job.rescheduleTerms!}
          base={`/api/jobs/mine/${job.id}`}
          describeCost={(cost, feeCents) =>
            costForClient(t.lang, cost, feeCents, job)
          }
          done={t.w.sent}
          Picker={PickAvailableTime}
          inline
          {...state}
        />
      ),
    };
  const cancel: PageAction | false = booked &&
    !!job.cancelTerms && {
      label: onPlan ? t.w.skipThis : t.w.cancelClean,
      icon: CalendarX,
      danger: true,
      dialog: (state) => (
        <Cancel job={job} terms={job.cancelTerms!} {...state} />
      ),
    };
  // after a clean that didn't happen: a plan carries on; otherwise, book
  // again
  const after: PageAction | false =
    !booked &&
    !completion &&
    (onPlan
      ? {
          label: t.p.seeYourCleaningPlan,
          icon: CalendarSync,
          href: linkTo({
            to: "/portal/plans/$planId",
            params: { planId: job.servicePlanId! },
          }),
        }
      : {
          label: t.REQUEST_A_QUOTE,
          icon: ClipboardPenLine,
          href: requestQuoteHref,
        });

  const steps: (PageAction | false)[] = [
    approve,
    updateCard,
    callUs,
    review,
    getIn,
    move,
  ];
  const next = steps.find((a) => a !== false);
  // a price change that isn't the next step keeps its Review in its alert
  const actions = [...steps, approving && otherCard(t), after, cancel].filter(
    (a): a is PageAction => a !== false && a !== next && a !== review,
  );
  return {
    booked,
    proposed,
    next,
    actions,
    // what's needed of them first, before what the clean is
    alerts: [
      approving
        ? approveAlert(t, {
            refused,
            card: payment.paymentMethod ?? t.p.card,
          })
        : payment.unpaid && unpaid(t, payment),
      // calling is the next step, so the alert says only why (U1)
      stuck && {
        key: "refund stuck",
        tone: "warning",
        children: t.w.stuck(t.formatMoney(-payment.owedCents)),
      },
      job.noAccess && noAccess(t, job),
      ...proposed.map((a): Alert => ({
        key: a.id,
        tone: "warning",
        // the first is the page's next step, unless something leads it
        action: (a !== first || next !== review) && (
          <Review job={job} adjustment={a} />
        ),
        children: (
          <p>
            {t.w.didMore} {t.adjustmentLabel(a)}, {t.formatMoney(a.totalCents)}.{" "}
            {t.p.answerBy(t.formatDate(a.lapsesAt!))}
          </p>
        ),
      })),
      booked && moving,
    ].filter((a): a is Alert => !!a),
  };
}

// until when it's free to move, and to cancel or skip (freeUntilOf): one
// Fact when the two end together; two when a plan clean booked later than
// that is free to skip until it starts
function FreeUntil({ job }: { job: ClientJobDetail }) {
  const t = useSaid(words);
  const skip = !!job.servicePlanId;
  const { move, cancel } = freeUntilOf(job.rescheduleTerms, job.cancelTerms);
  const until = (when: string) => t.w.until(t.formatDateTime(when));
  if (move && move === cancel)
    return (
      <Fact
        icon={CalendarCheck}
        label={t.w.freeToMoveOr(skip)}
        value={until(move)}
      />
    );
  return (
    <>
      {move && (
        <Fact icon={CalendarCheck} label={t.w.freeToMove} value={until(move)} />
      )}
      {cancel && (
        <Fact
          icon={CalendarCheck}
          label={t.w.freeToCancel(skip)}
          value={until(cancel)}
        />
      )}
    </>
  );
}

// The clean as its Client reads it, as their plan's page does: when, large,
// its date a tile as on Home and Cleans, then its facts; a row only with
// something in it, and only while it's true: what it costs, how long and
// its deposit describe a booking, so they go once it's done (the receipt
// says the money) or didn't happen; what it included stays once done, and
// its plan too, as a clean that didn't happen has the plan in its actions
// (UX pass, #96)
function JobDetails({
  job,
  booked,
}: {
  job: ClientJobDetail;
  booked: boolean;
}) {
  const t = useSaid(words);
  const { payment } = job;
  const deposit = payment.charges.find((c) => c.kind === "deposit");
  const happens = booked || !!job.completion;
  const facts = [
    booked && (
      <Fact
        key="price"
        icon={ReceiptIcon}
        label={t.w.price}
        value={t.formatMoney(payment.totalCents)}
        line={
          job.planDiscountPercent
            ? t.w.withDiscount(job.planDiscountPercent)
            : t.w.taxIncluded
        }
      />
    ),
    booked && (
      <Fact
        key="long"
        icon={Clock}
        label={t.howLong}
        value={howLong(t, job.hoursOnSite)}
      />
    ),
    happens && job.addOns.length > 0 && (
      <Fact
        key="extras"
        icon={CirclePlus}
        label={t.extras}
        value={job.addOns.join(", ")}
      />
    ),
    happens && job.servicePlanId && (
      <Fact
        key="plan"
        icon={CalendarSync}
        label={t.p.cleaningPlan}
        value={
          <Link
            href={linkTo({
              to: "/portal/plans/$planId",
              params: { planId: job.servicePlanId },
            })}
          >
            {t.p.seeYourPlan}
          </Link>
        }
        line={t.w.heldThere}
      />
    ),
    booked && !job.servicePlanId && deposit && (
      <Fact
        key="deposit"
        icon={PiggyBank}
        label={t.deposit}
        value={t.formatMoney(deposit.amountCents)}
        line={t.w.offPrice}
      />
    ),
    booked && <FreeUntil key="free" job={job} />,
  ].filter(Boolean);
  return (
    <DetailsCard
      label={t.w.details}
      tile={<DateTile date={job.startsAt} />}
      kicker={job.servicePlanId ? t.w.partOfPlan : t.w.oneOff}
      title={t.formatDateTime(job.startsAt)}
      line={addressOf(job.property)}
    >
      {facts.length > 0 && <Facts>{facts}</Facts>}
    </DetailsCard>
  );
}

// What happened to it, a part of the page: its title, what it says
function PartCard({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <Section title={title} description={description}>
      <Card>{children}</Card>
    </Section>
  );
}

// The Client cancels a clean still to come, seeing first what it costs: free
// until 24 hours before, then a Late Cancellation that keeps the Deposit. A
// plan Job is skipped instead, and the plan carries on; its late fee is the
// Deposit percentage of its own price (ADR-0013), charged or on its week's
// Bill (ADR-0016), as the
// plan's own Deposit stays held.
function Cancel({
  job,
  terms,
  ...state
}: {
  job: ClientJobDetail;
  terms: CancellationTerms;
} & DialogState) {
  const t = useSaid(words);
  const onPlan = job.servicePlanId !== null;
  // what it costs may have changed since the page loaded
  const action = useAction(onPlan ? t.w.notSkipped : t.w.notCancelled, {
    reloadOnFailure: true,
  });
  const cost = [
    t.cancelCostForClient({
      onPlan,
      late: terms.late,
      feeCents: terms.feeCents,
      fee: t.formatMoney(terms.feeCents),
    }),
    onPlan &&
      terms.feeCents > 0 &&
      t.w.feeOnPlan(job.weeklyBill ? t.ON_WEEKS_BILL : t.w.chargedToCard),
    !onPlan &&
      terms.refundCents > 0 &&
      t.w.refundDeposit(t.formatMoney(terms.refundCents)),
  ]
    .filter(Boolean)
    .join(" ");

  const cancel = async (close: () => void) => {
    const ok = await action.run(
      () =>
        postJson(`/api/jobs/mine/${job.id}/cancel`, {
          feeCents: terms.feeCents,
        }),
      onPlan ? t.w.skipped : t.w.cancelled,
    );
    if (ok) close();
  };

  return (
    <Dialog
      title={onPlan ? t.w.skipQ : t.w.cancelQ}
      role="alertdialog"
      {...state}
    >
      {({ close }) => (
        <>
          <p>
            {t.w.serviceAt(
              job.serviceName,
              addressOf(job.property),
              t.formatDateTime(job.startsAt),
            )}
          </p>
          <p>
            <strong>{cost}</strong>
          </p>
          {onPlan && <p>{t.w.onlyThis}</p>}
          {action.problem && <Notice tone="danger">{action.problem}</Notice>}
          <Actions>
            <Button variant="quiet" onPress={close}>
              {t.w.keep}
            </Button>
            <Button
              variant="danger"
              isPending={action.isPending}
              onPress={() => void cancel(close)}
            >
              {onPlan ? t.w.skipThis : t.w.cancelClean}
            </Button>
          </Actions>
        </>
      )}
    </Dialog>
  );
}

// A move the Client asked for (ADR-0010), as an alert: while it's pending,
// what's held and the way to withdraw it; turned down, why. Asking is the
// page's "Pick a new time"
function useMoving(job: ClientJobDetail): Alert | null {
  const t = useSaid(words);
  const action = useAction(t.w.notWithdrawn, { toast: true });
  const request = job.rescheduleRequest;
  if (request?.status === "pending") {
    const asked = t.formatDateTime(request.startsAt);
    return {
      key: "moving",
      action: (
        <Button
          variant="text"
          isPending={action.isPending}
          onPress={() =>
            void action.run(
              () =>
                postJson(
                  `/api/jobs/mine/${job.id}/reschedule-request/withdraw`,
                ),
              t.w.withdrawn,
            )
          }
        >
          {t.w.withdraw}
        </Button>
      ),
      children: (
        <>
          <p>
            {t.w.askedTo} <strong>{asked}</strong>
            {stopAfter(asked)}
            {t.w.held(t.formatDateTime(job.startsAt))}
          </p>
          <p>{costForClient(t.lang, request.cost, request.feeCents, job)}</p>
        </>
      ),
    };
  }
  if (request?.status === "turned_down") {
    return {
      key: "moving",
      children: `${t.w.couldntMove(t.formatDateTime(request.startsAt))}${request.reason ? ` ${request.reason}` : ""}`,
    };
  }
  return null;
}

// what's been refunded so far, its own Charges' and its share of its
// Bills', and what's still on its way; one that couldn't go through is the
// page's alert instead
function Refund({ payment }: { payment: JobPayment }) {
  const t = useSaid(words);
  const refunded =
    payment.charges.reduce((sum, c) => sum + c.refundedCents, 0) +
    payment.bills.reduce((sum, b) => sum + b.refundedCents, 0);
  const owed = t.formatMoney(-payment.owedCents);
  return (
    <>
      {refunded > 0 && (
        <p>{t.refundedTo(t.formatMoney(refunded), payment.refundTo)}</p>
      )}
      {payment.owedCents < 0 && !payment.refundStuck && (
        <p>{t.w.refunding(owed, t.refundTo(payment.refundTo))}</p>
      )}
    </>
  );
}

function Cancelled({ job }: { job: ClientJobDetail }) {
  const t = useSaid(words);
  const cancellation = job.cancellation!;
  const skipped = wasSkipped(job);
  return (
    <PartCard
      title={t.cancelledLabel(skipped)}
      // the title says Cancelled, as the badge does: this says only when (U4)
      description={t.formatDateTime(cancellation.cancelledAt)}
    >
      {cancellation.by === "empire" ? (
        <p>
          {t.w.sorry}
          {cancellation.reason && ` ${cancellation.reason}`} {t.w.notCharged}
        </p>
      ) : cancellation.withPlan ? (
        <p>
          {t.cancelledWithPlanForClient(cancellation.withPlan, {
            feeCents: cancellation.feeCents,
            fee: t.formatMoney(cancellation.feeCents),
          })}
        </p>
      ) : (
        <p>
          {t.cancelCostForClient({
            onPlan: skipped,
            late: cancellation.late,
            feeCents: cancellation.feeCents,
            fee: t.formatMoney(cancellation.feeCents),
          })}
        </p>
      )}
      {skipped && <p>{t.PLAN_CARRIES_ON}</p>}
      <Refund payment={cancellation.payment} />
    </PartCard>
  );
}

// The crew came and couldn't get in: when, the reason they gave, and what
// it cost; checking how we get in is the page's next step, so the alert
// says only why. Red, as its badge. (#493 PR 14's UX review, U15)
const noAccess = (
  t: Said & { w: (typeof words)["en"] },
  job: ClientJobDetail,
): Alert => {
  const { recordedAt, reason, feeCents, payment } = job.noAccess!;
  return {
    key: "no access",
    tone: "danger",
    children: (
      <>
        <p>
          {t.w.teamCame(
            t.dayAt(t.dayOf(recordedAt), t.formatTime(recordedAt)),
            reason,
          )}
        </p>
        {feeCents > 0 && (
          <p>
            {t.noAccessFee({
              onPlan: job.servicePlanId !== null,
              fee: t.formatMoney(feeCents),
            })}
          </p>
        )}
        <Refund payment={payment} />
        {job.servicePlanId && <p>{t.PLAN_CARRIES_ON}</p>}
      </>
    ),
  };
};

// A charge that failed: what it was, and how it's put right, which the
// page's Update your card does (saving a card tries it again). Red, as
// it's already late; one we try again ourselves asks nothing and waits on
// us, so it's info, and says only that there's nothing to do, as a
// Bill's does: the badge says it's pending, the receipt how much.
// It needs no "Payment needed". (UX pass, #96)
const unpaid = (
  t: Said & { w: (typeof words)["en"] },
  payment: JobPayment,
): Alert => {
  const { kind, why } = payment.unpaid!;
  return {
    key: "unpaid",
    tone: asksTheClient(kind) ? "danger" : "info",
    children: asksTheClient(kind) ? (
      <p>
        <strong>{t.p.paymentNeeded}</strong>{" "}
        {t.notTaken(
          t.formatMoney(payment.owedCents),
          kind === "no_card" ? null : (payment.paymentMethod ?? t.p.card),
          why,
        )}{" "}
        {t.clientFix[kind]}
      </p>
    ) : (
      <p>{t.NOTHING_TO_DO}</p>
    ),
  };
};

// A price change (an Adjustment) the Office has proposed, which they only
// pay if they approve, answered in a dialog titled by what it's for: from
// the page's Review the price change, or the alert of one that isn't next.
// (UX pass, #96)
function Review({
  job,
  adjustment,
}: {
  job: ClientJobDetail;
  adjustment: AdjustmentView;
}) {
  const t = useSaid(words);
  return (
    <DialogTrigger>
      <Button variant="text">{t.w.review}</Button>
      <ReviewDialog job={job} adjustment={adjustment} />
    </DialogTrigger>
  );
}

function ReviewDialog({
  job,
  adjustment,
  ...state
}: {
  job: ClientJobDetail;
  adjustment: AdjustmentView;
} & Partial<DialogState>) {
  const t = useSaid(words);
  const action = useAction(t.w.answerNotSaved);
  const path = `/api/jobs/mine/${job.id}/adjustments/${adjustment.id}`;
  const answer = async (to: "approve" | "decline", close: () => void) => {
    const ok = await action.run(
      () => postJson(`${path}/${to}`),
      to === "approve" ? t.w.approved : t.w.declined,
      to,
    );
    if (ok) close();
  };

  return (
    <Dialog title={t.p.priceChange(t.adjustmentLabel(adjustment))} {...state}>
      {({ close }) => (
        <>
          <p>
            {t.w.crewSaid} "{adjustment.reason}".
            {adjustment.officeReason && ` ${adjustment.officeReason}.`}
          </p>
          <p>
            {t.w.comesTo}{" "}
            <strong>{t.formatMoney(adjustment.totalCents)}</strong>
            {t.w.onlyIfApprove(t.formatDate(adjustment.lapsesAt!))}
          </p>
          {action.problem && <Notice tone="danger">{action.problem}</Notice>}
          <Actions>
            <Button
              variant="quiet"
              isPending={action.pending === "decline"}
              onPress={() => void answer("decline", close)}
            >
              {t.p.decline}
            </Button>
            <Button
              isPending={action.pending === "approve"}
              onPress={() => void answer("approve", close)}
            >
              {t.w.approve(t.formatMoney(adjustment.totalCents))}
            </Button>
          </Actions>
        </>
      )}
    </Dialog>
  );
}

function Receipt({ job }: { job: ClientJobDetail }) {
  const t = useSaid(words);
  const { payment, adjustments, completedAt } = job.completion!;
  const counted = adjustments.filter(
    (a) => a.status === "applied" || a.status === "approved",
  );
  const notCharged = adjustments.filter(
    (a) => a.status === "declined" || a.status === "lapsed",
  );
  // still to take from them; a weekly Bill's share says so itself
  const owed = !job.weeklyBill && payment.owedCents > 0;

  return (
    <PartCard
      title={t.w.receipt}
      description={`${t.w.doneAt(t.formatDateTime(completedAt))} ${t.PRICES_INCLUDE_TAX}`}
    >
      <Figures size="md">
        {/* what was quoted, only where a change makes the total differ */}
        {counted.length > 0 && (
          <Figure
            label={t.w.quoted}
            value={t.formatMoney(payment.quotedCents)}
          />
        )}
        {counted.map((a) => (
          <Figure
            key={a.id}
            label={t.adjustmentLabel(a)}
            value={t.formatMoney(a.totalCents)}
          />
        ))}
        <Figure
          label={t.total}
          value={t.formatMoney(payment.totalCents)}
          strong
        />
        {payment.rescheduleFeeCents > 0 && (
          <Figure
            label={
              <>
                {t.LATE_MOVE_FEE}
                {!job.servicePlanId && t.w.depositKept}
              </>
            }
            value={t.formatMoney(payment.rescheduleFeeCents)}
          />
        )}
        {payment.charges.map((c, i) => (
          <Figure
            key={i}
            label={
              <>
                {{ deposit: t.deposit, ...t.w.charge }[c.kind]}{" "}
                {t.dayOf(c.chargedAt)}
                {c.refundedCents > 0 &&
                  `, ${t.w.refunded(t.formatMoney(c.refundedCents))}`}
              </>
            }
            value={t.formatMoney(c.amountCents - c.refundedCents)}
          />
        ))}
        {/* each weekly Bill it went on, by its number and where it stands
            (ADR-0016); what's paid in all only when no Bill has a share */}
        {payment.bills.map((bill) => (
          <Figure
            key={bill.id}
            label={
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <Link
                  href={linkTo({
                    to: "/portal/bills/$billId",
                    params: { billId: bill.id },
                  })}
                >
                  {t.p.bill(bill.number)}
                </Link>
                <BillStatusBadge bill={bill} forClient />
                {bill.refundedCents > 0 && (
                  <span className="text-sm text-fg-muted">
                    {t.w.refundedForClean(t.formatMoney(bill.refundedCents))}
                  </span>
                )}
              </span>
            }
            value={t.formatMoney(shareLeft(bill))}
          />
        ))}
        {payment.bills.length === 0 && (
          <Figure
            label={t.w.paid}
            value={t.formatMoney(payment.paidCents)}
            strong
          />
        )}
        {/* what's still to come, in the badge's word for it: Paid and it
            make up the total (the merge's UX review U4, U11) */}
        {owed && (
          <Figure
            label={
              payment.unpaid?.kind === "approve"
                ? t.p.needsApproval
                : payment.unpaid && asksTheClient(payment.unpaid.kind)
                  ? t.unpaid
                  : t.paymentPending
            }
            value={t.formatMoney(payment.owedCents)}
            strong
          />
        )}
      </Figures>
      {notCharged.length > 0 && (
        <p className="text-sm text-fg-muted">
          {t.w.notChargedFor}{" "}
          {notCharged
            .map(
              (a) =>
                `${t.adjustmentLabel(a)} (${a.status === "declined" ? t.w.youDeclined : t.w.notInTime})`,
            )
            .join("; ")}
          .
        </p>
      )}
      {/* how what's paid was paid, once nothing is still to come: beside
          what's owed it read as the whole clean paid */}
      {payment.paymentMethod && payment.charges.length > 0 && !owed && (
        <p className="text-sm text-fg-muted">
          {t.w.chargedTo(payment.paymentMethod)}
        </p>
      )}
      {job.weeklyBill && payment.owedCents > 0 && (
        <p className="text-sm text-fg-muted">
          {t.w.restOnBill(t.formatMoney(payment.owedCents))}
        </p>
      )}
    </PartCard>
  );
}
