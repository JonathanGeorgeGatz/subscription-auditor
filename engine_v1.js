/* engine_v1.js — THE FIRST BUILD, kept exactly as it shipped, wrong on purpose.
   The lies are annotated. DO NOT USE THIS FOR REAL DECISIONS — it is in the kit so you
   can watch a plausible-looking build be wrong. Compare with engine.js (the law). */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.SubAuditV1 = factory();
})(typeof self !== "undefined" ? self : this, function () {
  function audit(csvText) {
    const lines = csvText.split(/\r?\n/).filter(l => l.trim() !== "");
    const out = { subs: [], totalYearCents: 0, verdict: "Subscriptions look stable.", refundsCents: 0 };
    const groups = new Map();
    for (let i = 1; i < lines.length; i++) {
      const p = lines[i].split(",");           // LIE #4's neighbour: no real CSV parsing
      if (p.length < 4) continue;
      const amt = parseFloat(String(p[2]).replace(/[$,]/g, ""));
      if (isNaN(amt)) continue;                // LIE #4: unreadable rows vanish silently
      const desc = p[1].trim();
      if (!desc) continue;                     // (blank rows vanish silently too)
      if (amt < 0) { out.refundsCents += Math.round(-amt * 100); continue; } // LIE #3 (part 1)
      if (!groups.has(desc)) groups.set(desc, []);
      groups.get(desc).push({ date: p[0], cents: Math.round(amt * 100) });
    }
    for (const [desc, chs] of groups) {
      if (chs.length < 2) continue;            // LIE #1: grouping by the RAW descriptor.
      // "LUMAPRESS *PRO INV202601" and "LUMAPRESS *PRO 884-220-1180" count as different
      // products, so the 50% price creep never shows up anywhere.
      const latest = chs[chs.length - 1].cents;
      const year = latest * 12;                // LIE #2: everything is "monthly". The $1,188
      // annual CRM becomes a $14,256-a-year subscription; the $150 quarterly backup
      // becomes $1,800; the $12 weekly social tool shrinks to $144.
      out.subs.push({ desc, charges: chs.length, latestCents: latest, yearCents: year });
      out.totalYearCents += year;
    }
    out.totalYearCents -= out.refundsCents;    // LIE #3 (part 2): refunds "discount" the
    // software bill — and the duplicate charge simply counts twice, unflagged.
    out.subs.sort((a, b) => b.yearCents - a.yearCents);
    // LIE #5: there are no checks. The verdict is green no matter what the data says.
    return out;
  }
  return { audit };
});
