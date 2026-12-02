import {
  Button as AriaButton,
  NumberField as AriaNumberField,
  NumberFieldStateContext,
  type NumberFieldProps as AriaNumberFieldProps,
  type ValidationResult,
} from "react-aria-components";
import { Minus, Plus } from "lucide-react";
import { type ReactNode, useContext, useEffect } from "react";
import { Description, FieldError, FieldGroup, Input, Label } from "./Field.tsx";
import { composeTailwindRenderProps, focusRing } from "./utils.ts";

export type NumberFieldProps = AriaNumberFieldProps & {
  label: string;
  description?: string;
  errorMessage?: string | ((validation: ValidationResult) => string);
  // the number as it's typed, before it commits on blur: for words that name
  // it while the person types, as a button that says what it does
  onType?: (value: number) => void;
};

// for amounts and counts (prices, Labour Hours, Crew Size); pass formatOptions
// for currency, e.g. { style: "currency", currency: "USD" }. The − and +
// buttons take 88px, so it needs at least 10rem: side by side, put fields in
// a FieldRow, whose columns wrap, rather than fixing a column count, which
// squeezes the number out of sight on some widths. Its box is `medium` from
// sm (Field.tsx), not the row's: $100,000.00 and 1,000,000 sq ft whole
export function NumberField({
  label,
  description,
  errorMessage,
  onType,
  ...props
}: NumberFieldProps) {
  return (
    <AriaNumberField
      {...props}
      className={composeTailwindRenderProps(
        props.className,
        "flex flex-col gap-1",
      )}
    >
      <Label>{label}</Label>
      <FieldGroup width="medium">
        <StepButton slot="decrement">
          <Minus aria-hidden size={18} />
        </StepButton>
        <Input className="min-h-0 min-w-0 flex-1 self-stretch rounded-none border-0 text-center tabular-nums outline-0" />
        <StepButton slot="increment">
          <Plus aria-hidden size={18} />
        </StepButton>
      </FieldGroup>
      {description && <Description>{description}</Description>}
      <FieldError>{errorMessage}</FieldError>
      {onType && <Typed onType={onType} />}
    </AriaNumberField>
  );
}

// the field's state parses what's typed as it changes (numberValue)
function Typed({ onType }: { onType: (value: number) => void }) {
  const typed = useContext(NumberFieldStateContext)?.numberValue;
  useEffect(() => {
    if (typed !== undefined) onType(typed);
  }, [typed, onType]);
  return null;
}

function StepButton(props: {
  slot: "increment" | "decrement";
  children: ReactNode;
}) {
  return (
    <AriaButton
      {...props}
      className={(renderProps) =>
        `${focusRing(renderProps)} flex w-touch shrink-0 items-center justify-center self-stretch text-fg-muted -outline-offset-2 hover:bg-surface-sunken hover:text-fg pressed:bg-surface-sunken disabled:opacity-50`
      }
    />
  );
}
