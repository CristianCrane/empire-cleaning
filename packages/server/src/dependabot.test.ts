import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { parse } from "yaml";

// Dependabot's held packages come in a PR of their own (ADR-0043), so
// dependabot.yml's `held` group must come before the catch-all one.

const read = (file: string) =>
  parse(readFileSync(new URL(`../../../${file}`, import.meta.url), "utf8"));

type Groups = Record<string, { patterns: string[] }>;
const npm = (
  read(".github/dependabot.yml") as {
    updates: { "package-ecosystem": string; groups?: Groups }[];
  }
).updates.find((update) => update["package-ecosystem"] === "npm");
const groups = npm?.groups ?? {};

test("the held group comes first, as a package joins the first group it matches", () => {
  expect(Object.keys(groups)).toEqual(["held", "minor-and-patch"]);
});
