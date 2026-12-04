import { RuleTester } from "oxlint/plugins-dev";
import rule from "./money-maths.ts";

const tsx = { filename: "screen.tsx" };
const one = [{ messageId: "ownMaths" }];

new RuleTester().run("money-maths", rule, {
  valid: [
    // a sign shown, and a comparison, aren't new figures
    { code: "formatMoney(-payment.owedCents)" },
    { code: "formatMoney(Math.abs(change.totalCents))" },
    { code: "const over = c.amountCents > c.refundedCents" },
    // a name is money only where it's declared from money, by scope:
    // another function's `left` (or `option`, `alike`) is just a name
    // (critical review C4)
    {
      code: `
        function a(bill) { const left = bill.refund?.leftCents ?? 0; return format(left) }
        function b(items) { const left = items.length; return left - 1 }
      `,
    },
    // a list holding money somewhere isn't money; its length is a count
    {
      code: `
        const alike = owing.filter((o) => o.cents > 0);
        const more = alike.length - 1;
      `,
    },
    // hours and counts, and a server figure passed on as it is
    { code: "const onSite = labourHours / crewSize" },
    { code: "const input = { priceCents: option.priceCents }" },
    {
      code: "const a = <Figure value={formatMoney(bill.leftCents)} />",
      ...tsx,
    },
  ],
  invalid: [
    // dollars made into cents, the direction a lost cent goes to the
    // server: the target is money, the operands aren't named for it
    // (critical review C3)
    {
      code: "const input = { hourlyRateCents: Math.round(hourlyRate * 100) }",
      errors: one,
    },
    {
      code: "const priced = ({ on, price }) => on ? { priceCents: Math.round(price * 100) } : null",
      errors: one,
    },
    { code: "const cents = typed * 100", errors: one },
    { code: "draft.minimumChargeCents = minimum * 100", errors: one },
    { code: "function f(cents = dollars * 100) {}", errors: one },
    {
      code: "const a = <PriceForm initialCents={price * 100} />",
      ...tsx,
      errors: one,
    },
    // a figure made from money
    {
      code: "const left = deposit.amountCents - deposit.refundedCents",
      errors: one,
    },
    {
      code: "const left = bill.refund?.leftCents ?? 0; const shown = left / 100",
      errors: one,
    },
    {
      code: "const [typed] = useState(bill.leftCents); const sent = Math.round(typed)",
      errors: one,
    },
    {
      code: "const { paidCents: paid, owedCents: owed } = payment; const due = paid + owed",
      errors: one,
    },
    {
      code: "const total = rows.reduce((sum, r) => sum + r.amountCents, 0)",
      errors: one,
    },
    { code: "let total = 0; total += row.cents", errors: one },
    {
      code: "const a = <Figure value={formatMoney(o.totalCents - o.depositCents)} />",
      ...tsx,
      errors: one,
    },
    // one figure, said once: the outermost
    {
      code: "const back = Math.max(Math.min(b.cents, b.refundedOutsideCents) - 1, 0)",
      errors: one,
    },
  ],
});
