// Draws the Progress page from the saved answers.
(function (root) {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const secs = (ms) => (ms / 1000).toFixed(1) + 's';
  const pct = (x) => Math.round(x * 100) + '%';
  const plural = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;
  const date = (t) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  const duration = (ms) => (ms < 60000 ? Math.round(ms / 1000) + 's' : ms < 3600000 ? Math.round(ms / 60000) + ' min' : (ms / 3600000).toFixed(1) + ' h');

  let state, session;
  const view = { op: 'all', days: 0 };
  let tab = 'speed';
  const asTable = {};  // charts switched to their table
  const pages = {};    // page showing in each table

  function el(tag, attrs = {}, ...kids) {
    const n = document.createElement(tag);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    n.append(...kids);
    return n;
  }
  function svg(tag, attrs = {}, text) {
    const n = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    if (text !== undefined) n.textContent = text;
    return n;
  }
  const note = (text) => el('p', { class: 'note' }, text);

  function table(head, rows) {
    const t = el('table', {}, el('thead', {}, el('tr', {}, ...head.map((h) => el('th', { scope: 'col' }, h)))));
    t.append(el('tbody', {}, ...rows.map((r) => el('tr', {}, ...r.map((c) => el('td', {}, c))))));
    return el('div', { class: 'scroll' }, t);
  }

  // Shows as many rows as the box has room for, with buttons for the rest.
  function pagedTable(box, head, rows) {
    const holder = table(head, rows);
    box.replaceChildren(holder);
    const trs = [...holder.querySelectorAll('tbody tr')];
    const headH = holder.querySelector('thead').offsetHeight, rowH = Math.max(1, ...trs.map((r) => r.offsetHeight));
    const fits = (room) => Math.max(1, Math.floor((room - headH - 2) / rowH));
    if (trs.length <= fits(box.clientHeight)) return;
    const per = fits(box.clientHeight - 44), last = Math.ceil(trs.length / per) - 1;
    const where = el('span'), prev = el('button', { class: 'btn quiet' }, 'Previous'), next = el('button', { class: 'btn quiet' }, 'Next');
    const go = (to) => {
      const at = pages[box.id] = Math.max(0, Math.min(last, to));
      trs.forEach((r, i) => { r.hidden = Math.floor(i / per) !== at; });
      where.textContent = `${at * per + 1} to ${Math.min(trs.length, (at + 1) * per)} of ${trs.length}`;
      prev.disabled = at === 0; next.disabled = at === last;
    };
    prev.onclick = () => go(pages[box.id] - 1);
    next.onclick = () => go(pages[box.id] + 1);
    box.append(el('div', { class: 'pager' }, prev, next, where));
    go(pages[box.id] || 0);
  }
  // A chart, or its numbers when "Show as table" is on.
  function plot(box, head, rows, drawChart) {
    const b = document.querySelector(`[data-table=${box.id}]`);
    b.hidden = false;
    b.textContent = asTable[box.id] ? 'Show as chart' : 'Show as table';
    if (asTable[box.id]) pagedTable(box, head, rows); else drawChart();
  }
  function plotNote(box, text) {
    document.querySelector(`[data-table=${box.id}]`).hidden = true;
    box.append(note(text));
  }

  // ---- Tooltip: any element with data-tip="value|detail" ----

  const tip = $('tip');
  function showTip(target, x, y) {
    const [value, detail] = target.dataset.tip.split('|');
    tip.replaceChildren(el('b', {}, value), ' ', detail || '');
    tip.hidden = false;
    const w = tip.offsetWidth, h = tip.offsetHeight;
    tip.style.left = Math.max(8, Math.min(innerWidth - w - 8, x - w / 2)) + 'px';
    tip.style.top = (y - h - 14 < 8 ? y + 18 : y - h - 14) + 'px';
  }
  document.addEventListener('pointermove', (e) => {
    const t = e.target.closest && e.target.closest('[data-tip]');
    if (t) showTip(t, e.clientX, e.clientY); else tip.hidden = true;
  });
  document.addEventListener('scroll', () => { tip.hidden = true; }, { passive: true });

  // ---- Charts ----

  function niceStep(max, count) {
    const raw = max / count, p = 10 ** Math.floor(Math.log10(raw));
    return [1, 2, 5, 10].map((k) => k * p).find((s) => s >= raw);
  }
  function frame(box, max, format, label, integer) {
    const height = Math.max(120, box.clientHeight), W = Math.max(260, box.clientWidth), m = { l: 40, r: 12, t: 22, b: 26 };
    let step = niceStep(max, height < 200 ? 2 : 4);
    if (integer) step = Math.max(1, step);
    const top = Math.ceil(max / step - 1e-9) * step;
    const y = (v) => m.t + (height - m.t - m.b) * (1 - v / top);
    const s = svg('svg', { width: W, height, role: 'img', 'aria-label': label });
    for (let i = 0; i * step <= top + 1e-9; i++) {
      const v = i * step;
      s.append(svg('line', { class: 'grid', x1: m.l, x2: W - m.r, y1: y(v), y2: y(v) }));
      s.append(svg('text', { x: m.l - 8, y: y(v) + 4, 'text-anchor': 'end' }, format(v)));
    }
    return { s, W, H: height, m, y, width: W - m.l - m.r };
  }
  const axisSecs = (ms) => +(ms / 1000).toFixed(2) + 's';

  function drawTrend(rows) {
    const box = $('trend'), t = Stats.trend(rows);
    box.replaceChildren();
    if (!t.points.length) {
      $('trend-title').textContent = 'Speed over time';
      plotNote(box, `This chart needs ${plural(t.need - t.have, 'more answer')} (reviews don't count toward it).`);
      return;
    }
    $('trend-title').textContent = !t.change ? 'Speed over time'
      : !t.change.clear ? 'Your speed is holding steady'
        : t.change.ratio < 1 ? `You're ${pct(1 - t.change.ratio)} faster than when this period began`
          : `You're ${pct(t.change.ratio - 1)} slower than when this period began`;
    plot(box, ['Answers', 'Date', 'Adjusted time'], t.points.map((p) => [`${p.from} to ${p.to}`, date(p.end), secs(p.ms)]), () => {
    const f = frame(box, Math.max(...t.points.map((p) => p.ms)) * 1.08, axisSecs, 'Line chart of adjusted time per answer');
    const x = (i) => f.m.l + 6 + (t.points.length === 1 ? 0 : i / (t.points.length - 1)) * (f.width - 40);
    f.s.append(svg('polyline', { class: 'line', points: t.points.map((p, i) => `${x(i)},${f.y(p.ms)}`).join(' ') }));
    const cross = svg('line', { class: 'cross', y1: f.m.t, y2: f.H - f.m.b, visibility: 'hidden' });
    f.s.append(cross);
    const last = t.points.length - 1;
    const dot = svg('circle', { class: 'dot', r: 5, cx: x(last), cy: f.y(t.points[last].ms) });
    f.s.append(dot);
    f.s.append(svg('text', { class: 'strong', x: x(last) + 6, y: f.y(t.points[last].ms) - 11, 'text-anchor': 'middle' }, secs(t.points[last].ms)));
    f.s.append(svg('text', { x: x(0), y: f.H - 6 }, date(t.points[0].start)));
    if (date(t.points[0].start) !== date(t.points[last].end)) f.s.append(svg('text', { x: f.W - f.m.r, y: f.H - 6, 'text-anchor': 'end' }, date(t.points[last].end)));
    const slot = last ? x(1) - x(0) : f.width;
    t.points.forEach((p, i) => {
      const hit = svg('rect', { class: 'hit', x: x(i) - slot / 2, y: 0, width: slot, height: f.H, 'data-tip': `${secs(p.ms)}|answers ${p.from} to ${p.to}, ${date(p.end)}` });
      hit.addEventListener('pointerenter', () => { cross.setAttribute('x1', x(i)); cross.setAttribute('x2', x(i)); cross.setAttribute('visibility', 'visible'); dot.setAttribute('cx', x(i)); dot.setAttribute('cy', f.y(p.ms)); });
      f.s.append(hit);
    });
    f.s.addEventListener('pointerleave', () => { cross.setAttribute('visibility', 'hidden'); dot.setAttribute('cx', x(last)); dot.setAttribute('cy', f.y(t.points[last].ms)); });
    box.append(f.s);
    });
  }

  function columns(box, items, { max, format, label, integer, ticks, mark }) {
    const f = frame(box, max, format, label, integer), slot = f.width / items.length;
    const w = Math.min(24, Math.max(2, slot - 2)), base = f.y(0);
    items.forEach((d, i) => {
      const cx = f.m.l + slot * (i + 0.5), top = f.y(d.value), h = base - top, r = Math.min(4, h, w / 2);
      const g = svg('g', { class: 'col', 'data-tip': d.tip });
      g.append(svg('rect', { class: 'hit', x: cx - slot / 2, y: f.m.t, width: slot, height: base - f.m.t }));
      if (d.value) g.append(svg('path', { class: 'bar', d: `M${cx - w / 2},${base}v${-(h - r)}q0,${-r} ${r},${-r}h${w - 2 * r}q${r},0 ${r},${r}v${h - r}z` }));
      f.s.append(g);
    });
    for (const t of ticks) f.s.append(svg('text', { x: f.m.l + slot * t.at, y: f.H - 6, 'text-anchor': t.anchor || 'middle' }, t.text));
    if (mark) {
      const mx = f.m.l + slot * mark.at, right = mx > f.W * 0.6;
      f.s.append(svg('line', { class: 'ref', x1: mx, x2: mx, y1: 8, y2: base }));
      f.s.append(svg('text', { x: mx + (right ? -6 : 6), y: 14, 'text-anchor': right ? 'end' : 'start' }, mark.text));
    }
    box.append(f.s);
  }

  function drawSpread(rows, sum) {
    const box = $('spread'), bins = Stats.histogram(rows);
    box.replaceChildren();
    if (rows.length < 10) { plotNote(box, 'This chart needs at least 10 answers.'); return; }
    const step = bins[0].to, every = Math.ceil(bins.length / 6);
    const name = (b) => (b.to === Infinity ? `${axisSecs(b.from)} or more` : `${axisSecs(b.from)} to ${axisSecs(b.to)}`);
    plot(box, ['Time', 'Answers'], bins.map((b) => [name(b), b.n]), () => columns(box, bins.map((b) => ({ value: b.n, tip: `${plural(b.n, 'answer')}|${name(b)}` })), {
      max: Math.max(...bins.map((b) => b.n)), format: String, integer: true, label: 'Histogram of time per answer',
      ticks: bins.map((b, i) => ({ at: i, text: axisSecs(b.from) })).filter((_, i) => i % every === 0),
      mark: { at: Math.min(bins.length, sum.median / step), text: `median ${secs(sum.median)}` },
    }));
  }

  function drawDays(rows) {
    const box = $('days'), days = Stats.perDay(rows, view.days > 1 ? view.days : 30);
    box.replaceChildren();
    if (!rows.length) { plotNote(box, 'No practice in this period.'); return; }
    const end = days.length;
    plot(box, ['Day', 'Answers', 'Time'], days.filter((d) => d.n).map((d) => [date(d.day), d.n, duration(d.ms)]), () => columns(box, days.map((d) => ({ value: d.n, tip: `${plural(d.n, 'answer')}|${date(d.day)}${d.n ? ', ' + duration(d.ms) : ''}` })), {
      max: Math.max(1, ...days.map((d) => d.n)), format: String, integer: true, label: 'Answers per day',
      ticks: [{ at: 0, text: date(days[0].day), anchor: 'start' }, { at: end, text: 'Today', anchor: 'end' }],
    }));
  }

  function heat(box, map, describe) {
    box.replaceChildren();
    if (!map.n) { box.append(note('No answers of this kind in this period.')); return; }
    const all = map.rows.flatMap((r) => r.cells).filter(Boolean).map((c) => c.ms);
    const lo = Stats.quantile(all, 0.05), hi = Math.max(lo * 1.2, Stats.quantile(all, 0.95));
    const t = el('table', { class: 'heat' });
    t.style.setProperty('--cell', Math.max(15, Math.min(38, Math.floor((box.clientHeight - 26) / (map.rows.length + 1)) - 2)) + 'px');
    t.append(el('thead', {}, el('tr', {}, el('td'), ...map.cols.map((c) => el('th', { scope: 'col' }, c)))));
    t.append(el('tbody', {}, ...map.rows.map((r) => el('tr', {}, el('th', { scope: 'row' }, r.label), ...r.cells.map((c, i) => {
      if (c === undefined) return el('td');
      if (!c) return el('td', { class: 'none' });
      const level = Math.round(Math.max(0, Math.min(1, (c.ms - lo) / (hi - lo))) * 4);
      return el('td', { class: 'h' + level, 'data-tip': `${secs(c.ms)}|${describe(r.label, map.cols[i])}, ${plural(c.n, 'answer')}, ${c.miss} missed` }, (c.ms / 1000).toFixed(1));
    })))));
    const key = el('p', { class: 'key' }, `${secs(lo)} `, ...[0, 1, 2, 3, 4].map((i) => el('i', { class: 'h' + i })), ` ${secs(hi)} or more`);
    box.append(t, key);
  }

  function drawTypes(rows, sum) {
    const types = Stats.byType(rows).filter((t) => t.n >= 3).sort((x, y) => y.median - x.median);
    const box = $('types');
    if (!types.length) { box.replaceChildren(note('Each type appears after three answers.')); return; }
    const max = types[0].median;
    const row = (t) => {
      const bar = el('span', { class: 'hbar' }, el('i'));
      bar.firstChild.style.width = (t.median / max) * 100 + '%';
      const d = t.median / sum.median - 1;
      return [Engine.skillLabel(t.skill), bar, secs(t.median), Math.abs(d) < 0.05 ? 'typical' : `${pct(Math.abs(d))} ${d > 0 ? 'slower' : 'faster'}`, pct(1 - t.accuracy), t.n];
    };
    const head = ['Type', '', 'Median', 'Against median', 'Missed', 'Answers'];
    pagedTable(box, head, types.map(row));
  }

  function drawReviews() {
    const cards = Object.values(state.cards).sort((x, y) => y.last / y.target - x.last / x.target);
    if (!cards.length) { $('cards').replaceChildren(note('No slow or missed questions waiting.')); return; }
    pagedTable($('cards'), ['Question', 'First time', 'Last time', 'Aim for', 'Quick in a row'], cards.map((c) => [
      Engine.makeQuestion(c.op, c.a, c.b).text, secs(c.first), c.missed ? 'missed' : secs(c.last), secs(c.target), `${c.box} of ${Engine.GAPS.length}`]));
  }

  // Only the open tab is drawn, because charts are sized from the space they have.
  const showStats = (box, stats) => box.replaceChildren(...stats.map(([k, v]) => el('div', {}, el('dt', {}, k), el('dd', {}, v))));

  function draw() {
    const charts = tab !== 'reviews' && tab !== 'data', empty = charts && !state.log.length;
    for (const b of $('tabs').children) {
      if (b.dataset.tab === tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    }
    for (const x of document.querySelectorAll('.panel')) x.hidden = x.dataset.panel !== tab || empty;
    $('filters').hidden = !charts || empty;
    $('empty').hidden = !empty;
    if (tab === 'reviews') drawReviews();
    if (!charts || empty) return;

    const rows = Stats.filter(Stats.read(state.log), view), sum = Stats.summary(rows);
    if (tab === 'speed') {
      showStats($('stats'), [
        ['Median time', sum.n ? secs(sum.median) : '–'],
        ['Right first try', sum.n ? pct(sum.accuracy) : '–'],
      ]);
      drawTrend(rows);
    } else if (tab === 'types') {
      drawTypes(rows, sum);
    } else if (tab === 'maps') {
      const only = view.op === 'all' ? '' : view.op === 'add' || view.op === 'sub' ? 'digits' : 'times';
      $('times-box').hidden = only === 'digits';
      $('digits-box').hidden = only === 'times';
      $('times-box').parentElement.classList.toggle('one', !!only);
      heat($('times'), Stats.timesMap(rows), (r, c) => `${r} with ${c}`);
      heat($('digits'), Stats.digitMap(rows), (r, c) => `ones digits ${r} and ${c}`);
    } else {
      showStats($('habit-stats'), [['Answered', sum.n.toLocaleString()], ['Time practiced', duration(sum.time)]]);
      drawSpread(rows, sum);
      drawDays(rows);
    }
  }

  function render(s, sess) {
    state = s; session = sess;
    const parts = [];
    if (session.n) parts.push(`This session: ${session.n} answered, ${secs(session.ms / session.n)} on average.`);
    if (state.cleared) parts.push(`${plural(state.cleared, 'slow question')} fixed so far.`);
    const older = state.n - state.log.length;
    if (older > 0) parts.push(`The charts leave out your ${plural(older, 'oldest answer')}, which ${older === 1 ? "isn't" : "aren't"} stored in detail.`);
    $('summary').textContent = parts.join(' ');
    $('reset').hidden = $('export').hidden = !state.n;
    draw();
  }

  $('tabs').onclick = (e) => { if (e.target.dataset.tab) { tab = e.target.dataset.tab; draw(); } };
  $('filters').addEventListener('change', (e) => {
    view[e.target.name] = e.target.name === 'days' ? Number(e.target.value) : e.target.value;
    for (const k in pages) delete pages[k];
    draw();
  });
  for (const b of document.querySelectorAll('[data-table]')) b.onclick = () => { asTable[b.dataset.table] = !asTable[b.dataset.table]; draw(); };
  for (const b of document.querySelectorAll('.swap')) b.onclick = () => { b.previousElementSibling.classList.toggle('second'); draw(); };
  const redraw = () => { if (state && !$('progress').hidden) draw(); };
  let timer;
  addEventListener('resize', () => { clearTimeout(timer); timer = setTimeout(redraw, 120); });
  document.fonts.ready.then(redraw);

  root.Progress = { render };
})(this);
