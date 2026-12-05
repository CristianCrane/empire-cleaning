import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { HOUR_MS } from "@empire-cleaning/models";
import {
  builds,
  changedFiles,
  ciOnMain,
  decide,
  fileAt,
  headProblem,
  loads,
  outcome,
  seedCode,
} from "./deploy-test-site.ts";
import { readBlueprint, type Service } from "./render-blueprint.ts";

// what the nightly deploy builds for a change, on render.yaml's own filters
const { services } = readBlueprint("render.yaml");
const LIVE = "a".repeat(40);
const TARGET = "b".repeat(40);
const all = ["empire-test-server", "empire-test-web", "empire-test-landing"];

const deploys = (
  files: string[],
  {
    live = LIVE,
    ancestor = false,
    before = services,
  }: { live?: string; ancestor?: boolean; before?: Service[] } = {},
) =>
  decide({
    target: TARGET,
    live: Object.fromEntries(services.map(({ name }) => [name, live])),
    servicesAt: (sha) => (sha === TARGET ? services : before),
    isAncestor: () => ancestor,
    changed: () => files,
  })
    .filter(({ deploy }) => deploy)
    .map(({ service }) => service);

test("render.yaml's services are the three it deploys", () => {
  expect(services.map(({ name }) => name)).toEqual(all);
});

describe("a change since the last good deploy builds", () => {
  test.each([
    [
      "the server's code: the server",
      ["packages/server/src/index.ts"],
      ["empire-test-server"],
    ],
    [
      "the web app's code: the web app",
      ["packages/web/src/main.tsx"],
      ["empire-test-web"],
    ],
    [
      "the landing site's code: the landing site",
      ["packages/landing/src/pages/index.astro"],
      ["empire-test-landing"],
    ],
    [
      "the design system: both sites",
      ["packages/ui/src/Button.tsx"],
      ["empire-test-web", "empire-test-landing"],
    ],
    ["the shared models: all three", ["packages/models/src/price.ts"], all],
    ["the lockfile: all three", ["pnpm-lock.yaml"], all],
    [
      "docs alone: nothing",
      ["README.md", "docs/ux.md", "packages/web/README.md"],
      [],
    ],
    [
      "tests and stories alone: nothing",
      [
        "packages/server/src/bills.test.ts",
        "packages/ui/src/Button.stories.tsx",
        "packages/web/e2e/bills.spec.ts",
        "packages/server/tests/seed.ts",
      ],
      [],
    ],
    [
      "email previews alone: nothing",
      ["packages/server/emails/reminder.tsx"],
      [],
    ],
    [
      "a docs file beside code: what the code builds",
      ["docs/ux.md", "packages/server/src/index.ts"],
      ["empire-test-server"],
    ],
  ])("%s", (_case, files, expected) => {
    expect(deploys(files)).toEqual(expected);
  });
});

test("a service with no good deploy on record is deployed", () => {
  expect(deploys([], { live: "" })).toEqual(all);
});

test("a commit already live, or older than what's live, deploys nothing", () => {
  expect(deploys(["pnpm-lock.yaml"], { ancestor: true })).toEqual([]);
});

test("a service whose settings in render.yaml changed is deployed", () => {
  const before = services.map((service) =>
    service.name === "empire-test-web"
      ? {
          ...service,
          envVars: [...service.envVars, { key: "VITE_NEW", value: "1" }],
        }
      : service,
  );
  expect(deploys(["render.yaml"], { before })).toEqual(["empire-test-web"]);
});

// Render's own examples (render.com/docs/monorepo-support)
test("globs match as Render's do", () => {
  expect(builds({ paths: ["**/readme.md"] }, ["readme.md"])).toBe(true);
  expect(builds({ paths: ["**/readme.md"] }, ["backend/readme.md"])).toBe(true);
  expect(builds({ paths: ["src/*"] }, ["src/a/b.ts"])).toBe(false);
  expect(builds({ ignoredPaths: ["**/*.md"] }, ["a.md"])).toBe(false);
  expect(builds({ ignoredPaths: ["**/*.md"] }, ["a.ts"])).toBe(true);
});

// Node's globs pass over a dot-path under `**`, where Render's may not: each
// tracked one a service's filter would judge otherwise is listed here, after
// a look at whether its build reads it
test("each dot-path a service's filter passes over is known", () => {
  // the server reads its environment from Render, not this file
  const known = ["packages/server/.env.example"];
  const undot = (path: string) => path.replaceAll(/(^|\/)\./g, "$1_");
  const missed = execFileSync("git", ["ls-files"], {
    cwd: new URL("../../..", import.meta.url),
    encoding: "utf8",
  })
    .split("\n")
    .filter((file) => /(^|\/)\./.test(file))
    .filter((file) =>
      services.some(
        ({ buildFilter: { paths = [], ignoredPaths = [] } = {} }) =>
          builds({ paths, ignoredPaths }, [file]) !==
          builds(
            { paths: paths.map(undot), ignoredPaths: ignoredPaths.map(undot) },
            [undot(file)],
          ),
      ),
    );
  expect(missed).toEqual(known);
});

test("a file moved out of a build counts where it was", () => {
  const repo = mkdtempSync(join(tmpdir(), "deploy-test-site-"));
  try {
    const git = (...args: string[]) =>
      execFileSync(
        "git",
        ["-c", "user.name=test", "-c", "user.email=test@example.com", ...args],
        { cwd: repo, encoding: "utf8" },
      ).trim();
    git("init", "--quiet");
    mkdirSync(join(repo, "packages/web/src"), { recursive: true });
    writeFileSync(join(repo, "packages/web/src/helper.ts"), "export {};\n");
    git("add", ".");
    git("commit", "--quiet", "-m", "one");
    mkdirSync(join(repo, "packages/web/e2e"));
    git("mv", "packages/web/src/helper.ts", "packages/web/e2e/helper.ts");
    git("commit", "--quiet", "-m", "two");
    const files = changedFiles(git("rev-parse", "HEAD~1"), "HEAD", repo);
    expect(files).toContain("packages/web/src/helper.ts");
    expect(deploys(files)).toEqual(["empire-test-web"]);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

describe("the deploy just started, among Render's records of its commit", () => {
  // newest first, as GitHub lists them; 5 was the newest before the call
  test.each([
    [
      "isn't recorded yet",
      [{ id: 5, sha: TARGET, state: "failure" }],
      "unrecorded",
    ],
    [
      "is going, past an older failure",
      [
        { id: 6, sha: TARGET, state: "in_progress" },
        { id: 5, sha: TARGET, state: "failure" },
      ],
      "going",
    ],
    [
      "is live, past an older failure",
      [
        { id: 6, sha: TARGET, state: "success" },
        { id: 5, sha: TARGET, state: "failure" },
      ],
      "live",
    ],
    [
      "failed, past an older success",
      [
        { id: 6, sha: TARGET, state: "failure" },
        { id: 5, sha: TARGET, state: "success" },
      ],
      "failed",
    ],
    [
      "isn't another commit's deploy",
      [{ id: 6, sha: LIVE, state: "success" }],
      "unrecorded",
    ],
  ])("%s", (_case, records, expected) => {
    expect(outcome(records, 5, TARGET)).toBe(expected);
  });
});

// Review C9: Render's test environments are production environments on
// GitHub (production_environment: true), so GitHub never marks a superseded
// success inactive there, and the one "inactive" Render has posted on this
// repo (deployment 7416707435, empire-test-db, 2026-10-29) came mid-deploy,
// before its success. An inactive deploy isn't a live one yet, as
// liveCommit, which counts only "success", also says.
test("a deploy Render marks inactive is still going, not live", () => {
  expect(outcome([{ id: 6, sha: TARGET, state: "inactive" }], 5, TARGET)).toBe(
    "going",
  );
});

// which commits the test site may deploy, those that passed CI on main, and
// whether main is red; newest run first, as GitHub lists them (ADR-0042)
describe("how a commit did in CI on main", () => {
  const ran = (
    event: string,
    conclusion: string | null,
    head_branch = "main",
  ) => ({ event, head_branch, conclusion });
  test.each([
    ["passed when pushed", [ran("push", "success")], "passed"],
    [
      "passed when run by hand after Dependabot's merge, as its push starts no run",
      [ran("workflow_dispatch", "success")],
      "passed",
    ],
    [
      "passed, though a newer run on it was cancelled",
      [ran("workflow_dispatch", "cancelled"), ran("push", "success")],
      "passed",
    ],
    [
      "passed on a rerun after failing",
      [ran("push", "success"), ran("push", "failure")],
      "passed",
    ],
    ["failed when its run failed", [ran("push", "failure")], "failed"],
    ["failed when its run timed out", [ran("push", "timed_out")], "failed"],
    ["no verdict while its run is going", [ran("push", null)], "none"],
    [
      "no verdict when its run was cancelled",
      [ran("push", "cancelled")],
      "none",
    ],
    ["no verdict with no run of its own", [], "none"],
    [
      "not a fork's pull request out of its own main",
      [ran("pull_request", "success"), ran("push", "failure")],
      "failed",
    ],
    [
      "not a run by hand on another branch",
      [ran("workflow_dispatch", "failure", "fix")],
      "none",
    ],
  ])("%s", (_case, runs, expected) => {
    expect(ciOnMain(runs)).toBe(expected);
  });
});

// when main's newest commit, left behind, fails the nightly run (review C14,
// C15: a Dependabot merge's run notifies no person)
describe("main's newest commit fails the nightly run", () => {
  const hours = (count: number) => count * HOUR_MS;
  test("when it failed CI, however new", () => {
    expect(headProblem("failed", hours(1))).toMatch(/^failed CI/);
  });
  test("when it has had no run finish for a day, as when its run never started", () => {
    expect(headProblem("none", hours(25))).toMatch(/^has had no CI run/);
  });
  test("not while its run may still be going", () => {
    expect(headProblem("none", hours(23))).toBeUndefined();
  });
  test("not when it passed", () => {
    expect(headProblem("passed", hours(48))).toBeUndefined();
  });
});

// which commit's code a seed Action runs (review C14: the seeds sit in
// tests/, which no deploy builds, so one changed alone must run at once)
describe("a seed Action runs", () => {
  const seed = [
    "packages/server/tests/seed.ts",
    "packages/server/tests/harness.ts",
  ];
  const code = (files: string[], ancestor = false) =>
    seedCode({
      at: TARGET,
      live: LIVE,
      seed,
      servicesAt: () => services,
      isAncestor: () => ancestor,
      changed: () => files,
    });
  test("its own commit, when a seed changed alone", () => {
    expect(code(["packages/server/tests/testers.ts"])).toEqual({
      run: TARGET,
    });
  });
  test("its own commit, when only another service changed", () => {
    expect(
      code(["packages/web/src/main.tsx", "packages/server/tests/seed.ts"]),
    ).toEqual({ run: TARGET });
  });
  test("the deployed code, while a server change waits for its deploy", () => {
    expect(code(["packages/server/src/index.ts"])).toEqual({ run: LIVE });
  });
  test("the deployed code, when only tests the seed doesn't load changed beside it", () => {
    expect(
      code([
        "packages/server/src/index.ts",
        "packages/server/tests/e2e/shots.ts",
      ]),
    ).toEqual({ run: LIVE });
  });
  test("nothing, when a seed changed beside a server change not deployed", () => {
    expect(
      code([
        "packages/server/src/index.ts",
        "packages/server/tests/harness.ts",
      ]),
    ).toEqual({ wait: ["packages/server/tests/harness.ts"] });
  });
  test("the deployed code, from a commit older than it", () => {
    expect(code(["packages/server/tests/seed.ts"], true)).toEqual({
      run: LIVE,
    });
  });
});

test("a seed's own files are those under tests/ it loads, each once", () => {
  const files: Record<string, string> = {
    "packages/server/tests/seed.ts":
      'import { a } from "./harness.ts";\nimport { b } from "../src/server.ts";\nawait import("./testers.ts");',
    "packages/server/tests/harness.ts":
      'import type { S } from "./seed.ts";\nimport { c } from "./fakes/clock.ts";',
    "packages/server/tests/fakes/clock.ts": "export const c = 1;",
    "packages/server/tests/testers.ts": "export const t = 1;",
    // the server's build carries src/, so the walk stops there
    "packages/server/src/server.ts": "export const b = 1;",
    "packages/server/tests/e2e/shots.ts": 'import "../seed.ts";',
  };
  expect(
    loads("packages/server/tests/seed.ts", (path) => files[path]).sort(),
  ).toEqual([
    "packages/server/tests/fakes/clock.ts",
    "packages/server/tests/harness.ts",
    "packages/server/tests/seed.ts",
    "packages/server/tests/testers.ts",
  ]);
});

// review C15: a seed file the walk missed could change beside a server
// change, and the Action would run the deployed seed, green, without it
describe("a seed's own files, as tsx loads them", () => {
  const harness = (line: string) => ({
    "packages/server/tests/seed.ts": `${line}\nimport { a } from "./harness.ts";`,
    "packages/server/tests/harness.ts": "export const a = 1;",
    "packages/server/tests/setup-env.ts": "process.env.X = '1';",
    "packages/server/tests/fakes/index.ts": "export const f = 1;",
  });
  test("take in a side-effect import, so its change waits beside a server change", () => {
    const files: Record<string, string> = harness('import "./setup-env.ts";');
    const seed = loads("packages/server/tests/seed.ts", (path) => files[path]);
    expect(seed).toContain("packages/server/tests/setup-env.ts");
    expect(
      seedCode({
        at: TARGET,
        live: LIVE,
        seed,
        servicesAt: () => services,
        isAncestor: () => false,
        changed: () => [
          "packages/server/src/index.ts",
          "packages/server/tests/setup-env.ts",
        ],
      }),
    ).toEqual({ wait: ["packages/server/tests/setup-env.ts"] });
  });
  test("stop on an import the walk can't follow, rather than pass it by", () => {
    const files: Record<string, string> = harness(
      'import { f } from "./fakes";',
    );
    expect(() =>
      loads("packages/server/tests/seed.ts", (path) => files[path]),
    ).toThrow();
  });
  // review C17: seed-code's reader is git, and `git show <commit>:<folder>`
  // succeeds with the folder's listing, so the walk took a folder for a file
  // and never reached the index.ts tsx loads from it
  test("stop on a folder import, as git reads a folder too", () => {
    const repo = mkdtempSync(join(tmpdir(), "deploy-test-site-"));
    try {
      const git = (...args: string[]) =>
        execFileSync(
          "git",
          [
            "-c",
            "user.name=test",
            "-c",
            "user.email=test@example.com",
            ...args,
          ],
          { cwd: repo, encoding: "utf8" },
        ).trim();
      git("init", "--quiet");
      mkdirSync(join(repo, "packages/server/tests/fakes"), { recursive: true });
      writeFileSync(
        join(repo, "packages/server/tests/seed.ts"),
        'import { f } from "./fakes";\n',
      );
      writeFileSync(
        join(repo, "packages/server/tests/fakes/index.ts"),
        "export const f = 1;\n",
      );
      git("add", ".");
      git("commit", "--quiet", "-m", "one");
      expect(() =>
        loads("packages/server/tests/seed.ts", (path) =>
          fileAt("HEAD", path, repo),
        ),
      ).toThrow("can't follow packages/server/tests/fakes");
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });
});
