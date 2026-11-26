/* engine_v2.js — THE REBUILD THAT ACCUSES EVERYONE, kept exactly as it shipped, wrong on
   purpose. The lies are annotated. DO NOT USE THIS FOR REAL DECISIONS — it looks rigorous
   and roughly doubles the real waste number. Compare with engine.js (the law). */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.SubAuditV2 = factory();
})(typeof self !== "undefined" ? self : this, function () {
  function key(desc) {
    const up = desc.toUpperCase().replace(/[*#]/g, " ");
    const t = up.split(/\s+/).filter(x => x && !/[0-9]/.test(x));
    return t.length ? t.join(" ") : desc.trim().toUpperCase();
  }
  function ep(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s.trim());
    if (!m) return null;
    return Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86400000;
  }
  function audit(csvText) {
    const lines = csvText.split(/\r?\n/).filter(l => l.trim() !== "");
    const rows = [];
    for (let i = 1; i < lines.length; i++) {
      const p = lines[i].split(",");
      if (p.length < 4) continue;
      const amt = parseFloat(String(p[2]).replace(/[$,]/g, ""));
      const e = ep(p[0]);
      if (isNaN(amt) || e === null || !p[1].trim()) continue; // bad rows still vanish silently
      rows.push({ e, date: p[0].trim(), key: key(p[1]), cents: Math.round(Math.abs(amt) * 100), card: (p[3] || "").trim(), credit: amt < 0 });
      // LIE #3 lives in Math.abs: a REFUND is just another charge to v2. The refunded
      // $240 workshop comes back from the dead as "a subscription".
    }
    rows.sort((a, b) => a.e - b.e);
    const groups = new Map();
    for (const r of rows) { if (!groups.has(r.key)) groups.set(r.key, []); groups.get(r.key).push(r); }
    const out = { accusations: [], missed: [], doubleBilled: [], duplicates: [], creep: [], wasteYearCents: 0, verdict: "" };
    for (const [k, chs] of groups) {
      if (chs.length < 2) continue;
      const first = chs[0], last = chs[chs.length - 1];
      // LIE #1: every subscription is assumed MONTHLY. A quarterly or annual service
      // "misses" most of its months.
      const months = Math.round((last.e - first.e) / 30);
      const missed = months - (chs.length - 1);
      if (missed > 1) out.missed.push({ key: k, missed, note: "expected monthly" });
      // LIE #2: two cards EVER = two accounts. A card replacement (old card stops, new
      // card starts) is flagged and billed as a year of double payment.
      const cards = [...new Set(chs.map(c => c.card))];
      if (cards.length > 1) {
        const w = last.cents * 12;
        out.doubleBilled.push({ key: k, cards, wasteYearCents: w });
        out.wasteYearCents += w;
      }
      // LIE #4: the duplicate window is hardcoded to 7 days — which flags every WEEKLY
      // subscription's normal rhythm as duplicate billing, charge after charge.
      for (let i = 1; i < chs.length; i++) {
        if (chs[i].cents === chs[i - 1].cents && chs[i].e - chs[i - 1].e <= 7) {
          out.duplicates.push({ key: k, date: chs[i].date, amountCents: chs[i].cents });
          out.wasteYearCents += chs[i].cents;
        }
      }
      // creep: any increase at all, including noise (no dial, no judgment)
      if (last.cents > first.cents) {
        const extra = (last.cents - first.cents) * 12;
        out.creep.push({ key: k, firstCents: first.cents, lastCents: last.cents, extraYearCents: extra });
        out.wasteYearCents += extra;
      }
    }
    out.missed.sort((a, b) => b.missed - a.missed);
    out.doubleBilled.sort((a, b) => b.wasteYearCents - a.wasteYearCents);
    out.verdict = "$" + (out.wasteYearCents / 100).toFixed(2) + " is being stolen from you by your software vendors.";
    // LIE #5: no self-check of any kind, and the verdict blames "vendors" for what is
    // mostly v2's own arithmetic.
    return out;
  }
  return { audit };
});
