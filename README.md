# Dev

```shell
pnpm db:up                                   # Postgres in Docker, and the test Postgres on port 5433
pnpm dev                                     # every app, watching: the web app on :5173, the landing site on :4321
pnpm --filter @empire-cleaning/ui storybook  # the design system's catalogue, on :6006
pnpm db:down                                 # when done
```

Tests:

```shell
pnpm test:change e2e/bills.spec.ts  # before a PR, with the Checks (CI)
pnpm test                           # quick: every package's tests, the seed test and most end-to-end ones aside
pnpm test:full                      # every test
```

Each runs one package at a time and reports every failure; the browser tests need Chromium (`packages/ui/README.md`). The full suite runs on CI (ADR-0026).

`pnpm test:change` runs the package tests and every end-to-end spec the branch adds or edits, plus the specs you name (those for the screens you changed: `packages/web/README.md`), once each (`scripts/test-change.sh`). With two specs named it takes ~125 s alone and ~180-210 s beside another checkout's run.

# CI

Every PR and every push to `main` runs `.github/workflows/ci.yml`, each check in parallel, and so does a run by hand on `main` after Dependabot's merge; All checks passes only when every other one did, and is the one `main` requires. To run each locally (`pnpm db:up` first for the tests' Postgres):

| Check                | Locally                                                                                                                                                                                                                                         |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Checks               | `pnpm check`, `pnpm lint`, `pnpm lint:unused`, `pnpm format:check`, `pnpm check:packages`, `pnpm db:generate` (below), `pnpm --filter @empire-cleaning/lint --filter @empire-cleaning/models --filter @empire-cleaning/browser-monitoring test` |
| Server tests         | `pnpm --filter @empire-cleaning/server test:quick`                                                                                                                                                                                              |
| Seed test            | `pnpm --filter @empire-cleaning/server test:seed` (`test` runs both; `SEED_SHARD=1/2` runs a share)                                                                                                                                             |
| Design-system tests  | `pnpm --filter @empire-cleaning/ui test`                                                                                                                                                                                                        |
| Web end-to-end tests | `pnpm --filter @empire-cleaning/web test`                                                                                                                                                                                                       |
| Landing site tests   | `pnpm --filter @empire-cleaning/landing test`                                                                                                                                                                                                   |

Fixing a check:

- `pnpm format` fixes the format check; `pnpm dedupe` fixes the lockfile's two copies (`check:packages`).
- A schema change needs its migration (`pnpm db:generate`), which needs no environment, so it also fails when a schema file starts loading the server's (#389).
- An index read that can't miss is written `days[0]!` (`noUncheckedIndexedAccess`); what an effect reads but shouldn't re-run for goes in `useEffectEvent` (`react/exhaustive-deps`); a parameter kept for its place is `_req`.
- Why each lint rule is on or off: `.oxlintrc.json`.

The typecheck, lint and format check read `packages/` only, so new TypeScript, a tool's too, goes in a workspace package, not beside the scripts. Each package exports its TypeScript source (`exports` in its `package.json`), so nothing is built first.

The pre-commit hook (`.githooks/pre-commit`, on after `pnpm install`) runs the lint and format check on staged files under `packages/`; `git commit --no-verify` skips it.

A failed end-to-end check keeps its Playwright report and traces as an artifact on the run: `pnpm --filter @empire-cleaning/web exec playwright show-trace <trace.zip>`.

The **settings** check (`.github/workflows/settings.yml`, on every PR and push to `main`) checks the SDLC's settings in `.sdlc/` with sdlc's checker, from its `release` branch: `config.json` fits the schema, every file matches a reviewer config entry (a new folder fails until it's classified there), and a change to `.sdlc/standing-criteria.md` has the owner's approval of its PR, so it's red until he approves (`settings-recheck.yml` reruns it then). It isn't part of All checks. sdlc is private, so the job reads it with a read-only deploy key, `SDLC_DEPLOY_KEY`, an Actions secret and a Dependabot secret both. Locally, from an sdlc checkout beside this one: `node ../sdlc/plugin/cli/settings.mjs check .`.

CodeQL is GitHub's default setup (no workflow here), on `main` and every PR into it; alerts: `gh api repos/CristianCrane/empire-cleaning/code-scanning/alerts`. A PR's scan reports only on the lines it changes, so its pass shows a fix only when the diff covers the alert's line; the alert closes on `main`'s next scan.

One pnpm runs everywhere: the root `package.json`'s `packageManager`, which CI and Dependabot read and every other pnpm switches to (Render's fixed `npx --yes pnpm@11.18.0` too, so it stays as it is), so an upgrade edits that line alone. It stays at 11.23 or later: an older pnpm exits 0 on Dependabot's `pnpm update <name>@<version>` of an indirect dependency without changing it, so a security update of a transitive package fails as `security_update_not_possible`.

Dependabot's weekly npm PR of minor and patch updates merges itself once All checks passes (`ci.yml`'s `merge` job, ADR-0042); its other PRs wait for a person. Which update goes where: `.github/dependabot.yml`.

# Test site

`render.yaml` (ADR-0020). It deploys once a night (ADR-0037): the **Deploy test site** Action (`.github/workflows/deploy-test-site.yml`, 03:23 New York) deploys each service at `main`'s newest commit that passed CI, when a file in its `buildFilter` (ADR-0036) or its block in `render.yaml` changed since its last good deploy. A commit passed CI when a `ci.yml` run on `main` for it, pushed or run by hand, passed; GitHub may replace a run waiting behind another, so a commit can have none, and is passed over. When `main`'s newest commit failed CI, or has had no CI run finish for a day (run it: `gh workflow run ci.yml --ref main`), the Action still deploys the newest that passed, then fails, so GitHub emails it: a run Dependabot's merge starts notifies no person (ADR-0042). Render's own auto-deploy is off, but a `render.yaml` change still deploys what it touches at the merge, before CI, as Render syncs the Blueprint.

To deploy at once: run the Action by hand (Actions → Deploy test site → Run workflow; tick "Only say what would deploy" for a dry run), or in Render, a service's Manual Deploy → Deploy latest commit, which deploys `main`'s head whatever CI says. The Action deploys through each service's deploy hook, kept as secrets in the `test-site-deploy` environment, which only `main`'s runs can read; `scripts/setup-test-site.sh`'s stage 9 limits it to `main` and sets the three hooks, and until then the Action deploys nothing and says why (#205). A leaked hook is regenerated on the service's Settings → Deploy Hook, then set with `gh secret set RENDER_DEPLOY_HOOK_EMPIRE_TEST_<SERVICE> --env test-site-deploy`.

Fresh seed data: run the **Reset test data** Action (`.github/workflows/reset-test-data.yml`). It and **Add testers** run `main`'s own seed while the server's code there is the one the test server runs, so a seed change alone goes in at once (no deploy builds `tests/`); else they run the deployed code, as the seed writes that server's tables. A run stops, saying to deploy first, only when the seed's own files changed beside a server change not yet deployed. Its summary says which code ran and why. From nothing: `scripts/setup-test-site.sh`, once `render.yaml` is on `main`.

# Production

`render-production.yaml`, its Auto Sync off. A change to one Blueprint goes in the other too: `packages/server/src/render-blueprints.test.ts` fails on any difference it doesn't list.

To release: in Render, open production's Blueprint, press Manual Sync if `render-production.yaml` changed since the last release, then deploy `empire-prod-server` (it migrates before it starts), `empire-prod-web` and `empire-prod-landing` each at the commit its test service runs (`pnpm --filter @empire-cleaning/server deploy:test-site live empire-test-<server|web|landing>`), with Manual Deploy → Deploy a specific commit: Deploy latest commit takes `main`'s head, which the test site may not have run (ADR-0042). Creating it is on #205.

# Security headers

Set (#225) in `packages/web/vite.config.ts` and `packages/landing/astro.config.ts` (the CSP, a `<meta>`), `render.yaml` and `render-production.yaml` (the static sites), and `packages/server/src/middleware/security-headers.ts`; each says what it's for. After a change to one, check the browser console on the test site, once the change has deployed there, while signing in (Google and email link), saving a card and sending the Quote form.
