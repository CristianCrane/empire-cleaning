import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect } from "storybook/test";
import { MoneyField } from "./MoneyField.tsx";

// money is typed in dollars and kept in cents, so the story holds cents
const meta = {
  title: "Components/MoneyField",
  component: MoneyField,
  args: {
    label: "Price",
    value: 18500,
    onChange: () => {},
    minValue: 0,
    description: "The suggested price is $185.00",
  },
  render: function Render(args) {
    const [cents, setCents] = useState(args.value);
    return <MoneyField {...args} value={cents} onChange={setCents} />;
  },
} satisfies Meta<typeof MoneyField>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvas, userEvent }) => {
    const field = canvas.getByRole("textbox", { name: "Price" });
    await expect(field).toHaveValue("$185.00");
    await userEvent.clear(field);
    await userEvent.type(field, "19.99");
    await userEvent.tab();
    await expect(field).toHaveValue("$19.99");
  },
};

export const Invalid: Story = {
  args: { isInvalid: true, errorMessage: "Enter an amount up to $185.00." },
};
