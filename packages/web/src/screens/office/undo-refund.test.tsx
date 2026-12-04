import { expect, test } from "vitest";
import type { ChargeView } from "@empire-cleaning/models";
import { undoRefund } from "./JobCompletion.tsx";

const deposit: ChargeView = {
  kind: "deposit",
  amountCents: 8982,
  refundedCents: 0,
  leftCents: 8982,
  chargedAt: "2026-01-05T09:00:00Z",
  refunds: [],
};

// Mark not done, billed per clean, says what the server's dry run of the
// undo gives back (#534's critical review C17, C19, UX review U16, U17)
test("Mark not done says what it refunds, and how much of it from the deposit", () => {
  const say = (backCents: number, depositCents: number, charges = [deposit]) =>
    undoRefund({ undo: { backCents, depositCents }, charges });
  expect(say(26947, 0)).toBe("$269.47 is refunded, and the deposit stays");
  expect(say(26947, 2000)).toBe(
    "$269.47 is refunded, $20.00 of it from the deposit",
  );
  expect(say(8982, 8982)).toBe("$89.82 is refunded from the deposit");
  // a plan clean has no deposit; after its Bill's whole refund nothing
  // is left to give (C19)
  expect(say(26947, 0, [])).toBe("$269.47 is refunded");
  expect(say(0, 0, [])).toBe("nothing is refunded");
  // a deposit given back already isn't kept, whole or in part (C21)
  expect(
    say(26947, 0, [{ ...deposit, refundedCents: 8982, leftCents: 0 }]),
  ).toBe("$269.47 is refunded");
  expect(
    say(26947, 0, [{ ...deposit, refundedCents: 2000, leftCents: 6982 }]),
  ).toBe("$269.47 is refunded, and the $69.82 left of the deposit stays");
});
