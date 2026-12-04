import { expect, test } from "vitest";
import {
  goingOf,
  owedOf,
  paymentsTotal,
  suggestedMoved,
  restAfterDeposit,
  waitingTotal,
  type BillRefund,
  type ClientPayment,
  type NeedsAttentionItem,
  type PriceBreakdown,
} from "./index.ts";

// the totals a screen shows of rows it lists, each worked out here so no
// screen sums money itself (empire/money-maths)

test("the Dashboard's owed counts unpaid Jobs' Balances and unpaid Bills, nothing else", () => {
  const items = [
    { kind: "job_unpaid", owedCents: 12_000 },
    { kind: "bill_unpaid", bill: { totalCents: 30_050 } },
    { kind: "quote_requested" },
    { kind: "job_unpaid", owedCents: 1 },
  ] as NeedsAttentionItem[];
  expect(owedOf(items)).toBe(42_051);
  expect(owedOf([])).toBe(0);
});

test("a Client's increases waiting add up across their cleans", () => {
  expect(
    waitingTotal([
      { waiting: [{ totalCents: 2_500 }, { totalCents: 1_099 }] },
      { waiting: [] },
      { waiting: [{ totalCents: 401 }] },
    ] as Parameters<typeof waitingTotal>[0]),
  ).toBe(4_000);
  expect(waitingTotal([])).toBe(0);
});

const refund = (r: Partial<BillRefund>): BillRefund => ({
  kind: "refund",
  cents: 0,
  at: "2026-12-01T10:00:00Z",
  card: null,
  creditFrom: null,
  state: "made",
  reason: null,
  owed: false,
  ...r,
});

test("a Bill's refunds going through leave out those done, failed, and a second payment given back", () => {
  expect(
    goingOf({
      refunds: [
        refund({ cents: 5_000, state: "going" }),
        refund({ kind: "credit", cents: 1_000, state: "going" }),
        refund({ cents: 700, state: "made" }),
        refund({ cents: 900, state: "failed" }),
        refund({ kind: "paidAgain", cents: 20_000, state: "going" }),
      ],
    }),
  ).toBe(6_000);
  expect(goingOf({ refunds: [] })).toBe(0);
});

test("a month's payments take its refunds off", () => {
  expect(
    paymentsTotal(
      [15_000, -2_500, 99].map((amountCents) => ({
        amountCents,
      })) as ClientPayment[],
    ),
  ).toBe(12_599);
  expect(paymentsTotal([])).toBe(0);
});

test("a Suggested Price's change is signed", () => {
  const priced = (totalCents: number) => ({ totalCents }) as PriceBreakdown;
  expect(suggestedMoved(priced(18_500), priced(20_242))).toBe(1_742);
  expect(suggestedMoved(priced(18_500), priced(18_200))).toBe(-300);
});

test("the rest after a Deposit is the whole price when there's none", () => {
  expect(restAfterDeposit({ totalCents: 21_775, depositCents: 5_444 })).toBe(
    16_331,
  );
  expect(restAfterDeposit({ totalCents: 21_775, depositCents: 0 })).toBe(
    21_775,
  );
});
