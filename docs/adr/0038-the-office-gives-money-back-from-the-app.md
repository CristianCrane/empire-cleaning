# The Office gives money back from the app, not the payment provider's dashboard

The app has no way yet for the Office to give money back by hand, so they do it in Stripe's dashboard (ADR-0021). The owner, on 2026-11-24: "jen shouldnt have to worry about a stripe portal, the goal is to be able to manage her entire business from a single portal. we should definitely give her that refund button."

This rules out **Stripe's dashboard as the place the Office gives money back**: it's a second tool to learn and sign in to, beside the one she runs the business from. A refund action in the app comes on #534; until it's built, the dashboard is still the only way. It supersedes ADR-0021's frame, the dashboard as the Office's way to give money back, and its case against a refund action in the app.

## Consequences

- A refund still made in the dashboard is counted as ADR-0021 says, a discount, as the app can't stop one being made there.
