# A refund that can't reach a Client is one Stuck Refund, told once

ADR-0023 left a refund of ours that failed owed back again, for the app to give back on a later settling, and had the urgent `refund_failed` signal tell the Office to give it back another way, on every try: two paths, and nothing to record one given by hand. The owner, on 2026-12-01, of one path instead (#534 Q4): "Yep, that makes sense. We should always try to keep things as simple as possible for the owner." On 2026-12-02 part 2b was trimmed to the billing direction, as billing may move to charging after each clean: "part 2b (billing): yes".

A refund of ours that doesn't reach the Client, turned down at once or made and failed since, or a lapsed credit with nothing left to give it back from, is one Stuck Refund (GLOSSARY): one open per thing owed back, whatever was tried, and per Deposit, not per Quote, as a Quote can take a second (`stuck_refunds`, `money.ts`'s `stuck`). Its first record tells the Office, naming the thing and all it owes back, and emails the Client. Told again, it only updates its amount: a refusal sets it to all still owed, a refund made and failed since adds its own, and a Job's settling sets it to what the Job then owes back.

This rules out:

- **The Office told on every try**, with nothing saying it's handled.
- **A step that tries the refund again from another Charge**: not worth the engineering for weekly Bills (2026-12-02).

## Consequences

- The Client's email, "Your refund couldn't go through", says what it was for, how much, the card it was to go back to ("the cards you paid with" for more than one, the reason then naming the one refused), the day it was made if it was (leading, so it can't read as the day they paid), why when Stripe's reason is one they can act on (expired or closed card, lost or stolen, in dispute), and to call us. It isn't sent for a credit with nothing to give it back from, a Bill's refund turned down at once (the Office pressed it and sees it), or a payment with no Client. A clean's cancellation email leaves out asking for a quote while its refund is stuck, as the clean's page and this email ask them to call first.
- A Job's closes once its settling owes nothing back, given back or not (its price raised again, say). Another closes on a refund of all it owes (a Bill settled again, a Deposit given back); one for less doesn't.
- The Office's list of open ones, recording one given back by hand (which clears Office > Bill's "Refund failed"), and Mark not done's word are #600. Until then the Office has the signal alone.
