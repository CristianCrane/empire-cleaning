import { expect, test } from "vitest";
import { tv, twMerge } from "./utils.ts";

// our own spacing token (tokens.css) merges like Tailwind's: a caller's size
// replaces a component's, in tv's recipes as in twMerge
test("a caller's size replaces our size-touch, in tv and twMerge", () => {
  const box = tv({ base: "size-touch rounded-md" });

  expect(box({ class: "size-auto" })).toBe("rounded-md size-auto");
  expect(twMerge("size-touch rounded-md", "size-auto")).toBe(
    "rounded-md size-auto",
  );
});
