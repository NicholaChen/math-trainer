(function () {
  'use strict';
  const STORE = 'math-trainer-v1';
  const IDLE_MS = 45000;
  const $ = (id) => document.getElementById(id);
  const secs = (ms) => (ms / 1000).toFixed(1) + 's';

  let state = load();
  let session = { n: 0, ms: 0 };
  let q = null;          // current question
  let shownAt = 0;
  let missed = false;    // a full-length wrong answer was typed
  let wrongAnswer = null; // the first one
  let revealed = false;  // answer shown (and already recorded)
  let playing = false;
  let idleTimer = 0;

  function load() {
    try { return Engine.loadState(localStorage.getItem(STORE)); } catch (e) { return Engine.newState(); }
  }
  function save() {
    try { localStorage.setItem(STORE, JSON.stringify(state)); } catch (e) { /* storage blocked: play on */ }
  }

  // ---- Views ----

  function show(view) {
    playing = false;
    clearTimeout(idleTimer);
    for (const id of ['setup', 'play', 'progress']) $(id).hidden = id !== view;
    for (const b of document.querySelectorAll('nav button')) {
      if (b.dataset.view === (view === 'play' ? 'setup' : view)) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    }
    dataMessage('');
    if (view === 'progress') Progress.render(state, session);
    if (view === 'setup') fillForm();
    document.querySelector('main').scrollTop = 0;
  }
  for (const b of document.querySelectorAll('nav button')) b.onclick = () => show(b.dataset.view);

  // ---- Settings ----

  const form = $('settings');
  function fillForm() {
    const s = state.settings;
    for (const op in s.ops) form.elements[op].checked = s.ops[op];
    for (const g of ['add', 'mul']) for (const side of ['a', 'b']) for (const i of [0, 1]) {
      form.elements[`${g}-${side}-${i}`].value = s[g][side][i];
    }
    $('form-error').textContent = '';
  }
  form.onsubmit = (e) => {
    e.preventDefault();
    const raw = { ops: {}, add: {}, mul: {} };
    for (const op of ['add', 'sub', 'mul', 'div']) raw.ops[op] = form.elements[op].checked;
    if (!Object.values(raw.ops).some(Boolean)) {
      $('form-error').textContent = 'Choose at least one operation.';
      return;
    }
    for (const g of ['add', 'mul']) for (const side of ['a', 'b']) {
      raw[g][side] = [0, 1].map((i) => {
        const v = form.elements[`${g}-${side}-${i}`].value;
        return v === '' ? NaN : Number(v);
      });
    }
    state.settings = Engine.cleanSettings(raw);
    save();
    session = { n: 0, ms: 0 };
    q = null;
    show('play');
    resume();
  };

  // ---- Playing ----

  function resume() {
    playing = true;
    $('paused').hidden = true;
    $('active').hidden = $('reason').hidden = false;
    $('reveal').disabled = $('pause').disabled = false;
    ask();
  }

  function pause() {
    if (!playing) return;
    playing = false;
    clearTimeout(idleTimer);
    $('active').hidden = $('reason').hidden = true;
    $('paused').hidden = false;
    $('reveal').disabled = $('pause').disabled = true;
    $('resume').focus();
  }

  function touch() {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(pause, IDLE_MS);
  }

  function ask() {
    q = Engine.nextQuestion(state, q);
    missed = revealed = false;
    wrongAnswer = null;
    $('text').textContent = q.text;
    const input = $('answer');
    input.value = '';
    input.placeholder = '';
    input.className = '';
    $('active').style.setProperty('--len', q.text.length + 3 + Math.max(4, String(q.answer).length));
    const reason = $('reason');
    reason.className = q.reason === 'review' ? 'review' : '';
    if (q.reason === 'review') {
      const c = state.cards[q.card];
      reason.textContent = q.similar
        ? `Similar to ${Engine.makeQuestion(c.op, c.a, c.b).text}, which you ${c.missed ? 'missed' : `took ${secs(c.last)} on`}. Aim for ${secs(c.target)}`
        : `Review: ${c.missed ? 'missed' : secs(c.last)} last time, aim for ${secs(c.target)}`;
    } else {
      reason.textContent = q.reason === 'weak' ? `Weak spot: ${Engine.skillLabel(q.skill)}` : '';
    }
    renderScore();
    input.focus();
    touch();
    shownAt = performance.now();
  }

  function commit() {
    const { ms } = Engine.record(state, q, performance.now() - shownAt, { missed, revealed, wrong: wrongAnswer });
    session.n++;
    session.ms += ms;
    save();
  }

  function reveal() {
    if (!playing || revealed) return;
    revealed = true;
    commit();
    $('answer').value = '';
    $('answer').className = '';
    $('answer').placeholder = q.answer;
    $('reason').className = 'review';
    $('reason').textContent = 'Type the answer to continue. This one will come back.';
    renderScore();
    $('answer').focus();
  }

  $('answer').oninput = () => {
    if (!playing) return;
    touch();
    const input = $('answer');
    input.value = input.value.replace(/\D/g, '');
    const want = String(q.answer);
    if (input.value === want) {
      if (!revealed) commit();
      ask();
      return;
    }
    const wrong = input.value.length >= want.length;
    if (wrong && !missed && !revealed) {
      missed = true;
      wrongAnswer = Number(input.value);
    }
    input.className = wrong ? 'wrong' : '';
  };

  $('answer').onkeydown = (e) => {
    // Only on an empty box, so pressing Enter out of habit after typing does nothing.
    if (e.key === 'Enter' && !e.repeat && $('answer').value === '') reveal();
  };
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') pause(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
  window.addEventListener('blur', pause);
  $('reveal').onclick = reveal;
  $('pause').onclick = pause;
  $('resume').onclick = resume;
  $('finish').onclick = () => show('progress');

  function renderScore() {
    $('count').textContent = session.n;
    $('pace').textContent = session.n ? secs(session.ms / session.n) : '–';
    $('queue').textContent = Object.keys(state.cards).length;
    const top = Math.max(4000, ...state.recent.map((r) => Math.min(r.ms, 12000)));
    $('tape').replaceChildren(...state.recent.map((r) => {
      const bar = document.createElement('i');
      bar.style.height = Math.max(4, Math.min(100, (r.ms / top) * 100)) + '%';
      bar.dataset.tip = `${secs(r.ms)}|${r.text}`;
      if (r.hard) bar.className = 'hard';
      return bar;
    }));
  }

  // ---- Progress ----

  function dataMessage(text, bad) {
    $('data-message').textContent = text;
    $('data-message').classList.toggle('bad', !!bad);
  }

  $('export').onclick = () => {
    const now = new Date();
    const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((x) => String(x).padStart(2, '0')).join('-');
    const url = URL.createObjectURL(new Blob([Engine.makeBackup(state)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `math-trainer-${day}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    dataMessage(`Exported ${state.n.toLocaleString()} answers to ${link.download}.`);
  };

  $('import').onclick = () => $('import-file').click();
  $('import-file').onchange = async () => {
    const file = $('import-file').files[0];
    if (!file) return;
    dataMessage('');
    try {
      const next = Engine.parseBackup(await file.text());
      const counts = `${next.n.toLocaleString()} answers`;
      if (state.n && !confirm(`Replace your current progress (${state.n.toLocaleString()} answers) with this file (${counts})?`)) return;
      state = next;
      session = { n: 0, ms: 0 };
      save();
      Progress.render(state, session);
      dataMessage(`Imported ${counts}.`);
    } catch (e) {
      dataMessage(e.message, true);
    } finally {
      $('import-file').value = ''; // so the same file can be chosen again
    }
  };

  $('reset').onclick = () => {
    if (!confirm('Erase all progress? Your number ranges are kept.')) return;
    const { settings } = state;
    state = Engine.newState();
    state.settings = settings;
    session = { n: 0, ms: 0 };
    save();
    Progress.render(state, session);
  };

  // ---- Theme ----

  $('theme').onclick = () => {
    const root = document.documentElement;
    root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem('math-trainer-theme', root.dataset.theme); } catch (e) { /* not remembered */ }
  };

  show('setup');
})();
