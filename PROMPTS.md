# The three prompts, exactly as sent (Build It With AI — Episode 42)

## Prompt 1 — the opening ask (produces v1.html, kept in this kit)

> Here's a CSV export of my business card statement for the last two years — columns are
> Date, Description, Amount, Card. Build me one self-contained HTML file, fully offline, no
> account, that finds every subscription we're paying for and tells me what they cost per
> year. Make it clean enough to show my bookkeeper.

## Prompt 2 — spelling it out (produces v2.html, kept in this kit)

> Rebuild it. Group charges by merchant even when the descriptor carries invoice numbers or
> phone numbers. Detect how often each one bills. Flag price increases, duplicate charges,
> and the same product paid on two different cards. Show me a wasted-money total and the
> worst offenders first.

## Prompt 3 — the law (produces Subscription_Auditor.html)

> Start over from this spec sheet and implement it exactly — it is the law, not a
> suggestion. Money lives as integer cents. A row you cannot read — an impossible date, an
> amount that isn't a number, a blank description, a missing card — is refused loudly, line
> by line, never silently dropped. A refund matches the charge it undoes and both leave the
> books. A charge that repeats the same merchant, card and amount within the duplicate
> window is held and named, not spent twice. A merchant is recurring only when its rhythm
> says so: the median gap between charges classifies it weekly, monthly, quarterly, or
> annual, and the per-year number uses that cadence — never a flat twelve. Price creep
> compares the first price to the current one against a threshold dial. The same product on
> two overlapping cards is a finding; a card replacement is not. Three dials stay with the
> owner: the creep threshold, the duplicate window, and what counts as new. Past ten percent
> of recurring spend leaking, print DO NOT PAY THIS ON AUTOPILOT. The page re-checks its own
> arithmetic every run, and if more than a tenth of the file is unreadable it refuses to
> vouch for anything: DO NOT TRUST THIS AUDIT, findings withheld. Full spec attached:
> SPEC.md.

*(The independent Python checker in this kit — checker.py — was written by a separate
session from SPEC.md alone, blind to the page's code, and the two implementations were run
head to head: 216 complete audits, 18,711 values compared, zero disagreements.)*
