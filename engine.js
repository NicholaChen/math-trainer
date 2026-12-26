// Adaptive question engine. No DOM access in here, so it can be tested on its own.
//
// Two layers of memory:
//   skills - average speed and miss rate per question type ("x7, 13 and up, one
//            carry"). Weak types are asked more often.
//   cards  - questions you were slow on or missed. Each comes back after about 4,
//            12, then 40 questions. The first two returns are similar questions, so
//            you practice the method rather than memorize one answer; the last is
//            the original. Small facts such as 7 x 8 always return as themselves.
(function (root) {
  'use strict';

  const DEFAULT_SETTINGS = {
    ops: { add: true, sub: true, mul: true, div: true },
    add: { a: [2, 100], b: [2, 100] },
    mul: { a: [2, 12], b: [2, 100] },
  };

  const FLAG_AT = 1.5;          // flagged when this many times slower than expected
  const FLAG_AT_NEW = 2.5;      // stricter while a question type is still unfamiliar
  const TARGET_AT = 1.2;        // a review must come in under expected x this
  const GAPS = [4, 12, 40];     // questions to wait before each return
  const MAX_CARDS = 20;         // few enough that every one returns on time
  const MAX_PER_SKILL = 3;      // similar questions cover for each other
  const MAX_MS = 30000;
  const DEFAULT_PACE = 3000;
  const MAX_LOG = 6000;         // answers kept for the Progress page
  const WARMUP = 8;             // answers needed before slowness means anything

  const clone = (x) => JSON.parse(JSON.stringify(x));
  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

  function newState() {
    return { v: 1, settings: clone(DEFAULT_SETTINGS), n: 0, cleared: 0, skills: {}, cards: {}, recent: [], log: [] };
  }

  // ---- Questions ----

  function makeQuestion(op, a, b, flip) {
    if (op === 'add' || op === 'mul') {
      const lo = Math.min(a, b), hi = Math.max(a, b);
      const sign = op === 'add' ? '+' : '×';
      return {
        op, a, b, key: `${op}:${lo},${hi}`,
        text: flip ? `${b} ${sign} ${a}` : `${a} ${sign} ${b}`,
        answer: op === 'add' ? a + b : a * b,
        skill: skillOf(op, a, b),
      };
    }
    const whole = op === 'sub' ? a + b : a * b;
    return {
      op, a, b, key: `${op}:${a},${b}`,
      text: `${whole} ${op === 'sub' ? '−' : '÷'} ${a}`,
      answer: b,
      skill: skillOf(op, a, b),
    };
  }

  function skillOf(op, a, b) {
    if (op === 'add' || op === 'sub') {
      // a + b carries exactly when (a + b) - a borrows.
      let carry = false, x = a, y = b, c = 0;
      while (x > 0 || y > 0) {
        c = (x % 10) + (y % 10) + c >= 10 ? 1 : 0;
        if (c) carry = true;
        x = Math.floor(x / 10); y = Math.floor(y / 10);
      }
      const small = Math.min(a, b) < 10 ? 1 : 2;
      return `${op}|${small}|${carry ? 'c' : 'n'}`;
    }
    const f = op === 'mul' ? Math.min(a, b) : a;
    const other = op === 'mul' ? Math.max(a, b) : b;
    return `${op}|${f > 12 ? '13+' : f}|${other > 12 ? 'l' + carries(f, other) : 's'}`;
  }

  // Steps that need a carry when working out table x other in parts:
  // 7 x 89 = 560 + 63 has two (the 6 in 63 joins the 6 in 560, which spills over).
  function carries(table, other) {
    const ones = other % 10, tens = Math.floor(other / 10);
    if (table === 10 || ones === 0) return 0;
    if (table === 11) return ones + (tens % 10) > 9 ? 1 : 0; // the add-the-neighbors shortcut
    if (table * ones < 10) return 0;
    return ((table * tens) % 10) + Math.floor((table * ones) / 10) > 9 ? 2 : 1;
  }

  function skillLabel(id) {
    const [op, x, y] = id.split('|');
    if (op === 'add') return `Add ${x === '1' ? 'a single digit' : 'two-digit numbers'}, ${y === 'c' ? 'carrying' : 'no carrying'}`;
    if (op === 'sub') return `Subtract${x === '1' ? ' with a single digit' : ' two-digit numbers'}, ${y === 'c' ? 'borrowing' : 'no borrowing'}`;
    const size = y === 's' ? '12 or less' : '13 and up, ' + ['no carrying', 'one carry', 'two carries'][y[1]];
    if (op === 'mul') return `Multiply by ${x}, other number ${size}`;
    return `Divide by ${x}, answer ${size}`;
  }

  function randInt([lo, hi], rng) { return lo + Math.floor(rng() * (hi - lo + 1)); }

  function randomQuestion(settings, op, rng) {
    const r = op === 'add' || op === 'sub' ? settings.add : settings.mul;
    let a = randInt(r.a, rng);
    if (op === 'div' && a === 0) a = Math.max(1, r.a[1]);
    return makeQuestion(op, a, randInt(r.b, rng), rng() < 0.5);
  }

  function fits(card, settings) {
    if (!settings.ops[card.op]) return false;
    const r = card.op === 'add' || card.op === 'sub' ? settings.add : settings.mul;
    const within = (x, [lo, hi]) => x >= lo && x <= hi;
    return within(card.a, r.a) && within(card.b, r.b);
  }

  // A question of the same type and about the same size as a card, or null.
  function similarTo(card, state, prevKey, rng) {
    const home = skillOf(card.op, card.a, card.b);
    if (home.endsWith('|s')) return null;
    const recent = new Set(state.log.slice(-40).map((r) => makeQuestion(r[1], r[2], r[3]).key));
    const addLike = card.op === 'add' || card.op === 'sub';
    const near = (x) => x + Math.floor(rng() * 31) - 15;
    let spare = null;
    for (let i = 0; i < 150; i++) {
      let { a, b } = card;
      if (addLike) { a = near(a); b = near(b); }
      else if (card.op === 'mul' && a > b) a = near(a);
      else b = near(b);
      if (a < 1 || b < 1 || !fits({ op: card.op, a, b }, state.settings) || skillOf(card.op, a, b) !== home) continue;
      const q = makeQuestion(card.op, a, b, rng() < 0.5);
      if (q.key === card.key || q.key === prevKey || state.cards[q.key]) continue;
      if (!recent.has(q.key)) return q;
      spare = q;
    }
    return spare;
  }

  // ---- Speed model ----

  // Typical pace: geometric mean over question types, each counted once, so
  // drilling weak types does not drag the baseline down with it.
  function overallPace(state) {
    const all = Object.values(state.skills);
    if (!all.length) return DEFAULT_PACE;
    return Math.exp(all.reduce((sum, s) => sum + s.log, 0) / all.length);
  }

  // How long this type of question should take you, leaning toward your overall pace.
  function expected(state, skill) {
    const overall = overallPace(state);
    const s = state.skills[skill];
    if (!s || s.n < 3) return overall;
    return Math.exp(0.7 * s.log + 0.3 * Math.log(overall));
  }

  function skillWeight(state, skill, overall) {
    const s = state.skills[skill];
    if (!s || s.n < 3) return 1.5;
    const relative = Math.exp(s.log) / overall;
    return clamp(relative * relative * (1 + 3 * s.miss), 0.25, 6);
  }

  // ---- Choosing ----

  function weightedPick(items, weightOf, rng) {
    const weights = items.map(weightOf);
    let r = rng() * weights.reduce((x, y) => x + y, 0);
    for (let i = 0; i < items.length; i++) if ((r -= weights[i]) < 0) return items[i];
    return items[items.length - 1];
  }

  function nextQuestion(state, prev, rng = Math.random) {
    const { settings } = state;
    const prevKey = prev && prev.key;

    const due = Object.values(state.cards)
      .filter((c) => c.due <= state.n && c.key !== prevKey && !(prev && prev.card === c.key) && fits(c, settings));
    // Never let reviews take over: they settle at around 40% of questions.
    if (due.length && rng() < (prev && prev.reason === 'review' ? 0.25 : 0.55)) {
      const c = due.sort((x, y) => x.due - y.due)[0]; // longest wait first, so none is starved
      const similar = c.box < GAPS.length - 1 ? similarTo(c, state, prevKey, rng) : null;
      return { ...(similar || makeQuestion(c.op, c.a, c.b, rng() < 0.5)), reason: 'review', card: c.key, similar: !!similar };
    }

    const ops = Object.keys(settings.ops).filter((op) => settings.ops[op]);
    const groups = {};
    for (const op of ops) {
      for (let i = 0; i < 60; i++) {
        const q = randomQuestion(settings, op, rng);
        // Cards still waiting their turn stay out of the normal mix.
        if (q.key === prevKey || state.cards[q.key]) continue;
        (groups[q.skill] = groups[q.skill] || []).push(q);
      }
    }
    const skills = Object.keys(groups);
    if (!skills.length) {
      const op = ops[Math.floor(rng() * ops.length)];
      return { ...randomQuestion(settings, op, rng), reason: 'mix' };
    }

    // Divide by the number of types in the operation, so multiplication's many
    // tables do not crowd out addition.
    const perOp = {};
    for (const id of skills) { const op = id.split('|')[0]; perOp[op] = (perOp[op] || 0) + 1; }
    const overall = overallPace(state);
    const id = weightedPick(skills, (s) => skillWeight(state, s, overall) / perOp[s.split('|')[0]], rng);
    const s = state.skills[id];
    const weak = s && s.n >= 3 && skillWeight(state, id, overall) >= 1.6;
    return { ...groups[id][Math.floor(rng() * groups[id].length)], reason: weak ? 'weak' : 'mix' };
  }

  // ---- Learning from an answer ----

  function learn(state, skill, ms, bad) {
    const s = state.skills[skill] || (state.skills[skill] = { n: 0, log: 0, miss: 0, first: 0 });
    s.n++;
    const rate = Math.max(0.15, 1 / s.n);
    s.log += rate * (Math.log(ms) - s.log);
    s.miss += rate * ((bad ? 1 : 0) - s.miss);
    if (s.n <= 5) s.first = s.log;
  }

  const severity = (c) => c.last / c.target + (c.missed ? 1 : 0);

  // Adds a card. When there is no room it may only push out a milder one that has
  // not made progress yet.
  function addCard(state, c) {
    const all = Object.values(state.cards), skill = skillOf(c.op, c.a, c.b);
    const same = all.filter((x) => skillOf(x.op, x.a, x.b) === skill);
    const crowd = !skill.endsWith('|s') && same.length >= MAX_PER_SKILL ? same : all.length >= MAX_CARDS ? all : null;
    if (crowd) {
      const out = crowd.filter((x) => x.box === 0).sort((x, y) => severity(x) - severity(y))[0];
      if (!out || severity(out) >= severity(c)) return false;
      delete state.cards[out.key];
    }
    state.cards[c.key] = c;
    return true;
  }

  // wrong: the first full-length wrong answer typed, kept in the log for analysis.
  function record(state, q, rawMs, { missed = false, revealed = false, wrong = null, now = Date.now() } = {}) {
    const exp = expected(state, q.skill);
    let ms = clamp(rawMs, 150, MAX_MS);
    if (revealed) ms = clamp(Math.max(ms, exp * 2.5), 150, MAX_MS);
    const bad = missed || revealed;
    const known = state.skills[q.skill];
    const limit = known && known.n >= 3 ? FLAG_AT : FLAG_AT_NEW;
    const slow = state.n >= WARMUP && ms > exp * limit;

    state.n++;

    learn(state, q.skill, ms, bad);

    let event = null;
    const card = state.cards[q.card || q.key];
    if (card) {
      const target = Math.max(card.target, exp * TARGET_AT);
      if (!q.similar) { card.last = ms; card.missed = bad; }
      card.seen++;
      if (!bad && ms <= target) {
        card.box++;
        if (card.box >= GAPS.length) {
          delete state.cards[card.key];
          state.cleared++;
          event = 'cleared';
        } else {
          card.due = state.n + GAPS[card.box];
          event = 'improved';
        }
      } else {
        card.box = 0;
        card.lapses++;
        card.due = state.n + GAPS[0] * 2 ** Math.min(4, card.lapses); // 8, 16, 32, then 64
        event = 'again';
      }
    } else if (bad || slow) {
      const c = {
        key: q.key, op: q.op, a: q.a, b: q.b, target: exp * TARGET_AT,
        first: ms, last: ms, missed: bad, box: 0, lapses: 0, seen: 1, due: state.n + GAPS[0],
      };
      if (addCard(state, c)) event = 'flagged';
    }

    state.recent.push({ ms: Math.round(ms), hard: event === 'flagged' || event === 'again', text: q.text });
    if (state.recent.length > 40) state.recent.shift();
    // [time, operation, a, b, ms, missed, review (1 = the question itself, 2 = a similar one), wrong answer if any]
    const row = [now, q.op, q.a, q.b, Math.round(ms), bad ? 1 : 0, q.reason !== 'review' ? 0 : q.similar ? 2 : 1];
    if (Number.isFinite(wrong)) row.push(wrong);
    state.log.push(row);
    if (state.log.length > MAX_LOG) state.log.splice(0, state.log.length - MAX_LOG);
    return { ms, event };
  }

  // ---- Settings and saved data ----

  function cleanSettings(raw) {
    const out = clone(DEFAULT_SETTINGS);
    if (!raw || typeof raw !== 'object') return out;
    for (const op in out.ops) if (raw.ops && typeof raw.ops[op] === 'boolean') out.ops[op] = raw.ops[op];
    if (!Object.values(out.ops).some(Boolean)) out.ops.add = true;
    for (const g of ['add', 'mul']) for (const side of ['a', 'b']) {
      const r = raw[g] && raw[g][side];
      if (!Array.isArray(r) || !r.every(Number.isFinite) || r.length !== 2) continue;
      const v = r.map((x) => clamp(Math.round(x), 1, 999));
      out[g][side] = [Math.min(...v), Math.max(...v)];
    }
    return out;
  }

  // Brings older saves up to date: types not yet split by carrying are worked out
  // again from the log, and an overfull review queue keeps only its worst questions.
  function upgrade(state) {
    const old = Object.keys(state.skills).filter((k) => k.endsWith('|l'));
    if (old.length) {
      for (const k of old) delete state.skills[k];
      for (const [, op, a, b, ms, miss] of state.log) {
        const skill = skillOf(op, a, b);
        if (/\|l\d$/.test(skill)) learn(state, skill, ms, miss);
      }
    }
    const cards = Object.values(state.cards);
    if (cards.length > MAX_CARDS) {
      state.cards = {};
      for (const c of cards.sort((x, y) => severity(y) - severity(x))) addCard(state, c);
    }
    return state;
  }

  function loadState(json) {
    try {
      const raw = JSON.parse(json);
      if (!raw || raw.v !== 1 || !raw.skills || !raw.cards || !Array.isArray(raw.recent)) return newState();
      const log = Array.isArray(raw.log) ? raw.log.filter((r) => Array.isArray(r) && (r.length === 7 || r.length === 8)) : [];
      return upgrade({ ...newState(), ...raw, log, settings: cleanSettings(raw.settings) });
    } catch (e) {
      return newState();
    }
  }

  // Reads an exported file. Unlike loadState, it throws on anything unusable, so a
  // wrong or damaged file can never replace real progress.
  function parseBackup(json) {
    let raw;
    try { raw = JSON.parse(json); } catch (e) { throw new Error("That file isn't a Math Trainer export."); }
    const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
    const nums = (o, keys) => isObj(o) && keys.every((k) => Number.isFinite(o[k]));
    if (!isObj(raw) || raw.app !== 'math-trainer' || !isObj(raw.data)) throw new Error("That file isn't a Math Trainer export.");
    const d = raw.data;
    if (d.v !== 1) throw new Error('That file comes from a different version of Math Trainer.');
    const OPS = ['add', 'sub', 'mul', 'div'];
    const count = (x) => Number.isInteger(x) && x >= 0;
    const ok = count(d.n) && count(d.cleared) && isObj(d.skills) && isObj(d.cards)
      && Array.isArray(d.recent) && Array.isArray(d.log) && d.log.length <= MAX_LOG
      && Object.entries(d.skills).every(([k, s]) => /^(add|sub|mul|div)\|[\d+]+\|[a-z]\d?$/.test(k) && nums(s, ['n', 'log', 'miss', 'first']))
      && Object.entries(d.cards).every(([k, c]) => nums(c, ['a', 'b', 'target', 'first', 'last', 'box', 'lapses', 'seen', 'due'])
        && OPS.includes(c.op) && c.key === k && makeQuestion(c.op, c.a, c.b).key === k && c.box >= 0 && c.box < GAPS.length)
      && d.recent.every((r) => nums(r, ['ms']) && typeof r.text === 'string')
      && d.log.every((r) => Array.isArray(r) && (r.length === 7 || r.length === 8) && OPS.includes(r[1]) && r.every((x, i) => i === 1 || Number.isFinite(x)));
    if (!ok) throw new Error('That file is damaged, so nothing was imported.');
    return loadState(JSON.stringify(d));
  }
  const makeBackup = (state) => JSON.stringify({ app: 'math-trainer', exported: new Date().toISOString(), data: state });

  const api = {
    parseBackup, makeBackup,
    newState, loadState, cleanSettings, makeQuestion, nextQuestion, record,
    overallPace, expected, skillWeight, skillLabel, skillOf, GAPS,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Engine = api;
})(this);
