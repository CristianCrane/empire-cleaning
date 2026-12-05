import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { parse } from "yaml";

// Dependabot's held packages wait for a person (ADR-0042): dependabot.yml
// groups them, and ci.yml's merge job names them again, as it can't read
// that file without a checkout. A package held in one and not the other
// fails here.

const read = (file: string) =>
  parse(readFileSync(new URL(`../../../${file}`, import.meta.url), "utf8"));

type Groups = Record<string, { patterns: string[] }>;
const npm = (
  read(".github/dependabot.yml") as {
    updates: { "package-ecosystem": string; groups?: Groups }[];
  }
).updates.find((update) => update["package-ecosystem"] === "npm");
const groups = npm?.groups ?? {};

type Step = { env?: Record<string, string> };
const mergeSteps = (
  read(".github/workflows/ci.yml") as {
    jobs: { merge: { steps: Step[] } };
  }
).jobs.merge.steps;

test("the held group comes first, as a package joins the first group it matches", () => {
  expect(Object.keys(groups)).toEqual(["held", "minor-and-patch"]);
});

test("the merge job holds back the packages dependabot.yml holds", () => {
  const held = groups.held?.patterns.map((pattern) =>
    pattern.replaceAll("*", ".*"),
  );
  expect(mergeSteps.find((step) => step.env?.HELD)?.env?.HELD).toBe(
    `^(${held?.join("|")})$`,
  );
});
