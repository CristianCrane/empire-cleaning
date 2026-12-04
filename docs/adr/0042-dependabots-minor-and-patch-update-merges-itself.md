# Dependabot's minor and patch update merges itself

Dependabot opens one npm PR a week holding every minor and patch update, each release at least 7 days old (`.github/dependabot.yml`), and it merges itself once All checks passes (`ci.yml`'s `merge` job). The user said on 2026-12-04, of one grouped weekly PR, majors apart, a 7-day cooldown, merging itself once the full CI is green: "That's exactly it." Then, after the case against it (a hijacked release, a break CI misses, nightly jobs holding sandbox and test-database secrets) and the guardrails below: "Agree, given the guardrails in place it's a fair compromise".

Those guardrails are the call's condition; dropping one reopens it:

- the 7-day cooldown, as most bad releases are pulled by then;
- pnpm's `allowBuilds` (`pnpm-workspace.yaml`), which blocks every install script but esbuild's and unrs-resolver's;
- a release ships only what the test site ran (`README.md`, Production);
- the held packages, stripe, `@stripe/*`, better-auth and `drizzle-*`, whose own weekly PR waits for the user: CI fakes payments and sign-in, and drizzle's release candidates count as patches while its migrations run on production's database at every deploy.

This rules out a person merging each routine update, and merging itself for anything else: a major, a security update (which skips the cooldown and the group), a held package, or a GitHub Actions update, which edits `ci.yml`'s own `uses:` lines, so the job would judge its own bump. The job merges only the `minor-and-patch` group, and checks the held names again should the group's patterns drift.

It also rules out **GitHub's auto-merge** and the repo setting it needs (`allow_auto_merge` stays off). A merge made with the run's `GITHUB_TOKEN`, auto-merge's included, starts no push run (docs.github.com/en/actions/concepts/security/github_token), so `main`'s CI would never pass that commit and the test site would never deploy it. Shown on the throwaway repo CristianCrane/automerge-test-2026-12-04: PR #1's auto-merge, a505489a, has no run; the only push run, 47436072003, is the setup commit's. So the job merges with `gh pr merge --match-head-commit` (a newer push leaves the PR open), then runs `ci.yml` on `main` by hand (`workflow_dispatch`, which that token may start). The test site deploys only a commit whose own run on `main` passed (`README.md`, Test site).
