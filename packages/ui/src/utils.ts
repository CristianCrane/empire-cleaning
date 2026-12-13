import { composeRenderProps } from "react-aria-components";
import { extendTailwindMerge } from "tailwind-merge";
import { createTV } from "tailwind-variants/lite";

// class merging that knows our own tokens (tokens.css), so a caller's
// "size-auto" really replaces a component's "size-touch". Components import
// tv and twMerge from here, never from the libraries directly. One merger:
// tv runs this same twMerge, through tailwind-variants' lite entry, which
// ships no merge engine of its own.
export const twMerge = extendTailwindMerge({
  extend: { theme: { spacing: ["touch"] } },
});

export const tv = createTV({ twMerge });

// the keyboard focus ring every interactive component shares; React Aria only
// reports isFocusVisible for keyboard focus, so taps and clicks don't show it.
// Plain elements styled with it (e.g. a link drawn as a button, on the landing
// site) fall back to the browser's :focus-visible.
export const focusRing = tv({
  base: "outline-offset-2 outline-focus focus-visible:outline-2",
  variants: {
    isFocusVisible: {
      false: "outline-0",
      true: "outline-2",
    },
  },
  defaultVariants: { isFocusVisible: false },
});

// merges a caller's className into a component's own, for React Aria's
// className-as-function render props
export function composeTailwindRenderProps<T>(
  className: string | ((v: T) => string) | undefined,
  tw: string,
): string | ((v: T) => string) {
  return composeRenderProps(className, (className) => twMerge(tw, className));
}
