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
    // a counter stepped is a count
    { code: "let i = 0; i++" },
    // a list's element that isn't money, and a percentage in text
    {
      code: "const most = rows.map((r) => r.hours).reduce((s, h) => s + h, 0)",
    },
    { code: "const width = `${(lane / of) * 100}%`" },
    { code: "const width = `calc(${100 / of}% - 4px)`" },
    // 100 over a figure is a share, wherever it sits, not cents made dollars:
    // the case above passes as a CSS percentage either way (critical review C14)
    { code: "const share = 100 / of" },
    { code: "const width = (h) => `${Math.min((h / total) * 100, 100)}%`" },
    { code: "const input = { priceCents: option.priceCents }" },
    {
      code: "const a = <Figure value={formatMoney(bill.leftCents)} />",
      ...tsx,
    },
  ],
  invalid: [
    // a figure stepped in place is maths too (change review F18)
    { code: "row.cents++", errors: one },
    // money reaching the maths through a parameter, a loop's binding or a
    // call's argument (critical review C9)
    {
      code: "const total = rows.map((r) => r.amountCents).reduce((s, a) => s + a, 0)",
      errors: one,
    },
    {
      code: "const total = rows.reduce((s, { amountCents: a }) => s + a, 0)",
      errors: one,
    },
    {
      code: "let total = 0; for (const { amountCents: a } of rows) total += a",
      errors: one,
    },
    { code: "onSubmit(Math.round(price * 100), reason)", errors: one },
    // dollars made into cents in text a person reads, or sends, isn't a
    // CSS percentage: only a part going on with "%" is (critical review C12)
    {
      code: "const line = `Refund ${formatMoney(Math.round(typed * 100) - left)} more`",
      errors: one,
    },
    {
      code: "const a = <p>{`You pay ${formatMoney(Math.round(price * 100))}`}</p>",
      ...tsx,
      errors: one,
    },
    {
      code: "fetch(`/api/refund?amount=${Math.round(price * 100)}`)",
      errors: one,
    },
    // a .map list looped over, and a mapper with a body (critical review C13)
    // a mapper that gives money behind a guard (critical review C15)
    {
      code: "const t = rows.map((r) => { if (r.paid) return r.amountCents; return 0 }).reduce((s, a) => s + a, 0)",
      errors: one,
    },
    {
      code: "let total = 0; for (const a of rows.map((r) => r.amountCents)) total += a",
      errors: one,
    },
    {
      code: "const t = rows.map((r) => { return r.amountCents }).reduce((s, a) => s + a, 0)",
      errors: one,
    },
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
      code: "const back = Math.max(Math.min(b.cents, b.outsideCents) - 1, 0)",
      errors: one,
    },
  ],
});
