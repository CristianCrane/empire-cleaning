## Issues

Issues live in GitHub Issues (`gh` CLI): `docs/agents/issue-tracker.md` has the commands, `docs/agents/triage-labels.md` the labels.

Work only a person can do goes on a standing issue as a checklist item linking the issue it unblocks, never a new issue:

- **#206 "Jen's to-do list"**: anything Jennifer, the owner, must check, answer or do (copy, how the business works, facts and photos, the Google Business Profile). Short and plain, no glossary terms.
- **#205 "Manual setup"**: every other human task (accounts, secrets, DNS, dashboards, go-live steps). Every service account is made under empirecleaningproservices@gmail.com.

An agent ticket waiting on one of them stays open, blocked by #205 or #206.

## Docs

One `GLOSSARY.md` and `docs/adr/` at the root; `docs/map.md` says what each doc holds and when to read it.

## UX

Before designing or changing a screen, or writing words a person reads (a server message, an email), read the UX files `docs/map.md` names for it, including the screen's entry in the screen map, so a past pick isn't undone. Record a new decision as `docs/ux.md`'s Changing a screen says.

A PR that changes a screen shows it before and after: `pnpm pr:shots <spec> "<test title>"` (`packages/web/README.md`, Testing).

A rule both the server and a screen run lives once, in `@empire-cleaning/models`.

## Tests

Before writing a test, changing how tests start, stop or wait, or chasing a failing or slow one, read `docs/testing.md`, and search issues, open and closed, for the test and its symptom (`gh issue list --state all --search …`).

The quick tests are `pnpm test:change` with the specs for the screens a change touches, plus the Checks (the CI table in `README.md`); the full suite runs in CI on the PR. A newer push cancels the running one, and a cancelled run hides a failure rather than being one: read the conclusions in `gh run list`.

When CI fails on an outside service (a registry, an API), rerun once on the unchanged code before changing anything.
