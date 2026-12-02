# A refund that fails after it's made counts for nothing, and the Office gives it back another way

Stripe reports some refunds as succeeded, then fails them, as when the card has since been closed: `pm_card_refundFail` is refunded at once, and a few minutes later (about two in a sandbox, at times half an hour: #528) the refund turns failed and `refund.failed` is sent. The app recorded a refund once it was made and never heard otherwise, so the ledger showed money given back that wasn't (#241).

Now a refund the provider fails is marked failed, and counts for nothing from then on. One made in the provider's dashboard was a discount (ADR-0021), so the discount is undone. One of ours leaves the money owed back again: on the Job's ledger, or as a Bill's credit not yet refunded. It's a Stuck Refund, told once to the Office and the Client (ADR-0041, which supersedes the Office being told on every try). Settling never refunds from that Charge again, as the same card would only fail again.

We chose this over trying again on the next settling, which would most likely fail the same way, and over deleting the refund, which would lose the record that it was tried.

## Consequences

- Client portal > Payments no longer shows a refund that failed.
- Told twice of the same failure, the app counts it once and tells the Office once. One of ours whose reply was lost is found by its attempt, when `refund.failed` comes or the next try looks it up (ADR-0022). A failure heard before the reply that made the refund is read, or before its Refund is committed, still stands: a reply never writes over it, and the Refund is marked failed by one guarded write, whichever path reaches it first. Only a refund the app never asked for is signalled bare, to look into.
- A Deposit's give-back that fails after it's made is never asked again, and the Office is told which Quote it was. The Deposit's charge attempt is `kept`: closed, so the Client can pay the Quote again, and read as taken, never refunded. Client portal > Payments lists it with no refund, Client portal > Your quote says nothing of it, and Office > Quote leaves it off its unbooked payments. It's a Stuck Refund (ADR-0041).
- The provider may say a refund went through (`refund.updated`, or `charge.refunded`) before failing it. A dashboard refund is recorded as given, then marked failed. Asked again later, the provider leaves out a failed refund, so it isn't recorded a second time.
- A refund still on its way (pending) is recorded as given, as before, and is marked failed if it fails.
