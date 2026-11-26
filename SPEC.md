# The Subscription Auditor — SPEC (the law)

A single-file, offline HTML tool that audits one card/bank statement export for recurring
charges: what you actually pay per year, prices that crept up, duplicate charges, the same
product billed on two cards, brand-new subscriptions, and annual renewals about to land.
It never guesses: rows it cannot read are refused loudly, line by line, and a file too
mangled to vouch for gets no findings at all.

## 1. Input

One CSV file with a header row. Required columns (header names matched case-insensitively
after trimming whitespace): `Date`, `Description`, `Amount`, `Card`. Extra columns are
ignored. Rows are processed in file order.

## 2. Row validation (refusals)

A row is REFUSED, with its line number and a stated reason, when any of these hold:
- **Date** is not a real calendar date in `YYYY-MM-DD` or `M/D/YYYY` form (e.g. `2026-09-31`
  and `2/30/2026` are refused; leap days are valid only in leap years).
- **Description** is empty after trimming.
- **Amount** does not parse. Parsing: strip `$`, `,`, and surrounding whitespace; an optional
  leading `-` marks a credit; the rest must be a plain decimal number with at most 2 decimal
  places. Anything else (e.g. `TBD`, `12.3.4`) is refused.
- **Amount** parses to exactly zero.
- **Card** is empty after trimming.

Money is held as INTEGER CENTS everywhere. No floats in money math.

A row whose parsed amount is negative is a CREDIT row; positive is a CHARGE row.

Fault precedence (a row with several faults reports only the first, in this order) and the
exact canonical reason strings: `bad date`, `blank description`, `bad amount`,
`zero amount`, `missing card`.

## 3. Merchant normalization

For each kept row, the merchant key is computed from Description:
1. Uppercase it.
2. Replace every `*` and `#` with a single space.
3. Split on whitespace.
4. Drop every token that contains at least one digit (0-9).
5. Re-join the remaining tokens with single spaces.
6. If the result is empty, the key is the trimmed, uppercased original Description.

Example: `LUMAPRESS *PRO 884-220-1180` → `LUMAPRESS PRO`.

## 4. Refund matching (credits)

Process credits in date order (ties broken by file order). A credit MATCHES the earliest
not-yet-refunded CHARGE row with the same merchant key, the same card, the same absolute
amount in cents, and a charge date on or before the credit date and within 30 days of it
(credit date − charge date ≤ 30). A matched charge is marked REFUNDED. Refunded charges and
all credits are excluded from every computation below except the credits report, which
lists each credit and whether/what it matched. An unmatched credit is listed as unmatched.

## 5. Duplicate charges

Considering only kept, non-refunded CHARGE rows, in date order (ties by file order): a
charge is HELD as a duplicate when an earlier charge exists with the same merchant key,
same card, same amount in cents, whose date is within `dup_window` days before it
(0 < later − earlier ≤ dup_window), and that earlier charge is itself neither refunded nor
held. Each earlier charge can explain at most one held duplicate (greedy, earliest pair
first: scan charges in date order; for each, look for the earliest eligible prior charge).
`dup_window` is a dial: 2, 3, or 5 days; DEFAULT 3. Held charges are excluded from
recurrence, spend and annualized math; their dollars are counted as waste (§9).

## 6. Recurrence

For each merchant key, take its kept, non-refunded, non-held charges across ALL cards,
sorted by date (ties by file order). Compute the gaps in whole days between consecutive
charges. The MEDIAN gap (for an even number of gaps, the arithmetic mean of the two middle
values) classifies cadence:
- weekly: median in [5, 9] — multiplier 52
- monthly: median in [24, 38] — multiplier 12
- quarterly: median in [76, 104] — multiplier 4
- annual: median in [330, 400] — multiplier 1

A merchant is RECURRING when it has ≥ 3 such charges and a weekly/monthly/quarterly median,
OR ≥ 2 charges with EVERY gap in the annual band.

Everything in §7–§9 applies to recurring merchants only (except duplicates, §5, which apply
to all charges).

## 7. Per-merchant numbers

- `first` = amount of the merchant's earliest kept charge; `last` = amount of its latest.
- Per card: the card's own last (latest) charge amount and date. A card is ACTIVE for the
  merchant when its last charge date is within 1.5 × cadence period of the merchant's
  overall last charge date, where the cadence period is weekly 7, monthly 30, quarterly 91,
  annual 365 days (i.e. merchant_last_date − card_last_date ≤ 1.5 × period).
- `annualized` = multiplier × (sum of each ACTIVE card's last amount), in cents.
- The portfolio's **annualized recurring total** = sum of `annualized` over recurring
  merchants.

## 8. Findings

- **PRICE CREEP**: flag when `last × 100 > first × (100 + creep_dial)` in integer
  arithmetic (strictly greater). Report first, last, percent increase, and extra dollars per year
  = (last − first) × multiplier. `creep_dial` is a dial: 0, 5, or 10 percent; DEFAULT 5.
- **TWO-CARD BILLING**: for a recurring merchant, group its charges by card. Flag when ≥ 2
  cards each have ≥ 3 charges AND, for at least one pair of such cards, the day difference
  `min(last1, last2) − max(first1, first2)` is ≥ 45 (ranges first..last per card). Waste per year = multiplier × (sum of active-card last amounts
  minus the largest single active-card last amount) — i.e. every card beyond the priciest
  one is counted as waste. A card replacement (ranges that do not overlap 45 days) is NOT
  flagged.
- **NEW SUBSCRIPTION**: a recurring merchant whose earliest kept charge is within
  `new_window` days of the statement end date (statement end = the latest date over all
  kept, non-refused rows, charges and credits alike; flag when earliest ≥ end − new_window). `new_window` is a dial: 30, 60, or 90 days;
  DEFAULT 60.
- **UPCOMING ANNUAL RENEWAL**: an annual-cadence recurring merchant whose last charge date
  + 365 days lands no later than 45 days after the statement end date. Report the expected
  date and the last amount.

## 9. Waste and the banner

`waste_total` = (sum of creep extra-per-year) + (sum of held duplicate amounts) + (sum of
two-card waste per year). `waste_pct` = waste_total / annualized recurring total × 100
(both in cents; the percentage may be computed in floating point for display, rounded to
one decimal).

**Banner: past 10.0% the page prints DO NOT PAY THIS ON AUTOPILOT.** (waste_pct > 10.0)

## 10. Self-audit (trust pass)

After computing, the tool re-checks itself. ALL must hold or the page prints
**DO NOT TRUST THIS AUDIT** and withholds every finding (refusals stay visible). In the
output object, withheld means: `merchants`, `creep`, `duplicates`, `twoCard`, `newSubs`,
`renewals`, `credits` are emptied to `[]`, `totals` is `null`, `banner` is `false`, and
`withheld: true` is added; `rows`, `refusals`, `selfAudit` and `statementEnd` stay. The
checks:
1. Refused rows ≤ 10% of all data rows.
2. Row conservation: kept charges = total rows − refused − credits − refunded charges −
   held duplicates, recomputed from the lists themselves.
3. The annualized recurring total recomputed a second way (iterating cards-within-merchant
   instead of merchants) must equal the first to the cent.
4. Every held duplicate's explaining charge exists, is distinct, and is used at most once.

## 11. Output

The engine is a pure function: `audit(csvText, {creepPct, dupWindow, newWindow})` →
a JSON-serializable object:

```
{
  rows: {total, kept, refused, credits, refunded, held},
  refusals: [{line, reason}],
  merchants: [{key, cadence, count, firstCents, lastCents, firstDate, lastDate,
               annualizedCents, cards:[{card, lastCents, lastDate, active, count}]}],
  creep: [{key, firstCents, lastCents, pct, extraPerYearCents}],
  duplicates: [{key, card, amountCents, heldDate, matchedDate}],
  twoCard: [{key, cards:[...], wastePerYearCents}],
  newSubs: [{key, firstDate, annualizedCents}],
  renewals: [{key, expectedDate, amountCents}],
  credits: [{line, key, amountCents, matchedChargeLine | null}],
  totals: {annualizedCents, wasteCreepCents, wasteDupCents, wasteTwoCardCents,
           wasteTotalCents, wastePct},
  banner: true|false,
  selfAudit: {pass: true|false, checks: [...]},
  statementEnd: "YYYY-MM-DD"
}
```

Arrays sorted: refusals by line; merchants by annualizedCents descending then key;
creep by extraPerYearCents descending then key; duplicates by heldDate then key; twoCard,
newSubs, renewals by key; credits by line. Dates serialized as `YYYY-MM-DD`. `pct` =
(last−first)/first×100 rounded to one decimal. `wastePct` rounded to one decimal.
Merchant list includes ONLY recurring merchants. A merchant's `cards` array is sorted by
card name ascending; `twoCard[].cards` lists the qualifying (≥ 3-charge) cards' names,
sorted ascending. `credits[].amountCents` is the absolute (positive) value. The banner
comparison is integer-exact: flag when `waste_total × 10 > annualized_total` (both cents).
Error outputs: `{"error": "empty file"}` for an empty/whitespace-only file, and
`{"error": "missing required column: <Name>"}` for the first missing of Date, Description,
Amount, Card. All one-decimal rounding (pct, wastePct)
is round-half-away-from-zero: `floor(x × 10 + 0.5) / 10` for the non-negative values here.
`count`, `firstCents/lastCents/firstDate/lastDate` consider kept, non-refunded, non-held
charges only.

## 12. No network, no accounts

The page runs entirely offline from one HTML file. It never phones home; the test suite
runs it with the network blocked.
