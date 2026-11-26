#!/usr/bin/env python3
"""The Subscription Auditor -- independent rival implementation of SPEC.md.

CLI: python3 checker.py <csvfile> [creepPct dupWindow newWindow]
Defaults: creepPct=5, dupWindow=3, newWindow=60.
Stdlib only. Money is integer cents everywhere.
"""

import csv
import datetime
import io
import json
import math
import re
import sys

DATE_ISO = re.compile(r'^(\d{4})-(\d{2})-(\d{2})$')
DATE_MDY = re.compile(r'^(\d{1,2})/(\d{1,2})/(\d{4})$')
AMOUNT_RE = re.compile(r'^\d+(\.\d{1,2})?$')

REQUIRED = ['Date', 'Description', 'Amount', 'Card']

# cadence name -> (multiplier, period_days)
CADENCE_INFO = {
    'weekly': (52, 7),
    'monthly': (12, 30),
    'quarterly': (4, 91),
    'annual': (1, 365),
}
# band name -> (lo, hi) on the median gap
BANDS = [('weekly', 5, 9), ('monthly', 24, 38), ('quarterly', 76, 104)]
ANNUAL_LO, ANNUAL_HI = 330, 400


def round1(x):
    """Round-half-away-from-zero to one decimal for non-negative x: floor(x*10+0.5)/10."""
    return math.floor(x * 10 + 0.5) / 10


def parse_date(s):
    s = s.strip()
    m = DATE_ISO.match(s)
    if m:
        y, mo, d = int(m.group(1)), int(m.group(2)), int(m.group(3))
    else:
        m = DATE_MDY.match(s)
        if not m:
            return None
        mo, d, y = int(m.group(1)), int(m.group(2)), int(m.group(3))
    try:
        return datetime.date(y, mo, d)
    except ValueError:
        return None


def parse_amount_cents(s):
    """Return signed integer cents, or None if unparseable."""
    t = s.replace('$', '').replace(',', '').strip()
    neg = False
    if t.startswith('-'):
        neg = True
        t = t[1:]
    if not AMOUNT_RE.match(t):
        return None
    if '.' in t:
        ip, fp = t.split('.', 1)
    else:
        ip, fp = t, ''
    fp = (fp + '00')[:2]
    cents = int(ip) * 100 + int(fp)
    return -cents if neg else cents


def merchant_key(description):
    up = description.upper()
    up = up.replace('*', ' ').replace('#', ' ')
    tokens = [t for t in up.split() if not any(c.isdigit() for c in t)]
    key = ' '.join(tokens)
    if key == '':
        key = description.strip().upper()
    return key


def median_times2(gaps):
    """Return 2*median of a non-empty list of integer gaps (exact integer arithmetic)."""
    g = sorted(gaps)
    n = len(g)
    if n % 2 == 1:
        return 2 * g[n // 2]
    return g[n // 2 - 1] + g[n // 2]


def iso(d):
    return d.isoformat() if d is not None else None


def audit(csv_text, creep_pct=5, dup_window=3, new_window=60):
    if csv_text is None or csv_text.strip() == '':
        return {'error': 'empty file'}

    records = list(csv.reader(io.StringIO(csv_text)))
    # locate header: first non-empty record
    header_idx = None
    for i, rec in enumerate(records):
        if rec:
            header_idx = i
            break
    if header_idx is None:
        return {'error': 'empty file'}

    header = records[header_idx]
    colmap = {}
    for i, name in enumerate(header):
        k = name.strip().lower()
        if k not in colmap:
            colmap[k] = i
    for req in REQUIRED:
        if req.lower() not in colmap:
            return {'error': 'missing required column: %s' % req}
    ci = {req: colmap[req.lower()] for req in REQUIRED}

    def cell(rec, col):
        idx = ci[col]
        return rec[idx] if idx < len(rec) else ''

    refusals = []          # {line, reason}
    kept = []              # row dicts
    total_rows = 0

    for pos in range(header_idx + 1, len(records)):
        rec = records[pos]
        if not rec:
            continue  # blank line: not a data row
        line = pos + 1  # header-relative record numbering, header at line header_idx+1
        total_rows += 1
        d = parse_date(cell(rec, 'Date'))
        if d is None:
            refusals.append({'line': line, 'reason': 'bad date'})
            continue
        desc = cell(rec, 'Description')
        if desc.strip() == '':
            refusals.append({'line': line, 'reason': 'blank description'})
            continue
        cents = parse_amount_cents(cell(rec, 'Amount'))
        if cents is None:
            refusals.append({'line': line, 'reason': 'bad amount'})
            continue
        if cents == 0:
            refusals.append({'line': line, 'reason': 'zero amount'})
            continue
        card = cell(rec, 'Card').strip()
        if card == '':
            refusals.append({'line': line, 'reason': 'missing card'})
            continue
        kept.append({
            'line': line,
            'idx': len(kept),         # file order among kept rows
            'date': d,
            'cents': cents,           # signed
            'card': card,
            'key': merchant_key(desc),
            'refunded': False,
            'held': False,
            'base_used': False,       # already explains a held duplicate
        })

    charges = [r for r in kept if r['cents'] > 0]
    credit_rows = [r for r in kept if r['cents'] < 0]

    # ---- §4 refund matching ----
    credits_out = []  # built later (sorted by line); record match on the credit row
    for cr in sorted(credit_rows, key=lambda r: (r['date'], r['idx'])):
        amt = -cr['cents']
        best = None
        for ch in charges:
            if ch['refunded']:
                continue
            if ch['key'] != cr['key'] or ch['card'] != cr['card'] or ch['cents'] != amt:
                continue
            delta = (cr['date'] - ch['date']).days
            if delta < 0 or delta > 30:
                continue
            if best is None or (ch['date'], ch['idx']) < (best['date'], best['idx']):
                best = ch
        if best is not None:
            best['refunded'] = True
            cr['matched_line'] = best['line']
        else:
            cr['matched_line'] = None

    # ---- §5 duplicates (greedy, date order, file-order ties) ----
    live_charges = [c for c in charges if not c['refunded']]
    ordered = sorted(live_charges, key=lambda r: (r['date'], r['idx']))
    dup_pairs = []  # (held_row, base_row)
    for j, c in enumerate(ordered):
        if c['held']:
            continue
        base = None
        for p in ordered[:j]:
            if p['refunded'] or p['held'] or p['base_used']:
                continue
            if p['key'] != c['key'] or p['card'] != c['card'] or p['cents'] != c['cents']:
                continue
            delta = (c['date'] - p['date']).days
            if 0 < delta <= dup_window:
                if base is None or (p['date'], p['idx']) < (base['date'], base['idx']):
                    base = p
        if base is not None:
            c['held'] = True
            base['base_used'] = True
            dup_pairs.append((c, base))

    surviving = [c for c in charges if not c['refunded'] and not c['held']]

    # statement end: latest date over ALL kept rows (charges and credits alike)
    statement_end = max((r['date'] for r in kept), default=None)

    # ---- §6/§7 recurrence and per-merchant numbers ----
    by_key = {}
    for c in surviving:
        by_key.setdefault(c['key'], []).append(c)

    merchants = []
    for key, chs in by_key.items():
        chs = sorted(chs, key=lambda r: (r['date'], r['idx']))
        gaps = [(chs[i + 1]['date'] - chs[i]['date']).days for i in range(len(chs) - 1)]
        cadence = None
        if gaps:
            m2 = median_times2(gaps)
            if len(chs) >= 3:
                for name, lo, hi in BANDS:
                    if 2 * lo <= m2 <= 2 * hi:
                        cadence = name
                        break
            if cadence is None and len(chs) >= 2 and all(ANNUAL_LO <= g <= ANNUAL_HI for g in gaps):
                cadence = 'annual'
        if cadence is None:
            continue  # not recurring
        mult, period = CADENCE_INFO[cadence]
        first_row, last_row = chs[0], chs[-1]
        m_last_date = last_row['date']

        by_card = {}
        for c in chs:
            by_card.setdefault(c['card'], []).append(c)
        cards = []
        for card, cchs in sorted(by_card.items()):
            clast = max(cchs, key=lambda r: (r['date'], r['idx']))
            active = (m_last_date - clast['date']).days * 2 <= 3 * period
            cards.append({
                'card': card,
                'lastCents': clast['cents'],
                'lastDate': clast['date'],
                'active': active,
                'count': len(cchs),
                '_firstDate': min(c['date'] for c in cchs),
                '_lastDate': clast['date'],
            })
        annualized = mult * sum(cd['lastCents'] for cd in cards if cd['active'])
        merchants.append({
            'key': key,
            'cadence': cadence,
            'mult': mult,
            'count': len(chs),
            'firstCents': first_row['cents'],
            'lastCents': last_row['cents'],
            'firstDate': first_row['date'],
            'lastDate': m_last_date,
            'annualizedCents': annualized,
            'cards': cards,
        })

    merchants.sort(key=lambda m: (-m['annualizedCents'], m['key']))

    # ---- §8 findings ----
    creep = []
    for m in merchants:
        if m['lastCents'] * 100 > m['firstCents'] * (100 + creep_pct):
            diff = m['lastCents'] - m['firstCents']
            pct = round1(diff / m['firstCents'] * 100)
            creep.append({
                'key': m['key'],
                'firstCents': m['firstCents'],
                'lastCents': m['lastCents'],
                'pct': pct,
                'extraPerYearCents': diff * m['mult'],
            })
    creep.sort(key=lambda e: (-e['extraPerYearCents'], e['key']))

    duplicates = [{
        'key': h['key'],
        'card': h['card'],
        'amountCents': h['cents'],
        'heldDate': h['date'],
        'matchedDate': b['date'],
    } for h, b in dup_pairs]
    duplicates.sort(key=lambda d: (d['heldDate'], d['key']))

    two_card = []
    for m in merchants:
        qual = [cd for cd in m['cards'] if cd['count'] >= 3]
        if len(qual) < 2:
            continue
        overlap = False
        for i in range(len(qual)):
            for j in range(i + 1, len(qual)):
                a, b = qual[i], qual[j]
                dd = (min(a['_lastDate'], b['_lastDate'])
                      - max(a['_firstDate'], b['_firstDate'])).days
                if dd >= 45:
                    overlap = True
        if not overlap:
            continue
        active_lasts = [cd['lastCents'] for cd in m['cards'] if cd['active']]
        if active_lasts:
            waste = m['mult'] * (sum(active_lasts) - max(active_lasts))
        else:
            waste = 0
        two_card.append({
            'key': m['key'],
            'cards': sorted(cd['card'] for cd in qual),
            'wastePerYearCents': waste,
        })
    two_card.sort(key=lambda e: e['key'])

    new_subs = []
    if statement_end is not None:
        cutoff = statement_end - datetime.timedelta(days=new_window)
        for m in merchants:
            if m['firstDate'] >= cutoff:
                new_subs.append({
                    'key': m['key'],
                    'firstDate': m['firstDate'],
                    'annualizedCents': m['annualizedCents'],
                })
    new_subs.sort(key=lambda e: e['key'])

    renewals = []
    if statement_end is not None:
        limit = statement_end + datetime.timedelta(days=45)
        for m in merchants:
            if m['cadence'] != 'annual':
                continue
            expected = m['lastDate'] + datetime.timedelta(days=365)
            if expected <= limit:
                renewals.append({
                    'key': m['key'],
                    'expectedDate': expected,
                    'amountCents': m['lastCents'],
                })
    renewals.sort(key=lambda e: e['key'])

    credits_out = [{
        'line': cr['line'],
        'key': cr['key'],
        'amountCents': -cr['cents'],
        'matchedChargeLine': cr['matched_line'],
    } for cr in credit_rows]
    credits_out.sort(key=lambda e: e['line'])

    # ---- §9 waste ----
    annualized_total = sum(m['annualizedCents'] for m in merchants)
    waste_creep = sum(e['extraPerYearCents'] for e in creep)
    waste_dup = sum(h['cents'] for h, _ in dup_pairs)
    waste_two = sum(e['wastePerYearCents'] for e in two_card)
    waste_total = waste_creep + waste_dup + waste_two
    if annualized_total > 0:
        waste_pct = round1(waste_total / annualized_total * 100)
        banner = waste_total * 10 > annualized_total  # unrounded ratio > 10.0 exactly
    else:
        waste_pct = 0.0
        banner = False

    # ---- row counts ----
    n_refused = len(refusals)
    n_credits = len(credit_rows)
    n_refunded = sum(1 for c in charges if c['refunded'])
    n_held = len(dup_pairs)
    n_kept = len(surviving)

    # ---- §10 self-audit ----
    checks = []
    checks.append({'name': 'refusal rate <= 10%',
                   'pass': n_refused * 10 <= total_rows})
    recomputed_kept = total_rows - len(refusals) - len(credits_out) \
        - sum(1 for c in charges if c['refunded']) - len(duplicates)
    checks.append({'name': 'row conservation',
                   'pass': len(surviving) == recomputed_kept})
    second = 0
    for m in merchants:
        for cd in m['cards']:
            if cd['active']:
                second += m['mult'] * cd['lastCents']
    checks.append({'name': 'annualized cross-check',
                   'pass': second == annualized_total})
    explainers = [id(b) for _, b in dup_pairs]
    all_ids = {id(c) for c in charges}
    dup_ok = (len(explainers) == len(set(explainers))
              and all(e in all_ids for e in explainers)
              and all(id(h) != id(b) for h, b in dup_pairs))
    checks.append({'name': 'duplicate explainers',
                   'pass': dup_ok})
    self_pass = all(c['pass'] for c in checks)

    def ser_merchant(m):
        return {
            'key': m['key'],
            'cadence': m['cadence'],
            'count': m['count'],
            'firstCents': m['firstCents'],
            'lastCents': m['lastCents'],
            'firstDate': iso(m['firstDate']),
            'lastDate': iso(m['lastDate']),
            'annualizedCents': m['annualizedCents'],
            'cards': [{
                'card': cd['card'],
                'lastCents': cd['lastCents'],
                'lastDate': iso(cd['lastDate']),
                'active': cd['active'],
                'count': cd['count'],
            } for cd in m['cards']],
        }

    out = {
        'rows': {'total': total_rows, 'kept': n_kept, 'refused': n_refused,
                 'credits': n_credits, 'refunded': n_refunded, 'held': n_held},
        'refusals': sorted(refusals, key=lambda r: r['line']),
        'merchants': [ser_merchant(m) for m in merchants],
        'creep': creep,
        'duplicates': [{
            'key': d['key'], 'card': d['card'], 'amountCents': d['amountCents'],
            'heldDate': iso(d['heldDate']), 'matchedDate': iso(d['matchedDate']),
        } for d in duplicates],
        'twoCard': two_card,
        'newSubs': [{'key': e['key'], 'firstDate': iso(e['firstDate']),
                     'annualizedCents': e['annualizedCents']} for e in new_subs],
        'renewals': [{'key': e['key'], 'expectedDate': iso(e['expectedDate']),
                      'amountCents': e['amountCents']} for e in renewals],
        'credits': credits_out,
        'totals': {'annualizedCents': annualized_total,
                   'wasteCreepCents': waste_creep,
                   'wasteDupCents': waste_dup,
                   'wasteTwoCardCents': waste_two,
                   'wasteTotalCents': waste_total,
                   'wastePct': waste_pct},
        'banner': banner,
        'selfAudit': {'pass': self_pass, 'checks': checks},
        'statementEnd': iso(statement_end),
    }

    if not self_pass:
        out['merchants'] = []
        out['creep'] = []
        out['duplicates'] = []
        out['twoCard'] = []
        out['newSubs'] = []
        out['renewals'] = []
        out['credits'] = []
        out['totals'] = None
        out['banner'] = False
        out['withheld'] = True

    return out


def main(argv):
    if len(argv) < 2:
        print('usage: python3 checker.py <csvfile> [creepPct dupWindow newWindow]',
              file=sys.stderr)
        return 2
    path = argv[1]
    creep_pct, dup_window, new_window = 5, 3, 60
    if len(argv) >= 5:
        creep_pct, dup_window, new_window = int(argv[2]), int(argv[3]), int(argv[4])
    try:
        with open(path, 'r', encoding='utf-8-sig', newline='') as f:
            text = f.read()
    except OSError as e:
        print(json.dumps({'error': str(e)}))
        return 1
    result = audit(text, creep_pct, dup_window, new_window)
    print(json.dumps(result, sort_keys=False))
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))
