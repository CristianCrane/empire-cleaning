import { centsOf, dollarsOf } from "@empire-cleaning/models";
import { useCallback } from "react";
import { NumberField, type NumberFieldProps } from "./NumberField.tsx";

type InCents = "value" | "defaultValue" | "onChange" | "onType" | "minValue";

export type MoneyFieldProps = Omit<
  NumberFieldProps,
  // step too: none is passed yet, and one in dollars would read as cents
  InCents | "maxValue" | "step" | "formatOptions"
> & {
  value: number;
  onChange: (cents: number) => void;
  onType?: (cents: number) => void;
  minValue?: number;
  maxValue?: number;
};

const dollars = { style: "currency", currency: "USD" } as const;

// a NumberField for money: it shows and is typed in dollars, and every
// figure in and out of it is cents, as the server keeps them, so a screen
// never converts one. A cleared field gives NaN, for the form to guard or
// the server to say what's missing
export function MoneyField({
  value,
  onChange,
  onType,
  minValue,
  maxValue,
  ...props
}: MoneyFieldProps) {
  const typed = useCallback((d: number) => onType?.(centsOf(d)), [onType]);
  return (
    <NumberField
      {...props}
      formatOptions={dollars}
      value={dollarsOf(value)}
      onChange={(d) => onChange(centsOf(d))}
      onType={onType && typed}
      minValue={minValue === undefined ? undefined : dollarsOf(minValue)}
      maxValue={maxValue === undefined ? undefined : dollarsOf(maxValue)}
    />
  );
}
