import { expect, test } from "vitest";
import { messages, refundedTo } from "./index.ts";

const visa = { brand: "Visa", last4: "4242" };
const mastercard = { brand: "Mastercard", last4: "4444" };

// a refund names the card it went to only when every payment it came from
// used that one card (#534 F14)
test("a refund names the one card its payments share, else the card they paid with", () => {
  expect(refundedTo([{ card: visa }, { card: { ...visa } }])).toEqual(visa);
  expect(refundedTo([{ card: visa }, { card: mastercard }])).toBeNull();
  expect(refundedTo([{ card: visa }, { card: null }])).toBeNull();
  expect(refundedTo([])).toBeNull();

  expect(messages.en.refundTo(visa)).toBe("to your Visa ending 4242");
  expect(messages.en.refundTo(null)).toBe("to the card you paid with");
  expect(messages.es.refundTo(visa)).toBe("a su Visa terminada en 4242");
  expect(messages.es.refundTo(null)).toBe("a la tarjeta con la que pagó");
});
