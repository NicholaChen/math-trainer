// Turns the answer log into the numbers on the Progress page. No DOM access.
(function (root) {
  'use strict';
  const E = typeof module !== 'undefined' && module.exports ? require('./engine.js') : root.Engine;
  const DAY = 86400000;

  const read = (log) => log.map(([t, op, a, b, ms, miss, review]) => ({ t, op, a, b, ms, miss, review, skill: E.skillOf(op, a, b) }));
  const mean = (xs) => xs.reduce((s, x) => s + x, 0) / xs.length;
  function quantile(xs, p) {
    if (!xs.length) return NaN;
    const s = [...xs].sort((x, y) => x - y), i = (s.length - 1) * p, lo = Math.floor(i);
    return s[lo] + (s[Math.min(lo + 1, s.length - 1)] - s[lo]) * (i - lo);
  }
  const median = (xs) => quantile(xs, 0.5);

  function dayStart(t) { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); }
  function addDays(t, n) { const d = new Date(t); d.setDate(d.getDate() + n); return d.getTime(); }

  // days: 1 = today, 7 = today and the six days before it, 0 = everything
  function filter(rows, { op = 'all', days = 0 } = {}, now = Date.now()) {
    const from = days ? addDays(dayStart(now), 1 - days) : -Infinity;
    return rows.filter((r) => r.t >= from && (op === 'all' || r.op === op));
  }

  function summary(rows) {
    const ms = rows.map((r) => r.ms);
    return {
      n: rows.length, median: median(ms), q1: quantile(ms, 0.25), q3: quantile(ms, 0.75),
      accuracy: rows.length ? 1 - mean(rows.map((r) => r.miss)) : NaN,
      time: ms.reduce((s, x) => s + x, 0),
    };
  }

  // Speed over time, corrected for question type. The trainer serves more of what
  // you are slow at, so raw averages look worse the better it targets you. Each
  // answer is instead compared with your usual time for its own type. Reviews are
  // left out because they are your hardest questions by design.
  function trend(rows, maxPoints = 30, minSize = 10) {
    const use = rows.filter((r) => !r.review);
    if (use.length < minSize * 2) return { points: [], change: null, have: use.length, need: minSize * 2 };
    const bySkill = {};
    for (const r of use) (bySkill[r.skill] = bySkill[r.skill] || []).push(Math.log(r.ms));
    const base = {};
    for (const k in bySkill) base[k] = mean(bySkill[k]);
    const level = mean(use.map((r) => Math.log(r.ms)));
    const adjusted = use.map((r) => Math.log(r.ms) - base[r.skill] + level);

    const count = Math.min(maxPoints, Math.floor(use.length / minSize));
    const points = [];
    for (let i = 0; i < count; i++) {
      const from = Math.floor(i * use.length / count), to = Math.floor((i + 1) * use.length / count);
      points.push({ ms: Math.exp(mean(adjusted.slice(from, to))), from: from + 1, to, start: use[from].t, end: use[to - 1].t });
    }

    // First third against last third, claimed only when it clears twice the standard error.
    let change = null;
    const third = Math.floor(use.length / 3);
    if (third >= 15) {
      const x = adjusted.slice(0, third), y = adjusted.slice(-third);
      const variance = (v) => { const m = mean(v); return v.reduce((s, z) => s + (z - m) ** 2, 0) / (v.length - 1); };
      const diff = mean(y) - mean(x), se = Math.sqrt(variance(x) / third + variance(y) / third);
      change = { ratio: Math.exp(diff), clear: Math.abs(diff) > 2 * se };
    }
    return { points, change, have: use.length, need: minSize * 2 };
  }

  function cells(rows, place) {
    const map = {};
    for (const r of rows) {
      const p = place(r);
      const c = map[p] || (map[p] = { ms: [], miss: 0 });
      c.ms.push(r.ms); c.miss += r.miss;
    }
    for (const k in map) map[k] = { n: map[k].ms.length, ms: median(map[k].ms), miss: map[k].miss };
    return map;
  }

  // Rows: the times table (2 to 12, then 13+). Columns: size of the other number.
  function timesMap(rows) {
    const use = rows.filter((r) => r.op === 'mul' || r.op === 'div');
    const cols = ['1–9', '10s', '20s', '30s', '40s', '50s', '60s', '70s', '80s', '90+'];
    const table = (r) => (r.op === 'mul' ? Math.min(r.a, r.b) : r.a);
    const other = (r) => (r.op === 'mul' ? Math.max(r.a, r.b) : r.b);
    const map = cells(use, (r) => `${Math.min(13, table(r))},${Math.min(9, Math.floor(other(r) / 10))}`);
    const lines = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
    if (use.some((r) => table(r) < 2)) lines.unshift(1);
    if (use.some((r) => table(r) > 12)) lines.push(13);
    return { n: use.length, cols, rows: lines.map((t) => ({ label: t === 13 ? '13+' : '×' + t, cells: cols.map((_, c) => map[`${t},${c}`] || null) })) };
  }

  // Rows and columns: the two ones digits being added (or, in subtraction, un-added).
  function digitMap(rows) {
    const use = rows.filter((r) => r.op === 'add' || r.op === 'sub');
    const map = cells(use, (r) => { const x = r.a % 10, y = r.b % 10; return `${Math.max(x, y)},${Math.min(x, y)}`; });
    const digits = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
    return { n: use.length, cols: digits.map(String), rows: digits.map((y) => ({ label: String(y), cells: digits.map((x) => (x > y ? undefined : map[`${y},${x}`] || null)) })) };
  }

  function histogram(rows) {
    if (!rows.length) return [];
    const ms = rows.map((r) => r.ms), top = quantile(ms, 0.97);
    const step = [250, 500, 1000, 2000, 5000].find((s) => top / s <= 16) || 5000;
    const count = Math.max(4, Math.ceil(top / step) + 1);
    const bins = Array.from({ length: count }, (_, i) => ({ from: i * step, to: i === count - 1 ? Infinity : (i + 1) * step, n: 0 }));
    for (const x of ms) bins[Math.min(count - 1, Math.floor(x / step))].n++;
    return bins;
  }

  function perDay(rows, days, now = Date.now()) {
    const today = dayStart(now), out = [], at = {};
    for (let i = days - 1; i >= 0; i--) { const d = { day: addDays(today, -i), n: 0, ms: 0 }; out.push(d); at[d.day] = d; }
    for (const r of rows) { const d = at[dayStart(r.t)]; if (d) { d.n++; d.ms += r.ms; } }
    return out;
  }

  function byType(rows) {
    const groups = {};
    for (const r of rows) (groups[r.skill] = groups[r.skill] || []).push(r);
    return Object.entries(groups).map(([skill, rs]) => ({ skill, ...summary(rs) }));
  }

  const api = { DAY, read, quantile, median, filter, summary, trend, timesMap, digitMap, histogram, perDay, byType };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Stats = api;
})(this);
