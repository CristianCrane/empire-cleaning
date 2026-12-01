// PROTOTYPE: throwaway. The Office gives back all or part of a paid weekly
// Bill (#534 part 2a; ADR-0038), as the path map
// (paths-refunds-batch-4b.md) draws it: option A, the Bill keeps its Paid
// badge with a row per refund under its total, and reads Refunded only once
// all of it is back. Made-up data, at /prototype/refund-bill?case=1..32 (no
// sign-in), in the app's real frames.
//   1-12   Office > Bill (O1-O14)
//   13-22  the Refund dialog (D1-D8)
//   23-28  Client portal > Bill (C1-C7, one in Spanish)
//   29-31  E1, E3, and the Office's Job when its Bill was refunded (C3)
//   32     the two emails, as text
// BillDetail's refund rows and BillStatusBadge's Refunded are props added
// on this branch only (BillParts.tsx). Lives only on prototype-refund-bill.
import { useEffect, useState, type ReactNode } from "react";
import { Files, Receipt, Undo2 } from "lucide-react";
import { type BillView, catalog, formats } from "@empire-cleaning/models";
import {
  Actions,
  Button,
  Card,
  DetailsCard,
  Dialog,
  Fact,
  Facts,
  Figure,
  Figures,
  IconTile,
  LanguageProvider,
  Link,
  List,
  ListItem,
  Notice,
  NumberField,
  RecordPage,
  Section,
  StatusBadge,
  showToast,
  type Alert,
  type DialogState,
  type PageAction,
} from "@empire-cleaning/ui";
import { prototype } from "../Prototype.tsx";
import { PrototypeFrame } from "../AreaLayout.tsx";
import {
  BillDetail,
  BillStatusBadge,
  type RefundRow,
  billLine,
  usePrintBill,
} from "../BillParts.tsx";
import { dollars } from "../format.ts";
import { linkTo } from "../../links.ts";
import { useSaid } from "../words.ts";
import { clientTrail } from "./trails.ts";

const { formatMoney } = formats.en;

const CLIENT = { id: "c1", name: "Casey Ruiz", businessName: null };
const CARD = "Visa ending 4242";

const PAID: BillView = {
  id: "b123",
  number: "EC-000123",
  client: CLIENT,
  weekStart: "2026-11-23",
  weekEnd: "2026-11-29",
  madeAt: "2026-11-30T14:00:00Z",
  payment: "automatic",
  dueOn: "2026-12-08",
  status: "paid",
  totalCents: 12000,
  taxCents: 975,
  unpaid: null,
  paying: null,
  paidAt: "2026-11-30T14:05:00Z",
  paidVia: "charge",
  lines: [
    {
      jobId: "j1",
      label: "Standard Clean, Tue, Nov 24",
      amountCents: 4000,
      taxCents: 325,
    },
    {
      jobId: "j2",
      label: "Standard Clean, Thu, Nov 26",
      amountCents: 4000,
      taxCents: 325,
    },
    {
      jobId: "j3",
      label: "Standard Clean, Sat, Nov 28",
      amountCents: 4000,
      taxCents: 325,
    },
  ],
  home: "12 Elm St, Hempstead",
  paymentNote: null,
  voidedAt: null,
  voidReason: null,
  payable: false,
  canCancelOrRecord: false,
  plans: [],
};

// a credit Bill: a clean's price lowered after its Bill was paid
const CREDIT: BillView = {
  ...PAID,
  id: "b124",
  number: "EC-000124",
  weekStart: "2026-11-30",
  weekEnd: "2026-12-06",
  madeAt: "2026-12-07T14:00:00Z",
  totalCents: -1500,
  taxCents: -122,
  paidAt: null,
  paidVia: "nothing_due",
  lines: [
    {
      jobId: "j1",
      label: "Price lowered: Standard Clean, Tue, Nov 24",
      amountCents: -1500,
      taxCents: -122,
    },
  ],
};

const DUE: BillView = {
  ...PAID,
  status: "due",
  paidAt: null,
  paidVia: null,
  unpaid: { kind: "waiting", since: "2026-11-30T14:05:00Z", why: null },
};

const made = (day: string, cents: number, card: string | null = CARD) => ({
  label: `Refunded ${day}, to ${card ?? "the card it was paid with"}`,
  cents,
});

const HOLD = {
  failed: "A refund to this card didn't go through.",
  refunding: "A refund on this bill is going through.",
  paying: "A payment on this bill is going through.",
};

const go = () => {};

// Office > Bill, as BillScreen draws a paid one, with "Refund this bill" its
// red action, last, after Print; `held`, why it's greyed
function OfficeBill({
  bill = PAID,
  refunds,
  refunded = false,
  action = true,
  held,
  alerts = [],
  line,
  dialog,
}: {
  bill?: BillView;
  refunds?: RefundRow[];
  refunded?: boolean;
  action?: boolean;
  held?: string;
  alerts?: Alert[];
  line?: ReactNode;
  dialog?: ReactNode;
}) {
  const print = usePrintBill();
  const refund: PageAction | false = action && {
    label: "Refund this bill",
    icon: Undo2,
    danger: true,
    isDisabled: !!held,
    why: held,
    dialog: (state) => <RefundDialog {...state} held={held} />,
  };
  return (
    <PrototypeFrame area="office" current={linkTo({ to: "/office/clients" })}>
      <RecordPage
        trail={[...clientTrail(bill.client), { label: `Bill ${bill.number}` }]}
        title={`Bill ${bill.number}`}
        status={<BillStatusBadge bill={bill} refunded={refunded} />}
        actions={[print, refund]}
        alerts={alerts}
        details={
          <BillDetail
            bill={bill}
            forClient={false}
            jobHref={(jobId) =>
              linkTo({ to: "/office/jobs/$jobId", params: { jobId } })
            }
            refunds={refunds}
            line={line}
          />
        }
      />
      {dialog}
    </PrototypeFrame>
  );
}

// the Refund dialog: what's left to give back (`left`), the field starting
// at it; `some`, part of it back already, so the field says how much is
// left; `card`, null for an old Charge with none recorded
function RefundDialog({
  isOpen,
  onOpenChange,
  left = 12000,
  some = false,
  card = CARD,
  amount,
  invalid = false,
  pending = false,
  held,
  notice,
}: DialogState & {
  left?: number;
  some?: boolean;
  card?: string | null;
  amount?: number;
  invalid?: boolean;
  pending?: boolean;
  held?: string;
  notice?: { tone: "info" | "danger"; text: string };
}) {
  const [value, setValue] = useState(amount ?? left / 100);
  const cents = Number.isNaN(value) ? 0 : Math.round(value * 100);
  return (
    <Dialog
      title="Refund bill EC-000123"
      isOpen={isOpen}
      onOpenChange={onOpenChange}
    >
      {({ close }) => (
        <>
          <p>
            It goes back to the {card ?? "card"} it was paid with, and we email
            Casey.
          </p>
          <NumberField
            label="Amount"
            name="cents"
            formatOptions={dollars}
            minValue={0}
            value={value}
            onChange={setValue}
            description={
              some && !invalid ? `Up to ${formatMoney(left)}` : undefined
            }
            isInvalid={invalid}
            errorMessage={`Enter an amount up to ${formatMoney(left)}.`}
          />
          {held && <Notice tone="info">{held}</Notice>}
          {notice && <Notice tone={notice.tone}>{notice.text}</Notice>}
          <Actions>
            <Button variant="quiet" onPress={close}>
              Cancel
            </Button>
            <Button
              variant="danger"
              isPending={pending}
              isDisabled={!!held || cents === 0}
            >
              {cents === 0 ? "Refund" : `Refund ${formatMoney(cents)}`}
            </Button>
          </Actions>
        </>
      )}
    </Dialog>
  );
}

// a dialog drawn open over the page
function Open(
  props: Parameters<typeof RefundDialog>[0] extends infer P
    ? Omit<P, keyof DialogState>
    : never,
) {
  const [isOpen, setOpen] = useState(true);
  return <RefundDialog {...props} isOpen={isOpen} onOpenChange={setOpen} />;
}

// the Client's words for a refund row (the screens' devolución family)
const clientWords = catalog({
  en: {
    to: (day: string, card: string) => `Refunded ${day}, to your ${card}`,
    on: (day: string) => `Refunded ${day}`,
    credit: (n: string, day: string) => `Credit from bill ${n} refunded ${day}`,
    card: CARD,
  },
  es: {
    to: (day: string, card: string) => `Devuelto el ${day}, a su ${card}`,
    on: (day: string) => `Devuelto el ${day}`,
    credit: (n: string, day: string) =>
      `Crédito de la factura ${n} devuelto el ${day}`,
    card: "Visa terminada en 4242",
  },
});

// Client portal > Bill, as PortalBill draws a paid one: Print alone
function ClientBillPage({
  bill = PAID,
  rows = () => [],
  refunded = false,
  line,
  alerts = [],
}: {
  bill?: BillView;
  rows?: (t: {
    w: (typeof clientWords)["en"];
    day: (d: string) => string;
  }) => RefundRow[];
  refunded?: boolean;
  line?: ReactNode;
  alerts?: Alert[];
}) {
  const t = useSaid(clientWords);
  const print = usePrintBill();
  return (
    <PrototypeFrame area="portal" current={linkTo({ to: "/portal/payments" })}>
      <RecordPage
        trail={[
          { label: t.p.payments, href: linkTo({ to: "/portal/payments" }) },
          { label: t.p.bill(bill.number) },
        ]}
        title={t.p.bill(bill.number)}
        status={<BillStatusBadge bill={bill} forClient refunded={refunded} />}
        actions={[print]}
        alerts={alerts}
        details={
          <BillDetail
            bill={bill}
            forClient
            jobHref={(jobId) =>
              linkTo({ to: "/portal/jobs/$jobId", params: { jobId } })
            }
            refunds={rows({ w: t.w, day: t.formatShortDay })}
            line={line}
          />
        }
      />
    </PrototypeFrame>
  );
}

function ClientBill(
  props: Parameters<typeof ClientBillPage>[0] & { lang?: "en" | "es" },
) {
  return (
    <LanguageProvider lang={props.lang ?? "en"}>
      <ClientBillPage {...props} />
    </LanguageProvider>
  );
}

// D4's toast, once the shell has cleared the last case's
function Toasted({ children }: { children: ReactNode }) {
  useEffect(() => {
    const id = setTimeout(
      () => showToast({ title: "Refund made", tone: "success" }),
      100,
    );
    return () => clearTimeout(id);
  }, []);
  return children;
}

// E1: Client portal > Your clean, its payment part: the Bill's figure with
// its badge, beside the clean's own "$X refunded"
function YourClean() {
  return (
    <LanguageProvider lang="en">
      <PrototypeFrame area="portal" current={linkTo({ to: "/portal/cleans" })}>
        <RecordPage
          trail={[
            { label: "Your cleans", href: linkTo({ to: "/portal/cleans" }) },
            { label: "Standard Clean" },
          ]}
          title="Standard Clean"
          details={
            <Card title="Payment">
              <Figures size="md">
                <Figure label="Total" value="$40.00" strong />
                <Figure
                  label={
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <Link
                        href={linkTo({
                          to: "/portal/bills/$billId",
                          params: { billId: "b123" },
                        })}
                      >
                        Bill EC-000123
                      </Link>
                      <BillStatusBadge bill={PAID} forClient refunded />
                      <span className="text-sm text-fg-muted">
                        $15.00 refunded
                      </span>
                    </span>
                  }
                  value="$25.00"
                />
              </Figures>
            </Card>
          }
        />
      </PrototypeFrame>
    </LanguageProvider>
  );
}

// E3: Office > Client, its Bills: the badge, Paid until all of it is back
function ClientBills() {
  const bills: [BillView, boolean][] = [
    [{ ...CREDIT, status: "paid" }, true],
    [PAID, true],
    [
      { ...PAID, id: "b122", number: "EC-000122", weekStart: "2026-11-16" },
      false,
    ],
    [
      { ...PAID, id: "b121", number: "EC-000121", weekStart: "2026-11-09" },
      false,
    ],
  ];
  return (
    <PrototypeFrame area="office" current={linkTo({ to: "/office/clients" })}>
      <RecordPage
        trail={[
          { label: "Clients", href: linkTo({ to: "/office/clients" }) },
          { label: "Casey Ruiz" },
        ]}
        title="Casey Ruiz"
      >
        <Section title="Bills" description="Newest first.">
          <List aria-label="Casey Ruiz's bills" onAction={go}>
            {bills.map(([bill, refunded]) => (
              <ListItem
                key={bill.id}
                id={bill.id}
                title={bill.number}
                description={billLine("en", bill)}
                end={<BillStatusBadge bill={bill} refunded={refunded} />}
              />
            ))}
          </List>
        </Section>
      </RecordPage>
    </PrototypeFrame>
  );
}

// C3 (the user's call, drawn as recommended): Office > Job, a clean on a
// Bill since refunded in full, undoing its completion: nothing more comes
// off the next Bill, as its Bill gave all of it back
function JobOnRefundedBill() {
  const [isOpen, setOpen] = useState(true);
  return (
    <PrototypeFrame area="office" current={linkTo({ to: "/office/jobs" })}>
      <RecordPage
        trail={[
          { label: "Jobs", href: linkTo({ to: "/office/jobs" }) },
          { label: "Standard Clean" },
        ]}
        title="Standard Clean"
        status={<StatusBadge tone="success">Done</StatusBadge>}
        details={
          <DetailsCard
            label="Job details"
            tile={<IconTile icon={Receipt} size="lg" />}
            kicker="Price, tax included"
            title="$40.00"
            line="Tue, Nov 24, 9:00 AM"
          >
            <Facts columns={2}>
              <Fact
                icon={Receipt}
                label="Price"
                value="$40.00"
                line="Price, tax included"
              />
              <Fact
                icon={Files}
                label="On a weekly bill"
                value="$40.00"
                line={
                  <Link
                    href={linkTo({
                      to: "/office/bills/$billId",
                      params: { billId: "b123" },
                    })}
                  >
                    On bill EC-000123
                  </Link>
                }
              />
            </Facts>
          </DetailsCard>
        }
      />
      <Dialog
        title="Mark this job not done?"
        role="alertdialog"
        isOpen={isOpen}
        onOpenChange={setOpen}
      >
        {({ close }) => (
          <>
            <p>
              For a job marked done by mistake. It goes back to booked, its
              price changes are removed, and what its bills charged comes off
              the client's next bill. We email the client, and the cleaner can
              mark it done again.
            </p>
            <Notice tone="info">
              Bill EC-000123 was refunded $120.00, so nothing more comes off.
            </Notice>
            <Actions>
              <Button variant="quiet" onPress={close}>
                Keep it
              </Button>
              <Button variant="danger">Mark not done</Button>
            </Actions>
          </>
        )}
      </Dialog>
    </PrototypeFrame>
  );
}

// an email as text: its subject, its body, its button
function Email({
  title,
  subject,
  body,
  button,
}: {
  title: string;
  subject: string;
  body: string[];
  button?: string;
}) {
  return (
    <Card title={title} headingLevel={3}>
      <div className="flex flex-col gap-3">
        <p>
          <span className="text-fg-muted">Subject:</span>{" "}
          <strong>{subject}</strong>
        </p>
        {body.map((p, i) => (
          <p key={i}>{p}</p>
        ))}
        {button && (
          <div>
            <Button>{button}</Button>
          </div>
        )}
      </div>
    </Card>
  );
}

function Emails() {
  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-6 px-4 py-8">
      <h1 className="font-display text-3xl font-bold uppercase">
        Emails to the Client
      </h1>
      <Section
        title="Refunded"
        description="On a refund made, from this page, found made later, or made in Stripe's dashboard."
      >
        <div className="flex flex-col gap-4">
          <Email
            title="Part of it"
            subject="We've refunded $20.00 of bill EC-000123"
            body={[
              "Hi Casey,",
              "We've refunded $20.00 of bill EC-000123 to your Visa ending 4242. It can take a few days to reach you.",
            ]}
            button="See your bill"
          />
          <Email
            title="All of it"
            subject="We've refunded bill EC-000123"
            body={[
              "Hi Casey,",
              "We've refunded bill EC-000123, $120.00, to your Visa ending 4242. It can take a few days to reach you.",
            ]}
            button="See your bill"
          />
          <Email
            title="No card recorded"
            subject="We've refunded $20.00 of bill EC-000123"
            body={[
              "Hi Casey,",
              "We've refunded $20.00 of bill EC-000123 to the card you paid with. It can take a few days to reach you.",
            ]}
            button="See your bill"
          />
        </div>
      </Section>
      <Section
        title="Refund didn't go through"
        description="Built in 2b, every refund kind; drawn for its words."
      >
        <div className="flex flex-col gap-4">
          <Email
            title="With a reason"
            subject="Your refund didn't go through"
            body={[
              "Hi Casey,",
              "We tried to refund $20.00 for bill EC-000123 to your Visa ending 4242, but it didn't go through: the card has expired or been cancelled. Please call us at (516) 555-0100 and we'll sort it out.",
            ]}
          />
          <Email
            title="No reason given, a Deposit"
            subject="Your refund didn't go through"
            body={[
              "Hi Casey,",
              "We tried to refund your $50.00 deposit to your Visa ending 4242, but it didn't go through. Please call us at (516) 555-0100 and we'll sort it out.",
            ]}
          />
        </div>
      </Section>
    </div>
  );
}

const O2 = [made("Dec 3", 2000)];

export default prototype({
  layouts: [{ key: "A", name: "Option A: Paid, a row per refund" }],
  cases: {
    "1": {
      name: "O1 Office > Bill: paid by card, nothing refunded",
      draw: () => <OfficeBill />,
    },
    "2": {
      name: "O2, O5 Office > Bill: part refunded",
      draw: () => <OfficeBill refunds={O2} />,
    },
    "3": {
      name: "O3 Office > Bill: several refunds",
      draw: () => (
        <OfficeBill
          refunds={[
            made("Dec 3", 2000),
            made("Dec 5", 1500),
            made("Dec 9", 1000),
          ]}
        />
      ),
    },
    "4": {
      name: "O4 Office > Bill: all of it back",
      draw: () => (
        <OfficeBill
          refunds={[made("Dec 3", 2000), made("Dec 5", 10000)]}
          refunded
          action={false}
        />
      ),
    },
    "5": {
      name: "O6b Office > Bill: paid twice, giving it back didn't go through",
      draw: () => (
        <OfficeBill
          refunds={[
            {
              label:
                "Paid again Dec 2, $120.00. Giving it back didn't go through.",
              failed: true,
            },
          ]}
        />
      ),
    },
    "6": {
      name: "O7, O7b Office > Bill: refunds that didn't go through",
      draw: () => (
        <OfficeBill
          held={HOLD.failed}
          refunds={[
            {
              label: "Refund of $20.00 on Dec 3 didn't go through",
              cents: 2000,
              failed: true,
            },
            {
              label:
                "Refund of $50.00 on Dec 4 didn't go through: Stripe wouldn't make it (the payment is disputed).",
              failed: true,
            },
          ]}
        />
      ),
    },
    "7": {
      name: "O8 Office > Bill: a refund going through",
      draw: () => (
        <OfficeBill
          held={HOLD.refunding}
          alerts={[
            {
              key: "refunding",
              tone: "info",
              children:
                "A refund on this bill is going through. This page shows it once it's done.",
            },
          ]}
        />
      ),
    },
    "8": {
      name: "O9 Office > Bill: another payment going through",
      draw: () => (
        <OfficeBill
          held={HOLD.paying}
          alerts={[
            {
              key: "paying",
              tone: "info",
              children:
                "A payment on this bill is going through, which usually takes under half an hour.",
            },
          ]}
        />
      ),
    },
    "9": {
      name: "O10 Office > Bill: another bill's credit refunded from this one's payment",
      draw: () => (
        <OfficeBill
          refunds={[
            {
              label: `Credit from bill EC-000120 refunded Dec 3, to ${CARD}`,
              cents: 1500,
            },
          ]}
        />
      ),
    },
    "10": {
      name: "O13 Office > Bill: a credit bill refunded",
      draw: () => (
        <OfficeBill
          bill={CREDIT}
          refunds={[made("Dec 3", 1500)]}
          refunded
          action={false}
          line={null}
        />
      ),
    },
    "11": {
      name: "O14 Office > Bill: no card recorded",
      draw: () => <OfficeBill refunds={[made("Dec 3", 2000, null)]} />,
    },
    "12": {
      name: "O11 Office > Bill: paid by cheque, no refund here",
      draw: () => (
        <OfficeBill
          bill={{ ...PAID, paidVia: "outside", paymentNote: "Cheque 1042" }}
          action={false}
        />
      ),
    },
    "13": {
      name: "D1 Refund dialog: opened",
      draw: () => <OfficeBill dialog={<Open />} />,
    },
    "14": {
      name: "D1 Refund dialog: opened, some already back",
      draw: () => (
        <OfficeBill refunds={O2} dialog={<Open left={10000} some />} />
      ),
    },
    "15": {
      name: "D2 Refund dialog: more than what's left",
      draw: () => (
        <OfficeBill
          refunds={O2}
          dialog={<Open left={10000} some amount={150} invalid />}
        />
      ),
    },
    "16": {
      name: "D2 Refund dialog: empty",
      draw: () => (
        <OfficeBill
          refunds={O2}
          dialog={<Open left={10000} some amount={NaN} invalid />}
        />
      ),
    },
    "17": {
      name: "D3 Refund dialog: pressed",
      draw: () => <OfficeBill dialog={<Open amount={20} pending />} />,
    },
    "18": {
      name: "D4 Refund made: the page, a toast",
      draw: () => (
        <Toasted>
          <OfficeBill refunds={O2} />
        </Toasted>
      ),
    },
    "19": {
      name: "D5 Refund dialog: Stripe wouldn't make it",
      draw: () => (
        <OfficeBill
          dialog={
            <Open
              amount={50}
              notice={{
                tone: "danger",
                text: "Stripe wouldn't make this refund (the payment is disputed), so nothing went back.",
              }}
            />
          }
        />
      ),
    },
    "20": {
      name: "D6 Refund dialog: reply lost",
      draw: () => (
        <OfficeBill
          held={HOLD.refunding}
          alerts={[
            {
              key: "refunding",
              tone: "info",
              children:
                "A refund on this bill is going through. This page shows it once it's done.",
            },
          ]}
          dialog={
            <Open
              amount={50}
              notice={{
                tone: "info",
                text: "The refund is going through. This page shows it once it's done.",
              }}
            />
          }
        />
      ),
    },
    "21": {
      name: "D7 Refund dialog: the bill's refunds changed",
      draw: () => (
        <OfficeBill
          refunds={O2}
          dialog={
            <Open
              amount={50}
              notice={{
                tone: "danger",
                text: "This bill's refunds changed since you opened this. Check them and try again.",
              }}
            />
          }
        />
      ),
    },
    "22": {
      name: "D8 Refund dialog: held since it opened",
      draw: () => (
        <OfficeBill
          held={HOLD.paying}
          alerts={[
            {
              key: "paying",
              tone: "info",
              children:
                "A payment on this bill is going through, which usually takes under half an hour.",
            },
          ]}
          dialog={<Open held={HOLD.paying} />}
        />
      ),
    },
    "23": {
      name: "C1 Client portal > Bill: part refunded",
      draw: () => (
        <ClientBill
          rows={({ w, day }) => [
            { label: w.to(day("2026-12-03"), w.card), cents: 2000 },
          ]}
        />
      ),
    },
    "24": {
      name: "C2 Client portal > Bill: all of it",
      draw: () => (
        <ClientBill
          refunded
          rows={({ w, day }) => [
            { label: w.to(day("2026-12-03"), w.card), cents: 2000 },
            { label: w.to(day("2026-12-05"), w.card), cents: 10000 },
          ]}
        />
      ),
    },
    "25": {
      name: "C1, C2 Client portal > Bill in Spanish: all of it",
      draw: () => (
        <ClientBill
          lang="es"
          refunded
          rows={({ w, day }) => [
            { label: w.to(day("2026-12-03"), w.card), cents: 2000 },
            { label: w.to(day("2026-12-05"), w.card), cents: 10000 },
          ]}
        />
      ),
    },
    "26": {
      name: "C4 Client portal > Bill: a credit bill refunded",
      draw: () => (
        <ClientBill
          bill={CREDIT}
          refunded
          line={null}
          rows={({ w, day }) => [
            { label: w.to(day("2026-12-03"), w.card), cents: 1500 },
          ]}
        />
      ),
    },
    "27": {
      name: "C5, C6 Client portal > Bill: another bill's credit, and no card recorded",
      draw: () => (
        <ClientBill
          rows={({ w, day }) => [
            { label: w.credit("EC-000120", day("2026-12-03")), cents: 1500 },
            { label: w.on(day("2026-12-05")), cents: 2000 },
          ]}
        />
      ),
    },
    "28": {
      name: "C7 Client portal > Bill: due, a payment going through",
      draw: () => (
        <ClientBill
          bill={DUE}
          alerts={[
            {
              key: "unpaid",
              tone: "info",
              children: "Nothing you need to do.",
            },
          ]}
        />
      ),
    },
    "29": {
      name: "E1 Client portal > Your clean: the Bill refunded beside the clean's own refund",
      draw: () => <YourClean />,
    },
    "30": {
      name: "E3 Office > Client: the bills list",
      draw: () => <ClientBills />,
    },
    "31": {
      name: "C3 Office > Job: undoing a clean whose Bill was refunded",
      draw: () => <JobOnRefundedBill />,
    },
    "32": {
      name: "Emails: refunded, and didn't go through",
      draw: () => <Emails />,
    },
  },
});
