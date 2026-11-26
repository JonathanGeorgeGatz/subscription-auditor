/* The Subscription Auditor - engine (the law). Pure function, no DOM, no network.
   audit(csvText, {creepPct, dupWindow, newWindow}) -> result object per SPEC.md */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.SubAudit = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // ---------- CSV ----------
  function parseCSV(text) {
    const rows = []; let row = [], field = "", inQ = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (inQ) {
        if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else inQ = false; }
        else field += c;
      } else if (c === '"') inQ = true;
      else if (c === ",") { row.push(field); field = ""; }
      else if (c === "\n" || c === "\r") {
        if (c === "\r" && text[i + 1] === "\n") i++;
        row.push(field); field = "";
        if (row.length > 1 || row[0] !== "") rows.push(row);
        row = [];
      } else field += c;
    }
    if (field !== "" || row.length) { row.push(field); if (row.length > 1 || row[0] !== "") rows.push(row); }
    return rows;
  }

  // ---------- dates ----------
  const DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  function leap(y) { return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0; }
  function parseDate(s) {
    s = s.trim();
    let y, m, d, mm;
    if ((mm = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s))) { y = +mm[1]; m = +mm[2]; d = +mm[3]; }
    else if ((mm = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s))) { m = +mm[1]; d = +mm[2]; y = +mm[3]; }
    else return null;
    if (m < 1 || m > 12 || d < 1) return null;
    const max = m === 2 && leap(y) ? 29 : DAYS[m - 1];
    if (d > max) return null;
    return { y, m, d };
  }
  function epochDays(dt) { // days since 1970-01-01, pure integer civil arithmetic
    let { y, m, d } = dt;
    y -= m <= 2 ? 1 : 0;
    const era = Math.floor(y / 400);
    const yoe = y - era * 400;
    const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
    const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
    return era * 146097 + doe - 719468;
  }
  function iso(dt) {
    const p = (n, w) => String(n).padStart(w, "0");
    return p(dt.y, 4) + "-" + p(dt.m, 2) + "-" + p(dt.d, 2);
  }
  function fromEpoch(z) { // inverse of epochDays
    z += 719468;
    const era = Math.floor(z / 146097);
    const doe = z - era * 146097;
    const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
    const y = yoe + era * 400;
    const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
    const mp = Math.floor((5 * doy + 2) / 153);
    const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
    const m = mp + (mp < 10 ? 3 : -9);
    return { y: y + (m <= 2 ? 1 : 0), m, d };
  }

  // ---------- amounts ----------
  function parseAmount(s) { // -> cents (int) or null
    s = s.trim().replace(/\$/g, "").replace(/,/g, "");
    const mm = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(s);
    if (!mm) return null;
    const sign = mm[1] === "-" ? -1 : 1;
    const frac = (mm[3] || "").padEnd(2, "0");
    return sign * (parseInt(mm[2], 10) * 100 + parseInt(frac || "0", 10));
  }

  // ---------- merchant key ----------
  function merchantKey(desc) {
    const up = desc.toUpperCase().replace(/[*#]/g, " ");
    const toks = up.split(/\s+/).filter(t => t && !/[0-9]/.test(t));
    const key = toks.join(" ");
    return key !== "" ? key : desc.trim().toUpperCase();
  }

  const BANDS = [["weekly", 5, 9, 52, 7], ["monthly", 24, 38, 12, 30], ["quarterly", 76, 104, 4, 91], ["annual", 330, 400, 1, 365]];
  function bandOf(median) {
    for (const [name, lo, hi, mult, period] of BANDS) if (median >= lo && median <= hi) return { name, mult, period };
    return null;
  }
  function round1(x) { return Math.floor(x * 10 + 0.5) / 10; }

  function audit(csvText, opts) {
    const creepPct = opts && opts.creepPct !== undefined ? opts.creepPct : 5;
    const dupWindow = opts && opts.dupWindow !== undefined ? opts.dupWindow : 3;
    const newWindow = opts && opts.newWindow !== undefined ? opts.newWindow : 60;

    const raw = parseCSV(csvText);
    if (!raw.length) return { error: "empty file" };
    const hdr = raw[0].map(h => h.trim().toLowerCase());
    const col = { date: hdr.indexOf("date"), desc: hdr.indexOf("description"), amt: hdr.indexOf("amount"), card: hdr.indexOf("card") };
    const NAMES = [["date", "Date"], ["desc", "Description"], ["amt", "Amount"], ["card", "Card"]];
    for (const [k, nm] of NAMES) if (col[k] < 0) return { error: "missing required column: " + nm };

    const refusals = [], kept = [];
    for (let i = 1; i < raw.length; i++) {
      const line = i + 1; // 1-based file line (header is line 1)
      const r = raw[i];
      const dateS = (r[col.date] || ""), descS = (r[col.desc] || ""), amtS = (r[col.amt] || ""), cardS = (r[col.card] || "");
      const dt = parseDate(dateS);
      if (!dt) { refusals.push({ line, reason: "bad date" }); continue; }
      if (descS.trim() === "") { refusals.push({ line, reason: "blank description" }); continue; }
      const cents = parseAmount(amtS);
      if (cents === null) { refusals.push({ line, reason: "bad amount" }); continue; }
      if (cents === 0) { refusals.push({ line, reason: "zero amount" }); continue; }
      if (cardS.trim() === "") { refusals.push({ line, reason: "missing card" }); continue; }
      kept.push({
        line, dt, ep: epochDays(dt), desc: descS.trim(), key: merchantKey(descS),
        cents, card: cardS.trim(), credit: cents < 0, refunded: false, held: false, idx: kept.length
      });
    }
    const totalRows = raw.length - 1;

    // statement end over kept rows
    let endEp = null, endDt = null;
    for (const k of kept) if (endEp === null || k.ep > endEp) { endEp = k.ep; endDt = k.dt; }

    const byDate = (a, b) => a.ep - b.ep || a.idx - b.idx;

    // refunds
    const creditsOut = [];
    const credits = kept.filter(k => k.credit).sort(byDate);
    const chargesAll = kept.filter(k => !k.credit).sort(byDate);
    for (const c of credits) {
      let match = null;
      for (const ch of chargesAll) {
        if (ch.refunded || ch.key !== c.key || ch.card !== c.card || ch.cents !== -c.cents) continue;
        if (ch.ep <= c.ep && c.ep - ch.ep <= 30) { match = ch; break; }
      }
      if (match) match.refunded = true;
      creditsOut.push({ line: c.line, key: c.key, amountCents: -c.cents, matchedChargeLine: match ? match.line : null });
    }

    // duplicates (greedy, date order)
    const dupOut = [];
    const live = chargesAll.filter(ch => !ch.refunded);
    const usedAsBase = new Set();
    for (const ch of live) {
      if (ch.held) continue;
      let base = null;
      for (const prior of live) {
        if (prior === ch) break;
        if (prior.held || usedAsBase.has(prior) || prior.key !== ch.key || prior.card !== ch.card || prior.cents !== ch.cents) continue;
        const delta = ch.ep - prior.ep;
        if (delta > 0 && delta <= dupWindow) { base = prior; break; }
      }
      if (base) {
        ch.held = true; usedAsBase.add(base);
        dupOut.push({ key: ch.key, card: ch.card, amountCents: ch.cents, heldDate: iso(ch.dt), matchedDate: iso(base.dt), heldLine: ch.line, baseLine: base.line });
      }
    }

    // recurrence
    const byKey = new Map();
    for (const ch of live) {
      if (ch.held) continue;
      if (!byKey.has(ch.key)) byKey.set(ch.key, []);
      byKey.get(ch.key).push(ch);
    }
    const merchants = [], creepOut = [], twoCardOut = [], newOut = [], renewOut = [];
    let annualizedTotal = 0, annualizedTotal2 = 0, wasteCreep = 0, wasteTwoCard = 0;

    for (const [key, listRaw] of byKey) {
      const list = listRaw.slice().sort(byDate);
      const gaps = [];
      for (let i = 1; i < list.length; i++) gaps.push(list[i].ep - list[i - 1].ep);
      let cad = null;
      if (list.length >= 3 && gaps.length) {
        const g = gaps.slice().sort((a, b) => a - b);
        const n = g.length;
        const median = n % 2 ? g[(n - 1) / 2] : (g[n / 2 - 1] + g[n / 2]) / 2;
        const b = bandOf(median);
        if (b && b.name !== "annual") cad = b;
      }
      if (!cad && list.length >= 2 && gaps.length && gaps.every(g => g >= 330 && g <= 400))
        cad = { name: "annual", mult: 1, period: 365 };
      if (!cad) continue;

      const first = list[0], last = list[list.length - 1];
      // per card
      const cardMap = new Map();
      for (const ch of list) {
        if (!cardMap.has(ch.card)) cardMap.set(ch.card, []);
        cardMap.get(ch.card).push(ch);
      }
      const cards = [];
      let activeSum = 0, activeMax = 0, nActive = 0;
      for (const [card, chs] of cardMap) {
        const cl = chs[chs.length - 1]; // list already date-sorted
        const cf = chs[0];
        const active = last.ep - cl.ep <= 1.5 * cad.period;
        if (active) { activeSum += cl.cents; if (cl.cents > activeMax) activeMax = cl.cents; nActive++; }
        cards.push({ card, lastCents: cl.cents, lastDate: iso(cl.dt), firstEp: cf.ep, lastEp: cl.ep, active, count: chs.length });
      }
      cards.sort((a, b) => (a.card < b.card ? -1 : a.card > b.card ? 1 : 0));
      const annualized = cad.mult * activeSum;
      annualizedTotal += annualized;
      for (const c of cards) if (c.active) annualizedTotal2 += cad.mult * c.lastCents;

      merchants.push({
        key, cadence: cad.name, count: list.length,
        firstCents: first.cents, lastCents: last.cents, firstDate: iso(first.dt), lastDate: iso(last.dt),
        annualizedCents: annualized,
        cards: cards.map(c => ({ card: c.card, lastCents: c.lastCents, lastDate: c.lastDate, active: c.active, count: c.count }))
      });

      // creep
      if (last.cents * 100 > first.cents * (100 + creepPct)) {
        const extra = (last.cents - first.cents) * cad.mult;
        wasteCreep += extra;
        creepOut.push({ key, firstCents: first.cents, lastCents: last.cents, pct: round1((last.cents - first.cents) / first.cents * 100), extraPerYearCents: extra });
      }
      // two-card
      const big = cards.filter(c => c.count >= 3);
      let overlapped = false;
      for (let a = 0; a < big.length && !overlapped; a++)
        for (let b = a + 1; b < big.length; b++) {
          const ov = Math.min(big[a].lastEp, big[b].lastEp) - Math.max(big[a].firstEp, big[b].firstEp);
          if (ov >= 45) { overlapped = true; break; }
        }
      if (big.length >= 2 && overlapped) {
        const waste = cad.mult * (activeSum - activeMax);
        wasteTwoCard += waste;
        twoCardOut.push({ key, cards: big.map(c => c.card).sort(), wastePerYearCents: waste });
      }
      // new
      if (endEp !== null && first.ep >= endEp - newWindow)
        newOut.push({ key, firstDate: iso(first.dt), annualizedCents: annualized });
      // renewal
      if (cad.name === "annual" && endEp !== null && last.ep + 365 <= endEp + 45)
        renewOut.push({ key, expectedDate: iso(fromEpoch(last.ep + 365)), amountCents: last.cents });
    }

    const wasteDup = dupOut.reduce((s, d) => s + d.amountCents, 0);
    const wasteTotal = wasteCreep + wasteDup + wasteTwoCard;
    const wastePct = annualizedTotal > 0 ? round1(wasteTotal / annualizedTotal * 100) : 0;
    const banner = annualizedTotal > 0 && wasteTotal * 10 > annualizedTotal; // integer-exact "> 10.0%"

    // self-audit
    const checks = [];
    const refundedN = chargesAll.filter(c => c.refunded).length;
    const heldN = dupOut.length;
    const keptCharges = live.filter(c => !c.held).length;
    checks.push({ name: "refusal rate <= 10%", pass: totalRows === 0 ? false : refusals.length * 10 <= totalRows });
    checks.push({ name: "row conservation", pass: keptCharges === totalRows - refusals.length - credits.length - refundedN - heldN });
    checks.push({ name: "annualized cross-check", pass: annualizedTotal === annualizedTotal2 });
    const baseLines = dupOut.map(d => d.baseLine);
    checks.push({ name: "duplicate explainers", pass: new Set(baseLines).size === baseLines.length && dupOut.every(d => d.baseLine !== d.heldLine) });
    const auditPass = checks.every(c => c.pass);

    // sort outputs
    refusals.sort((a, b) => a.line - b.line);
    merchants.sort((a, b) => b.annualizedCents - a.annualizedCents || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    creepOut.sort((a, b) => b.extraPerYearCents - a.extraPerYearCents || (a.key < b.key ? -1 : 1));
    dupOut.sort((a, b) => (a.heldDate < b.heldDate ? -1 : a.heldDate > b.heldDate ? 1 : a.key < b.key ? -1 : 1));
    const byKeySort = (a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
    twoCardOut.sort(byKeySort); newOut.sort(byKeySort); renewOut.sort(byKeySort);
    creditsOut.sort((a, b) => a.line - b.line);

    const result = {
      rows: { total: totalRows, kept: keptCharges, refused: refusals.length, credits: credits.length, refunded: refundedN, held: heldN },
      refusals,
      merchants,
      creep: creepOut,
      duplicates: dupOut.map(d => ({ key: d.key, card: d.card, amountCents: d.amountCents, heldDate: d.heldDate, matchedDate: d.matchedDate })),
      twoCard: twoCardOut,
      newSubs: newOut,
      renewals: renewOut,
      credits: creditsOut,
      totals: {
        annualizedCents: annualizedTotal, wasteCreepCents: wasteCreep, wasteDupCents: wasteDup,
        wasteTwoCardCents: wasteTwoCard, wasteTotalCents: wasteTotal, wastePct
      },
      banner,
      selfAudit: { pass: auditPass, checks },
      statementEnd: endDt ? iso(endDt) : null
    };
    if (!auditPass) {
      // findings withheld: refusals + self-audit stay, everything else emptied
      result.merchants = []; result.creep = []; result.duplicates = []; result.twoCard = [];
      result.newSubs = []; result.renewals = []; result.credits = [];
      result.totals = null; result.banner = false; result.withheld = true;
    }
    return result;
  }

  return { audit, merchantKey, parseAmount, parseDate };
});
