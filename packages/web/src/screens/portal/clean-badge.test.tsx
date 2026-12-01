import { describe, expect, test } from "vitest";
import { render } from "vitest-browser-react";
import { BillStatusBadge } from "../BillParts.tsx";
import { said } from "../words.ts";
import { cleanBadge, type CleanState } from "./clean-badge.tsx";

const done: CleanState = {
  status: "completed",
  unpaid: null,
  priceChange: false,
  skipped: false,
  moveAsked: false,
};
const badge = async (clean: Partial<CleanState>) =>
  (await render(<>{cleanBadge(said.en, { ...done, ...clean }, true)}</>))
    .container.textContent;

// the state waiting on the Client first: a payment we try again ourselves
// asks nothing, so what does goes ahead of it
describe("a clean's badge", () => {
  test("a payment that failed comes first", async () => {
    expect(await badge({ unpaid: "declined", priceChange: true })).toBe(
      "Unpaid",
    );
  });

  // #534 Q7: theirs to do, and no failure
  test("a payment their bank wants them to approve needs approval, first", async () => {
    expect(await badge({ unpaid: "approve", priceChange: true })).toBe(
      "Needs approval",
    );
  });

  test("a price change to OK comes before a payment we try again", async () => {
    expect(await badge({ unpaid: "waiting", priceChange: true })).toBe(
      "Needs your OK",
    );
  });

  test("a payment we try again ourselves is only payment pending", async () => {
    expect(await badge({ unpaid: "waiting" })).toBe("Payment pending");
    expect(await badge({ unpaid: "waiting", status: "no_access" })).not.toBe(
      "Payment pending",
    );
  });
});

test("a Bill we try again ourselves says the same as a clean", async () => {
  const bill = (kind: "waiting" | "declined") =>
    render(
      <BillStatusBadge
        bill={{
          status: "due",
          totalCents: 100,
          unpaid: { kind, why: null, since: "" },
          paying: null,
          billRefundedCents: 0,
          refundOwedCents: 0,
        }}
      />,
    );
  expect((await bill("waiting")).container.textContent).toBe("Payment pending");
  expect((await bill("declined")).container.textContent).toBe("Unpaid");
});

// #534 Q7: theirs to approve, in each reader's words
test("a Bill the Client's bank wants them to approve says so to each", async () => {
  const bill = (forClient: boolean) =>
    render(
      <BillStatusBadge
        bill={{
          status: "due",
          totalCents: 100,
          unpaid: { kind: "approve", why: null, since: "" },
          paying: null,
          billRefundedCents: 0,
          refundOwedCents: 0,
        }}
        forClient={forClient}
      />,
    );
  expect((await bill(true)).container.textContent).toBe("Needs approval");
  expect((await bill(false)).container.textContent).toBe("Client to approve");
});

// #562's critical review C2: the web and server deploy apart, so a Bill the
// server still holds in a state this page doesn't know (a bank debit
// clearing, which the migration's guard waits on) may reach it. It never
// reads Paid, as that payment may yet fail
test("a Bill in a state the page doesn't know isn't Paid", async () => {
  const { container } = await render(
    <BillStatusBadge
      bill={{
        status: "processing" as "due",
        totalCents: 100,
        unpaid: null,
        paying: null,
        billRefundedCents: 0,
        refundOwedCents: 0,
      }}
      forClient
    />,
  );
  expect(container.textContent).toBe("Payment pending");
});

// option A (#534): a paid Bill reads Paid with part of it back, and
// Refunded once all of it is, worked out from its refunds; a credit too
test("a Bill reads Refunded only once all it took is back", async () => {
  const bill = async (totalCents: number, billRefundedCents: number) =>
    (
      await render(
        <BillStatusBadge
          bill={{
            status: "paid",
            totalCents,
            unpaid: null,
            paying: null,
            billRefundedCents,
            refundOwedCents: 0,
          }}
          forClient
        />,
      )
    ).container.textContent;
  expect(await bill(12000, 2000)).toBe("Paid");
  expect(await bill(12000, 12000)).toBe("Refunded");
  expect(await bill(-1500, 1500)).toBe("Refunded");
});

// #534's path map C7: a payment on its page whose reply is lost holds the
// Bill a while, asking nothing of the Client: never a plain Due
test("a Bill whose payment is still going through is payment pending", async () => {
  const { container } = await render(
    <BillStatusBadge
      bill={{
        status: "due",
        totalCents: 100,
        unpaid: null,
        paying: null,
        billRefundedCents: 0,
        refundOwedCents: 0,
        canCancelOrRecord: false,
      }}
      forClient
    />,
  );
  expect(container.textContent).toBe("Payment pending");
});
