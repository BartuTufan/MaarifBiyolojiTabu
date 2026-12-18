(() => {
  'use strict';

  const TEAM_COLORS = ['#3b82f6', '#ec4899', '#f97316', '#8b5cf6'];
  const SETTINGS_KEY = 'bioTabu.settings.v1';
  const GAME_KEY = 'bioTabu.game.v1';
  const END_OPTIONS = { rounds: [3, 5, 8, 10], score: [10, 20, 30, 50] };
  const END_DEFAULT = { rounds: 5, score: 20 };
  const DEFAULTS = {
    topics: null,
    teamNames: ['Takım 1', 'Takım 2'],
    duration: 60,
    passLimit: 3,
    tabuPenalty: 1,
    endMode: 'rounds',
    endValue: 5,
  };

  let CARDS = [];
  let THEMES = [];
  let UNITS = [];
  let CARDS_SIG = '';
  let settings = null;
  let game = null;

  let tickHandle = null;
  let wakeLock = null;
  let audioCtx = null;
  let lastBeepSec = null;
  let lastActAt = 0;
  let toastTimer = null;

  const $ = (id) => document.getElementById(id);

  // ---------- Yardımcılar ----------
  function load(key) {
    try { return JSON.parse(localStorage.getItem(key)); } catch (e) { return null; }
  }
  function store(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) { /* gizli mod vb. */ }
  }
  function drop(key) {
    try { localStorage.removeItem(key); } catch (e) { /* yok say */ }
  }
  function hashStr(s) {
    let h = 0;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
    return String(h);
  }
  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function toast(msg, ms = 2200) {
    const t = $('toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, ms);
  }
  function vibrate(p) {
    if (navigator.vibrate) { try { navigator.vibrate(p); } catch (e) { /* yok say */ } }
  }
  function show(name) {
    document.querySelectorAll('.screen').forEach((s) => s.classList.remove('active'));
    $('screen-' + name).classList.add('active');
    window.scrollTo(0, 0);
  }

  // ---------- Ses ----------
  function unlockAudio() {
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
    } catch (e) { audioCtx = null; }
  }
  function beep(freq, dur, vol = 0.25, type = 'sine') {
    if (!audioCtx) return;
    try {
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.type = type;
      o.frequency.value = freq;
      g.gain.setValueAtTime(vol, audioCtx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + dur);
      o.connect(g).connect(audioCtx.destination);
      o.start();
      o.stop(audioCtx.currentTime + dur);
    } catch (e) { /* yok say */ }
  }

  // ---------- Ekranı açık tut ----------
  async function requestWakeLock() {
    if (!('wakeLock' in navigator)) return;
    try {
      wakeLock = await navigator.wakeLock.request('screen');
    } catch (e) { wakeLock = null; }
  }
  function releaseWakeLock() {
    if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
  }

  // ---------- Kurulum (3 adımlı sihirbaz) ----------
  const WIZ = [
    { eyebrow: 'Adım 1', title: 'Takımlar', sub: 'Kaç takım oynayacak, adları ne olsun?' },
    { eyebrow: 'Adım 2', title: 'Kurallar', sub: 'Kaç tur, ne kadar süre, kaç pas hakkı?' },
    { eyebrow: 'Adım 3', title: 'Konular', sub: 'Müfredattan hangi konulardan kart gelsin?' },
  ];
  let wizStep = 0;

  function allTopicKeys() {
    return UNITS.flatMap((u) => u.topics.map((t) => t.key));
  }

  function selectedCardIds(topics) {
    const set = new Set(topics);
    return CARDS.filter((c) => set.has(c.key)).map((c) => c.id);
  }

  function setTopics(keys) {
    const set = new Set(keys);
    settings.topics = allTopicKeys().filter((k) => set.has(k));
    saveSettings();
    renderTopics();
  }

  function checkbox(state) {
    const box = el('span', 'cb cb-' + state, state === 'on' ? '✓' : state === 'mixed' ? '–' : '');
    box.setAttribute('aria-hidden', 'true');
    return box;
  }

  function renderUnit(u, sel) {
    const keys = u.topics.map((t) => t.key);
    const n = keys.filter((k) => sel.has(k)).length;
    const state = n === 0 ? 'off' : n === keys.length ? 'on' : 'mixed';
    const unit = el('div', 'unit' + (n ? ' has' : ''));

    const head = el('button', 'unit-head');
    head.type = 'button';
    head.setAttribute('role', 'checkbox');
    head.setAttribute('aria-checked', state === 'mixed' ? 'mixed' : String(state === 'on'));
    head.appendChild(checkbox(state));
    head.appendChild(el('span', 'unit-name', u.name));
    head.appendChild(el('span', 'count', `${u.count} kart`));
    head.addEventListener('click', () => {
      setTopics(state === 'on' ? settings.topics.filter((k) => !keys.includes(k)) : settings.topics.concat(keys));
    });
    unit.appendChild(head);

    const list = el('div', 'unit-topics');
    u.topics.forEach((t) => {
      const on = sel.has(t.key);
      const row = el('button', 'topic' + (on ? ' on' : ''));
      row.type = 'button';
      row.setAttribute('role', 'checkbox');
      row.setAttribute('aria-checked', String(on));
      row.appendChild(checkbox(on ? 'on' : 'off'));
      row.appendChild(el('span', 'name', t.name));
      row.appendChild(el('span', 'count', String(t.count)));
      row.addEventListener('click', () => {
        setTopics(on ? settings.topics.filter((k) => k !== t.key) : settings.topics.concat([t.key]));
      });
      list.appendChild(row);
    });
    unit.appendChild(list);
    return unit;
  }

  function renderTopics() {
    const box = $('topic-list');
    box.innerHTML = '';
    const sel = new Set(settings.topics);
    THEMES.forEach((th) => {
      const keys = th.units.flatMap((u) => u.topics.map((t) => t.key));
      const n = keys.filter((k) => sel.has(k)).length;
      const state = n === 0 ? 'off' : n === keys.length ? 'on' : 'mixed';
      const sec = el('section', 'theme');
      const head = el('button', 'theme-head');
      head.type = 'button';
      head.setAttribute('role', 'checkbox');
      head.setAttribute('aria-checked', state === 'mixed' ? 'mixed' : String(state === 'on'));
      head.appendChild(checkbox(state));
      head.appendChild(el('span', 'theme-name', th.name));
      head.appendChild(el('span', 'theme-count', `${th.count} kart`));
      head.addEventListener('click', () => {
        setTopics(state === 'on' ? settings.topics.filter((k) => !keys.includes(k)) : settings.topics.concat(keys));
      });
      sec.appendChild(head);
      th.units.forEach((u) => sec.appendChild(renderUnit(u, sel)));
      box.appendChild(sec);
    });
    const allOn = settings.topics.length === allTopicKeys().length;
    $('toggle-all').textContent = allOn ? 'Tümünü kaldır' : 'Tümünü seç';
    const cnt = selectedCardIds(settings.topics).length;
    $('topic-total').textContent = cnt ? `${settings.topics.length} konu · ${cnt} kart seçili` : 'Henüz konu seçilmedi';
    if (wizStep === 2) $('wiz-next').disabled = cnt === 0;
  }

  function renderTeams() {
    const box = $('team-names');
    box.innerHTML = '';
    settings.teamNames.forEach((name, i) => {
      const row = el('div', 'team-input');
      const dot = el('span', 'dot');
      dot.style.background = TEAM_COLORS[i];
      dot.style.color = TEAM_COLORS[i];
      const inp = document.createElement('input');
      inp.type = 'text';
      inp.maxLength = 24;
      inp.value = name;
      inp.placeholder = `Takım ${i + 1}`;
      inp.enterKeyHint = 'next';
      inp.setAttribute('aria-label', `${i + 1}. takımın adı`);
      inp.addEventListener('input', () => { settings.teamNames[i] = inp.value; saveSettings(); });
      inp.addEventListener('focus', () => inp.select());
      row.appendChild(dot);
      row.appendChild(inp);
      box.appendChild(row);
    });
  }

  function renderEndValues() {
    const box = $('end-values');
    box.innerHTML = '';
    const rounds = settings.endMode === 'rounds';
    const unit = rounds ? 'tur' : 'puan';
    END_OPTIONS[settings.endMode].forEach((v) => {
      const b = el('button', '', `${v} ${unit}`);
      b.type = 'button';
      b.dataset.value = String(v);
      box.appendChild(b);
    });
    $('end-label').textContent = rounds ? 'Kaç tur oynansın?' : 'Kaç puanda bitsin?';
    $('end-hint').textContent = rounds
      ? `Her takım ${settings.endValue} kez anlatır.`
      : `Bir takım ${settings.endValue} puana ulaşınca, o tur tamamlanıp oyun biter.`;
  }

  function renderSegs() {
    document.querySelectorAll('.seg[data-setting]').forEach((seg) => {
      const key = seg.dataset.setting;
      const cur = key === 'teamCount' ? settings.teamNames.length : settings[key];
      seg.querySelectorAll('button').forEach((b) => {
        b.classList.toggle('on', String(cur) === b.dataset.value);
      });
    });
  }

  function renderWizard() {
    const w = WIZ[wizStep];
    document.querySelectorAll('.wiz-step').forEach((s) => {
      s.classList.toggle('active', Number(s.dataset.step) === wizStep);
    });
    document.querySelectorAll('.wiz-dot').forEach((d, i) => {
      d.classList.toggle('done', i < wizStep);
      d.classList.toggle('cur', i === wizStep);
    });
    $('wiz-count').textContent = `${wizStep + 1} / ${WIZ.length}`;
    $('wiz-eyebrow').textContent = w.eyebrow;
    $('wiz-title').textContent = w.title;
    $('wiz-sub').textContent = w.sub;
    const next = $('wiz-next');
    next.disabled = false;
    next.textContent = wizStep < WIZ.length - 1 ? 'İleri' : 'Oyunu başlat';
    if (wizStep === 0) renderTeams();
    if (wizStep === 1) renderEndValues();
    if (wizStep === 2) renderTopics();
    renderSegs();
    show('setup');
  }

  function openSetup() {
    wizStep = 0;
    renderWizard();
  }

  function renderHome() {
    $('home-resume').hidden = !(game && game.phase !== 'end');
    show('home');
  }

  function saveSettings() { store(SETTINGS_KEY, settings); }

  function bindSetup() {
    $('home-new').addEventListener('click', () => {
      if (game && game.phase !== 'end') {
        if (!confirm('Devam eden oyun silinecek. Yeni oyun kurulsun mu?')) return;
      }
      stopClock();
      game = null;
      saveGame();
      openSetup();
    });
    $('home-resume').addEventListener('click', () => render());

    $('wiz-back').addEventListener('click', () => {
      if (wizStep === 0) { renderHome(); return; }
      wizStep--;
      renderWizard();
    });
    $('wiz-next').addEventListener('click', () => {
      if (wizStep < WIZ.length - 1) {
        wizStep++;
        renderWizard();
        return;
      }
      if (!selectedCardIds(settings.topics).length) {
        toast('En az bir konu seçmelisin.');
        return;
      }
      newGame(settings);
    });

    $('toggle-all').addEventListener('click', () => {
      setTopics(settings.topics.length === allTopicKeys().length ? [] : allTopicKeys());
    });

    document.querySelectorAll('.seg[data-setting]').forEach((seg) => {
      seg.addEventListener('click', (e) => {
        const b = e.target.closest('button');
        if (!b) return;
        const key = seg.dataset.setting;
        const v = b.dataset.value;
        if (key === 'teamCount') {
          const n = Number(v);
          while (settings.teamNames.length < n) settings.teamNames.push(`Takım ${settings.teamNames.length + 1}`);
          settings.teamNames.length = n;
          renderTeams();
        } else {
          settings[key] = key === 'endMode' ? v : Number(v);
          if (key === 'endMode' && !END_OPTIONS[v].includes(settings.endValue)) {
            settings.endValue = END_DEFAULT[v];
          }
          if (key === 'endMode' || key === 'endValue') renderEndValues();
        }
        saveSettings();
        renderSegs();
      });
    });
  }

  // ---------- Oyun durumu ----------
  function saveGame() {
    if (game) store(GAME_KEY, game); else drop(GAME_KEY);
  }

  function newGame(src) {
    const names = src.teamNames.map((n, i) => (n || '').trim() || `Takım ${i + 1}`);
    const s = {
      topics: src.topics.slice(),
      teamNames: names,
      duration: src.duration,
      passLimit: src.passLimit,
      tabuPenalty: src.tabuPenalty,
      endMode: src.endMode,
      endValue: src.endValue,
    };
    game = {
      sig: CARDS_SIG,
      s,
      scores: names.map(() => 0),
      teamIdx: 0,
      round: 1,
      deck: shuffle(selectedCardIds(s.topics)),
      phase: 'ready',
      turn: null,
      lastTurn: null,
    };
    saveGame();
    render();
  }

  function draw() {
    if (!game.deck.length) {
      game.deck = shuffle(selectedCardIds(game.s.topics));
      toast('Tüm kartlar oynandı, deste yeniden karıştırıldı.', 3000);
    }
    return game.deck.shift();
  }

  function turnPoints(log) {
    return log.reduce((sum, e) => sum + (e.r === 'ok' ? 1 : e.r === 'tabu' ? -game.s.tabuPenalty : 0), 0);
  }

  // ---------- Sıra ekranı ----------
  function renderReady() {
    const s = game.s;
    $('ready-round').textContent = s.endMode === 'rounds'
      ? `Tur ${game.round} / ${s.endValue}`
      : `Tur ${game.round} · Hedef ${s.endValue} puan`;
    const badge = $('ready-team');
    badge.textContent = s.teamNames[game.teamIdx];
    badge.style.setProperty('--c', TEAM_COLORS[game.teamIdx]);
    const box = $('ready-scores');
    box.innerHTML = '';
    s.teamNames.forEach((n, i) => box.appendChild(el('span', '', `${n}: ${game.scores[i]}`)));
    show('ready');
  }

  function beginTurn() {
    unlockAudio();
    game.turn = {
      remainingMs: game.s.duration * 1000,
      passesUsed: 0,
      log: [],
      current: null,
      paused: false,
    };
    game.phase = 'playing';
    game.turn.current = draw();
    lastBeepSec = null;
    saveGame();
    renderPlay();
    startClock();
    requestWakeLock();
  }

  // ---------- Oyun ekranı ----------
  function renderCard() {
    const c = CARDS[game.turn.current];
    $('card-topic').textContent = c.konu;
    const word = $('card-word');
    word.textContent = c.kelime;
    // Uzun kelimeler ortadan bölünmesin: en uzun parçaya göre yazı boyutunu küçült
    const longest = Math.max(...c.kelime.split(/[\s-]+/).map((p) => p.length));
    const width = ($('card').clientWidth || 340) - 32;
    word.style.fontSize = Math.max(18, Math.min(44, Math.floor(width / (longest * 0.72)))) + 'px';
    const ul = $('card-taboo');
    ul.innerHTML = '';
    c.yasakli.forEach((w) => ul.appendChild(el('li', '', w)));
  }

  function renderPlayStats() {
    const t = game.turn;
    const limit = game.s.passLimit;
    $('turn-score').textContent = turnPoints(t.log);
    $('deck-left').textContent = `Destede ${game.deck.length} kart`;
    const left = limit === -1 ? Infinity : limit - t.passesUsed;
    $('pass-left').textContent = limit === -1 ? 'sınırsız' : `${left} hak`;
    $('btn-pass').disabled = left <= 0;
    $('undo-btn').disabled = t.log.length === 0;
  }

  function renderTimer() {
    const t = game.turn;
    const total = game.s.duration * 1000;
    const sec = Math.ceil(t.remainingMs / 1000);
    const warn = sec <= 5;
    const timer = $('play-timer');
    timer.textContent = sec;
    timer.classList.toggle('warn', warn && !t.paused);
    const fill = $('timebar-fill');
    fill.style.width = (100 * t.remainingMs / total) + '%';
    fill.classList.toggle('warn', warn);
  }

  function renderPlay() {
    const team = $('play-team');
    team.textContent = game.s.teamNames[game.teamIdx];
    team.style.color = TEAM_COLORS[game.teamIdx];
    renderCard();
    renderPlayStats();
    renderTimer();
    $('pause-overlay').hidden = !game.turn.paused;
    show('play');
  }

  function startClock() {
    stopClock();
    const endsAt = Date.now() + game.turn.remainingMs;
    let lastSave = 0;
    tickHandle = setInterval(() => {
      const t = game && game.turn;
      if (!t) { stopClock(); return; }
      t.remainingMs = Math.max(0, endsAt - Date.now());
      const sec = Math.ceil(t.remainingMs / 1000);
      if (sec <= 5 && sec > 0 && sec !== lastBeepSec) {
        lastBeepSec = sec;
        beep(880, 0.12);
        vibrate(60);
      }
      renderTimer();
      if (t.remainingMs <= 0) { endTurn(); return; }
      if (Date.now() - lastSave > 1000) { lastSave = Date.now(); saveGame(); }
    }, 100);
  }

  function stopClock() {
    if (tickHandle) { clearInterval(tickHandle); tickHandle = null; }
  }

  function flashCard() {
    const c = $('card');
    c.classList.remove('flash');
    void c.offsetWidth;
    c.classList.add('flash');
  }

  function act(result) {
    if (!game || game.phase !== 'playing' || game.turn.paused) return;
    const now = Date.now();
    if (now - lastActAt < 300) return; // yanlışlıkla çift dokunmayı engelle
    lastActAt = now;
    const t = game.turn;
    const s = game.s;
    if (result === 'pass') {
      if (s.passLimit !== -1 && t.passesUsed >= s.passLimit) return;
      t.passesUsed++;
      game.deck.push(t.current);
      beep(440, 0.1, 0.15);
      vibrate(25);
    } else if (result === 'ok') {
      game.scores[game.teamIdx] += 1;
      beep(1046, 0.12, 0.2);
      vibrate(25);
    } else if (result === 'tabu') {
      game.scores[game.teamIdx] -= s.tabuPenalty;
      beep(160, 0.3, 0.3, 'square');
      vibrate([80, 40, 80]);
    }
    t.log.push({ id: t.current, r: result });
    t.current = draw();
    saveGame();
    renderCard();
    renderPlayStats();
    flashCard();
  }

  function undo() {
    if (!game || game.phase !== 'playing' || game.turn.paused) return;
    const t = game.turn;
    const e = t.log.pop();
    if (!e) return;
    if (e.r === 'ok') game.scores[game.teamIdx] -= 1;
    else if (e.r === 'tabu') game.scores[game.teamIdx] += game.s.tabuPenalty;
    else if (e.r === 'pass') {
      t.passesUsed--;
      const idx = game.deck.lastIndexOf(e.id);
      if (idx !== -1) game.deck.splice(idx, 1);
    }
    game.deck.unshift(t.current);
    t.current = e.id;
    saveGame();
    renderCard();
    renderPlayStats();
    toast('Son hamle geri alındı.');
  }

  function pause() {
    if (!game || game.phase !== 'playing' || game.turn.paused) return;
    stopClock();
    game.turn.paused = true;
    saveGame();
    releaseWakeLock();
    renderTimer();
    $('pause-overlay').hidden = false;
  }

  function resume() {
    if (!game || game.phase !== 'playing') return;
    unlockAudio();
    game.turn.paused = false;
    $('pause-overlay').hidden = true;
    saveGame();
    renderTimer();
    startClock();
    requestWakeLock();
  }

  function endTurn() {
    stopClock();
    releaseWakeLock();
    $('pause-overlay').hidden = true;
    const t = game.turn;
    beep(220, 0.6, 0.35, 'sawtooth');
    vibrate([300, 100, 300]);
    // Görülen ama bitmeyen kart destenin sonuna gider
    if (t.current != null) game.deck.push(t.current);
    game.lastTurn = { team: game.teamIdx, log: t.log, points: turnPoints(t.log) };
    game.turn = null;
    game.phase = 'summary';
    saveGame();
    renderSummary();
  }

  // ---------- Tur özeti ----------
  function gameEndsAfterThisTurn() {
    const s = game.s;
    if (game.teamIdx !== s.teamNames.length - 1) return false;
    if (s.endMode === 'rounds') return game.round >= s.endValue;
    return Math.max(...game.scores) >= s.endValue;
  }

  function renderScoreboard(ol) {
    ol.innerHTML = '';
    const order = game.s.teamNames.map((n, i) => ({ n, i, p: game.scores[i] })).sort((a, b) => b.p - a.p);
    const top = order[0].p;
    order.forEach((row) => {
      const li = el('li', row.p === top ? 'lead' : '');
      const dot = el('span', 'dot');
      dot.style.background = TEAM_COLORS[row.i];
      li.appendChild(dot);
      li.appendChild(el('span', 'nm', row.n));
      li.appendChild(el('span', 'pt', String(row.p)));
      ol.appendChild(li);
    });
  }

  function renderSummary() {
    const lt = game.lastTurn;
    $('sum-title').textContent = game.s.teamNames[lt.team];
    $('sum-title').style.color = TEAM_COLORS[lt.team];
    const ok = lt.log.filter((e) => e.r === 'ok').length;
    const tabu = lt.log.filter((e) => e.r === 'tabu').length;
    const sign = lt.points > 0 ? '+' : '';
    $('sum-points').textContent = `${sign}${lt.points} puan · ${ok} doğru, ${tabu} tabu`;
    const ul = $('sum-log');
    ul.innerHTML = '';
    if (!lt.log.length) ul.appendChild(el('li', 'empty', 'Bu turda kart oynanmadı.'));
    const labels = { ok: 'Doğru', tabu: 'Tabu', pass: 'Pas' };
    lt.log.forEach((e) => {
      const li = el('li', e.r);
      li.appendChild(el('span', '', CARDS[e.id].kelime));
      li.appendChild(el('span', 'tag', labels[e.r]));
      ul.appendChild(li);
    });
    renderScoreboard($('sum-scores'));
    $('next-turn').textContent = gameEndsAfterThisTurn()
      ? 'Sonuçları gör'
      : `Sıradaki: ${game.s.teamNames[(game.teamIdx + 1) % game.s.teamNames.length]}`;
    show('summary');
  }

  function nextTurn() {
    const ends = gameEndsAfterThisTurn();
    if (ends) {
      game.phase = 'end';
    } else {
      game.teamIdx++;
      if (game.teamIdx >= game.s.teamNames.length) { game.teamIdx = 0; game.round++; }
      game.phase = 'ready';
    }
    game.lastTurn = null;
    saveGame();
    render();
  }

  // ---------- Oyun sonu ----------
  function renderEnd() {
    const max = Math.max(...game.scores);
    const winners = game.s.teamNames.filter((n, i) => game.scores[i] === max);
    $('end-title').textContent = winners.length > 1
      ? `Berabere: ${winners.join(' & ')}`
      : `Kazanan: ${winners[0]}`;
    renderScoreboard($('end-scores'));
    show('end');
  }

  function quitGame() {
    if (!confirm('Oyun şimdi bitirilsin mi? Mevcut puanlarla sonuç ekranı gösterilecek.')) return;
    stopClock();
    releaseWakeLock();
    if (game.turn && game.turn.current != null) game.deck.push(game.turn.current);
    game.turn = null;
    game.phase = 'end';
    saveGame();
    render();
  }

  // ---------- Genel ----------
  function render() {
    if (!game) { renderHome(); return; }
    switch (game.phase) {
      case 'ready': renderReady(); break;
      case 'playing': renderPlay(); break;
      case 'summary': renderSummary(); break;
      case 'end': renderEnd(); break;
      default: renderHome();
    }
  }

  function bindGame() {
    $('begin-turn').addEventListener('click', beginTurn);
    $('btn-ok').addEventListener('click', () => act('ok'));
    $('btn-tabu').addEventListener('click', () => act('tabu'));
    $('btn-pass').addEventListener('click', () => act('pass'));
    $('undo-btn').addEventListener('click', undo);
    $('pause-btn').addEventListener('click', pause);
    $('resume-btn').addEventListener('click', resume);
    $('end-turn-btn').addEventListener('click', () => {
      if (confirm('Bu tur şimdi bitirilsin mi?')) endTurn();
    });
    $('quit-from-pause').addEventListener('click', quitGame);
    $('quit-from-ready').addEventListener('click', quitGame);
    $('next-turn').addEventListener('click', nextTurn);
    $('play-again').addEventListener('click', () => newGame(game.s));
    $('to-setup').addEventListener('click', () => { game = null; saveGame(); openSetup(); });

    document.addEventListener('keydown', (e) => {
      if (!game || game.phase !== 'playing') return;
      if (e.key === 'ArrowRight' || e.key === 'Enter') { e.preventDefault(); act('ok'); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); act('tabu'); }
      else if (e.key === 'ArrowDown' || e.key === ' ') { e.preventDefault(); act('pass'); }
      else if (e.key === 'Escape' || e.key === 'p') { game.turn.paused ? resume() : pause(); }
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && game && game.phase === 'playing' && !game.turn.paused) {
        requestWakeLock();
      }
    });

    // iOS çift dokunma yakınlaştırmasını engelle
    let lastTouch = 0;
    document.addEventListener('touchend', (e) => {
      const now = Date.now();
      if (now - lastTouch < 350 && e.target.closest('button')) e.preventDefault();
      lastTouch = now;
    }, { passive: false });
  }

  function validateCards(raw) {
    if (!Array.isArray(raw)) throw new Error('kartlar.json bir liste olmalı');
    // Konu başına gruplu biçim: { konu, kartlar: [[kelime, yasaklı1, ...], ...] }
    const flat = [];
    raw.forEach((g) => {
      if (g && Array.isArray(g.kartlar)) {
        g.kartlar.forEach((k) => flat.push({ konu: g.konu, kelime: k[0], yasakli: k.slice(1) }));
      } else {
        flat.push(g);
      }
    });
    return flat
      .filter((c) => c && c.kelime && Array.isArray(c.yasakli))
      .map((c, id) => {
        const konu = String(c.konu || 'Diğer').trim();
        return {
          id,
          key: konu,
          konu,
          kelime: String(c.kelime).trim(),
          yasakli: c.yasakli.map((w) => String(w).trim()).filter(Boolean),
        };
      });
  }

  // Müfredat sırasıyla Tema → Ünite → Konu ağacı; kartı olmayan konu/ünite/tema gizlenir.
  function buildThemes(mufredat) {
    const counts = new Map();
    CARDS.forEach((c) => counts.set(c.key, (counts.get(c.key) || 0) + 1));
    const known = new Set();
    const themes = [];
    (Array.isArray(mufredat) ? mufredat : []).forEach((t) => {
      const units = [];
      (t.uniteler || []).forEach((u) => {
        const topics = (u.konular || [])
          .map((k) => String(k).trim())
          .filter((k) => { known.add(k); return counts.has(k); })
          .map((k) => ({ key: k, name: k, count: counts.get(k) }));
        if (topics.length) {
          units.push({ name: u.unite, tema: t.tema, topics, count: topics.reduce((s, x) => s + x.count, 0) });
        }
      });
      if (units.length) themes.push({ name: t.tema, units, count: units.reduce((s, x) => s + x.count, 0) });
    });
    const extra = [...counts.keys()].filter((k) => !known.has(k));
    if (extra.length) {
      const topics = extra.map((k) => ({ key: k, name: k, count: counts.get(k) }));
      const count = topics.reduce((s, x) => s + x.count, 0);
      themes.push({ name: 'Diğer', count, units: [{ name: 'Müfredatta bulunamayan konular', tema: 'Diğer', topics, count }] });
    }
    return themes;
  }

  async function init() {
    bindSetup();
    bindGame();
    try {
      const [resK, resM] = await Promise.all([
        fetch('kartlar.json', { cache: 'no-cache' }),
        fetch('mufredat.json', { cache: 'no-cache' }),
      ]);
      if (!resK.ok || !resM.ok) throw new Error('HTTP ' + resK.status + '/' + resM.status);
      CARDS = validateCards(await resK.json());
      CARDS_SIG = hashStr(JSON.stringify(CARDS));
      THEMES = buildThemes(await resM.json());
      UNITS = THEMES.flatMap((t) => t.units);
    } catch (e) {
      $('home-new').disabled = true;
      $('home-sub').textContent = 'Kartlar yüklenemedi. İnternet bağlantını kontrol edip sayfayı yenile.';
      show('home');
      return;
    }

    settings = Object.assign({}, DEFAULTS, load(SETTINGS_KEY) || {});
    const keys = allTopicKeys();
    settings.topics = Array.isArray(settings.topics) ? settings.topics.filter((t) => keys.includes(t)) : keys.slice();
    if (!settings.topics.length) settings.topics = keys.slice();
    if (!Array.isArray(settings.teamNames) || settings.teamNames.length < 2) settings.teamNames = DEFAULTS.teamNames.slice();
    settings.teamNames = settings.teamNames.slice(0, 4);
    if (!END_OPTIONS[settings.endMode]) settings.endMode = 'rounds';
    if (!END_OPTIONS[settings.endMode].includes(settings.endValue)) settings.endValue = END_DEFAULT[settings.endMode];

    const saved = load(GAME_KEY);
    if (saved && saved.sig === CARDS_SIG && saved.phase && saved.phase !== 'end') {
      game = saved;
      if (game.phase === 'playing') {
        if (!game.turn) game.phase = 'ready'; else game.turn.paused = true;
      }
    } else {
      drop(GAME_KEY);
    }
    renderHome();
  }

  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    window.addEventListener('load', () => { navigator.serviceWorker.register('sw.js').catch(() => {}); });
  }

  init();
})();
