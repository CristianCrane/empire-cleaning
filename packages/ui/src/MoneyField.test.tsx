import { expect, test, vi } from "vitest";
import { render } from "vitest-browser-react";
import { userEvent } from "vitest/browser";
import { MoneyField } from "./MoneyField.tsx";

test("shows cents as dollars, and gives what's typed back in cents", async () => {
  const onChange = vi.fn();
  const onType = vi.fn();
  const screen = await render(
    <MoneyField
      label="Amount"
      value={5500}
      onChange={onChange}
      onType={onType}
    />,
  );
  const field = screen.getByRole("textbox", { name: "Amount" });
  await expect.element(field).toHaveValue("$55.00");

  await field.fill("19.99");
  expect(onType).toHaveBeenLastCalledWith(1999);
  await userEvent.tab();
  expect(onChange).toHaveBeenLastCalledWith(1999);
});

test("takes its bounds in cents", async () => {
  const onChange = vi.fn();
  const screen = await render(
    <MoneyField
      label="Hourly rate"
      value={5500}
      minValue={100}
      maxValue={10_000_000}
      onChange={onChange}
    />,
  );
  const field = screen.getByRole("textbox", { name: "Hourly rate" });

  // under $1.00 comes up to it, not to a cent
  await field.fill("0.5");
  await userEvent.tab();
  expect(onChange).toHaveBeenLastCalledWith(100);

  // over $100,000.00 comes down to it
  await field.fill("200000");
  await userEvent.tab();
  expect(onChange).toHaveBeenLastCalledWith(10_000_000);
});

test("a cleared field gives NaN, for the form to say what's missing", async () => {
  const onChange = vi.fn();
  const screen = await render(
    <MoneyField label="Price" value={5500} onChange={onChange} />,
  );
  const field = screen.getByRole("textbox", { name: "Price" });

  await field.fill("");
  await userEvent.tab();
  expect(onChange).toHaveBeenLastCalledWith(Number.NaN);
});
