# The Subscription Auditor — free tool (Build It With AI, Episode 42)

One card-statement export in → every recurring charge priced per year: what crept up, what
billed twice, what's riding on two cards, what's about to renew. Fully offline — one HTML
file, no account, nothing leaves your machine.

## Files

- **Subscription_Auditor.html** — the tool. Open it in any browser. Press *Try the
  sample business* (Cindermill Creative) or drop in your own export.
- **sample/statement.csv** — Cindermill Creative, a fictional 9-person design studio:
  393 statement rows across two cards, Dec 2024 – Nov 2026. Every merchant is invented.
- **sample/wrecked.csv** — the same statement with the dates mangled, to show the
  DO NOT TRUST THIS AUDIT refusal.
- **v1.html / v2.html** — the two wrong builds from the episode, kept runnable with their
  lies annotated in the source. v1 says "$37,251 a year… looks stable." v2 says "$3,494 is
  being stolen." The truth is $1,118. Do not use them for real decisions.
- **SPEC.md** — the law the real tool implements.
- **PROMPTS.md** — the three prompts, exactly as sent on camera.
- **checker.py** — an independent Python implementation written from SPEC.md alone, blind
  to the page's code. `python3 checker.py your.csv [creepPct dupWindow newWindow]` prints
  the full audit as JSON. Run both; they must agree.
- **engine.js / engine_v1.js / engine_v2.js** — the page engines as standalone files.

## Your own statement

Export charges from your card or bank as CSV with columns `Date, Description, Amount, Card`
(extra columns are ignored; most banks' exports map onto this in a minute of renaming).
Amounts positive for charges, negative for refunds. Then open the tool and load it.

What it can and cannot do: this page only sees charges. It will tell you who you are
paying, on what rhythm, how the price moved, what billed twice and what's about to renew —
it cannot tell you whether anyone still uses the thing. That call stays with you.

## The numbers behind the episode

Audits are deterministic. The shipping build passed: 216 complete cross-implementation
audits (every dial combination × the sample + 7 edge/wreck sets), 18,711 values compared,
0 disagreements; 48 automated browser checks with the network blocked the whole time; five
deliberate sabotages of the engine, each caught by the blind checker before the real engine
went back in.

Sample data is fictional. No warranty; audit your own books before acting on anything.
