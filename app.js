/* حافظ — offline Arabic/English flashcards with spaced repetition.
   Pure client side: no network calls, no accounts, progress in localStorage. */
(function () {
  'use strict';

  var DAY = 86400000, HOUR = 3600000, MIN = 60000;
  var STORE = 'hafez.state.v1';
  var APP_VERSION = '2.38.61';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function now() { return Date.now(); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function uid(p) { return (p || 'x') + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

  /* ---------------- state ---------------- */
  function defaultState() {
    return {
      v: 1,
      settings: { newPerDay: 15, reviewPerDay: 120, sound: true, ttsRate: 0.9, theme: 'dark', remind: false, remindTime: '19:00' },
      cards: {}, read: {}, customDecks: [], overrides: {}, days: {}, xp: 0, streak: 0, bestStreak: 0, lastDay: null,
      games: { quiz: { best: 0, plays: 0 }, match: { best: 0, plays: 0 }, type: { best: 0, plays: 0 }, listen: { best: 0, plays: 0 }, build: { best: 0, plays: 0 }, blank: { best: 0, plays: 0 }, scramble: { best: 0, plays: 0 } },
      miss: {},
      totals: { reviews: 0, correct: 0 },
      createdAt: now()
    };
  }
  function load() {
    try {
      var raw = localStorage.getItem(STORE);
      if (!raw) return defaultState();
      var p = JSON.parse(raw);
      var d = defaultState();
      var s = Object.assign(d, p || {});
      s.settings = Object.assign(d.settings, (p && p.settings) || {});
      s.games = Object.assign(d.games, (p && p.games) || {});
      s.totals = Object.assign(d.totals, (p && p.totals) || {});
      s.miss = Object.assign({}, (p && p.miss) || {});
      // v2.6: the old slow-speech switch is now just a preset on the speed slider
      if (s.settings.slowSpeech) { s.settings.ttsRate = 0.5; }
      delete s.settings.slowSpeech;
      return s;
    } catch (e) { return defaultState(); }
  }
  var S = load();
  var saveTimer = null;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      try { localStorage.setItem(STORE, JSON.stringify(S)); }
      catch (e) { toast('مساحة التخزين مليانة، مش قادر أحفظ'); }
    }, 60);
  }

  /* ---------------- decks ---------------- */
  var BUILTIN = (window.HAFEZ_DECKS || []).map(function (d) {
    return {
      id: d.id, title: d.title, subtitle: d.subtitle, icon: d.icon, color: d.color, builtin: true,
      cards: d.cards.map(function (c, i) {
        var id = d.id + ':' + i;
        var ov = (S && S.overrides) ? S.overrides[id] : null;
        return { id: id, deck: d.id, en: c.en, ar: (ov && ov.ar) ? ov.ar : c.ar, pos: c.pos || '', ex: c.ex || '', exAr: c.exAr || '', arOrig: c.ar, fixed: !!(ov && ov.ar) };
      })
    };
  });
  // حزمة «كلمات من النصوص»: الكلمات اللي اللاعب داس عليها في القراءة — بتدخل نفس محرك المراجعة
  function readingDeck() {
    var rs = S.read || {};
    var keys = Object.keys(rs);
    if (!keys.length) return null;
    var cards = keys.map(function (w) {
      var r = rs[w];
      return { id: 'rd-' + w, deck: 'fromreadings', en: r.en, ar: r.ar, pos: '', ex: '', exAr: '', arOrig: r.ar, fixed: false };
    });
    var t0 = now(), dueNow = 0;
    keys.forEach(function (w) { var c = S.cards['rd-' + w]; if (c && c.due <= t0) dueNow++; });
    var sub = keys.length + ' كلمات' + (dueNow ? ' · ' + dueNow + ' مستحقة النهاردة' : ' · مفيش مستحق النهاردة');
    return { id: 'fromreadings', title: 'كلمات من النصوص', subtitle: sub, icon: '📖',
      color: '#7C9CF5', builtin: false, fromRead: true, cards: cards };
  }
  function addReadCard(word, ar, readingId) {
    var w = String(word || '').toLowerCase().trim();
    if (!w || !ar || isProfane(w)) return false;
    if (!S.read) S.read = {};
    if (!S.read[w]) S.read[w] = { en: word, ar: ar, from: readingId || '', at: now() };
    var id = 'rd-' + w;
    if (!S.cards[id]) S.cards[id] = { st: 'learn', step: 0, due: now() + 10 * MIN, ivl: 10 * MIN, ease: 2.5, reps: 1, lapses: 0, first: now(), last: 0 };
    return true;
  }
  function allDecks() { var rd = readingDeck(); return rd ? [rd].concat(BUILTIN, S.customDecks) : BUILTIN.concat(S.customDecks); }
  function getDeck(id) {
    var list = allDecks();
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }
  // كلمات بذيئة: تظهر في القراءة بوسم «(بذيء)»، ومبتدخلش كروت مراجعة ولا اختبار
  var PROFANE = { bastard: 1, motherfucker: 1, shit: 1, fuck: 1, fucking: 1, fucked: 1, asshole: 1, bitch: 1, dick: 1,
    cock: 1, whore: 1, slut: 1, prick: 1, wanker: 1, bugger: 1, bullshit: 1, crap: 1, piss: 1, goddamn: 1, screw: 1,
    cunt: 1, douchebag: 1, jackass: 1, dumbass: 1, nigger: 1, faggot: 1, retard: 1 };
  function isProfane(en) { return !!PROFANE[String(en || '').toLowerCase().trim()]; }
  function allCards() {
    var out = [];
    allDecks().forEach(function (d) { out = out.concat(d.cards); });
    return out.filter(function (c) { return !isProfane(c.en); });
  }
  var CARD_MAP = {};
  function cardIndex() {
    CARD_MAP = {};
    allCards().forEach(function (c) { CARD_MAP[c.id] = c; });
    return CARD_MAP;
  }
  function cardsOf(deckIds) {
    if (!deckIds || !deckIds.length) return allCards();
    var out = [];
    deckIds.forEach(function (id) { var d = getDeck(id); if (d) out = out.concat(d.cards); });
    return out;
  }

  /* ---------------- scheduling ---------------- */
  var CUR_READ = null; // النص المفتوح دلوقتي — بنسبة كلمة المراجعة له
  var LEARN_STEPS = [1, 10]; // minutes
  var GRAD_INTERVAL = 1 * DAY;
  var EASY_INTERVAL = 4 * DAY;
  var MASTERED_IVL = 21 * DAY;

  function prog(id) { return S.cards[id] || null; }
  function statusOf(id) {
    var p = S.cards[id];
    if (!p || !p.reps) return 'new';
    if (p.st === 'review') return p.ivl >= MASTERED_IVL ? 'mastered' : 'review';
    return 'learn';
  }
  function previewInterval(card, grade) {
    var p = S.cards[card.id];
    var isNew = !p || !p.reps;
    var st = isNew ? 'learn' : p.st;
    var step = p ? p.step : 0;
    var ivl = p ? p.ivl : 0;
    var ease = p ? p.ease : 2.5;
    if (st === 'learn' || st === 'relearn' || st === 'new') {
      if (grade === 0) return 1 * MIN;
      if (grade === 1) return 6 * MIN;
      if (grade === 2) {
        var nextStep = step + 1;
        return nextStep >= LEARN_STEPS.length ? GRAD_INTERVAL : LEARN_STEPS[nextStep] * MIN;
      }
      return EASY_INTERVAL;
    }
    if (grade === 0) return 10 * MIN;
    if (grade === 1) return Math.max(ivl * 1.2, DAY);
    if (grade === 2) return Math.max(ivl * ease, DAY);
    return Math.max(ivl * ease * 1.3, 2 * DAY);
  }
  function fmtIvl(ms) {
    if (ms < HOUR) return Math.max(1, Math.round(ms / MIN)) + ' د';
    if (ms < DAY) return Math.round(ms / HOUR) + ' س';
    var d = Math.round(ms / DAY);
    if (d < 30) return d + ' ي';
    if (d < 365) return Math.round(d / 30) + ' شهر';
    return (d / 365).toFixed(1) + ' سنة';
  }
  function schedule(card, grade) {
    var t = now();
    var p = S.cards[card.id];
    if (!p) {
      p = S.cards[card.id] = { st: 'new', step: 0, due: 0, ivl: 0, ease: 2.5, reps: 0, lapses: 0, first: t, last: 0 };
    }
    var isNew = !p.reps;
    if (isNew) { p.first = p.first || t; }
    if (p.st === 'new' || p.st === 'learn' || p.st === 'relearn') {
      if (grade === 0) { p.st = 'learn'; p.step = 0; p.ivl = 1 * MIN; p.due = t + p.ivl; }
      else if (grade === 1) { p.st = 'learn'; p.ivl = 6 * MIN; p.due = t + p.ivl; }
      else if (grade === 2) {
        if (p.step + 1 >= LEARN_STEPS.length) { p.st = 'review'; p.ivl = GRAD_INTERVAL; p.due = t + p.ivl; }
        else { p.step = p.step + 1; p.st = 'learn'; p.ivl = LEARN_STEPS[p.step] * MIN; p.due = t + p.ivl; }
      } else { p.st = 'review'; p.step = 0; p.ivl = EASY_INTERVAL; p.due = t + p.ivl; }
    } else {
      if (grade === 0) {
        p.lapses = (p.lapses || 0) + 1; p.ease = Math.max(1.3, p.ease - 0.2);
        p.st = 'relearn'; p.step = 0; p.ivl = 10 * MIN; p.due = t + p.ivl;
      } else if (grade === 1) {
        p.ease = Math.max(1.3, p.ease - 0.15); p.ivl = Math.max(p.ivl * 1.2, DAY); p.due = t + p.ivl;
      } else if (grade === 2) {
        p.ivl = Math.max(p.ivl * p.ease, DAY); p.due = t + p.ivl;
      } else {
        p.ease = Math.min(3.2, p.ease + 0.15); p.ivl = Math.max(p.ivl * p.ease * 1.3, 2 * DAY); p.due = t + p.ivl;
      }
    }
    p.reps = (p.reps || 0) + 1;
    if (grade === 0) p.agains = (p.agains || 0) + 1;
    p.last = t;
    return p;
  }
  function dueList(deckIds) {
    var t = now();
    return cardsOf(deckIds).filter(function (c) {
      var p = S.cards[c.id];
      return p && p.reps && p.due <= t;
    }).sort(function (a, b) { return S.cards[a.id].due - S.cards[b.id].due; });
  }
  function newList(deckIds) {
    return cardsOf(deckIds).filter(function (c) { var p = S.cards[c.id]; return !p || !p.reps; });
  }
  function newIntroducedToday() { var d = S.days[dayKey()]; return d ? (d.n || 0) : 0; }
  function newAllowance() { return Math.max(0, S.settings.newPerDay - newIntroducedToday()); }

  /* ---------------- day / streak / xp ---------------- */
  function dayKey(ts) {
    var d = new Date(ts == null ? now() : ts);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function shiftKey(key, n) {
    var parts = key.split('-');
    var d = new Date(+parts[0], +parts[1] - 1, +parts[2]);
    d.setDate(d.getDate() + n);
    return dayKey(d.getTime());
  }
  function touchDay() {
    var k = dayKey();
    var rec = S.days[k] || (S.days[k] = { r: 0, c: 0, n: 0, g: 0 });
    if (S.lastDay !== k) {
      S.streak = (S.lastDay === shiftKey(k, -1)) ? (S.streak + 1) : 1;
      S.lastDay = k;
      if (S.streak > S.bestStreak) S.bestStreak = S.streak;
    }
    return rec;
  }
  function levelInfo() {
    var xp = S.xp, lvl = 1, need = 120, acc = 0;
    while (xp >= acc + need && lvl < 99) { acc += need; lvl++; need = Math.round(need * 1.28); }
    return { lvl: lvl, cur: xp - acc, need: need, pct: Math.round((xp - acc) / need * 100) };
  }
  function addXp(n) {
    var before = levelInfo().lvl;
    S.xp += n;
    var after = levelInfo().lvl;
    if (after > before && after > 1) setTimeout(function () { toast('وصلت للمستوى ' + after); }, 500);
  }
  function retention() {
    var t = S.totals;
    if (!t.reviews) return 0;
    return Math.round(t.correct / t.reviews * 100);
  }

  /* ---------------- sound + speech ---------------- */
  var AC = null;
  function beep(freq, dur, type, gain) {
    if (!S.settings.sound) return;
    try {
      AC = AC || new (window.AudioContext || window.webkitAudioContext)();
      var o = AC.createOscillator(), g = AC.createGain();
      o.type = type || 'sine'; o.frequency.value = freq;
      g.gain.value = gain == null ? 0.06 : gain;
      o.connect(g); g.connect(AC.destination);
      var t = AC.currentTime;
      g.gain.setValueAtTime(g.gain.value, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.start(t); o.stop(t + dur + 0.02);
    } catch (e) {}
  }
  function buzz(p) {
    if (!S.settings.sound) return;
    if (navigator.vibrate) { try { navigator.vibrate(p); } catch (e) {} }
  }
  function sndGood() { buzz(14); beep(880, 0.12, 'sine', 0.05); setTimeout(function () { beep(1320, 0.14, 'sine', 0.04); }, 90); }
  function sndBad() { buzz([18, 45, 18]); beep(180, 0.2, 'sawtooth', 0.04); }
  function sndTap() { beep(520, 0.06, 'sine', 0.03); }
  var voice = null;
  function pickVoice() {
    if (!('speechSynthesis' in window)) return null;
    var vs = window.speechSynthesis.getVoices() || [];
    for (var i = 0; i < vs.length; i++) if (/^en(-|_)?/i.test(vs[i].lang)) { voice = vs[i]; break; }
    return voice;
  }
  function speak(text) {
    if (!('speechSynthesis' in window)) { toast('النطق مش مدعوم في المتصفح ده'); return; }
    try {
      window.speechSynthesis.cancel();
      var u = new SpeechSynthesisUtterance(text);
      u.lang = 'en-US'; u.rate = (S.settings.ttsRate || 0.9);
      if (!voice) pickVoice();
      if (voice) u.voice = voice;
      window.speechSynthesis.speak(u);
    } catch (e) {}
  }
  if ('speechSynthesis' in window) { pickVoice(); window.speechSynthesis.onvoiceschanged = pickVoice; }

  /* ---------------- ui plumbing ---------------- */
  var toastTimer = null;
  var hintTimer = null;
  function hint(msg) {
    var el = $('#hintBar');
    if (!el) { toast(msg); return; }
    el.textContent = msg; el.classList.remove('hidden');
    clearTimeout(hintTimer);
    hintTimer = setTimeout(function () { el.classList.add('hidden'); }, 6000);
  }
  function toast(msg) {
    var el = $('#toast');
    el.textContent = msg; el.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('on'); }, 2200);
  }
  var modalOk = null;
  function confirmBox(title, text, okLabel, onOk, danger) {
    $('#modalTitle').textContent = title;
    $('#modalText').textContent = text;
    var ok = $('#modalOk');
    ok.textContent = okLabel || 'تمام';
    ok.className = 'btn ' + (danger ? 'danger' : 'primary');
    modalOk = onOk;
    $('#modal').classList.remove('hidden');
  }
  function closeModal() { $('#modal').classList.add('hidden'); modalOk = null; }
  $('#modalCancel').addEventListener('click', closeModal);
  $('#modalOk').addEventListener('click', function () { var f = modalOk; closeModal(); if (f) f(); });
  $('#modal').addEventListener('click', function (e) { if (e.target.id === 'modal') closeModal(); });

  var currentView = 'home';
  var VIEWS = ['home', 'deck', 'review', 'done', 'games', 'quiz', 'match', 'type', 'listen', 'place', 'read', 'build', 'tips', 'search', 'stats', 'settings', 'tf', 'scramble'];
  function show(view, opts) {
    opts = opts || {};
    if (VIEWS.indexOf(view) < 0) view = 'home';
    if (currentView === 'review' && view !== 'review' && !opts.keepSession) endSession(true);
    if (view !== 'quiz' && typeof Qz !== 'undefined' && Qz.timer) { clearInterval(Qz.timer); Qz.timer = null; Qz.locked = true; }
    if (view !== 'match' && typeof Mt !== 'undefined' && Mt.timer) { clearInterval(Mt.timer); Mt.timer = null; Mt.busy = true; }
    currentView = view;
    if (!$('#modal').classList.contains('hidden')) closeModal();
    VIEWS.forEach(function (v) {
      var el = $('#view-' + v);
      if (el) el.classList.toggle('on', v === view);
    });
    var navMap = { home: 'home', deck: 'home', review: 'home', done: 'home', games: 'games', quiz: 'games', match: 'games', type: 'games', listen: 'games', place: 'home', read: 'home', build: 'games', tf: 'games', scramble: 'games', tips: 'settings', search: 'home', stats: 'stats', settings: 'settings' };
    $$('#bottomNav button').forEach(function (b) {
      b.classList.toggle('on', b.getAttribute('data-nav') === navMap[view]);
    });
    var focusMode = (view === 'review' || view === 'quiz' || view === 'match' || view === 'type' || view === 'listen' || view === 'place' || view === 'build' || view === 'tf' || view === 'scramble' || view === 'done');
    $('#topbar').style.display = focusMode ? 'none' : '';
    $('#bottomNav').style.display = focusMode ? 'none' : '';
    window.scrollTo(0, 0);
    if (opts.render !== false) render(view);
  }
  function render(view) {
    if (view === 'home') renderHome();
    else if (view === 'deck') renderDeck();
    else if (view === 'games') renderGames();
    else if (view === 'stats') renderStats();
    else if (view === 'read') renderRead();
    else if (view === 'tips') renderTips();
    else if (view === 'search') renderSearch();
    else if (view === 'settings') renderSettings();
  }

  document.addEventListener('click', function (e) {
    var nav = e.target.closest('[data-nav]');
    if (nav) { show(nav.getAttribute('data-nav')); return; }
    var shb = e.target.closest('[data-share]');
    if (shb) { doShare(shb); return; }
    var go = e.target.closest('[data-go]');
    if (go) {
      var dest = go.getAttribute('data-go');
      if (dest === 'quiz') startQuiz();
      else if (dest === 'match') startMatch();
      else if (dest === 'type') startTyping();
      else if (dest === 'review') startSession(null, {});
      else if (dest === 'weak') startWeak();
      else if (dest === 'daily') startDaily();
      else if (dest === 'listen') startListen();
      else if (dest === 'place') startPlacement();
      else if (dest === 'read') { show('read'); renderRead(); }
      else if (dest === 'build') startBuild();
      else if (dest === 'tf') startTF();
      else if (dest === 'blank') startBlank();
      else if (dest === 'scramble') startScramble();
      else if (dest === 'search') { show('search'); renderSearch(); }
      else show(dest);
      return;
    }
    var back = e.target.closest('[data-back]');
    if (back) { show(back.getAttribute('data-back')); return; }
  });


  /* ---- true / false speed game ---- */
  var Tf = { items: [], i: 0, score: 0, right: 0, combo: 1, left: 30, timer: null, isTrue: true, card: null, locked: false, missed: [] };
  function startTF() {
    var pool = shuffle(gamePool()).filter(function (c) { return c.en && c.ar && c.en.length <= 18; });
    if (pool.length < 6) { toast('محتاج كلمات أكتر في التطبيق'); return; }
    if (Tf.timer) { clearInterval(Tf.timer); Tf.timer = null; }
    Tf = { items: pool, i: 0, score: 0, right: 0, combo: 1, left: 30, timer: null, isTrue: true, card: null, locked: false, missed: [] };
    show('tf', { keepSession: true, render: false });
    $('#tfScore').textContent = '0';
    var tgs2 = document.querySelector('#view-tf .g-score'); if (tgs2) tgs2.style.display = '';
    $('#tfFoot').innerHTML = '';
    var ta = document.querySelector('#view-tf .type-actions'); if (ta) ta.style.display = '';
    var lbls2 = document.querySelectorAll('#view-tf .q-prompt-label');
    for (var lj = 0; lj < lbls2.length; lj++) lbls2[lj].style.display = '';
    renderTF();
    Tf.timer = setInterval(tickTF, 100);
  }
  function tickTF() {
    if (currentView !== 'tf') { if (Tf.timer) { clearInterval(Tf.timer); Tf.timer = null; } return; }
    Tf.left -= 0.1;
    if (Tf.left <= 0) { Tf.left = 0; renderTFBar(); finishTF(); return; }
    renderTFBar();
  }
  function renderTFBar() {
    var bar = $('#tfBar'); if (bar) bar.style.width = (Tf.left / 30 * 100) + '%';
    var t = $('#tfTime'); if (t) t.textContent = Math.ceil(Tf.left) + 'ث';
  }
  function renderTF() {
    var c = Tf.items[Tf.i % Tf.items.length];
    Tf.card = c;
    Tf.isTrue = Math.random() < 0.55;
    var shown = c.ar;
    if (!Tf.isTrue && Tf.items.length > 1) {
      var other = Tf.items[(Tf.i + 1 + Math.floor(Math.random() * (Tf.items.length - 1))) % Tf.items.length];
      if (other && other.ar && other.ar !== c.ar) shown = other.ar; else Tf.isTrue = true;
    }
    $('#tfWord').textContent = c.en;
    $('#tfMeaning').textContent = shown;
    Tf.locked = false;
    renderTFBar();
  }
  function answerTF(saysTrue) {
    if (Tf.locked || !Tf.card) return;
    Tf.locked = true;
    var ok = (saysTrue === Tf.isTrue);
    if (ok) {
      missClear(Tf.card.id);
      Tf.right++;
      Tf.score += 10 * Math.min(Tf.combo, 5);
      Tf.combo = Math.min(5, Tf.combo + 1);
      sndGood();
      $('#tfFoot').innerHTML = '<b style="color:var(--accent)">صح</b>';
    } else {
      missAdd(Tf.card.id);
      if (Tf.missed.indexOf(Tf.card.id) < 0) Tf.missed.push(Tf.card.id);
      Tf.score = Math.max(0, Tf.score - 5);
      Tf.combo = 1;
      sndBad();
      $('#tfFoot').innerHTML = '<b style="color:var(--danger)">غلط</b> — <b dir="ltr">' + esc(Tf.card.en) + '</b> = ' + esc(Tf.card.ar);
    }
    $('#tfScore').textContent = Tf.score;
    Tf.i++;
    setTimeout(function () { if (Tf.timer && currentView === 'tf') renderTF(); }, 430);
  }
  function finishTF() {
    if (Tf.timer) { clearInterval(Tf.timer); Tf.timer = null; }
    S.games.tf = S.games.tf || { best: 0, plays: 0 };
    var prevBest = S.games.tf.best || 0;
    var isBest = Tf.score > prevBest;
    S.games.tf.best = Math.max(prevBest, Tf.score);
    S.games.tf.plays = (S.games.tf.plays || 0) + 1;
    var rec = touchDay(); rec.g = (rec.g || 0) + 1;
    addXp(10 + Math.round(Tf.score / 20));
    save(); renderTop();
    $('#tfWord').textContent = '⏱';
    $('#tfMeaning').textContent = Tf.score + ' نقطة';
    var tgs = document.querySelector('#view-tf .g-score'); if (tgs) tgs.style.display = 'none';
    var ta2 = document.querySelector('#view-tf .type-actions'); if (ta2) ta2.style.display = 'none';
    var lbls = document.querySelectorAll('#view-tf .q-prompt-label');
    for (var li = 0; li < lbls.length; li++) lbls[li].style.display = 'none';
    $('#tfFoot').innerHTML =
      '<div class="done-stats" style="margin:6px 0 14px">' +
      bestCardNoRepeat(S.games.tf.best, isBest, 'أفضل نتيجة') +
      '<div class="dstat2"><b>' + Tf.right + '</b><small>صح</small></div>' +
      '<div class="dstat2"><b>' + Math.round(Tf.right / Math.max(1, Tf.i) * 100) + '%</b><small>دقة</small></div>' +
      '</div>' +
      (Tf.missed.length ? '<button class="btn primary big" id="tfMiss">راجع غلطاتك (' + Tf.missed.length + ')</button>' : '') +
      shareBtnHtml('سريع أو خطأ', Tf.score, Tf.right, 0) +
      '<button class="btn' + (Tf.missed.length ? ' ghost' : ' primary') + ' big" id="tfAgain">العب تاني</button>' +
      '<button class="btn ghost big" data-go="games">رجوع للألعاب</button>';
    var ag = $('#tfAgain'); if (ag) ag.onclick = function () { startTF(); };
    var tm2 = $('#tfMiss'); if (tm2) tm2.onclick = function () { startSession(allDecks().map(function (d) { return d.id; }), { ids: Tf.missed.slice() }); };
    var best = $('#tfBest'); if (best) best.textContent = 'أفضل: ' + S.games.tf.best;
  }
  var missBtn = $('#missCard');
  if (missBtn) missBtn.addEventListener('click', startMissReview);
  var tfY = $('#tfYes'), tfN = $('#tfNo');
  if (tfY) tfY.addEventListener('click', function () { answerTF(true); });
  if (tfN) tfN.addEventListener('click', function () { answerTF(false); });

  /* ---- رتّب الحروف: unscramble the English word ---- */
  var Scr = { items: [], i: 0, score: 0, right: 0, combo: 1, built: [], tiles: [], card: null, locked: false, missed: [], total: 10 };
  function startScramble() {
    var pool = shuffle(gamePool()).filter(function (c) {
      return c.en && c.ar && /^[A-Za-z]{3,11}$/.test(c.en);
    });
    if (pool.length < 6) { toast('محتاج كلمات أكتر في التطبيق'); return; }
    Scr = { items: pool, i: 0, score: 0, right: 0, combo: 1, built: [], tiles: [], card: null, locked: false, missed: [], total: 10 };
    show('scramble', { keepSession: true, render: false });
    $('#scrScore').textContent = '0';
    $('#scrFoot').innerHTML = '';
    var ta = document.querySelector('#view-scramble .type-actions'); if (ta) ta.style.display = '';
    var lbl = document.querySelector('#view-scramble .q-prompt-label'); if (lbl) lbl.style.display = '';
    var m = $('#scrMeaning'); if (m) m.style.display = '';
    var qc = document.querySelector('#view-scramble .quiz-q'); if (qc) qc.style.display = '';
    var tst = $('#scrTiles'); if (tst) tst.style.display = '';
    var scv2 = $('#view-scramble'); if (scv2) scv2.classList.remove('scr-done');
    var gsc2 = document.querySelector('#view-scramble .g-score'); if (gsc2) gsc2.style.display = '';
    var gcm2 = document.querySelector('#view-scramble .g-combo'); if (gcm2) gcm2.style.display = '';
    renderScr();
  }
  function scrambleLetters(word) {
    var letters = word.split('');
    for (var t = 0; t < 12; t++) {
      for (var i = letters.length - 1; i > 0; i--) {
        var j = Math.floor(Math.random() * (i + 1));
        var tmp = letters[i]; letters[i] = letters[j]; letters[j] = tmp;
      }
      if (letters.join('').toLowerCase() !== word.toLowerCase()) break;
    }
    return letters;
  }
  function renderScr() {
    if (Scr.i >= Scr.total || Scr.i >= Scr.items.length) { finishScr(); return; }
    var c = Scr.items[Scr.i];
    Scr.card = c;
    Scr.tiles = scrambleLetters(c.en);
    Scr.built = [];
    Scr.locked = false;
    $('#scrMeaning').textContent = c.ar;
    $('#scrProg').textContent = (Scr.i + 1) + '/' + Math.min(Scr.total, Scr.items.length);
    $('#scrFoot').innerHTML = '';
    renderScrBoard();
  }
  function scrFit(n, avail, cell, gap) {
    var max = Math.max(1, Math.floor((avail + gap) / (cell + gap)));
    var rows = Math.ceil(n / max);
    var cols = Math.ceil(n / rows);
    if (cols > n) cols = n;
    return cols;
  }
  function renderScrBoard(state) {
    var word = Scr.card ? Scr.card.en : '';
    var host = $('#scrSlots');
    var avail = (host && host.clientWidth) ? host.clientWidth : Math.max(180, (window.innerWidth || 360) - 96);
    if (host) host.style.gridTemplateColumns = 'repeat(' + scrFit(word.length, avail, 44, 6) + ', 44px)';
    var tilesHost = $('#scrTiles');
    if (tilesHost) tilesHost.style.gridTemplateColumns = 'repeat(' + scrFit(Scr.tiles.length, avail, 48, 6) + ', 48px)';
    var slots = '';
    for (var i = 0; i < word.length; i++) {
      var ch = Scr.built[i] != null ? Scr.tiles[Scr.built[i]] : '';
      var cls = 'scr-slot' + (ch ? ' filled' : '') + (state === 'ok' ? ' ok' : (state === 'bad' ? ' bad' : ''));
      slots += '<button class="' + cls + '" data-slot="' + i + '" aria-label="' + (ch ? ch : 'خانة') + '">' + esc(ch) + '</button>';
    }
    $('#scrSlots').innerHTML = slots;
    var tiles = '';
    for (var t = 0; t < Scr.tiles.length; t++) {
      var used = Scr.built.indexOf(t) >= 0;
      tiles += '<button class="scr-tile' + (used ? ' used' : '') + '" data-tile="' + t + '">' + esc(Scr.tiles[t]) + '</button>';
    }
    $('#scrTiles').innerHTML = tiles;
    $$('#scrSlots .scr-slot').forEach(function (b) {
      b.onclick = function () {
        if (Scr.locked) return;
        var idx = parseInt(b.getAttribute('data-slot'), 10);
        if (Scr.built[idx] == null) return;
        Scr.built.splice(idx, 1);
        sndTap();
        renderScrBoard();
      };
    });
    $$('#scrTiles .scr-tile').forEach(function (b) {
      b.onclick = function () {
        if (Scr.locked) return;
        var idx = parseInt(b.getAttribute('data-tile'), 10);
        if (Scr.built.indexOf(idx) >= 0) return;
        if (Scr.built.length >= word.length) return;
        Scr.built.push(idx);
        sndTap();
        renderScrBoard();
        if (Scr.built.length === word.length) checkScr();
      };
    });
  }
  function checkScr() {
    var c = Scr.card; if (!c) return;
    var guess = Scr.built.map(function (i) { return Scr.tiles[i]; }).join('');
    var ok = guess.toLowerCase() === c.en.toLowerCase();
    Scr.locked = true;
    if (ok) {
      missClear(c.id);
      if (Scr.missed.indexOf(c.id) < 0) Scr.right++;
      Scr.score += 10 * Math.min(Scr.combo, 5);
      Scr.combo = Math.min(5, Scr.combo + 1);
      sndGood();
      renderScrBoard('ok');
      $('#scrFoot').innerHTML = '<b style="color:var(--accent)">تمام</b> — <b dir="ltr">' + esc(c.en) + '</b>';
      speak(c.en);
      Scr.i++;
      setTimeout(function () { if (currentView === 'scramble') renderScr(); }, 620);
    } else {
      if (Scr.missed.indexOf(c.id) < 0) Scr.missed.push(c.id);
      missAdd(c.id);
      Scr.score = Math.max(0, Scr.score - 3);
      Scr.combo = 1;
      sndBad();
      renderScrBoard('bad');
      $('#scrFoot').innerHTML = '<b style="color:var(--danger)">مش صح</b> — جرّب تاني';
      setTimeout(function () {
        if (currentView !== 'scramble') return;
        Scr.built = [];
        Scr.locked = false;
        renderScrBoard();
        $('#scrFoot').innerHTML = '';
      }, 720);
    }
    $('#scrScore').textContent = Scr.score;
  }
  function hintScr() {
    if (Scr.locked || !Scr.card) return;
    var word = Scr.card.en;
    var need = word[Scr.built.length];
    if (!need) return;
    var pick = -1;
    for (var i = 0; i < Scr.tiles.length; i++) {
      if (Scr.built.indexOf(i) >= 0) continue;
      if (Scr.tiles[i].toLowerCase() === need.toLowerCase()) { pick = i; break; }
    }
    if (pick < 0) return;
    Scr.built.push(pick);
    Scr.score = Math.max(0, Scr.score - 2);
    $('#scrScore').textContent = Scr.score;
    sndTap();
    renderScrBoard();
    if (Scr.built.length === word.length) checkScr();
  }
  function copyText(txt, cb) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(txt).then(cb, function () { legacyCopy(txt, cb); });
        return;
      }
    } catch (e) {}
    legacyCopy(txt, cb);
  }
  function legacyCopy(txt, cb) {
    var ta = document.createElement('textarea');
    ta.value = txt;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    try { ta.select(); document.execCommand('copy'); cb(); }
    catch (e) { toast('مش قادر أنسخ دلوقتي — جرّب تاني'); }
    document.body.removeChild(ta);
  }
  var SHARE_URL = 'https://mohamedelsayed16399-bit.github.io/hafez-cards/';
  function bestCardNoRepeat(best, isBest, label) {
    var lab = label || 'أفضل نتيجة';
    if (isBest) {
      return '<div class="dstat2"><b>\uD83C\uDFC6</b><small>' + lab + '</small>' +
        '<i style="display:block;font-style:normal;font-size:11px;font-weight:600;color:var(--accent);margin-top:2px">رقم جديد</i></div>';
    }
    return '<div class="dstat2"><b>' + best + '</b><small>' + lab + '</small></div>';
  }
  function bestCard(best, isBest, label) {
    return '<div class="dstat2"><b>' + best + '</b><small>' + (label || 'أفضل نتيجة') + '</small>' +
      (isBest ? '<i style="display:block;font-style:normal;font-size:11px;font-weight:600;color:var(--accent);margin-top:2px">🏆 رقم جديد</i>' : '') +
      '</div>';
  }
  function shareBtnHtml(name, score, right, total) {
    return '<button class="btn big" data-share="1" data-game="' + esc(name) + '" data-score="' + (score || 0) +
      '" data-right="' + (right || 0) + '" data-total="' + (total || 0) + '"' +
      ' style="border-color:rgba(56,225,176,.55);color:var(--accent)">' +
      '<svg class="ic" style="width:20px;height:20px;vertical-align:-4px;margin-inline-end:8px"><use href="#i-share"/></svg>شارك نتيجتك</button>' +
      '<div class="share-slot" aria-live="polite" style="height:' + (navigator.share ? '0px' : '24px') + ';display:flex;align-items:center;justify-content:center;font-size:13px;line-height:1.4;color:var(--accent);text-align:center"></div>';
  }
  function shareNote(btn, msg) {
    if (!btn || !btn.parentNode) return;
    var slot = btn.nextElementSibling;
    if (!slot || !/share-slot/.test(slot.className)) {
      slot = document.createElement('div');
      slot.className = 'share-slot';
      slot.style.cssText = 'height:0;display:flex;align-items:center;justify-content:center;font-size:13px;line-height:1.4;color:var(--accent);text-align:center';
      btn.parentNode.insertBefore(slot, btn.nextSibling);
    }
    slot.style.height = '24px';
    slot.textContent = msg;
    clearTimeout(slot._t);
    slot._t = setTimeout(function () {
      slot.textContent = '';
      slot.style.height = navigator.share ? '0px' : '24px';
    }, 4000);
  }
  function doShare(btn) {
    var name = btn.getAttribute('data-game') || 'حافظ';
    var score = parseInt(btn.getAttribute('data-score'), 10) || 0;
    var right = parseInt(btn.getAttribute('data-right'), 10) || 0;
    var total = parseInt(btn.getAttribute('data-total'), 10) || 0;
    var txt = 'جبت ' + score + ' نقطة' + (total ? ' و' + right + '/' + total : '') + ' في لعبة «' + name + '» على حافظ — تقدر تكسبني؟';
    if (navigator.share) {
      try {
        var pr = navigator.share({ title: 'حافظ', text: txt, url: SHARE_URL });
        if (pr && pr.catch) pr.catch(function () {});
        return;
      } catch (e) {}
    }
    copyText(txt + '\n' + SHARE_URL, function () { shareNote(btn, '✓ اتنسخ — ابعته لأصحابك'); });
  }
  function finishScr() {
    Scr.locked = true;
    S.games.scramble = S.games.scramble || { best: 0, plays: 0 };
    var prevBest = S.games.scramble.best || 0;
    var isBest = Scr.score > prevBest;
    S.games.scramble.best = Math.max(prevBest, Scr.score);
    S.games.scramble.plays = (S.games.scramble.plays || 0) + 1;
    var rec = touchDay(); rec.g = (rec.g || 0) + 1;
    addXp(10 + Math.round(Scr.score / 20));
    save(); renderTop();
    var qc2 = document.querySelector('#view-scramble .quiz-q'); if (qc2) qc2.style.display = 'none';
    $('#scrTiles').innerHTML = '';
    $('#scrTiles').style.display = 'none';
    var scv = $('#view-scramble'); if (scv) scv.classList.add('scr-done');
    var gsc = document.querySelector('#view-scramble .g-score'); if (gsc) gsc.style.display = 'none';
    var gcm = document.querySelector('#view-scramble .g-combo'); if (gcm) gcm.style.display = 'none';
    var ta = document.querySelector('#view-scramble .type-actions'); if (ta) ta.style.display = 'none';
    $('#scrFoot').innerHTML =
      '<div class="q-prompt-label">خلصت اللعبة</div>' +
      '<div style="font-size:52px;font-weight:800;color:var(--accent);line-height:1.15;margin:6px 0 2px">' + Scr.score + '</div>' +
      '<div class="q-prompt-label" style="margin-bottom:18px">نقطة</div>' +
      '<div class="done-stats" style="margin:6px 0 14px;grid-template-columns:repeat(2,1fr)">' +
      '<div class="dstat2"><b>' + Scr.right + '/' + Math.min(Scr.total, Scr.items.length) + '</b><small>صح من أول مرة</small></div>' +
      bestCardNoRepeat(S.games.scramble.best, isBest, 'أفضل نتيجة') +
      '</div>' +
      shareBtnHtml('رتّب الحروف', Scr.score, Scr.right, Math.min(Scr.total, Scr.items.length)) +
      (Scr.missed.length ? '<button class="btn primary big" id="scrMiss">راجع غلطاتك (' + Scr.missed.length + ')</button>' : '') +
      '<button class="btn' + (Scr.missed.length ? ' ghost' : ' primary') + ' big" id="scrAgain">العب تاني</button>' +
      '<button class="btn ghost big" data-go="games">رجوع للألعاب</button>';
    var ag = $('#scrAgain'); if (ag) ag.onclick = function () { startScramble(); };
    var ms = $('#scrMiss'); if (ms) ms.onclick = function () { startSession(allDecks().map(function (d) { return d.id; }), { ids: Scr.missed.slice() }); };
    var best = $('#scrBest'); if (best) best.textContent = 'أفضل: ' + S.games.scramble.best;
  }
  var scrC = $('#scrClear'), scrH = $('#scrHint');
  if (scrC) scrC.addEventListener('click', function () { if (Scr.locked) return; Scr.built = []; sndTap(); renderScrBoard(); });
  if (scrH) scrH.addEventListener('click', hintScr);

  /* ---------------- home ---------------- */
  function renderTop() {
    var lv = levelInfo();
    // الشارة مبقتش واضحة لوحدها: دوس عليها تقولك هي إيه
    var _sp = $('#streakPill'), _xp = $('#xpPill');
    if (_sp && !_sp.dataset.wired) {
      _sp.dataset.wired = '1';
      _sp.style.cursor = 'pointer';
      _sp.onclick = function () { hint('ستريك: ' + S.streak + ' يوم متتالٍ — أفضل سلسلة: ' + S.bestStreak + ' يوم'); };
    }
    if (_xp && !_xp.dataset.wired) {
      _xp.dataset.wired = '1';
      _xp.style.cursor = 'pointer';
      _xp.onclick = function () { var l = levelInfo(); hint('المستوى ' + l.lvl + ' — ' + l.cur + '/' + l.need + ' نقطة'); };
    }
    $('#streakNum').textContent = S.streak;
    $('#lvlNum').textContent = lv.lvl;
    $('#xpFill').style.width = clamp(lv.pct, 0, 100) + '%';
    $('#xpPill').title = 'المستوى ' + lv.lvl + ' — ' + lv.cur + '/' + lv.need + ' نقطة';
  }
  /* ---- words the learner keeps getting wrong ---- */
  function missAdd(id) {
    if (!id) return;
    S.miss = S.miss || {};
    S.miss[id] = (S.miss[id] || 0) + 1;
  }
  function missClear(id) {
    if (S.miss && S.miss[id]) { delete S.miss[id]; }
  }
  function missIds() {
    var m = S.miss || {};
    var idx = cardIndex();
    return Object.keys(m).filter(function (id) { return m[id] > 0 && (CARD_MAP[id] || idx[id]); })
      .sort(function (a, b) { return m[b] - m[a]; }).slice(0, 20);
  }
  function renderMiss() {
    var el = $('#missCard');
    if (!el) return;
    var ids = missIds();
    if (!ids.length) { el.classList.add('hidden'); return; }
    el.classList.remove('hidden');
    $('#missCount').textContent = ids.length;
    $('#missMeta').textContent = ids.length === 1 ? 'لسه بتلغبطك — راجعها دلوقتي'
      : 'مراجعة سريعة تثبّتهم من غير ما تنساهم';
  }
  function startMissReview() {
    var ids = missIds();
    if (!ids.length) { toast('مفيش كلمات في القائمة 👌'); return; }
    startSession(allDecks().map(function (d) { return d.id; }), { ids: ids });
  }

  function renderHome() {
    renderTop();
    renderHomeExtras();
    var due = dueList().length;
    var allow = newAllowance();
    var news = newList().length;
    var todayRec = S.days[dayKey()] || { r: 0, n: 0 };
    var done = todayRec.r;
    var todayWork = due + Math.min(allow, news);
    var goal = Math.max(1, done + todayWork);
    $('#goalDone').textContent = done;
    $('#goalTarget').textContent = goal;
    var pct = clamp(done / goal, 0, 1);
    var C = 2 * Math.PI * 27;
    var ring = $('#ringFg');
    ring.style.strokeDasharray = C;
    ring.style.strokeDashoffset = C * (1 - pct);
    var nextDue = null;
    Object.keys(S.cards).forEach(function (id) {
      var pr = S.cards[id];
      if (pr && pr.due > now() && (nextDue === null || pr.due < nextDue)) nextDue = pr.due;
    });
    $('#dueMeta').textContent = due ? ('مستحق للمراجعة: ' + due)
      : (nextDue ? ('مفيش كلمات للمراجعة — أقرب مراجعة بعد ' + fmtIvl(nextDue - now())) : 'مفيش كلمات للمراجعة دلوقتى');
    $('#newMeta').textContent = 'جديدة متاحة: ' + Math.min(allow, news);
    $('#qDue').textContent = due ? (due + ' كلمة') : 'مفيش';
    var hour = new Date().getHours();
    $('#heroHi').textContent = hour < 12 ? 'صباح الخير' : hour < 18 ? 'نهارك سعيد' : 'مساء الخير';
    var sr = $('#startReview');
    if (due === 0 && Math.min(allow, news) === 0) {
      sr.textContent = 'مفيش كلمات للمراجعة — العب شوية';
    } else {
      sr.textContent = 'ابدأ المراجعة · ' + (due + Math.min(allow, news)) + ' كلمة';
    }
    var onb = $('#onboard');
    if (onb) onb.style.display = S.onboarded ? 'none' : '';
    renderWordOfDay();
    renderMiss();
    renderToday();
    renderDeckList();
    renderTip();
  }
  function deckStats(deck) {
    var due = 0, mastered = 0, learn = 0, fresh = 0, seen = 0;
    var t = now();
    deck.cards.forEach(function (c) {
      var st = statusOf(c.id);
      if (st === 'new') fresh++;
      else if (st === 'mastered') { mastered++; seen++; }
      else if (st === 'review') { seen++; if (S.cards[c.id].due <= t) due++; }
      else { learn++; seen++; if (S.cards[c.id].due <= t) due++; }
    });
    return { total: deck.cards.length, due: due, mastered: mastered, learn: learn, new: fresh, seen: seen,
      pct: deck.cards.length ? Math.round(mastered / deck.cards.length * 100) : 0,
      pctSeen: deck.cards.length ? Math.round(seen / deck.cards.length * 100) : 0 };
  }
  var deckShowAll = false;
  function renderDeckList() {
    var wrap = $('#deckList');
    var html = '';
    var decks = allDecks();
    var mine = (S.customDecks || []).filter(function (d) { return d.cards && d.cards.length; });
    if (mine.length) decks = mine.concat(BUILTIN);
    var shown = (deckShowAll || decks.length <= 6) ? decks : decks.slice(0, 6);
    shown.forEach(function (d) {
      var st = deckStats(d);
      html += '<button class="deck-item" data-deck="' + esc(d.id) + '" style="--c:' + esc(d.color || '#38E1B0') + '">' +
        '<div class="deck-ic">' + esc((d.title || 'ح').trim().charAt(0)) + '</div>' +
        '<div class="deck-info"><div class="deck-name">' + esc(d.title) +
        (st.due ? '<span class="due-badge">' + st.due + '</span>' : '') + '</div>' +
        '<div class="deck-sub2">' + esc(d.subtitle || (st.total + ' كلمة')) + '</div>' +
        '<div class="deck-prog"><i style="width:' + st.pctSeen + '%"></i></div></div>' +
        '<div class="deck-pct">' + st.pctSeen + '%</div></button>';
    });
    if (!deckShowAll && decks.length > 6) {
      html += '<button class="btn ghost wide show-all" id="deckShowAll">شوف كل الحزم (' + decks.length + ')</button>';
    }
    wrap.innerHTML = html;
    $$('.deck-item', wrap).forEach(function (b) {
      b.addEventListener('click', function () { openDeck(b.getAttribute('data-deck')); });
    });
    var sa = $('#deckShowAll');
    if (sa) sa.onclick = function () { deckShowAll = true; renderDeckList(); };
  }
  var TIPS = [
    'المراجعة اليومية أهم من الكميات الكبيرة. 10 دقايق كل يوم أحسن من ساعتين مرة في الأسبوع.',
    'الكلمة اللي بتغلط فيها بترجع لك بسرعة. الكلمة اللي بتعرفها بتغيب شهور. ده مش عيب، ده التصميم.',
    'استخدم زرار "سهل" لما تعرف الكلمة من غير تفكير، وزرار "أعِد" لما تحس إنها مش ثابتة.',
    'جرّب لعبة "اكتب الكلمة" — الكتابة بتثبّت الكلمة أكتر من الاختيار من متعدد.',
    'التطبيق بيشتغل بدون إنترنت. ثبّته على الشاشة الرئيسية من الإعدادات.',
    'لو حابب تضيف كلماتك، اضغط "+ حزمة" في الرئيسية، أو استورد ملف CSV من الإعدادات.'
  ];
  function renderTip() {
    var i = Math.floor(now() / DAY) % TIPS.length;
    $('#tipCard').innerHTML = '<b>نصيحة اليوم</b><br>' + esc(TIPS[i]);
  }

  /* ---------------- deck view ---------------- */
  var deckCtx = { id: null, filter: 'all', q: '' };
  function openDeck(id) {
    var d = getDeck(id);
    if (!d) return;
    deckCtx = { id: id, filter: 'all', q: '' };
    cardIndex();
    show('deck');
  }
  function renderDeck() {
    var d = getDeck(deckCtx.id);
    if (!d) { show('home'); return; }
    cardIndex();
    $('#deckTitle').textContent = d.title;
    $('#deckSub').textContent = d.subtitle || '';
    var st = deckStats(d);
    $('#deckStats').innerHTML =
      '<div class="dstat"><b>' + st.total + '</b><small>كلمة</small></div>' +
      '<div class="dstat"><b>' + st.due + '</b><small>مستحق</small></div>' +
      '<div class="dstat"><b>' + st.learn + '</b><small>يتعلّم</small></div>' +
      '<div class="dstat"><b>' + st.mastered + '</b><small>متقن</small></div>';
    $('#deckReviewBtn').textContent = 'راجع المستحق (' + st.due + ')';
    $('#deckNewBtn').textContent = 'تعلّم جديد (' + Math.min(st.new, newAllowance()) + ')';
    $('#deckReviewBtn').disabled = st.due === 0;
    $('#deckReviewBtn').style.opacity = st.due === 0 ? '.45' : '1';
    var canNew = Math.min(st.new, newAllowance()) > 0;
    $('#deckNewBtn').disabled = !canNew;
    $('#deckNewBtn').style.opacity = canNew ? '1' : '.45';
    $('#deckSearch').value = deckCtx.q;
    $$('#deckFilters .chip').forEach(function (c) {
      c.classList.toggle('on', c.getAttribute('data-filter') === deckCtx.filter);
    });
    renderCardRows();
    var foot = '';
    if (!d.builtin) {
      foot = '<button class="btn ghost wide" id="deckAddCard">+ أضف كلمة للحزمة</button>' +
        '<button class="btn ghost wide" id="deckDel">حذف الحزمة</button>';
    } else {
      foot = '<p class="fine center">حزمة جاهزة — تقدر تضيف كلماتك في حزمة خاصة من الرئيسية.</p>';
    }
    $('#deckFoot').innerHTML = foot;
    var addBtn = $('#deckAddCard');
    if (addBtn) addBtn.addEventListener('click', function () { addCardFlow(d.id); });
    var delBtn = $('#deckDel');
    if (delBtn) delBtn.addEventListener('click', function () {
      confirmBox('حذف الحزمة', 'هتحذف "' + d.title + '" وكل تقدّمها. متأكد؟', 'احذف', function () {
        S.customDecks = S.customDecks.filter(function (x) { return x.id !== d.id; });
        d.cards.forEach(function (c) { delete S.cards[c.id]; });
        save(); toast('اتحذفت'); show('home');
      }, true);
    });
    $('#deckReviewBtn').onclick = function () { startSession([d.id], { onlyNew: false }); };
    $('#deckNewBtn').onclick = function () { startSession([d.id], { onlyNew: true }); };
    var dqb = $('#deckQuizBtn');
    if (dqb) {
      var qpool = cardsOf([d.id]);
      var canQuiz = qpool.length >= 6;
      dqb.disabled = !canQuiz;
      dqb.style.opacity = canQuiz ? '1' : '.45';
      dqb.textContent = canQuiz ? ('اختبرني في الحزمة · ' + Math.min(10, qpool.length) + ' سؤال') : 'الحزمة صغيرة على الاختبار';
      dqb.onclick = function () { startQuiz(shuffle(qpool).slice(0, 10)); };
    }
  }
  function renderCardRows() {
    var d = getDeck(deckCtx.id);
    if (!d) return;
    var q = deckCtx.q.trim().toLowerCase();
    var rows = d.cards.filter(function (c) {
      if (q && (c.en.toLowerCase().indexOf(q) < 0 && normAr(c.ar).indexOf(normAr(q)) < 0)) return false;
      var st = statusOf(c.id);
      if (deckCtx.filter === 'all') return true;
      if (deckCtx.filter === 'learn') return st === 'learn';
      return st === deckCtx.filter;
    });
    if (!rows.length) {
      $('#cardRows').innerHTML = '<div class="empty">مفيش كلمات بالفلتر ده.</div>';
      return;
    }
    var html = '';
    rows.forEach(function (c) {
      var st = statusOf(c.id);
      var label = { new: 'جديد', learn: 'يتعلّم', review: 'مراجعة', mastered: 'متقن' }[st];
      html += '<div class="crow" data-card="' + esc(c.id) + '">' +
        '<div class="cw"><span class="en">' + esc(c.en) + '</span><span class="ar">' + esc(c.ar) + '</span></div>' +
        '<span class="st ' + st + '">' + label + '</span>' +
        '<button class="row-speak" data-say="' + esc(c.id) + '" aria-label="نطق"><svg class="ic"><use href="#i-speaker"/></svg></button>' +
        '<button class="row-fix" data-fix="' + esc(c.id) + '" aria-label="عدّل المعنى">✎</button></div>';
    });
    $('#cardRows').innerHTML = html;
    $$('#cardRows .row-speak').forEach(function (b) {
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        var cc = cardIndex()[b.getAttribute('data-say')];
        if (cc) speak(cc.en);
      });
    });
    $$('#cardRows .row-fix').forEach(function (b) {
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        var cc = cardIndex()[b.getAttribute('data-fix')];
        if (cc && editMeaning(cc)) renderCardRows();
      });
    });
    $$('#cardRows .crow').forEach(function (row) {
      row.addEventListener('click', function () {
        var c = CARD_MAP[row.getAttribute('data-card')] || cardIndex()[row.getAttribute('data-card')];
        if (!c) return;
        cardDetail(c);
      });
    });
  }
  function cardDetail(c) {
    var st = statusOf(c.id);
    var p = S.cards[c.id];
    var when = p && p.due ? new Date(p.due) : null;
    var lines = [c.ar];
    if (c.pos) lines.push('(' + c.pos + ')');
    if (c.ex) lines.push(c.ex);
    if (c.exAr) lines.push(c.exAr);
    if (when) lines.push('المراجعة الجاية: ' + isoDate(when) + (st === 'learn' ? ' ' + when.toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' }) : ''));
    if (c.fixed) lines.push('(معنى معدّل — الأصلي: ' + originalAr(c.id) + ')');
    $('#modalTitle').textContent = c.en;
    $('#modalText').textContent = lines.join('\n');
    $('#modalText').style.whiteSpace = 'pre-line';
    var ok = $('#modalOk');
    ok.textContent = '🔊 اسمع النطق';
    ok.className = 'btn primary';
    modalOk = function () { speak(c.en); };
    $('#modal').classList.remove('hidden');
  }
  function originalAr(id) {
    for (var i = 0; i < BUILTIN.length; i++) {
      var d = BUILTIN[i];
      for (var j = 0; j < d.cards.length; j++) if (d.cards[j].id === id) return d.cards[j].arOrig || d.cards[j].ar;
    }
    for (var k = 0; k < S.customDecks.length; k++) {
      var cd = S.customDecks[k];
      for (var m = 0; m < cd.cards.length; m++) if (cd.cards[m].id === id) return cd.cards[m].ar;
    }
    return '';
  }
  function editMeaning(c) {
    var cur = (S.overrides && S.overrides[c.id] && S.overrides[c.id].ar) || c.ar;
    var v = prompt('اكتب المعنى الصح لكلمة "' + c.en + '":', cur);
    if (v === null) return false;
    v = v.trim();
    if (!v) return false;
    S.overrides = S.overrides || {};
    var orig = originalAr(c.id);
    if (v === orig) delete S.overrides[c.id];
    else S.overrides[c.id] = { ar: v, at: now() };
    applyOverride(c.id);
    save();
    toast('اتحفظ المعنى الجديد');
    return true;
  }
  function applyOverride(id) {
    var ov = (S.overrides && S.overrides[id]) || null;
    var orig = originalAr(id);
    var set = function (cc) { if (cc.id === id) { cc.ar = ov && ov.ar ? ov.ar : orig; cc.fixed = !!(ov && ov.ar); } };
    BUILTIN.forEach(function (d) { d.cards.forEach(set); });
    S.customDecks.forEach(function (d) { d.cards.forEach(set); });
  }
  function resetMeaning(c) {
    if (!(S.overrides && S.overrides[c.id])) return false;
    delete S.overrides[c.id];
    applyOverride(c.id);
    save();
    toast('رجعنا المعنى الأصلي');
    return true;
  }
  function addCardFlow(deckId) {
    var en = prompt('الكلمة بالإنجليزي:');
    if (!en) return;
    var ar = prompt('المعنى بالعربي:');
    if (!ar) return;
    var d = getDeck(deckId);
    d.cards.push({ id: 'custom:' + uid('c'), deck: deckId, en: en.trim(), ar: ar.trim(), pos: '', ex: '', exAr: '' });
    save(); toast('اتضافت'); renderDeck();
  }

  /* ---------------- review session ---------------- */
  var Sess = { active: false, ids: [], i: 0, total: 0, done: 0, correct: 0, startedAt: 0, xp0: 0, revealed: false, newSeen: 0, lastDeckIds: null, combo: 0 };
  function startSession(deckIds, opts) {
    opts = opts || {};
    cardIndex();
    var t = now();
    var pool = cardsOf(deckIds);
    var due = pool.filter(function (c) { var p = S.cards[c.id]; return p && p.reps && p.due <= t; })
      .sort(function (a, b) { return S.cards[a.id].due - S.cards[b.id].due; })
      .slice(0, S.settings.reviewPerDay);
    var allow = opts.onlyNew ? Math.max(20, S.settings.newPerDay) : newAllowance();
    var news = opts.onlyNew ? pool.filter(function (c) { var p = S.cards[c.id]; return !p || !p.reps; }).slice(0, allow)
      : pool.filter(function (c) { var p = S.cards[c.id]; return !p || !p.reps; }).slice(0, allow);
    var ids = (opts.ids && opts.ids.length) ? opts.ids.slice()
      : due.map(function (c) { return c.id; }).concat(news.map(function (c) { return c.id; }));
    if (!ids.length) {
      toast(due.length === 0 ? 'مفيش كلمات للمراجعة دلوقتي 🎉' : 'مفيش كلمات جديدة متاحة');
      if (currentView !== 'home') show('home');
      return;
    }
    Sess = { active: true, ids: ids, i: 0, total: ids.length, done: 0, correct: 0, startedAt: now(), xp0: S.xp, revealed: false, newSeen: 0, lastDeckIds: deckIds, missed: [] };
    show('review', { keepSession: true });
    loadCard();
  }
  function loadCard() {
    if (Sess.i >= Sess.ids.length) { finishSession(); return; }
    var id = Sess.ids[Sess.i];
    var c = CARD_MAP[id] || cardIndex()[id];
    if (!c) { Sess.i++; loadCard(); return; }
    var card = $('#flipcard');
    card.classList.remove('flipped');
    Sess.revealed = false;
    $('#fcWord').textContent = c.en;
    $('#fcMeaning').textContent = c.ar;
    var fixB = $('#fcFix'), rstB = $('#fcReset');
    if (fixB) {
      fixB.textContent = c.fixed ? 'عدّل المعنى ✓' : 'عدّل المعنى';
      fixB.onclick = function (e) {
        e.stopPropagation();
        if (editMeaning(c)) {
          var fresh = cardIndex()[c.id] || c;
          $('#fcMeaning').textContent = fresh.ar;
          fixB.textContent = fresh.fixed ? 'عدّل المعنى ✓' : 'عدّل المعنى';
          if (rstB) rstB.style.display = fresh.fixed ? '' : 'none';
        }
      };
    }
    if (rstB) {
      rstB.style.display = c.fixed ? '' : 'none';
      rstB.onclick = function (e) {
        e.stopPropagation();
        if (resetMeaning(c)) {
          var fresh2 = cardIndex()[c.id] || c;
          $('#fcMeaning').textContent = fresh2.ar;
          fixB.textContent = 'عدّل المعنى';
          rstB.style.display = 'none';
        }
      };
    }
    $('#fcEx').textContent = c.ex || '';
    $('#fcExAr').textContent = c.exAr || '';
    $('#fcPos').textContent = c.pos || '';
    $('#fcEx').style.display = c.ex ? '' : 'none';
    var exS = $('#fcExSpeak');
    if (exS) {
      exS.style.display = c.ex ? '' : 'none';
      exS.onclick = function (e) { e.stopPropagation(); if (c.ex) speak(c.ex); };
    }
    $('#fcExAr').style.display = c.exAr ? '' : 'none';
    $('#fcPos').style.display = c.pos ? '' : 'none';
    var st = statusOf(c.id);
    $('#fcTag').textContent = st === 'new' ? 'كلمة جديدة' : st === 'learn' ? 'بتتعلّم' : st === 'mastered' ? 'متقنة — تأكيد' : 'مراجعة';
    $('#fcTag2').textContent = 'المعنى';
    $('#revealRow').classList.remove('hidden');
    $('#rateRow').classList.add('hidden');
    var previews = [0, 1, 2, 3].map(function (g) { return fmtIvl(previewInterval(c, g)); });
    $('#iv0').textContent = previews[0]; $('#iv1').textContent = previews[1];
    $('#iv2').textContent = previews[2]; $('#iv3').textContent = previews[3];
    $('#reviewCounter').textContent = (Sess.i + 1) + '/' + Sess.total;
    $('#reviewBar').style.width = Math.round(Sess.done / Sess.total * 100) + '%';
    $('#reviewFoot').textContent = 'البطاقة ' + (Sess.i + 1) + ' من ' + Sess.ids.length + ' في الطابور';
  }
  function revealCard() {
    if (Sess.revealed || !Sess.active) return;
    Sess.revealed = true;
    $('#flipcard').classList.add('flipped');
    $('#revealRow').classList.add('hidden');
    $('#rateRow').classList.remove('hidden');
    sndTap();
    var id = Sess.ids[Sess.i];
    var c = CARD_MAP[id];
    if (c) setTimeout(function () { speak(c.en); }, 120);
  }
  function xpFloat(n, good) {
    var host = document.querySelector('.review-head');
    if (!host) return;
    var el = document.createElement('div');
    el.className = 'xpfloat' + (good ? '' : ' bad');
    el.textContent = '+' + n;
    host.appendChild(el);
    setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 950);
  }
  function renderCombo() {
    var el = document.getElementById('reviewCombo');
    if (!el) return;
    var n = Sess.combo || 0;
    if (n < 2) { el.classList.add('hidden'); return; }
    el.classList.remove('hidden');
    el.textContent = '×' + n;
    el.classList.remove('pop');
    void el.offsetWidth;
    el.classList.add('pop');
    if (n >= 3 && S.settings.sound !== false) beep(880 + Math.min(n, 8) * 70, 0.09, 'sine', 0.035);
  }
  function rateCard(grade) {
    if (!Sess.active || !Sess.revealed) return;
    var id = Sess.ids[Sess.i];
    var c = CARD_MAP[id] || cardIndex()[id];
    if (!c) { Sess.i++; loadCard(); return; }
    var wasNew = !S.cards[id] || !S.cards[id].reps;
    var p = schedule(c, grade);
    var rec = touchDay();
    rec.r = (rec.r || 0) + 1;
    S.totals.reviews = (S.totals.reviews || 0) + 1;
    if (grade >= 1) { rec.c = (rec.c || 0) + 1; S.totals.correct = (S.totals.correct || 0) + 1; }
    if (wasNew) { rec.n = (rec.n || 0) + 1; Sess.newSeen++; }
    var gain = grade === 0 ? 4 : grade === 1 ? 8 : grade === 2 ? 12 : 14;
    addXp(gain);
    Sess.done++;
    if (grade >= 1) Sess.correct++;
    Sess.combo = grade >= 1 ? (Sess.combo || 0) + 1 : 0;
    if (grade === 0) {
      sndBad();
      missAdd(id);
      if (Sess.missed.indexOf(id) < 0) Sess.missed.push(id);
    } else { sndGood(); missClear(id); }
    xpFloat(gain, grade >= 1);
    renderCombo();
    // put a failed card back later in this session
    if (grade === 0) {
      var at = Math.min(Sess.ids.length, Sess.i + 4);
      Sess.ids.splice(at, 0, id);
      Sess.total = Sess.ids.length;
    }
    save();
    renderTop();
    Sess.i++;
    loadCard();
  }
  function endSession(silent) {
    Sess.active = false;
    if (!silent) finishSession();
  }
  function finishSession() {
    if (!Sess.active) { show('done'); return; }
    Sess.active = false;
    var mins = Math.max(1, Math.round((now() - Sess.startedAt) / MIN));
    var xpGain = S.xp - Sess.xp0;
    var acc = Sess.done ? Math.round(Sess.correct / Sess.done * 100) : 0;
    if (Sess.done > 0) S.onboarded = true;   // finished a session -> stop showing the "how to start" card
    save();
    show('done', { keepSession: true, render: false });
    $('#doneEmoji').innerHTML = '<svg class="ic"><use href="#i-' + (acc >= 85 ? 'trophy' : acc >= 60 ? 'star' : 'flame') + '"/></svg>';
    $('#doneTitle').textContent = acc >= 85 ? 'أداء ممتاز' : acc >= 60 ? 'خلصت الجلسة' : 'كمّل، لسه بتتعلم';
    var nextDue = null, t0 = now();
    Object.keys(S.cards).forEach(function (id) {
      var pr = S.cards[id];
      if (pr && pr.due > t0 && (nextDue === null || pr.due < nextDue)) nextDue = pr.due;
    });
    $('#doneSub').textContent = 'راجعت ' + Sess.done + ' بطاقة في ' + mins + ' دقيقة.' +
      (nextDue ? ' أقرب مراجعة بعد ' + fmtIvl(nextDue - t0) + '.' : '');
    $('#doneStats').innerHTML =
      '<div class="dstat2"><b>' + Sess.done + '</b><small>بطاقة</small></div>' +
      '<div class="dstat2"><b>' + acc + '%</b><small>إجابات صح</small></div>' +
      '<div class="dstat2"><b>+' + xpGain + '</b><small>نقطة</small></div>';
    var missedNow = Sess.missed.slice();
    var dbtn = $('#doneMiss');
    if (dbtn) {
      if (missedNow.length) {
        dbtn.classList.remove('hidden');
        dbtn.textContent = 'راجع غلطاتك (' + missedNow.length + ')';
        dbtn.onclick = function () { startSession(allDecks().map(function (d) { return d.id; }), { ids: missedNow }); };
      } else {
        dbtn.classList.add('hidden');
        dbtn.onclick = null;
      }
    }
    var _dsh = $('#doneShare');
    if (_dsh) {
      var _sw = [];
      (Sess.ids || []).forEach(function (id) {
        var c = CARD_MAP[id];
        if (c && c.ar && verifiedWord(c.en) && _sw.length < 8 && !_sw.some(function (x) { return x.w === c.en; })) _sw.push({ w: c.en, ar: c.ar });
      });
      if (_sw.length >= 3) {
        _dsh.classList.remove('hidden');
        _dsh.onclick = function () {
          sharePanel({ id: 'sess', titleAr: 'مراجعة النهارده', mins: mins }, _sw, 'النهارده', 'الكارت فيه الستريك وكلمات جلسة النهارده.', '#shareBox2', 'كلمات جلسة النهارده');
          var _b = $('#shareBox2'); if (_b) _b.scrollIntoView({ block: 'start', behavior: 'smooth' });
        };
      } else { _dsh.classList.add('hidden'); _dsh.onclick = null; }
    }
    $('#doneAgain').onclick = function () { startSession(Sess.lastDeckIds || null, {}); };
    renderTop();
  }
  $('#startReview').addEventListener('click', function () {
    var due = dueList().length, allow = newAllowance(), news = newList().length;
    if (due === 0 && Math.min(allow, news) === 0) { show('games'); return; }
    startSession(null, {});
  });
  $('#reviewClose').addEventListener('click', function () {
    if (Sess.done > 0) {
      confirmBox('تخرج من المراجعة؟', 'هتوقف الجلسة الحالية وتحتفظ بالتقدّم اللي عملته.', 'اخرج', function () { finishSession(); });
    } else { endSession(true); show('home'); }
  });
  $('#flipcard').addEventListener('click', revealCard);
  $('#revealBtn').addEventListener('click', revealCard);
  $('#speakBtn').addEventListener('click', function (e) {
    e.stopPropagation();
    var c = CARD_MAP[Sess.ids[Sess.i]];
    if (c) speak(c.en);
  });
  $$('#rateRow .rate').forEach(function (b) {
    b.addEventListener('click', function () { rateCard(+b.getAttribute('data-grade')); });
  });
  document.addEventListener('keydown', function (e) {
    if (currentView !== 'review' || !Sess.active) return;
    if (e.code === 'Space' || e.code === 'Enter') { e.preventDefault(); if (!Sess.revealed) revealCard(); else rateCard(2); }
    if (e.key >= '1' && e.key <= '4') { e.preventDefault(); rateCard(+e.key - 1); }
  });

  /* ---------------- games ---------------- */
  function shuffle(a) {
    var arr = a.slice();
    for (var i = arr.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    }
    return arr;
  }
  function gamePool() {
    var due = dueList();
    var seen = allCards().filter(function (c) { var p = S.cards[c.id]; return p && p.reps; });
    if (due.length >= 8) return due;
    if (seen.length >= 8) return seen;
    return allCards();
  }
  function weakList() {
    return allCards().filter(function (c) {
      var p = S.cards[c.id];
      if (!p || !p.reps || p.st === 'new') return false;
      return ((p.lapses || 0) + (p.agains || 0)) > 0 || p.ease < 2.45;
    }).sort(function (a, b) {
      var pa = S.cards[a.id], pb = S.cards[b.id];
      var wa = (pa.lapses || 0) + (pa.agains || 0), wb = (pb.lapses || 0) + (pb.agains || 0);
      return wb - wa || pa.ease - pb.ease;
    });
  }
  function startWeak() {
    var ids = weakList().slice(0, 20).map(function (c) { return c.id; });
    if (!ids.length) { toast('مفيش كلمات صعبة عندك دلوقتي — جرّب لعبة أو راجع جديد'); return; }
    startSession(null, { ids: ids });
  }
  function renderGames() {
    renderTop();
    var wl = weakList().length;
    var wc = $('#weakCount');
    if (wc) wc.textContent = wl ? (wl + ' كلمة') : 'مفيش';
    var ds = $('#dailyStatus');
    if (ds) ds.textContent = dailyDone() ? ('خلصت ' + S.daily.right + '/10') : '10 أسئلة';
    $('#quizBest').textContent = 'أفضل: ' + S.games.quiz.best;
    $('#matchBest').textContent = 'أفضل: ' + S.games.match.best;
    $('#typeBest').textContent = 'أفضل: ' + S.games.type.best;
    var lb = $('#listenBest');
    if (lb) lb.textContent = 'أفضل: ' + ((S.games.listen && S.games.listen.best) || 0);
    var bb = $('#buildBest');
    if (bb) bb.textContent = 'أفضل: ' + ((S.games.build && S.games.build.best) || 0);
    var bb = $('#blankBest');
    if (bb) bb.textContent = 'أفضل: ' + ((S.games.blank && S.games.blank.best) || 0);
    var tb = $('#tfBest');
    if (tb) tb.textContent = 'أفضل: ' + ((S.games.tf && S.games.tf.best) || 0);
    var sb = $('#scrBest');
    if (sb) sb.textContent = 'أفضل: ' + ((S.games.scramble && S.games.scramble.best) || 0);
  }

  /* ---- quiz ---- */
  var Qz = { items: [], i: 0, score: 0, combo: 1, left: 0, timer: null, locked: false, right: 0, missed: [] };
  function hashSeed(str) {
    var h = 2166136261;
    for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function seededRng(seed) {
    return function () {
      seed = (seed + 0x6D2B79F5) >>> 0;
      var t = seed;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function dailyCards() {
    var rand = seededRng(hashSeed('hafez-daily-' + dayKey()));
    var all = allCards();
    var seen = all.filter(function (c) { var p = S.cards[c.id]; return p && p.reps; });
    var base = seen.length >= 20 ? seen.slice() : all.slice();
    for (var i = base.length - 1; i > 0; i--) {
      var j = Math.floor(rand() * (i + 1));
      var t = base[i]; base[i] = base[j]; base[j] = t;
    }
    return base.slice(0, 10);
  }
  function dailyDone() { return S.daily && S.daily.day === dayKey(); }
  function buildQuestions(n, poolOverride) {
    var pool = poolOverride ? poolOverride.slice() : shuffle(gamePool()).slice(0, Math.max(n * 2, n));
    var qs = [];
    for (var i = 0; i < pool.length && qs.length < n; i++) {
      var c = pool[i];
      var dir = Math.random() < 0.55 ? 'en2ar' : 'ar2en';
      var deckCards = cardsOf([c.deck]);
      var wrongPool = shuffle(deckCards.filter(function (x) { return x.id !== c.id; }));
      var opts = [];
      for (var k = 0; k < wrongPool.length && opts.length < 3; k++) {
        var v = dir === 'en2ar' ? wrongPool[k].ar : wrongPool[k].en;
        var correctV = dir === 'en2ar' ? c.ar : c.en;
        if (v === correctV) continue;
        if (dir === 'ar2en' && sameWordForm(v, correctV)) continue;
        if (opts.indexOf(v) >= 0) continue;
        opts.push(v);
      }
      if (opts.length < 3) continue;
      var correct = dir === 'en2ar' ? c.ar : c.en;
      opts.push(correct);
      qs.push({ card: c, dir: dir, prompt: dir === 'en2ar' ? c.en : c.ar, answer: correct, options: shuffle(opts) });
    }
    return qs;
  }
  function startDaily() {
    if (dailyDone()) { toast('خلصت تحدي النهارده — نتيجتك ' + S.daily.right + '/10. شوفك بكرة'); return; }
    var qs = buildQuestions(10, dailyCards());
    if (!qs.length) { toast('محتاج كلمات أكتر الأول'); return; }
    Qz = { items: qs, i: 0, score: 0, combo: 1, left: 12, timer: null, locked: false, right: 0, daily: true, missed: [] };
    show('quiz', { keepSession: true, render: false });
    renderQuizQuestion();
  }
  function startQuiz(poolOverride) {
    var qs = buildQuestions(10, poolOverride);
    if (!qs.length) { toast('محتاج كلمات أكتر الأول'); return; }
    Qz = { items: qs, i: 0, score: 0, combo: 1, left: 12, timer: null, locked: false, right: 0, missed: [], deckQuiz: poolOverride ? true : false };
    var qgs2 = document.querySelector('#view-quiz .g-score'); if (qgs2) qgs2.style.display = '';
    show('quiz', { keepSession: true, render: false });
    renderQuizQuestion();
  }
  /* ---- fill the missing word in the example sentence ---- */
  // كلمتين بنفس المعنى بتهجئة مختلفة (neighbour/neighbor) — مش ينفع يكونوا خيارين في نفس السؤال
  function sameWordForm(a, b) {
    var f = function (s) {
      return String(s || '').toLowerCase()
        .replace(/our(s?)\b/g, 'or$1').replace(/ise\b/g, 'ize').replace(/yse\b/g, 'yze')
        .replace(/s$/, '');
    };
    return f(a) === f(b);
  }
  function letterLen(s) { return String(s || '').replace(/[^A-Za-z']/g, '').length; }
  function buildBlankQuestions(n) {
    var pool = shuffle(gamePool()).filter(function (c) {
      if (!c.ex || c.en.length < 3) return false;
      var re = new RegExp('\\b' + c.en.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(s|es)?\\b', 'i');
      return re.test(c.ex);
    });
    var qs = [];
    for (var i = 0; i < pool.length && qs.length < n; i++) {
      var c = pool[i];
      var re2 = new RegExp('\\b' + c.en.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(s|es)?\\b', 'i');
      var blanked = c.ex.replace(re2, '______');
      if (blanked === c.ex) continue;
      var others = shuffle(cardsOf([c.deck]).filter(function (x) { return x.id !== c.id && x.en && x.en !== c.en; }));
      // لازم خيار تاني بنفس عدد حروف الإجابة، عشان عدد الحروف ما يبقاش هو الإجابة
      var need = letterLen(c.en);
      var sameLen = others.filter(function (x) { return !sameWordForm(x.en, c.en) && letterLen(x.en) === need; });
      if (!sameLen.length) {
        sameLen = shuffle(gamePool()).filter(function (x) {
          return x.id !== c.id && x.en && x.en !== c.en && !sameWordForm(x.en, c.en) && letterLen(x.en) === need;
        });
      }
      var opts = [];
      if (sameLen.length) opts.push(sameLen[0].en);
      for (var k = 0; k < others.length && opts.length < 3; k++) {
        if (sameWordForm(others[k].en, c.en)) continue;
        if (opts.indexOf(others[k].en) < 0) opts.push(others[k].en);
      }
      if (opts.length < 3) continue;
      opts.push(c.en);
      qs.push({ card: c, dir: 'blank', prompt: blanked, answer: c.en, options: shuffle(opts) });
    }
    return qs;
  }
  function startBlank() {
    var qs = buildBlankQuestions(10);
    if (qs.length < 4) { toast('محتاج جمل أكتر في الكلمات الأول'); return; }
    Qz = { items: qs, i: 0, score: 0, combo: 1, left: 15, timer: null, locked: false, right: 0, missed: [], blank: true };
    show('quiz', { keepSession: true, render: false });
    renderQuizQuestion();
  }
  function renderQuizQuestion() {
    clearInterval(Qz.timer);
    if (Qz.i >= Qz.items.length) { finishQuiz(); return; }
    var q = Qz.items[Qz.i];
    Qz.locked = false;
    $('#quizScore').textContent = Qz.score;
    $('#quizCombo').textContent = '×' + Qz.combo;
    $('#quizDir').textContent = q.dir === 'blank' ? 'اختار الكلمة الناقصة'
      : (q.dir === 'en2ar' ? 'اختر المعنى بالعربي' : 'اختر الكلمة الإنجليزية');
    var qp = $('#quizPrompt');
    qp.style.cursor = q.dir === 'en2ar' ? 'pointer' : '';
    qp.title = q.dir === 'en2ar' ? 'اضغط للسماع' : '';
    qp.style.direction = q.dir === 'blank' ? 'ltr' : '';
    qp.style.fontSize = q.dir === 'blank' ? '19px' : '';
    $('#quizPrompt').textContent = q.prompt;
    $('#quizPrompt').className = 'q-prompt' + (q.dir === 'ar2en' ? ' ar' : '');
    $('#quizFoot').innerHTML = '';
    var wrap = $('#quizOptions');
    wrap.innerHTML = q.options.map(function (o, idx) {
      return '<button class="opt ' + ((q.dir === 'ar2en' || q.dir === 'blank') ? 'ltr' : '') + '" data-opt="' + idx + '">' + esc(o) + '</button>';
    }).join('');
    $$('#quizOptions .opt').forEach(function (b) {
      b.addEventListener('click', function () { answerQuiz(b.getAttribute('data-opt'), b); });
    });
    $('#quizPrompt').onclick = function () { if (q.dir === 'en2ar') speak(q.prompt); };
    var bar = $('#quizTimer');
    bar.parentNode.style.display = '';
    Qz.left = Qz.blank ? 15 : 12;
    bar.style.transition = 'none';
    bar.style.width = '100%';
    bar.style.background = 'var(--accent)';
    setTimeout(function () { bar.style.transition = 'width .1s linear, background .2s linear'; }, 30);
    Qz.timer = setInterval(function () {
      Qz.left -= 0.1;
      var frac = clamp(Qz.left / (Qz.blank ? 15 : 12), 0, 1);
      bar.style.width = frac * 100 + '%';
      bar.style.background = frac > 0.4 ? 'var(--accent)' : (frac > 0.18 ? 'var(--gold)' : 'var(--danger)');
      if (Qz.left <= 0) { clearInterval(Qz.timer); answerQuiz(-1, null); }
    }, 100);
  }
  function answerQuiz(idx, btn) {
    if (Qz.locked) return;
    Qz.locked = true;
    clearInterval(Qz.timer);
    var q = Qz.items[Qz.i];
    var picked = idx >= 0 ? q.options[+idx] : null;
    var ok = picked === q.answer;
    $$('#quizOptions .opt').forEach(function (b) {
      b.disabled = true;
      if (b.textContent === q.answer) b.classList.add('right');
      if (b === btn && !ok) b.classList.add('wrong');
    });
    if (ok) {
      missClear(q.card.id);
      Qz.right++;
      Qz.score += 100 * Qz.combo;
      Qz.combo = Math.min(5, Qz.combo + 1);
      sndGood();
      // light touch on the schedule: correct answer counts as a "good"
      var p = S.cards[q.card.id];
      if (p && p.reps && p.due <= now()) { schedule(q.card, 2); save(); }
    } else {
      Qz.combo = 1;
      missAdd(q.card.id);
      if (Qz.missed.indexOf(q.card.id) < 0) Qz.missed.push(q.card.id);
      sndBad();
    }
    $('#quizScore').textContent = Qz.score;
    $('#quizCombo').textContent = '×' + Qz.combo;
    var foot = $('#quizFoot');
    foot.innerHTML = (ok ? '<b style="color:var(--accent)">صح ✔</b>' : '<b style="color:var(--danger)">' + (picked === null ? 'الوقت خلص' : 'غلط') + '</b> — الإجابة: ' + esc(q.answer)) +
      '<div style="margin-top:10px"><button class="btn primary" id="quizNext">' + (Qz.i === Qz.items.length - 1 ? 'شوف النتيجة' : 'السؤال اللي بعده') + '</button></div>';
    $('#quizNext').onclick = function () { Qz.i++; renderQuizQuestion(); };
  }
  function finishQuiz() {
    var total = Qz.items.length;
    var acc = Math.round(Qz.right / total * 100);
    var gkey = Qz.blank ? 'blank' : 'quiz';
    S.games[gkey] = S.games[gkey] || { best: 0, plays: 0 };
    var prevBest = S.games[gkey].best || 0;
    var isBest = Qz.score > prevBest;
    S.games[gkey].best = Math.max(S.games[gkey].best || 0, Qz.score);
    S.games[gkey].plays = (S.games[gkey].plays || 0) + 1;
    var gBest = S.games[gkey].best;
    var rec = touchDay(); rec.g = (rec.g || 0) + 1;
    addXp(20 + Qz.right * 6);
    if (Qz.daily) { S.daily = { day: dayKey(), score: Qz.score, right: Qz.right }; addXp(40); }
    save();
    show('quiz', { keepSession: true, render: false });
    $('#quizDir').textContent = Qz.daily ? 'نتيجة تحدي اليوم' : (Qz.blank ? 'نتيجة كمّل الجملة' : (Qz.deckQuiz ? 'نتيجة اختبار الحزمة' : 'نتيجة الاختبار'));
    $('#quizPrompt').textContent = Qz.score + ' نقطة';
    $('#quizPrompt').className = 'q-prompt';
    $('#quizOptions').innerHTML = '';
    $('#quizTimer').parentNode.style.display = 'none';
    var qgs = document.querySelector('#view-quiz .g-score'); if (qgs) qgs.style.display = 'none';
    $('#quizFoot').innerHTML =
      '<div class="done-stats" style="margin:6px 0 14px">' +
      bestCardNoRepeat(gBest, isBest, 'أفضل نتيجة') +
      '<div class="dstat2"><b>' + Qz.right + '/' + total + '</b><small>صح</small></div>' +
      '<div class="dstat2"><b>' + acc + '%</b><small>دقة</small></div>' +
      '</div>' +
      (Qz.missed.length ? '<button class="btn primary big" id="quizMiss">راجع غلطاتك (' + Qz.missed.length + ')</button>' : '') +
      shareBtnHtml(Qz.blank ? 'كمّل الجملة' : (Qz.daily ? 'تحدي اليوم' : (Qz.deckQuiz ? 'اختبار الحزمة' : 'اختبار سريع')), Qz.score, Qz.right, total) +
      '<button class="btn' + (Qz.missed.length ? ' ghost' : ' primary') + ' big" id="quizAgain">العب تاني</button>' +
      '<button class="btn ghost big" data-go="games">رجوع للألعاب</button>';
    $('#quizAgain').onclick = function () { startQuiz(); };
    var qm = $('#quizMiss');
    if (qm) qm.onclick = function () { startSession(allDecks().map(function (d) { return d.id; }), { ids: Qz.missed.slice() }); };
    renderTop();
  }

  /* ---- match ---- */
  var Mt = { pairs: 0, tiles: [], sel: null, moves: 0, matches: 0, t0: 0, timer: null, busy: false };
  function startMatch() {
    var pool = shuffle(gamePool()).slice(0, 6);
    if (pool.length < 6) { toast('محتاج 6 كلمات على الأقل'); return; }
    var tiles = [];
    pool.forEach(function (c) {
      tiles.push({ key: c.id, text: c.ar, lang: 'ar', pair: c.id });
      tiles.push({ key: c.id, text: c.en, lang: 'en', pair: c.id });
    });
    Mt = { pairs: 6, tiles: shuffle(tiles), sel: null, moves: 0, matches: 0, t0: now(), timer: null, busy: false };
    show('match', { keepSession: true, render: false });
    $('#matchFoot').innerHTML = '';
    $('#matchGrid').style.display = '';
    $('#matchMoves').textContent = '0 حركة';
    renderMatch();
    clearInterval(Mt.timer);
    Mt.timer = setInterval(function () {
      var s = Math.floor((now() - Mt.t0) / 1000);
      $('#matchTime').textContent = Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
    }, 500);
  }
  function renderMatch() {
    var g = $('#matchGrid');
    g.innerHTML = Mt.tiles.map(function (t, i) {
      return '<button class="tile ' + (t.lang === 'en' ? 'ltr' : '') + (t.done ? ' done' : '') + (Mt.sel === i ? ' sel' : '') + '" data-i="' + i + '">' + esc(t.text) + '</button>';
    }).join('');
    $$('#matchGrid .tile').forEach(function (b) {
      b.addEventListener('click', function () { pickTile(+b.getAttribute('data-i')); });
    });
  }
  function pickTile(i) {
    if (Mt.busy) return;
    var t = Mt.tiles[i];
    if (t.done) return;
    if (Mt.sel === i) { Mt.sel = null; renderMatch(); return; }
    if (Mt.sel === null) { Mt.sel = i; sndTap(); renderMatch(); return; }
    var a = Mt.tiles[Mt.sel], b = t;
    Mt.moves++;
    $('#matchMoves').textContent = Mt.moves + ' حركة';
    if (a.pair === b.pair && a.lang !== b.lang) {
      a.done = true; b.done = true; Mt.matches++;
      Mt.sel = null; sndGood(); renderMatch();
      if (Mt.matches === Mt.pairs) finishMatch();
    } else {
      Mt.busy = true;
      var els = $$('#matchGrid .tile');
      els[Mt.sel].classList.add('bad'); els[i].classList.add('bad');
      sndBad();
      setTimeout(function () { Mt.sel = null; Mt.busy = false; renderMatch(); }, 480);
    }
  }
  function finishMatch() {
    clearInterval(Mt.timer);
    $('#matchGrid').style.display = 'none';
    var secs = Math.max(1, Math.round((now() - Mt.t0) / 1000));
    var score = Math.max(20, 1000 - Mt.moves * 25 - secs * 4);
    var prevBest = S.games.match.best || 0;
    var isBest = score > prevBest;
    S.games.match.best = Math.max(S.games.match.best, score);
    S.games.match.plays = (S.games.match.plays || 0) + 1;
    var rec = touchDay(); rec.g = (rec.g || 0) + 1;
    addXp(15 + Mt.matches * 5);
    save();
    $('#matchFoot').innerHTML =
      '<div class="done-stats" style="margin:10px 0 14px">' +
      '<div class="dstat2"><b>' + secs + ' ث</b><small>الوقت</small></div>' +
      '<div class="dstat2"><b>' + Mt.moves + '</b><small>حركات</small></div>' +
      bestCard(S.games.match.best, isBest, 'أفضل') +
      '</div>' +
      shareBtnHtml('لعبة المطابقة', score, Mt.matches, 0) +
      '<button class="btn primary big" id="matchAgain">لعبة جديدة</button>' +
      '<button class="btn ghost big" data-go="games">رجوع للألعاب</button>';
    $('#matchAgain').onclick = startMatch;
    renderTop();
  }

  /* ---- typing ---- */
  var Ty = { items: [], i: 0, score: 0, hints: 0, card: null };
  function startTyping() {
    var pool = shuffle(gamePool()).slice(0, 10);
    if (pool.length < 4) { toast('محتاج كلمات أكتر'); return; }
    Ty = { items: pool, i: 0, score: 0, hints: 0, card: null };
    show('type', { keepSession: true, render: false });
    renderTypeQuestion();
  }
  function norm(s) { return String(s || '').toLowerCase().replace(/[’']/g, "'").replace(/[^a-z0-9' ]/g, '').replace(/\s+/g, ' ').trim(); }
  function renderTypeQuestion() {
    if (Ty.i >= Ty.items.length) { finishTyping(); return; }
    Ty.card = Ty.items[Ty.i];
    Ty.hints = 0;
    $('#typeIdx').textContent = Ty.i + 1;
    $('#typeScore').textContent = Ty.score;
    $('#typePrompt').textContent = Ty.card.ar;
    $('#typeInput').value = '';
    $('#typeInput').disabled = false;
    $('#typeInput').focus();
    $('#typeFoot').innerHTML = '';
    $('#typeHint').textContent = maskWord(Ty.card.en, 0);
    $('#typeCheck').disabled = false;
  }
  function maskWord(word, reveal) {
    return word.split('').map(function (ch, i) {
      if (ch === ' ') return ' ';
      if (i < reveal) return ch;
      return '_';
    }).join(' ');
  }
  function checkTyping() {
    if (!Ty.card) return;
    var val = norm($('#typeInput').value);
    if (!val) return;
    var ans = norm(Ty.card.en);
    if (val === ans) {
      Ty.score += Ty.hints === 0 ? 100 : Ty.hints === 1 ? 60 : 30;
      $('#typeScore').textContent = Ty.score;
      sndGood();
      $('#typeFoot').innerHTML = '<b style="color:var(--accent)">صح ✔</b> — ' + esc(Ty.card.en);
      speak(Ty.card.en);
      $('#typeInput').disabled = true;
      $('#typeCheck').disabled = true;
      setTimeout(function () { Ty.i++; renderTypeQuestion(); }, 700);
    } else {
      sndBad();
      $('#typeFoot').innerHTML = '<b style="color:var(--danger)">مش صح</b> — جرّب تاني أو خد تلميح';
      $('#typeInput').select();
    }
  }
  function hintTyping() {
    if (!Ty.card) return;
    Ty.hints++;
    var reveal = Math.min(Ty.card.en.length, Ty.hints === 1 ? 1 : Ty.hints === 2 ? Math.ceil(Ty.card.en.length / 2) : Ty.card.en.length);
    $('#typeHint').textContent = maskWord(Ty.card.en, reveal);
    if (Ty.hints >= 3) $('#typeFoot').innerHTML = 'الإجابة: <b dir="ltr">' + esc(Ty.card.en) + '</b>';
  }
  function finishTyping() {
    var total = Ty.items.length;
    var prevBest = S.games.type.best || 0;
    var isBest = Ty.score > prevBest;
    S.games.type.best = Math.max(S.games.type.best, Ty.score);
    S.games.type.plays = (S.games.type.plays || 0) + 1;
    var rec = touchDay(); rec.g = (rec.g || 0) + 1;
    addXp(15 + Math.round(Ty.score / 25));
    save();
    show('type', { keepSession: true, render: false });
    $('#typePrompt').textContent = 'خلصت!';
    $('#typeHint').textContent = '';
    $('#typeInput').value = ''; $('#typeInput').disabled = true;
    $('#typeFoot').innerHTML =
      '<div class="done-stats" style="margin:10px 0 14px;grid-template-columns:repeat(2,1fr)">' +
      '<div class="dstat2"><b>' + Ty.score + '</b><small>نقطة</small></div>' +
      '<div class="dstat2"><b>' + total + '</b><small>كلمة</small></div>' +
      bestCard(S.games.type.best, isBest, 'أفضل') +
      '</div>' +
      shareBtnHtml('اكتب الكلمة', Ty.score, 0, total) +
      '<button class="btn primary big" id="typeAgain">جولة جديدة</button>' +
      '<button class="btn ghost big" data-go="games">رجوع للألعاب</button>';
    $('#typeAgain').onclick = startTyping;
    renderTop();
  }
  $('#typeCheck').addEventListener('click', checkTyping);
  $('#typeHintBtn').addEventListener('click', hintTyping);
  $('#typeSkip').addEventListener('click', function () {
    if (!Ty.card) return;
    $('#typeFoot').innerHTML = 'الإجابة: <b dir="ltr">' + esc(Ty.card.en) + '</b>';
    Ty.i++;
    setTimeout(renderTypeQuestion, 900);
  });
  $('#typeInput').addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); checkTyping(); }
  });

  /* ---------------- forms / custom decks ---------------- */
  function formModal(title, fields, onSubmit) {
    $('#modalTitle').textContent = title;
    var html = '';
    fields.forEach(function (f, i) {
      html += '<label class="fine" style="display:block;margin:8px 0 4px;font-weight:700;color:var(--text)">' + esc(f.label) + '</label>' +
        '<input class="input" id="fm' + i + '" type="text" placeholder="' + esc(f.placeholder || '') + '" value="' + esc(f.value || '') + '" ' + (f.dir ? 'dir="' + f.dir + '"' : '') + '>';
    });
    $('#modalText').innerHTML = html;
    $('#modalText').style.whiteSpace = 'normal';
    var ok = $('#modalOk');
    ok.textContent = 'حفظ';
    ok.className = 'btn primary';
    var submit = function () {
      var vals = fields.map(function (f, i) { return ($('#fm' + i).value || '').trim(); });
      for (var i = 0; i < vals.length; i++) {
        if (!vals[i] && !fields[i].optional) {
          toast('املأ: ' + fields[i].label);
          $('#modal').classList.remove('hidden');
          modalOk = submit; // keep the form alive after a failed check
          var bad = $('#fm' + i); if (bad) bad.focus();
          return;
        }
      }
      onSubmit(vals);
    };
    modalOk = submit;
    $('#modal').classList.remove('hidden');
    setTimeout(function () { var el = $('#fm0'); if (el) el.focus(); }, 60);
  }
  function originalAr(id) {
    for (var i = 0; i < BUILTIN.length; i++) {
      var d = BUILTIN[i];
      for (var j = 0; j < d.cards.length; j++) if (d.cards[j].id === id) return d.cards[j].arOrig || d.cards[j].ar;
    }
    for (var k = 0; k < S.customDecks.length; k++) {
      var cd = S.customDecks[k];
      for (var m = 0; m < cd.cards.length; m++) if (cd.cards[m].id === id) return cd.cards[m].ar;
    }
    return '';
  }
  function editMeaning(c) {
    var cur = (S.overrides && S.overrides[c.id] && S.overrides[c.id].ar) || c.ar;
    var v = prompt('اكتب المعنى الصح لكلمة "' + c.en + '":', cur);
    if (v === null) return false;
    v = v.trim();
    if (!v) return false;
    S.overrides = S.overrides || {};
    var orig = originalAr(c.id);
    if (v === orig) delete S.overrides[c.id];
    else S.overrides[c.id] = { ar: v, at: now() };
    applyOverride(c.id);
    save();
    toast('اتحفظ المعنى الجديد');
    return true;
  }
  function applyOverride(id) {
    var ov = (S.overrides && S.overrides[id]) || null;
    var orig = originalAr(id);
    var set = function (cc) { if (cc.id === id) { cc.ar = ov && ov.ar ? ov.ar : orig; cc.fixed = !!(ov && ov.ar); } };
    BUILTIN.forEach(function (d) { d.cards.forEach(set); });
    S.customDecks.forEach(function (d) { d.cards.forEach(set); });
  }
  function resetMeaning(c) {
    if (!(S.overrides && S.overrides[c.id])) return false;
    delete S.overrides[c.id];
    applyOverride(c.id);
    save();
    toast('رجعنا المعنى الأصلي');
    return true;
  }
  function addCardFlow(deckId) {
    var d = getDeck(deckId);
    formModal('كلمة جديدة في "' + d.title + '"', [
      { label: 'الكلمة بالإنجليزي', placeholder: 'word', dir: 'ltr' },
      { label: 'المعنى بالعربي', placeholder: 'كلمة' },
      { label: 'جملة مثال (اختياري)', placeholder: 'Example sentence', dir: 'ltr', optional: true }
    ], function (v) {
      d.cards.push({ id: 'custom:' + uid('c'), deck: deckId, en: v[0], ar: v[1], pos: '', ex: v[2], exAr: '' });
      save(); closeModal(); toast('اتضافت الكلمة'); renderDeck();
    });
  }
  function addDeckFlow() {
    formModal('حزمة جديدة', [
      { label: 'اسم الحزمة', placeholder: 'مثلاً: كلمات الشغل' },
      { label: 'وصف قصير (اختياري)', placeholder: 'كلمات بستخدمها كل يوم', optional: true }
    ], function (v) {
      var deck = { id: 'deck:' + uid('d'), title: v[0], subtitle: v[1] || 'حزمة خاصة', icon: '📌', color: '#38E1B0', builtin: false, cards: [] };
      S.customDecks.push(deck);
      save(); closeModal(); toast('اتعملت الحزمة'); openDeck(deck.id);
    });
  }
  $('#addDeckBtn').addEventListener('click', addDeckFlow);
  var onboardOk = $('#onboardOk');
  if (onboardOk) onboardOk.addEventListener('click', function () {
    S.onboarded = true; save();
    $('#onboard').style.display = 'none';
    toast('يلا بينا');
  });
  $('#deckSearch').addEventListener('input', function (e) { deckCtx.q = e.target.value; renderCardRows(); });
  $$('#deckFilters .chip').forEach(function (c) {
    c.addEventListener('click', function () { deckCtx.filter = c.getAttribute('data-filter'); renderDeck(); });
  });

  /* ---------------- stats ---------------- */
  function setupCanvas(cv, cssH) {
    var dpr = window.devicePixelRatio || 1;
    var w = cv.clientWidth || cv.parentNode.clientWidth || 320;
    var h = cssH || cv.clientHeight || 170;
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
    cv.style.height = h + 'px';
    var ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx: ctx, w: w, h: h };
  }
  function cssVar(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }
  function renderStats() {
    renderTop();
    var total = S.totals.reviews || 0;
    var mastered = allCards().filter(function (c) { return statusOf(c.id) === 'mastered'; }).length;
    $('#kpis').innerHTML =
      '<div class="kpi"><span class="k-ic"><svg class="ic"><use href="#i-repeat"/></svg></span><b>' + total + '</b><small>إجمالي المراجعات</small></div>' +
      '<div class="kpi"><span class="k-ic"><svg class="ic"><use href="#i-target"/></svg></span><b>' + retention() + '%</b><small>نسبة الإجابات الصح</small></div>' +
      '<div class="kpi"><span class="k-ic"><svg class="ic"><use href="#i-flame"/></svg></span><b>' + S.streak + '</b><small>أيام متتالية (أفضل: ' + S.bestStreak + ')</small></div>' +
      '<div class="kpi"><span class="k-ic"><svg class="ic"><use href="#i-trophy"/></svg></span><b>' + mastered + '</b><small>كلمة متقنة</small></div>';
    var todayRec = S.days[dayKey()] || { r: 0 };
    var week = 0;
    for (var wi = 0; wi < 7; wi++) { var wk = S.days[shiftKey(dayKey(), -wi)]; if (wk) week += wk.r || 0; }
    $('#statsSub').textContent = 'النهارده ' + (todayRec.r || 0) + ' مراجعة · آخر 7 أيام ' + week +
      ' · المستوى ' + levelInfo().lvl + ' · ' + allCards().length + ' كلمة في التطبيق';
    drawBars();
    drawDonut();
    drawDeckProgress();
    drawHeatmap();
    renderBadges();
  }
  function drawBars() {
    var cv = $('#barChart');
    var c = setupCanvas(cv, 170);
    var ctx = c.ctx, w = c.w, h = c.h;
    var days = [];
    for (var i = 0; i <= 13; i++) {
      var k = shiftKey(dayKey(), -i);
      days.push({ k: k, v: (S.days[k] && S.days[k].r) || 0 });
    }
    var max = Math.max(10, Math.max.apply(null, days.map(function (d) { return d.v; })));
    var pad = 22, bw = (w - pad - 6) / days.length;
    var accent = cssVar('--accent') || '#38E1B0';
    var line = cssVar('--line') || '#22314D';
    var muted = cssVar('--muted') || '#93A3BE';
    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = line; ctx.lineWidth = 1;
    for (var g = 0; g < 3; g++) {
      var y = 14 + (h - 46) * g / 2;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
    }
    days.forEach(function (d, i) {
      var bh = Math.max(2, (d.v / max) * (h - 52));
      var x = 2 + i * bw, y = h - 26 - bh;
      var grad = ctx.createLinearGradient(0, y, 0, h - 26);
      grad.addColorStop(0, accent);
      grad.addColorStop(1, 'rgba(56,225,176,.25)');
      ctx.fillStyle = d.v ? grad : line;
      var r = Math.min(5, bw / 3);
      roundRect(ctx, x, y, Math.max(4, bw - 5), bh, r);
      ctx.fill();
      if (d.v) {
        ctx.fillStyle = muted; ctx.font = '600 9px Cairo, sans-serif'; ctx.textAlign = 'center';
        ctx.fillText(String(d.v), x + (bw - 5) / 2, y - 4);
      }
    });
    ctx.fillStyle = muted; ctx.font = '600 9.5px Cairo, sans-serif';
    ctx.textAlign = 'left'; ctx.fillText('النهارده', 2, h - 6);
    ctx.textAlign = 'right'; ctx.fillText('قبل 14 يوم', w - 2, h - 6);
    var sum = days.reduce(function (a, b) { return a + b.v; }, 0);
    $('#chartTotal').textContent = sum + ' مراجعة في الفترة';
  }
  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  function stateCounts() {
    var out = { new: 0, learn: 0, review: 0, mastered: 0 };
    allCards().forEach(function (c) { out[statusOf(c.id)]++; });
    return out;
  }
  function drawDonut() {
    var cv = $('#donut');
    var dpr = window.devicePixelRatio || 1;
    var size = 150;
    cv.width = size * dpr; cv.height = size * dpr;
    cv.style.width = size + 'px'; cv.style.height = size + 'px';
    var ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    var sc = stateCounts();
    var total = Math.max(1, sc.new + sc.learn + sc.review + sc.mastered);
    var data = [
      { k: 'new', v: sc.new, c: '#22A6F2', label: 'جديد' },
      { k: 'learn', v: sc.learn, c: '#FFC857', label: 'يتعلّم' },
      { k: 'review', v: sc.review, c: '#B07CFF', label: 'مراجعة' },
      { k: 'mastered', v: sc.mastered, c: '#38E1B0', label: 'متقن' }
    ];
    var cx = size / 2, cy = size / 2, r = size / 2 - 8, start = -Math.PI / 2;
    ctx.clearRect(0, 0, size, size);
    data.forEach(function (d) {
      var ang = d.v / total * Math.PI * 2;
      if (!d.v) return;
      ctx.beginPath();
      ctx.arc(cx, cy, r, start, start + ang);
      ctx.strokeStyle = d.c; ctx.lineWidth = 16; ctx.lineCap = 'butt';
      ctx.stroke();
      start += ang;
    });
    ctx.fillStyle = cssVar('--text') || '#EAF0FA';
    ctx.font = '800 20px Cairo, sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(String(sc.mastered), cx, cy + 2);
    ctx.fillStyle = cssVar('--muted') || '#93A3BE';
    ctx.font = '600 9px Cairo, sans-serif';
    ctx.fillText('متقنة', cx, cy + 16);
    $('#donutLegend').innerHTML = data.map(function (d) {
      return '<div><i style="background:' + d.c + '"></i>' + d.label + '<b>' + d.v + '</b></div>';
    }).join('');
  }
  function drawDeckProgress() {
    var html = '';
    allDecks().forEach(function (d) {
      var st = deckStats(d);
      html += '<div class="dp-row"><div class="dp-top"><span>' + esc(d.title) + '</span><b>' + st.mastered + '/' + st.total + '</b></div>' +
        '<div class="deck-prog"><i style="width:' + st.pct + '%"></i></div></div>';
    });
    $('#deckProgress').innerHTML = html;
  }
  function drawHeatmap() {
    var cells = [];
    var max = 1;
    for (var i = 83; i >= 0; i--) {
      var k = shiftKey(dayKey(), -i);
      var v = (S.days[k] && S.days[k].r) || 0;
      max = Math.max(max, v);
      cells.push({ k: k, v: v });
    }
    $('#heatmap').innerHTML = cells.map(function (c) {
      var lvl = c.v === 0 ? 0 : c.v < max * 0.25 ? 1 : c.v < max * 0.55 ? 2 : c.v < max * 0.85 ? 3 : 4;
      return '<div class="hm' + (lvl ? ' l' + lvl : '') + '" title="' + c.k + ': ' + c.v + ' مراجعة"></div>';
    }).join('');
  }

  /* ---------------- share card ---------------- */
  function buildShareCard() {
    var cv = document.createElement('canvas');
    var W = 1080, H = 1080;
    cv.width = W; cv.height = H;
    var ctx = cv.getContext('2d');
    var g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, '#0A1524'); g.addColorStop(.55, '#0D1E33'); g.addColorStop(1, '#123A3A');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    var glow = ctx.createRadialGradient(W * .85, H * .1, 0, W * .85, H * .1, 700);
    glow.addColorStop(0, 'rgba(56,225,176,.35)'); glow.addColorStop(1, 'rgba(56,225,176,0)');
    ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#38E1B0'; ctx.font = '800 84px Cairo, sans-serif'; ctx.textAlign = 'right';
    ctx.fillText('حافظ', W - 80, 150);
    ctx.fillStyle = 'rgba(234,240,250,.65)'; ctx.font = '600 34px Cairo, sans-serif';
    ctx.fillText('بطاقات عربي ⇄ إنجليزي · مراجعة ذكية', W - 80, 205);
    var lv = levelInfo();
    var items = [
      { v: String(S.streak), l: 'يوم متتالٍ' },
      { v: String(S.totals.reviews || 0), l: 'مراجعة' },
      { v: String(allCards().filter(function (c) { return statusOf(c.id) === 'mastered'; }).length), l: 'كلمة متقنة' },
      { v: String(lv.lvl), l: 'مستوى' }
    ];
    items.forEach(function (it, i) {
      var x = 80 + (i % 2) * 500, y = 380 + Math.floor(i / 2) * 250;
      ctx.fillStyle = 'rgba(255,255,255,.045)';
      roundRect(ctx, x, y, 440, 200, 36); ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,.09)'; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = '#EAF0FA'; ctx.font = '800 96px Cairo, sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(it.v, x + 220, y + 115);
      ctx.fillStyle = 'rgba(147,163,190,.95)'; ctx.font = '600 30px Cairo, sans-serif';
      ctx.fillText(it.l, x + 220, y + 165);
    });
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(56,225,176,.9)'; ctx.font = '700 32px Cairo, sans-serif';
    ctx.fillText('أنا بذاكر الإنجليزي كل يوم — جرّب حافظ', W / 2, H - 90);
    return cv;
  }
  function shareProgress() {
    var cv = buildShareCard();
    cv.toBlob(function (blob) {
      if (!blob) { toast('مش قادر أعمل الصورة'); return; }
      var file = new File([blob], 'hafez-progress.png', { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        navigator.share({ files: [file], text: 'تقدّمي في حافظ 🔥' }).catch(function () {});
        return;
      }
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url; a.download = 'hafez-progress.png';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
      toast('الصورة اتحفظت في التنزيلات');
    }, 'image/png');
  }
  $('#shareBtn').addEventListener('click', shareProgress);

  /* ---------------- settings ---------------- */
  function applyTheme() {
    document.documentElement.setAttribute('data-theme', S.settings.theme === 'light' ? 'light' : 'dark');
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', S.settings.theme === 'light' ? '#F4F7FC' : '#070B14');
  }
  function renderSettings() {
    renderTop();
    var s = S.settings;
    $('#setNew').value = s.newPerDay; $('#setNewVal').textContent = s.newPerDay;
    $('#setRev').value = s.reviewPerDay; $('#setRevVal').textContent = s.reviewPerDay;
    $('#setSound').checked = !!s.sound;
    var slow = $('#setSlow');
    if (slow) slow.checked = Number(s.ttsRate) <= 0.55;
    $('#setTts').value = s.ttsRate; $('#setTtsVal').textContent = Number(s.ttsRate).toFixed(1) + '×';
    var rem = $('#setRemind'); if (rem) rem.checked = !!s.remind;
    var remT = $('#setRemindTime'); if (remT) remT.value = s.remindTime || '19:00';
    var remH = $('#setRemindHint');
    if (remH) remH.textContent = !('Notification' in window) ? 'المتصفح ده مش بيدعم الإشعارات.' :
      (Notification.permission === 'denied' ? 'الإشعارات مقفولة من إعدادات المتصفح — افتحها من هناك.' :
        'التنبيه بيظهر والتطبيق مفتوح، وبيتلحق أول ما تفتح التطبيق لو الوقت عدّى.');
    renderAutoBackup();
    var hint = $('#setTtsHint');
    if (hint) hint.textContent = Number(s.ttsRate) <= 0.55 ? 'ده المستوى البطيء للمبتدئين' : 'كل ما زوّدت، النطق يبقى أسرع';
    /* ---------------- التذكير اليومي ---------------- */
  function reminderTimeToday() {
    var t = String(S.settings.remindTime || '19:00').split(':');
    var d = new Date();
    d.setHours(parseInt(t[0], 10) || 0, parseInt(t[1], 10) || 0, 0, 0);
    return d;
  }
  function todayKey() { var d = new Date(); return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); }
  function showReminder(title, body) {
    if (!('serviceWorker' in navigator) || !('Notification' in window) || Notification.permission !== 'granted') return Promise.resolve(false);
    return navigator.serviceWorker.ready.then(function (reg) {
      return reg.showNotification(title, { tag: 'hafez-daily', body: body, icon: 'icon-192.png', badge: 'icon-192.png', dir: 'rtl', lang: 'ar', data: { url: './' } });
    }).then(function () { return true; }).catch(function () { return false; });
  }
  function scheduleReminder() {
    if (!S.settings.remind) return;
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    var at = reminderTimeToday();
    if (at.getTime() <= Date.now()) at.setDate(at.getDate() + 1);
    // لو فات وقت النهارده ومفيش تنبيه اتبعت النهارده — نبعته دلوقتي مرة واحدة
    var today = reminderTimeToday();
    if (today.getTime() <= Date.now() && S.remindShown !== todayKey()) {
      showReminder('حافظ: وقت مراجعتك', 'مراجعة قصيرة اليوم تُثبّت الكلمات.').then(function (ok) {
        if (ok) { S.remindShown = todayKey(); save(); }
      });
    }
    clearTimeout(window.__remindT);
    window.__remindT = setTimeout(function () {
      showReminder('حافظ: وقت مراجعتك', 'مراجعة قصيرة اليوم تُثبّت الكلمات.').then(function (ok) {
        if (ok) { S.remindShown = todayKey(); save(); }
        scheduleReminder();
      });
    }, Math.max(2000, Math.min(at.getTime() - Date.now(), 2147000000)));
  }
  var remindEl = $('#setRemind');
  if (remindEl) remindEl.addEventListener('change', function (e) {
    var want = e.target.checked;
    if (!want) { S.settings.remind = false; save(); clearTimeout(window.__remindT); renderSettings(); return; }
    if (!('Notification' in window)) { e.target.checked = false; toast('المتصفح ده مش بيدعم الإشعارات'); return; }
    if (Notification.permission === 'granted') { S.settings.remind = true; save(); scheduleReminder(); renderSettings(); toast('التذكير اليومي اتفعّل'); return; }
    Notification.requestPermission().then(function (perm) {
      if (perm === 'granted') { S.settings.remind = true; save(); scheduleReminder(); toast('التذكير اليومي اتفعّل'); }
      else { S.settings.remind = false; save(); toast('الإشعارات مرفوضة من المتصفح'); }
      renderSettings();
    }).catch(function () { e.target.checked = false; renderSettings(); });
  });
  var remindTimeEl = $('#setRemindTime');
  if (remindTimeEl) remindTimeEl.addEventListener('change', function (e) {
    S.settings.remindTime = e.target.value || '19:00'; save(); scheduleReminder(); renderSettings();
  });
  setTimeout(scheduleReminder, 3000);

  $$('#themeSeg button').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-theme') === s.theme); });
    $('#aboutBox').innerHTML =
      'حافظ — الإصدار ' + APP_VERSION + '<br>' +
      'كل حاجة بتشتغل على جهازك: مفيش حساب، مفيش إنترنت، ومفيش بيانات بتطلع من الموبايل.<br>' +
      'الحزم: ' + BUILTIN.reduce(function (a, d) { return a + d.cards.length; }, 0) + ' كارت للمذاكرة · حِزمك الخاصة: ' +
      S.customDecks.reduce(function (a, d) { return a + d.cards.length; }, 0) + ' كارت<br>' +
      'قاموس الضغط: ' + dictSize() + ' كلمة<br>' +
      'قاموس الضغط مبني على <a href="https://freedict.org/" target="_blank" rel="noopener">FreeDict English–Arabic</a> (GPL) ' +
      'و<a href="https://www.lisaanmasry.org/" target="_blank" rel="noopener">lisaanmasry.org</a>.';
  }
  $('#setNew').addEventListener('input', function (e) {
    S.settings.newPerDay = +e.target.value; $('#setNewVal').textContent = e.target.value; save(); renderTop();
  });
  $('#setRev').addEventListener('input', function (e) {
    S.settings.reviewPerDay = +e.target.value; $('#setRevVal').textContent = e.target.value; save();
  });
  $('#setSound').addEventListener('change', function (e) { S.settings.sound = e.target.checked; save(); if (e.target.checked) sndTap(); });
  $('#setTts').addEventListener('input', function (e) {
    S.settings.ttsRate = +e.target.value;
    $('#setTtsVal').textContent = (+e.target.value).toFixed(1) + '×';
    var slow = $('#setSlow'); if (slow) slow.checked = (+e.target.value) <= 0.55;
    var hint = $('#setTtsHint');
    if (hint) hint.textContent = (+e.target.value) <= 0.55 ? 'ده المستوى البطيء للمبتدئين' : 'كل ما زوّدت، النطق يبقى أسرع';
    save();
  });
  $('#setTts').addEventListener('change', function () { speak('Good morning'); });
  var setSlowEl = $('#setSlow');
  if (setSlowEl) setSlowEl.addEventListener('change', function (e) {
    S.settings.ttsRate = e.target.checked ? 0.5 : 0.9;
    save(); renderSettings(); speak('Good morning');
  });
  $$('#themeSeg button').forEach(function (b) {
    b.addEventListener('click', function () {
      S.settings.theme = b.getAttribute('data-theme'); save(); applyTheme(); renderSettings();
    });
  });
  $$('.stepper button').forEach(function (b) {
    b.addEventListener('click', function () {
      var target = b.getAttribute('data-target');
      var step = +b.getAttribute('data-step');
      var el = $('#' + target);
      el.value = clamp(+el.value + step, +el.min, +el.max);
      el.dispatchEvent(new Event('input'));
    });
  });

  function download(filename, text, mime) {
    var blob = new Blob([text], { type: mime || 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }
  $('#exportBtn').addEventListener('click', function () {
    S.lastExport = now(); save();
    var data = { app: 'hafez', version: APP_VERSION, exportedAt: new Date().toISOString(), state: S };
    download('hafez-backup-' + dayKey() + '.json', JSON.stringify(data, null, 2));
    toast('النسخة اتحفظت');
  });
  $('#importBtn').addEventListener('click', function () { $('#importFile').click(); });
  $('#importFile').addEventListener('change', function (e) {
    var f = e.target.files && e.target.files[0];
    if (!f) return;
    var r = new FileReader();
    r.onload = function () {
      try {
        var parsed = JSON.parse(String(r.result));
        var st = parsed.state || parsed;
        if (!st || typeof st !== 'object' || !st.cards) throw new Error('bad');
        confirmBox('استيراد نسخة', 'ده هيستبدل التقدّم الحالي بالنسخة اللي في الملف. متأكد؟', 'استورد', function () {
          S = Object.assign(defaultState(), st);
          S.settings = Object.assign(defaultState().settings, st.settings || {});
          save(); applyTheme(); cardIndex(); show('home'); toast('اتستوردت النسخة');
        }, true);
      } catch (err) { toast('الملف مش نسخة حافظ صحيحة'); }
    };
    r.readAsText(f);
    e.target.value = '';
  });
  $('#csvBtn').addEventListener('click', function () { $('#csvFile').click(); });
  $('#csvFile').addEventListener('change', function (e) {
    var f = e.target.files && e.target.files[0];
    if (!f) return;
    var r = new FileReader();
    r.onload = function () {
      var lines = String(r.result).split(/\r?\n/).filter(function (l) { return l.trim(); });
      var cards = [];
      lines.forEach(function (line, i) {
        var parts = line.split(/\t|,|;/).map(function (x) { return x.trim(); });
        if (parts.length < 2) return;
        if (i === 0 && /^(english|en|word|الكلمة)/i.test(parts[0])) return;
        cards.push({ id: 'custom:' + uid('c'), deck: '', en: parts[0], ar: parts[1], pos: '', ex: parts[2] || '', exAr: '' });
      });
      if (!cards.length) { toast('مفيش سطور صالحة في الملف'); return; }
      var deck = { id: 'deck:' + uid('d'), title: 'بطاقات مستوردة', subtitle: cards.length + ' كلمة من ملف', icon: '📥', color: '#5B9DFF', builtin: false, cards: cards };
      cards.forEach(function (c) { c.deck = deck.id; });
      S.customDecks.push(deck);
      save(); cardIndex(); toast('اتضافت ' + cards.length + ' كلمة'); openDeck(deck.id);
    };
    r.readAsText(f);
    e.target.value = '';
  });
  $('#resetBtn').addEventListener('click', function () {
    confirmBox('مسح كل التقدّم', 'هيتمسح كل التقدّم والإحصائيات والحِزم الخاصة. الحِزم الجاهزة هتفضل. الخطوة دي مفيش رجوع فيها.', 'امسح كل حاجة', function () {
      S = defaultState(); save(); applyTheme(); cardIndex(); show('home'); toast('اتمسح التقدّم');
    }, true);
  });


  /* ---------------- share target, quick add, backup ---------------- */
  var SHARED_DECK = 'deck:shared';
  function sharedDeck() {
    var d = null;
    S.customDecks.forEach(function (x) { if (x.id === SHARED_DECK) d = x; });
    if (!d) {
      d = { id: SHARED_DECK, title: 'كلماتي', subtitle: 'كلمات ضفتها بإيدك أو شاركتها من تطبيقات تانية', icon: '📌', color: '#F5A623', builtin: false, cards: [] };
      S.customDecks.push(d);
    }
    return d;
  }
  // تاريخ لاتيني الأرقام لكن معزول LTR عشان ترتيب اليوم/الشهر/السنة ما ينقلبش في سياق عربي
  function isoDate(d) { return '\u2066' + d.toLocaleDateString('ar-EG-u-nu-latn').replace(/[\u200e\u200f]/g, '') + '\u2069'; }
  function hasArabic(t) { return /[\u0600-\u06FF]/.test(t); }
  // turn shared text into a list of {en, ar}. One word per line, or "word - meaning" per line.
  function parseShared(title, text) {
    var raw = String(text || title || '').replace(/https?:\/\/\S+/g, ' ').trim();
    if (!raw) return [];
    var lines = raw.split(/\r?\n+/).map(function (l) { return l.trim(); }).filter(Boolean).slice(0, 40);
    var out = [];
    lines.forEach(function (l) {
      var m = l.match(/^(.+?)\s*(?:[-–—=:،;|\t])\s*(.+)$/);
      var en = l, ar = '';
      if (m) {
        if (hasArabic(m[2]) && !hasArabic(m[1])) { en = m[1]; ar = m[2]; }
        else if (hasArabic(m[1]) && !hasArabic(m[2])) { en = m[2]; ar = m[1]; }
      } else if (hasArabic(l)) {
        return; // Arabic only line has no English to learn
      }
      en = en.replace(/^["'“”‘’(\[]+|["'“”‘’.,!?;:)\]]+$/g, '').trim();
      if (!en || en.length > 120) return;
      if (!ar) { var k = dictLookup(en); if (k) ar = k; }
      out.push({ en: en, ar: ar });
    });
    return out;
  }
  function addWordFlow(queue, idx, added) {
    queue = queue && queue.length ? queue : [{ en: '', ar: '' }];
    idx = idx || 0; added = added || 0;
    var it = queue[idx];
    var left = queue.length - idx;
    formModal('كلمة جديدة' + (queue.length > 1 ? ' (' + (idx + 1) + ' من ' + queue.length + ')' : ''), [
      { label: 'الكلمة بالإنجليزي', placeholder: 'word', dir: 'ltr', value: it.en },
      { label: 'المعنى بالعربي' + (it.ar ? '' : ' (اكتبه)'), placeholder: 'كلمة', value: it.ar },
      { label: 'جملة مثال (اختياري)', placeholder: 'Example sentence', dir: 'ltr', optional: true }
    ], function (v) {
      var d = sharedDeck();
      var dup = d.cards.some(function (c) { return c.en.toLowerCase() === v[0].toLowerCase(); });
      if (!dup) {
        d.cards.push({ id: 'custom:' + uid('c'), deck: d.id, en: v[0], ar: v[1], pos: '', ex: v[2], exAr: '' });
        S.addedWords = (S.addedWords || 0) + 1;
        added++;
      }
      save();
      if (left > 1) { closeModal(); setTimeout(function () { addWordFlow(queue, idx + 1, added); }, 80); return; }
      closeModal(); cardIndex(); renderHome();
      toast(dup && !added ? 'الكلمة موجودة عندك' : 'اتضافت ' + added + ' في «كلماتي»');
    });
  }
  function handleShareLaunch() {
    var q = '';
    try { q = location.search || ''; } catch (e) {}
    if (!q || q.length < 2) return;
    var sp;
    try { sp = new URLSearchParams(q); } catch (e) { return; }
    var title = sp.get('title') || '', text = sp.get('text') || '';
    if (!title && !text) return;
    try { history.replaceState(null, '', location.pathname); } catch (e) {}
    S.sharedCount = (S.sharedCount || 0) + 1; save();
    var items = parseShared(title, text);
    if (!items.length) { toast('مفيش كلمة إنجليزي في اللي اتشارك'); return; }
    S.onboarded = true;
    var ob = $('#onboard'); if (ob) ob.style.display = 'none';
    addWordFlow(items, 0, 0);
  }
  $('#homeAddWord').addEventListener('click', function () { addWordFlow(null); });

  function renderHomeExtras() {
    var inst = $('#homeInstall');
    var standalone = window.matchMedia && window.matchMedia('(display-mode: standalone)').matches;
    if (inst) inst.classList.toggle('hidden', standalone || (navigator.standalone === true));
    var nudge = $('#backupNudge');
    if (nudge) {
      var since = S.lastExport || S.createdAt || now();
      var show = (S.totals && S.totals.reviews >= 20) && (now() - since > 7 * DAY);
      nudge.classList.toggle('hidden', !show);
    }
  }
  $('#homeInstall').addEventListener('click', function () { $('#installBtn').click(); });
  $('#homeShare').addEventListener('click', function () {
    var url = 'https://mohamedelsayed16399-bit.github.io/hafez-cards/';
    var text = 'حافظ: بطاقات إنجليزي بتشتغل بدون نت، فيها كلمات الشغل والسفر وألعاب. مجاني.';
    if (navigator.share) { navigator.share({ title: 'حافظ', text: text, url: url }).catch(function () {}); return; }
    var full = text + ' ' + url;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(full).then(function () { toast('الرابط اتنسخ'); }, function () { toast(url); });
    } else { toast(url); }
  });
  $('#backupNow').addEventListener('click', function () { $('#exportBtn').click(); renderHomeExtras(); });

  var AUTO_KEY = 'hafez.backup.v1';
  function autoSnapshot() {
    try {
      var cur = JSON.parse(localStorage.getItem(AUTO_KEY) || 'null');
      var worth = (S.totals && S.totals.reviews > 0) || S.customDecks.length;
      if (!worth) return;
      if (cur && now() - cur.at < 7 * DAY) return;
      localStorage.setItem(AUTO_KEY, JSON.stringify({ at: now(), version: APP_VERSION, state: S }));
    } catch (e) {}
  }
  function autoBackupInfo() {
    try { return JSON.parse(localStorage.getItem(AUTO_KEY) || 'null'); } catch (e) { return null; }
  }
  function renderAutoBackup() {
    var b = autoBackupInfo(), btn = $('#autoRestoreBtn'), info = $('#autoBackupInfo');
    if (!btn || !info) return;
    btn.classList.toggle('hidden', !b);
    if (b) {
      var d = new Date(b.at);
      btn.textContent = 'رجّع آخر نسخة تلقائية (' + d.getDate() + '/' + (d.getMonth() + 1) + ')';
    }
  }
  $('#autoRestoreBtn').addEventListener('click', function () {
    var b = autoBackupInfo(); if (!b || !b.state) return;
    confirmBox('استرجاع النسخة التلقائية', 'هيتبدّل تقدّمك الحالي بالنسخة المحفوظة تلقائيًا من ' + isoDate(new Date(b.at)) + '. متأكد؟', 'استرجع', function () {
      S = Object.assign(defaultState(), b.state); S.settings = Object.assign(defaultState().settings, b.state.settings || {});
      save(); applyTheme(); cardIndex(); show('home'); toast('اترجّعت النسخة');
    }, true);
  });

  /* ---------------- install / pwa ---------------- */
  var deferredPrompt = null;
  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault(); deferredPrompt = e;
    var b = $('#installBtn'); if (b) b.textContent = 'ثبّت حافظ دلوقتي';
  });
  $('#installBtn').addEventListener('click', function () {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      deferredPrompt.userChoice.then(function (res) {
        if (res.outcome === 'accepted') toast('اتثبّت بنجاح');
        deferredPrompt = null;
      });
    } else if (window.matchMedia('(display-mode: standalone)').matches) {
      toast('التطبيق مثبّت بالفعل');
    } else {
      toast('من قائمة المتصفح: إضافة إلى الشاشة الرئيسية');
    }
  });
  window.addEventListener('appinstalled', function () { toast('اتثبّت على الشاشة الرئيسية'); renderHomeExtras(); });


  /* ---------------- word of the day ---------------- */
  function wordOfDay() {
    var all = allCards();
    if (!all.length) return null;
    return all[hashSeed('hafez-wotd-' + dayKey()) % all.length];
  }
  function renderWordOfDay() {
    var box = $('#wotd');
    if (!box) return;
    var c = wordOfDay();
    if (!c) { box.style.display = 'none'; return; }
    box.style.display = '';
    $('#wotdEn').textContent = c.en;
    $('#wotdAr').textContent = c.ar + (c.pos ? ' · ' + c.pos : '');
    $('#wotdEx').innerHTML = c.ex
      ? '<b dir="ltr">' + esc(c.ex) + '</b>' + (c.exAr ? '<span>' + esc(c.exAr) + '</span>' : '')
      : '<span>من حزمة: ' + esc(deckOf(c) ? deckOf(c).title : 'حافظ') + '</span>';
    $('#wotdSpeak').onclick = function () { speak(c.en); };
  }
  function deckOf(card) {
    var ds = allDecks();
    for (var i = 0; i < ds.length; i++) if (ds[i].id === card.deck) return ds[i];
    return null;
  }

  /* ---------------- badges ---------------- */
  function badgeList() {
    var mastered = allCards().filter(function (c) { return statusOf(c.id) === 'mastered'; }).length;
    var reviews = S.totals.reviews || 0;
    var gp = (S.games.quiz.plays || 0) + (S.games.match.plays || 0) + (S.games.type.plays || 0) + ((S.games.listen && S.games.listen.plays) || 0);
    var dailyBest = (S.daily && S.daily.right) || 0;
    var lv = levelInfo().lvl;
    function b(id, ic, title, desc, cur, goal) { return { id: id, ic: ic, title: title, desc: desc, cur: cur || 0, goal: goal, done: (cur || 0) >= goal }; }
    return [
      b('first', 'star', 'أول خطوة', 'راجعت أول كلمة', reviews, 1),
      b('r100', 'repeat', 'مية مراجعة', '100 مراجعة', reviews, 100),
      b('r500', 'repeat', '500 مراجعة', '500 مراجعة', reviews, 500),
      b('r1000', 'trophy', 'ألف مراجعة', '1000 مراجعة', reviews, 1000),
      b('s3', 'flame', '3 أيام', 'سلسلة 3 أيام', S.bestStreak, 3),
      b('s7', 'flame', 'أسبوع كامل', 'سلسلة 7 أيام', S.bestStreak, 7),
      b('s30', 'flame', 'شهر متواصل', 'سلسلة 30 يوم', S.bestStreak, 30),
      b('m50', 'target', '50 كلمة', 'أتقنت 50 كلمة', mastered, 50),
      b('m150', 'target', '150 كلمة', 'أتقنت 150 كلمة', mastered, 150),
      b('m300', 'trophy', '300 كلمة', 'أتقنت 300 كلمة', mastered, 300),
      b('g10', 'game', 'لاعب', '10 جولات ألعاب', gp, 10),
      b('g50', 'game', 'محترف', '50 جولة', gp, 50),
      b('d10', 'star', 'تحدي كامل', '10/10 في تحدي اليوم', dailyBest, 10),
      b('l5', 'bolt', 'مستوى 5', 'وصلت للمستوى 5', lv, 5),
      b('l10', 'bolt', 'مستوى 10', 'وصلت للمستوى 10', lv, 10)
    ];
  }
  function renderBadges() {
    var list = badgeList();
    var got = list.filter(function (x) { return x.done; }).length;
    var cnt = $('#badgeCount');
    if (cnt) cnt.textContent = got + '/' + list.length + ' مفتوحة';
    var wrap = $('#badges');
    if (!wrap) return;
    wrap.innerHTML = list.map(function (x) {
      var pct = clamp(Math.round(x.cur / x.goal * 100), 0, 100);
      return '<div class="badge' + (x.done ? ' got' : '') + '">' +
        '<span class="b-ic"><svg class="ic"><use href="#i-' + x.ic + '"/></svg></span>' +
        '<b>' + esc(x.title) + '</b>' +
        '<small>' + (x.done ? esc(x.desc) : Math.min(x.cur, x.goal) + ' / ' + x.goal) + '</small>' +
        '<span class="b-bar"><i style="width:' + (x.done ? 100 : pct) + '%"></i></span></div>';
    }).join('');
  }

  /* ---------------- listen & type ---------------- */
  var Ls = { items: [], i: 0, score: 0, card: null, tries: 0 };
  function startListen() {
    var pool = shuffle(gamePool()).filter(function (c) { return (c.en || '').length <= 22 && (c.en || '').length >= 2; }).slice(0, 10);
    if (pool.length < 4) { toast('محتاج كلمات أكتر في التطبيق'); return; }
    Ls = { items: pool, i: 0, score: 0, card: null, tries: 0 };
    show('listen', { keepSession: true, render: false });
    renderListenQ();
  }
  function renderListenQ() {
    if (Ls.i >= Ls.items.length) { finishListen(); return; }
    Ls.card = Ls.items[Ls.i]; Ls.tries = 0;
    $('#listenIdx').textContent = Ls.i + 1;
    $('#listenScore').textContent = Ls.score;
    $('#listenInput').value = '';
    $('#listenInput').disabled = false;
    $('#listenHint').textContent = maskWord(Ls.card.en, 0);
    $('#listenFoot').innerHTML = '';
    $('#listenCheck').disabled = false;
    setTimeout(function () { speak(Ls.card.en); }, 300);
  }
  function checkListen() {
    if (!Ls.card) return;
    var val = norm($('#listenInput').value);
    if (!val) return;
    if (val === norm(Ls.card.en)) {
      Ls.score += Ls.tries === 0 ? 100 : 50;
      $('#listenScore').textContent = Ls.score;
      sndGood(); speak(Ls.card.en);
      $('#listenFoot').innerHTML = '<b style="color:var(--accent)">صح ✔</b> — <b dir="ltr">' + esc(Ls.card.en) + '</b> = ' + esc(Ls.card.ar);
      $('#listenInput').disabled = true;
      $('#listenCheck').disabled = true;
      setTimeout(function () { Ls.i++; renderListenQ(); }, 850);
    } else {
      Ls.tries++;
      sndBad();
      $('#listenInput').select();
      if (Ls.tries >= 2) {
        $('#listenHint').textContent = maskWord(Ls.card.en, Math.ceil(Ls.card.en.length / 2));
        $('#listenFoot').innerHTML = '<b style="color:var(--danger)">لسه مش صح</b> — خدت تلميح، جرّب تاني';
      } else {
        $('#listenFoot').innerHTML = '<b style="color:var(--danger)">مش صح</b> — اسمعها تاني وجرّب';
      }
      setTimeout(function () { speak(Ls.card.en); }, 250);
    }
  }
  function finishListen() {
    var total = Ls.items.length;
    S.games.listen = S.games.listen || { best: 0, plays: 0 };
    var prevBest = S.games.listen.best || 0;
    var isBest = Ls.score > prevBest;
    S.games.listen.best = Math.max(S.games.listen.best, Ls.score);
    S.games.listen.plays = (S.games.listen.plays || 0) + 1;
    var rec = touchDay(); rec.g = (rec.g || 0) + 1;
    addXp(15 + Math.round(Ls.score / 25));
    save();
    renderTop();
    $('#listenIdx').textContent = total;
    $('#listenScore').textContent = Ls.score;
    $('#listenHint').textContent = '';
    var lbl = $('#view-listen .q-prompt-label'); if (lbl) lbl.textContent = 'خلصت الجولة';
    $('#listenInput').value = '';
    $('#listenInput').disabled = true;
    $('#listenFoot').innerHTML =
      '<div class="done-stats" style="margin:10px 0 14px;grid-template-columns:repeat(2,1fr)">' +
      '<div class="dstat2"><b>' + Ls.score + '</b><small>نقطة</small></div>' +
      '<div class="dstat2"><b>' + total + '</b><small>كلمة</small></div>' +
      bestCard(S.games.listen.best, isBest, 'أفضل') +
      '</div>' +
      shareBtnHtml('اسمع واكتب', Ls.score, 0, total) +
      '<button class="btn primary big" id="listenAgain">جولة جديدة</button>' +
      '<button class="btn ghost big" data-go="games">رجوع للألعاب</button>';
    $('#listenAgain').onclick = startListen;
  }
  $('#listenCheck').addEventListener('click', checkListen);
  $('#listenPlay').addEventListener('click', function () { if (Ls.card) speak(Ls.card.en); });
  $('#listenReplay').addEventListener('click', function () { if (Ls.card) speak(Ls.card.en); });
  $('#listenSkip').addEventListener('click', function () {
    if (!Ls.card) return;
    $('#listenFoot').innerHTML = 'الإجابة: <b dir="ltr">' + esc(Ls.card.en) + '</b> — ' + esc(Ls.card.ar);
    Ls.i++;
    setTimeout(renderListenQ, 1000);
  });
  $('#listenInput').addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); checkListen(); }
  });


  /* ---------------- placement test ---------------- */
  var Pl = { items: [], i: 0, right: 0 };
  function placementCards() {
    var decks = allDecks().filter(function (d) { return d.cards.length >= 4; });
    var out = [];
    var per = Math.max(2, Math.ceil(20 / Math.max(1, decks.length)));
    decks.forEach(function (d) {
      var n = Math.min(per, d.cards.length);
      for (var k = 0; k < n; k++) {
        var idx = Math.min(d.cards.length - 1, Math.floor((k + 0.5) * d.cards.length / n));
        out.push(d.cards[idx]);
      }
    });
    return shuffle(out).slice(0, 20);
  }
  function startPlacement() {
    var cards = placementCards();
    var qs = buildQuestions(cards.length, cards);
    if (qs.length < 8) { toast('محتاج كلمات أكتر الأول'); return; }
    Pl = { items: qs, i: 0, right: 0 };
    show('place', { keepSession: true, render: false });
    renderPlaceQ();
  }
  function renderPlaceQ() {
    if (Pl.i >= Pl.items.length) { finishPlacement(); return; }
    var q = Pl.items[Pl.i];
    $('#placeIdx').textContent = Pl.i + 1;
    $('#placeScore').textContent = Pl.right;
    $('#placeDir').textContent = q.dir === 'en2ar' ? 'اختار المعنى بالعربي' : 'اختار الكلمة الإنجليزية';
    var el = $('#placePrompt');
    el.textContent = q.prompt;
    el.className = 'q-prompt' + (q.dir === 'ar2en' ? ' ar' : '');
    el.onclick = function () { if (q.dir === 'en2ar') speak(q.prompt); };
    $('#placeFoot').innerHTML = '';
    $('#placeOptions').innerHTML = q.options.map(function (o, idx) {
      return '<button class="opt ' + (q.dir === 'ar2en' ? 'ltr' : '') + '" data-opt="' + idx + '">' + esc(o) + '</button>';
    }).join('');
    $$('#placeOptions .opt').forEach(function (b) {
      b.onclick = function () {
        var picked = q.options[+b.getAttribute('data-opt')];
        var ok = picked === q.answer;
        $$('#placeOptions .opt').forEach(function (x) {
          x.disabled = true;
          if (x.textContent === q.answer) x.classList.add('right');
          if (x === b && !ok) x.classList.add('wrong');
        });
        if (ok) { Pl.right++; sndGood(); } else sndBad();
        $('#placeScore').textContent = Pl.right;
        setTimeout(function () { Pl.i++; renderPlaceQ(); }, ok ? 260 : 800);
      };
    });
  }
  function levelFor(right, total) {
    var pct = total ? right / total : 0;
    if (pct < 0.4) return { level: 'مبتدئ', deck: 'daily' };
    if (pct < 0.65) return { level: 'أساسي', deck: 'phrases' };
    if (pct < 0.85) return { level: 'متوسط', deck: 'travel' };
    return { level: 'متقدم', deck: 'service' };
  }
  function finishPlacement() {
    var total = Pl.items.length;
    var lv = levelFor(Pl.right, total);
    var d = getDeck(lv.deck);
    if (!d) {
      var ds = allDecks();
      d = ds.reduce(function (x, y) { return deckStats(y).pctSeen < deckStats(x).pctSeen ? y : x; }, ds[0]);
    }
    S.placement = { score: Pl.right, total: total, level: lv.level, deckId: d ? d.id : null, deckTitle: d ? d.title : '', day: dayKey() };
    addXp(30);
    save(); renderTop();
    $('#placeIdx').textContent = total;
    $('#placeDir').textContent = 'نتيجتك';
    var pr = $('#placePrompt');
    pr.textContent = lv.level;
    pr.className = 'q-prompt';
    pr.onclick = null;
    $('#placeOptions').innerHTML = '';
    $('#placeFoot').innerHTML =
      '<div class="done-stats" style="margin:6px 0 14px">' +
      '<div class="dstat2"><b>' + Pl.right + '/' + total + '</b><small>صح</small></div>' +
      '<div class="dstat2"><b>' + Math.round(Pl.right / total * 100) + '%</b><small>دقة</small></div>' +
      '<div class="dstat2"><b>' + esc(lv.level) + '</b><small>مستواك</small></div>' +
      '</div>' +
      (d ? '<p class="fine center" style="margin-bottom:10px">الأنسب لك تبدأ من حزمة «' + esc(d.title) + '»</p>' : '') +
      (d ? '<button class="btn primary big" id="placeGo">ابدأ من حزمة «' + esc(d.title) + '»</button>' : '') +
      '<button class="btn ghost big" id="placeAgain">أعد الاختبار</button>' +
      '<button class="btn ghost big" data-go="home">الرئيسية</button>';
    if (d) $('#placeGo').onclick = function () { openDeck(d.id); };
    $('#placeAgain').onclick = startPlacement;
  }
  function renderPlaceCta() {
    var box = $('#placeCta');
    if (!box) return;
    var p = S.placement;
    if (p) {
      box.innerHTML = '<div class="pc-body"><b>مستواك: ' + esc(p.level) + '</b>' +
        '<p>' + (p.deckTitle ? 'الأنسب لك حزمة «' + esc(p.deckTitle) + '»' : 'اختار حزمة من تحت') +
        ' · نتيجة اختبار المستوى ' + p.score + '/' + p.total + '</p></div>' +
        '<div class="pc-actions">' +
        (p.deckId ? '<button class="btn primary" data-deck-open="' + esc(p.deckId) + '">ابدأ من هنا</button>' : '') +
        '<button class="btn ghost" id="placeRedo2">أعد الاختبار</button></div>';
      var o = $('[data-deck-open]', box);
      if (o) o.onclick = function () { openDeck(o.getAttribute('data-deck-open')); };
      var r = $('#placeRedo2');
      if (r) r.onclick = startPlacement;
    } else {
      box.innerHTML = '<div class="pc-body"><b>مش عارف تبدأ منين؟</b>' +
        '<p>اختبار قصير 20 سؤال يقولك مستواك ويرشّح لك الحزمة المناسبة — دقيقتين.</p></div>' +
        '<button class="btn primary" id="placeStart">ابدأ الاختبار</button>';
      var s = $('#placeStart');
      if (s) s.onclick = startPlacement;
    }
  }


  /* ---------------- reading ---------------- */
  var READINGS = window.HAFEZ_READINGS || [];
  var GLOSS = window.HAFEZ_GLOSSARY || {};
  var FDICT = window.HAFEZ_FREEDICT || {};
  function dictSize() {
    var s = {}, i, c = cardIndex();
    Object.keys(c).forEach(function (k) { s[String(c[k].en || '').toLowerCase().trim()] = 1; });
    Object.keys(GLOSS).forEach(function (k) { s[k] = 1; });
    Object.keys(FDICT).forEach(function (k) { s[k] = 1; });
    return Object.keys(s).length;
  }

  /* ---------------- share card (streak + words) ---------------- */
  var READ_TAPS = {};
  var CARD_STOP = { i:1, it:1, the:1, a:1, an:1, is:1, are:1, was:1, were:1, to:1, of:1, in:1, on:1, and:1, my:1, he:1, she:1, we:1, they:1, you:1, that:1, this:1, for:1, with:1, at:1, be:1, been:1, have:1, has:1, had:1, not:1, but:1, so:1, if:1, as:1, do:1, did:1, does:1, me:1, him:1, her:1, them:1, us:1, his:1, its:1, their:1, our:1, your:1, from:1, by:1, or:1, no:1, yes:1, there:1, here:1, what:1, who:1, when:1, will:1, would:1, can:1, could:1, should:1, about:1, up:1, out:1, into:1, than:1, then:1, now:1, just:1, very:1, too:1, also:1, all:1, some:1, any:1, one:1, more:1, most:1 };
  function tappedWords(rid) {
    var all = (READ_TAPS[rid] || []);
    var keep = all.filter(function (x) { return !CARD_STOP[String(x.w).toLowerCase()] && String(x.w).length > 2; });
    var out = (keep.length >= 2 ? keep : all).slice(0, 12);
    return out;
  }
  function sharePanel(r, words, label, note, boxSel, listLabel) {
    var box = $(boxSel || '#shareBox');
    if (!box) return;
    var ws = words || tappedWords(r.id);
    var cvH = 1920;   // مقاس الستوري: 1080×1920 بالظبط
    box.innerHTML = '<div class="share-wrap">' +
      '<div class="share-h">كارت النهارده</div>' +
      '<canvas id="shareCv" class="share-cv" width="1080" height="' + cvH + '"></canvas>' +
      '<div class="share-acts">' +
        '<button class="btn primary" id="shareGo">شارك</button>' +
        '<button class="btn ghost" id="shareDl">نزّل الصورة</button>' +
      '</div>' +
      '<div class="share-note">' + (note || 'الكارت فيه الستريك والكلمات اللي دوست عليها في النص.') + '</div>' +
    '</div>';
    box.classList.remove('hidden');
    var cv = $('#shareCv');
    drawShareCard(cv, r, ws, label, listLabel);
    var dl = function () {
      cv.toBlob(function (blob) {
        if (!blob) { toast('مش قادر أعمل الصورة'); return; }
        var a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'hafez-' + r.id + '.png';
        document.body.appendChild(a); a.click();
        setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
        toast('الصورة اتحفظت — تقدر تبعتها واتساب');
      }, 'image/png');
    };
    $('#shareDl').onclick = dl;
    $('#shareGo').onclick = function () {
      cv.toBlob(function (blob) {
        if (!blob) { dl(); return; }
        var file = null;
        try { file = new File([blob], 'hafez-' + r.id + '.png', { type: 'image/png' }); } catch (e) { file = null; }
        var txt = 'حافظ · ' + r.titleAr + ' · سلسلة ' + S.streak + ' يوم';
        if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
          navigator.share({ files: [file], text: txt }).catch(function () {});
        } else if (navigator.share) {
          navigator.share({ text: txt }).catch(function () { dl(); });
        } else {
          dl();
          setTimeout(function () {
            window.open('https://wa.me/?text=' + encodeURIComponent(txt + ' https://mohamedelsayed16399-bit.github.io/hafez-cards/'), '_blank');
          }, 700);
        }
      }, 'image/png');
    };
  }
  function roundRect(g, x, y, w, h, r) {
    g.beginPath();
    g.moveTo(x + r, y); g.lineTo(x + w - r, y); g.quadraticCurveTo(x + w, y, x + w, y + r);
    g.lineTo(x + w, y + h - r); g.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    g.lineTo(x + r, y + h); g.quadraticCurveTo(x, y + h, x, y + h - r);
    g.lineTo(x, y + r); g.quadraticCurveTo(x, y, x + r, y); g.closePath();
  }
  function drawShareCard(cv, r, ws, label, listLabel) {
    var g = cv.getContext('2d');
    var W = cv.width, H = cv.height;
    var bg = g.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, '#0a1420'); bg.addColorStop(0.55, '#0d1b2c'); bg.addColorStop(1, '#101f33');
    g.fillStyle = bg; g.fillRect(0, 0, W, H);
    g.fillStyle = 'rgba(62,233,184,.13)'; g.beginPath(); g.arc(W * 0.86, 150, 300, 0, 7); g.fill();
    var fam = '"Cairo","Segoe UI",system-ui,sans-serif';
    g.direction = 'rtl'; g.textAlign = 'right';
    g.fillStyle = '#3EE9B8'; g.font = '800 80px ' + fam;
    g.fillText('حافظ', W - 90, 165);
    g.fillStyle = 'rgba(233,240,246,.62)'; g.font = '500 34px ' + fam;
    g.fillText('إنجليزي كل يوم — نص وقراءة', W - 90, 220);
    // الستريك هو بطل الكارت: رقم كبير في النص بدل صندوق مكرر
    g.textAlign = 'center';
    g.fillStyle = '#FFC24B'; g.font = '800 200px ' + fam;
    g.fillText(String(S.streak), W / 2, 505);
    g.fillStyle = '#E9F0F6'; g.font = '700 54px ' + fam;
    g.fillText('يوم متواصل', W / 2, 590);
    g.fillStyle = 'rgba(233,240,246,.6)'; g.font = '500 32px ' + fam;
    g.fillText('أفضل سلسلة: ' + S.bestStreak + ' يوم', W / 2, 648);
    g.textAlign = 'right';
    g.fillStyle = 'rgba(233,240,246,.78)'; g.font = '600 40px ' + fam;
    g.fillText(label || 'النص اللي قريته', W - 90, 770);
    g.fillStyle = '#FFFFFF'; g.font = '800 62px ' + fam;
    g.fillText(r.titleAr, W - 90, 845);
    g.fillStyle = 'rgba(62,233,184,.85)'; g.font = '600 30px ' + fam;
    g.fillText(r.mins + ' ' + minsAr(r.mins) + ' قراءة', W - 90, 895);
    g.fillStyle = 'rgba(233,240,246,.55)'; g.font = '600 32px ' + fam;
    var _n = ws.length || 1;
    var _rowsStart = 1000 + Math.max(0, 8 - _n) * 60;
    g.fillText(listLabel || 'كلمات من النص', W - 90, _rowsStart - 60);
    var y = _rowsStart;
    if (!ws.length) {
      g.fillStyle = 'rgba(233,240,246,.75)'; g.font = '500 34px ' + fam;
      g.fillText('دوس على أي كلمة في النص وشوف معناها', W - 90, y + 20);
    } else {
      ws.forEach(function (it) {
        g.fillStyle = 'rgba(255,255,255,.055)';
        roundRect(g, 90, y - 52, W - 180, 96, 26); g.fill();
        g.fillStyle = '#3EE9B8'; g.font = '700 40px ' + fam; g.textAlign = 'left';
        g.fillText(String(it.w).slice(0, 18), 130, y + 12);
        g.textAlign = 'right';
        g.fillStyle = '#E9F0F6'; g.font = '500 36px ' + fam;
        g.fillText(String(it.ar).slice(0, 34), W - 130, y + 12);
        y += 108;
      });
    }
    g.fillStyle = 'rgba(233,240,246,.45)'; g.font = '500 28px ' + fam;
    g.fillText('تطبيق حافظ — يشتغل من غير إنترنت', W - 90, H - 42);
  }
  /* streak mirror: keeps the streak if the browser clears localStorage */
  function streakMirror() {
    try {
      if (!window.indexedDB) return;
      var oq = indexedDB.open('hafez-streak', 1);
      oq.onupgradeneeded = function () { oq.result.createObjectStore('k'); };
      oq.onsuccess = function () {
        try {
          oq.result.transaction('k', 'readwrite').objectStore('k')
            .put({ streak: S.streak, best: S.bestStreak, last: S.lastDay, days: S.days }, 'state');
        } catch (e) {}
      };
    } catch (e) {}
  }
  function streakRestore() {
    try {
      if (!window.indexedDB || S.lastDay) return;
      var oq = indexedDB.open('hafez-streak', 1);
      oq.onupgradeneeded = function () { oq.result.createObjectStore('k'); };
      oq.onsuccess = function () {
        try {
          var g = oq.result.transaction('k', 'readonly').objectStore('k').get('state');
          g.onsuccess = function () {
            var v = g.result;
            if (v && !S.lastDay) {
              S.streak = v.streak || 0; S.bestStreak = v.best || 0;
              S.lastDay = v.last || null; if (v.days) S.days = v.days;
              try { renderTop(); } catch (e) {}
            }
          };
        } catch (e) {}
      };
    } catch (e) {}
  }

  // كلمات وظيفية: بتظهر في النص بس مش بتفتح بوب-أب
  var NO_TAP = { the: 1, a: 1, an: 1, of: 1, to: 1, in: 1, at: 1, on: 1, and: 1, but: 1, or: 1, is: 1, are: 1, was: 1, were: 1, be: 1, been: 1, am: 1, it: 1, its: 1, this: 1, that: 1, these: 1, those: 1, i: 1, you: 1, he: 1, she: 1, we: 1, they: 1, me: 1, him: 1, her: 1, us: 1, them: 1, my: 1, your: 1, his: 1, our: 1, their: 1, as: 1, by: 1, for: 1, with: 1, from: 1, so: 1, if: 1, not: 1, no: 1, do: 1, did: 1, does: 1, have: 1, has: 1, had: 1, will: 1, would: 1, can: 1, could: 1, should: 1, there: 1, then: 1, than: 1 };
  // جمع الدقايق بالعربي: 1 دقيقة، 2 دقيقتين، 3-10 دقائق، 11+ دقيقة
  function minsAr(n) {
    n = Math.abs(+n || 0);
    if (n === 1) return 'دقيقة';
    if (n === 2) return 'دقيقتين';
    if (n >= 3 && n <= 10) return 'دقائق';
    return 'دقيقة';
  }
  // الكلمة اللي ملهاش معنى متحقق منه (قاموس منسّق أو كارت حزمة) مش بتفتح معنى
  var DECKWORDS = null;
  function deckWordSet() {
    if (DECKWORDS) return DECKWORDS;
    DECKWORDS = {};
    var ci = cardIndex();
    Object.keys(ci).forEach(function (id) { var c = ci[id]; if (c && c.en) DECKWORDS[String(c.en).toLowerCase()] = 1; });
    return DECKWORDS;
  }
  function verifiedWord(w) {
    var k = String(w || '').toLowerCase().replace(/[’‘]/g, "'").replace(/'s$/, '').replace(/s'$/, 's').replace(/[^a-z']/g, '');
    if (!k) return false;
    var dw = deckWordSet();
    // بنجرّب التصريف والتهجئة البديلة مع بعض، وعلى أكتر من خطوة (apologised → apologized → apologize)
    var seen = {}, queue = [k], head = 0;
    while (head < queue.length && head < 24) {
      var cur = queue[head++];
      if (!cur || seen[cur]) continue;
      seen[cur] = 1;
      if (GLOSS[cur] || dw[cur]) return true;
      var next = lemmaForms(cur).concat(spellVariants(cur));
      for (var i = 0; i < next.length; i++) { if (next[i] && !seen[next[i]]) queue.push(next[i]); }
    }
    return false;
  }
  // معنى الكلمة من كروت الحزم (مراجَعة) — مش من القاموس المدمج
  function deckCardFor(w) {
    var k = String(w || '').toLowerCase().replace(/[^a-z']/g, '');
    if (!k) return null;
    var list = allCards(), seen = {}, queue = [k], head = 0;
    while (head < queue.length && head < 24) {
      var cur = queue[head++];
      if (!cur || seen[cur]) continue;
      seen[cur] = 1;
      for (var i = 0; i < list.length; i++) {
        if (String(list[i].en || '').toLowerCase() === cur) return list[i];
      }
      var next = lemmaForms(cur).concat(spellVariants(cur));
      for (var j = 0; j < next.length; j++) { if (next[j] && !seen[next[j]]) queue.push(next[j]); }
    }
    return null;
  }
  function readDone(id) { return !!(S.reading && S.reading[id]); }
  function renderRead() {
    var box = $('#readList');
    if (!box) return;
    $('#readBody').classList.add('hidden');
    box.classList.remove('hidden');
    $('#readHead').textContent = 'اقرأ';
    $('#readSub').textContent = 'نصوص قصيرة — اضغط على أي كلمة تشوف معناها.';
    box.innerHTML = READINGS.map(function (r) {
      return '<button class="read-item" data-read="' + esc(r.id) + '">' +
        '<span class="ri-lvl">' + esc(r.level) + '</span>' +
        '<span class="ri-body"><b>' + esc(r.titleAr) + '</b><small dir="ltr">' + esc(r.titleEn) + ' · ' + r.mins + ' ' + minsAr(r.mins) + '</small></span>' +
        (readDone(r.id) ? '<span class="ri-done">✓</span>' : '') + '</button>';
    }).join('');
    $$('#readList .read-item').forEach(function (b) {
      b.onclick = function () { openReading(b.getAttribute('data-read')); };
    });
    hideWordPop();
  }
  var LEMMA_IRR = { would: 'will', could: 'can', should: 'shall', went: 'go', gone: 'go', had: 'have', has: 'have', got: 'get', was: 'be', were: 'be', been: 'be', am: 'be', is: 'be', are: 'be', said: 'say', told: 'tell', gave: 'give', took: 'take', made: 'make', came: 'come', did: 'do', does: 'do', felt: 'feel', left: 'leave', lost: 'lose', paid: 'pay', ran: 'run', sat: 'sit', spoke: 'speak', stood: 'stand', thought: 'think', wrote: 'write', broke: 'break', broken: 'break', ate: 'eat', drank: 'drink', bought: 'buy', brought: 'bring', found: 'find', held: 'hold', kept: 'keep', sent: 'send', spent: 'spend', taught: 'teach', understood: 'understand', wore: 'wear', won: 'win', put: 'put', children:'child', men:'man', women:'woman', feet:'foot', teeth:'tooth', mice:'mouse', geese:'goose', people:'person', better:'good', best:'good', worse:'bad', worst:'bad', "won't":'will', "can't":'can', "don't":'do', "doesn't":'do', "didn't":'do', "isn't":'be', "aren't":'be', "wasn't":'be', "weren't":'be', "hasn't":'have', "haven't":'have', "hadn't":'have', "couldn't":'can', "wouldn't":'will', "shouldn't":'shall', "mustn't":'must', "needn't":'need', "let's":'let', "it's":'it', "that's":'that', "there's":'there', "here's":'here', "what's":'what', "where's":'where', "who's":'who', "how's":'how', "i'm":'be', "i've":'have', "i'll":'will', "i'd":'would', "you're":'be', "we're":'be', "they're":'be', "you've":'have', "we've":'have', "they've":'have', "you'll":'will', "we'll":'will', "they'll":'will', "you'd":'would', "we'd":'would', "they'd":'would', "he's":'he', "she's":'she', "he'd":'he', "she'd":'she', "he'll":'he', "she'll":'she', "that'll":'that' };
  // الماضي والتالت الشاذ — الشكلين لازم يرجعوا للفعل الأصلي
  var LEMMA_PAST = { blew:'blow', blown:'blow', eaten:'eat', forgot:'forget', forgotten:'forget', began:'begin', begun:'begin',
    chose:'choose', chosen:'choose', drove:'drive', driven:'drive', fell:'fall', fallen:'fall', flew:'fly', flown:'fly',
    froze:'freeze', frozen:'freeze', grew:'grow', grown:'grow', hid:'hide', hidden:'hide', knew:'know', known:'know',
    laid:'lay', led:'lead', lent:'lend', lit:'light', meant:'mean', met:'meet', rode:'ride', ridden:'ride', rang:'ring',
    rung:'ring', rose:'rise', risen:'rise', shook:'shake', shaken:'shake', shone:'shine', shot:'shoot', shown:'show',
    sang:'sing', sung:'sing', sank:'sink', sunk:'sink', slept:'sleep', slid:'slide', spoken:'speak', stole:'steal',
    stolen:'steal', stuck:'stick', struck:'strike', swore:'swear', sworn:'swear', swept:'sweep', swam:'swim', swum:'swim',
    swung:'swing', taken:'take', tore:'tear', torn:'tear', threw:'throw', thrown:'throw', woke:'wake', woken:'wake',
    worn:'wear', wept:'weep', written:'write', beat:'beat', beaten:'beat', bit:'bite', bitten:'bite', bled:'bleed',
    bred:'breed', built:'build', burnt:'burn', burst:'burst', cast:'cast', caught:'catch', clung:'cling', crept:'creep',
    dealt:'deal', dug:'dig', drew:'draw', drawn:'draw', dreamt:'dream', fed:'feed', fought:'fight', fled:'flee',
    flung:'fling', forbade:'forbid', forbidden:'forbid', forgave:'forgive', forgiven:'forgive', ground:'grind',
    hung:'hang', heard:'hear', hit:'hit', hurt:'hurt', knelt:'kneel', leapt:'leap', learnt:'learn', let:'let',
    misunderstood:'misunderstand', overcame:'overcome', overslept:'oversleep', proved:'prove', proven:'prove',
    quit:'quit', read:'read', rebuilt:'rebuild', saw:'see', seen:'see', sold:'sell', sought:'seek', sped:'speed',
    spelt:'spell', spilt:'spill', spun:'spin', split:'split', spoilt:'spoil', spread:'spread', sprang:'spring',
    stank:'stink', stung:'sting', strode:'stride', trod:'tread', trodden:'tread', undertook:'undertake',
    undertaken:'undertake', underwent:'undergo', undergone:'undergo', wrung:'wring', wound:'wind', arose:'arise',
    arisen:'arise', awoke:'awake', awoken:'awake', bore:'bear', borne:'bear', born:'bear', mistook:'mistake',
    mistaken:'mistake', oversaw:'oversee', overseen:'oversee', repaid:'repay', rewrote:'rewrite', rewritten:'rewrite',
    sewn:'sew', sewed:'sew', slain:'slay', slew:'slay', strove:'strive', striven:'strive', wove:'weave', woven:'weave',
    withdrew:'withdraw', withdrawn:'withdraw', drunk:'drink', shrank:'shrink', shrunk:'shrink', stank:'stink',
    swore:'swear', tore:'tear', undertook:'undertake', woke:'wake' };
  for (var _lp in LEMMA_PAST) { if (!LEMMA_IRR[_lp]) LEMMA_IRR[_lp] = LEMMA_PAST[_lp]; }
  function rawLookup(k) {
    var ci = cardIndex();
    var ids = Object.keys(ci);
    for (var i = 0; i < ids.length; i++) {
      if (ci[ids[i]].en.toLowerCase() === k) return ci[ids[i]].ar;
    }
    return GLOSS[k] || FDICT[k] || null;
  }
  function lemmaForms(w) {
    var out = [];
    if (LEMMA_IRR[w]) out.push(LEMMA_IRR[w]);
    var rules = [[/ies$/, 'y'], [/ves$/, 'f'], [/ves$/, 'fe'], [/es$/, ''], [/es$/, 'e'], [/s$/, ''], [/ied$/, 'y'], [/ed$/, ''], [/ed$/, 'e'], [/ing$/, ''], [/ing$/, 'e'], [/ily$/, 'y'], [/ly$/, ''], [/ier$/, 'y'], [/iest$/, 'y'], [/er$/, ''], [/er$/, 'e'], [/est$/, '']];
    for (var i = 0; i < rules.length; i++) {
      if (rules[i][0].test(w)) {
        var b = w.replace(rules[i][0], rules[i][1]);
        if (b.length > 1 && out.indexOf(b) < 0) out.push(b);
        var d = b.replace(/([bcdfgklmnprstvz])\1$/, '$1');
        if (d !== b && d.length > 1 && out.indexOf(d) < 0) out.push(d);
      }
    }
    return out;
  }
  // إملاء بريطاني/أمريكي: نفس الكلمة بتهجئة تانية — بنجرّب الشكل التاني قبل ما نقول «مش متسجلة»
  var SPELL_PAIRS = [[/our(s|ed|ing|ite|ites)$/, 'or$1'], [/our$/, 'or'], [/isation$/, 'ization'], [/isations$/, 'izations'],
    [/ise(s|d)$/, 'ize$1'], [/ised$/, 'ized'], [/ising$/, 'izing'], [/ise$/, 'ize'],
    [/res$/, 'ers'], [/re$/, 'er'], [/lled$/, 'led'], [/lling$/, 'ling'], [/llers$/, 'lers'], [/ller$/, 'ler'],
    [/ll$/, 'l'], [/ce$/, 'se'], [/ogues$/, 'ogs'], [/ogue$/, 'og'], [/mme(s)$/, 'm$1'], [/mme$/, 'm'],
    [/ae/, 'e'], [/oe/, 'e'], [/ysed$/, 'yzed'], [/ysing$/, 'yzing'], [/yse$/, 'yze']];
  var SPELL_ONE = { grey: 'gray', cheque: 'check', tyre: 'tire', kerb: 'curb', plough: 'plow', draught: 'draft',
    gaol: 'jail', aluminium: 'aluminum', moustache: 'mustache', pyjamas: 'pajamas', sceptical: 'skeptical',
    storey: 'story', storeys: 'stories', axe: 'ax', cosy: 'cozy', jewellery: 'jewelry', programme: 'program',
    programmes: 'programs', manoeuvre: 'maneuver', anaemia: 'anemia', diarrhoea: 'diarrhea', oestrogen: 'estrogen',
    defence: 'defense', offence: 'offense', licence: 'license', pretence: 'pretense', practise: 'practice',
    colour: 'color', favour: 'favor', honour: 'honor', labour: 'labor', neighbour: 'neighbor', rumour: 'rumor',
    humour: 'humor', flavour: 'flavor', armour: 'armor', behaviour: 'behavior', savour: 'savor', vapour: 'vapor',
    endeavour: 'endeavor', harbour: 'harbor', odour: 'odor', splendour: 'splendor', tumour: 'tumor',
    valour: 'valor', vigour: 'vigor', parlour: 'parlor', clamour: 'clamor' };
  function spellVariants(w) {
    var out = [];
    if (SPELL_ONE[w]) out.push(SPELL_ONE[w]);
    for (var i = 0; i < SPELL_PAIRS.length; i++) {
      if (SPELL_PAIRS[i][0].test(w)) {
        var v = w.replace(SPELL_PAIRS[i][0], SPELL_PAIRS[i][1]);
        if (v !== w && v.length > 1 && out.indexOf(v) < 0) out.push(v);
      }
    }
    for (var k in SPELL_ONE) { if (SPELL_ONE[k] === w && out.indexOf(k) < 0) out.push(k); }
    return out;
  }
  function dictResolve(w) {
    var k = String(w || '').toLowerCase().replace(/[’‘]/g, "'").replace(/'s$/, '').replace(/s'$/, 's').replace(/[^a-z']/g, '');
    if (!k) return null;
    var exact = rawLookup(k);
    if (exact) return { ar: exact, base: null };
    var forms = lemmaForms(k);
    for (var i = 0; i < forms.length; i++) {
      var m = rawLookup(forms[i]);
      if (m) return { ar: m, base: forms[i] };
    }
    var cands = [k].concat(forms);
    for (var c = 0; c < cands.length; c++) {
      var vs = spellVariants(cands[c]);
      for (var v = 0; v < vs.length; v++) {
        var sm = rawLookup(vs[v]);
        if (sm) return { ar: sm, base: vs[v] };
      }
    }
    return null;
  }
  function dictLookup(w) {
    var r = dictResolve(w);
    return r ? r.ar : null;
  }
  function hideWordPop() {
    var el = $('#wordPop');
    if (!el) return;
    el.classList.add('hidden');
    el.classList.remove('wp-inline');
    if (el.parentNode !== document.body) document.body.appendChild(el);
  }
  function navTopPx() {
    var nav = document.getElementById('bottomNav');
    return nav ? nav.getBoundingClientRect().top : window.innerHeight;
  }
  function ensureWordPopVisible(el) {
    var r = el.getBoundingClientRect();
    var top = 70, bottom = navTopPx() - 10;
    if (r.bottom > bottom) window.scrollBy(0, Math.round(r.bottom - bottom + 12));
    else if (r.top < top) window.scrollBy(0, Math.round(r.top - top - 12));
  }
  function showWordPop(word, hit, sentAr, wordEl) {
    var el = $('#wordPop');
    if (!el) return;
    var host = null, sentVisible = false;
    if (wordEl) {
      var p = wordEl.closest('p');
      var ar = p && p.nextElementSibling;
      if (ar && ar.classList.contains('read-ar') && !ar.classList.contains('hidden')) { host = ar; sentVisible = true; }
      else host = p;
    }
    var speakBtn = '<button class="w-speak" id="wpSpeak" aria-label="نطق"><svg class="ic"><use href="#i-speaker"/></svg></button>';
    var html = '<div class="wp-row"><b dir="ltr">' + esc(word) + '</b>' +
      '<span>' + (hit ? esc(hit.ar) : '') + '</span>' + speakBtn + '</div>';
    if (hit && hit.base) {
      html += '<small class="wp-base" dir="rtl">أصل الكلمة: <b dir="ltr">' + esc(hit.base) + '</b></small>';
    }
    if (hit && addReadCard(word, hit.ar, CUR_READ)) {
      save();
      html += '<small class="wp-added">✓ هتلاقيها في المراجعة بعد ١٠ دقايق</small>';
    }
    if (!hit) {
      el.classList.add('wp-miss');
      html += '<div class="wp-state">الكلمة دي مش في القاموس لسه' + (sentAr ? ' — معنى الفقرة:' : '') + '</div>';
      if (sentAr && !sentVisible) {
        html += '<div class="wp-sent"><p dir="rtl">' + esc(sentAr) + '</p></div>';
      }
    } else {
      el.classList.remove('wp-miss');
    }
    el.innerHTML = html;
    el.classList.remove('hidden');
    if (host && host.parentNode) {
      el.classList.add('wp-inline');
      host.parentNode.insertBefore(el, host.nextSibling);
    }
    ensureWordPopVisible(el);
    var sp = $('#wpSpeak');
    if (sp) sp.onclick = function (e) { e.stopPropagation(); speak(word); };
  }
  function openReading(id) {
    CUR_READ = id;
    var r = null;
    READINGS.forEach(function (x) { if (x.id === id) r = x; });
    if (!r) return;
    $('#readList').classList.add('hidden');
    $('#readBody').classList.remove('hidden');
    $('#readHead').textContent = r.titleAr;
    $('#readSub').textContent = r.titleEn + ' · ' + r.mins + ' ' + minsAr(r.mins);
    $('#readLvl').textContent = r.level;
    $('#readMins').textContent = r.mins + ' ' + minsAr(r.mins) + ' قراءة';
    $('#readTitle').textContent = r.titleEn;
    var PAIRS = r.units ? r.units : r.en.map(function (p, pi) { return [p, r.ar[pi] || '']; });
    $('#readText').innerHTML = PAIRS.map(function (pr, pi) {
      var toks = pr[0].split(/(\s+)/), out = '';
      for (var ti = 0; ti < toks.length; ti++) {
        var tok = toks[ti];
        if (!tok.trim()) { out += tok; continue; }
        var clean = tok.replace(/[^A-Za-z']/g, '');
        if (!clean) { out += esc(tok); continue; }
        // فعل مركب (turn off) بيتقرا وبيتدرّس كوحدة واحدة، مش كلمتين
        var _ph = null, _skip = 0;
        if (r.ph) {
          for (var k = 3; k >= 2 && !_ph; k--) {
            var parts = [], idx = ti;
            for (var q = 0; q < k && idx < toks.length; q++) {
              while (idx < toks.length && !toks[idx].trim()) idx++;
              if (idx >= toks.length) break;
              parts.push(toks[idx].replace(/[^A-Za-z']/g, '')); idx++;
            }
            if (parts.length === k) {
              var key = parts.join(' ').toLowerCase();
              if (r.ph[key]) { _ph = { text: toks.slice(ti, idx).join(''), ar: r.ph[key], key: key }; _skip = idx - ti; }
            }
          }
          // الفعل المركب المتفصل: «turn the router off» — الفعل والجسيم بينهم مفعول
          if (!_ph) {
            var _v = String(clean).toLowerCase();
            for (var pk in r.ph) {
              var pp = pk.split(' ');
              if (pp.length !== 2 || pp[0] !== _v) continue;
              var seenW = 0, found2 = -1;
              for (var s2 = ti + 1; s2 < toks.length && seenW < 4; s2++) {
                if (!toks[s2].trim()) continue;
                var w2 = toks[s2].replace(/[^A-Za-z']/g, '').toLowerCase();
                if (!w2) continue;
                if (w2 === pp[1]) { found2 = s2; break; }
                seenW++;
              }
              if (found2 > 0) { _ph = { text: toks.slice(ti, found2 + 1).join(''), ar: r.ph[pk], key: pk }; _skip = found2 + 1 - ti; break; }
            }
          }
        }
        if (_ph) {
          // الفاصلة أو النقطة اللي بعد الفعل المركب تفضل برّه السبان
          var _txt = _ph.text, _punct = '';
          var _pm = _txt.match(/[,.;:!?]+$/);
          if (_pm) { _punct = _pm[0]; _txt = _txt.slice(0, _txt.length - _punct.length); }
          out += '<span class="w w-ph" data-w="' + esc(_ph.key) + '" data-pi="' + pi + '" data-ph="' + esc(_ph.ar) + '">' + esc(_txt) + '</span>' + esc(_punct);
          ti += _skip - 1; continue;
        }
        // أدوات التعريف وحروف الجر بتتقرا عادي بس مش بتفتح معنى — مش كلمات تتعلم
        if (NO_TAP[clean.toLowerCase()]) { out += esc(tok); continue; }
        // الكلمة اللي مش في القاموس برضه بتدوس — بتوري «مش في القاموس لسه» + معنى الجملة
        if (!verifiedWord(clean)) { out += '<span class="w w-miss" data-w="' + esc(clean) + '" data-pi="' + pi + '">' + esc(tok) + '</span>'; continue; }
        out += '<span class="w" data-w="' + esc(clean) + '" data-pi="' + pi + '">' + esc(tok) + '</span>';
      }
      return '<p>' + out + '</p>' +
        '<p class="read-ar hidden" dir="rtl">' + esc(pr[1] || '') + '</p>';
    }).join('');
    $('#readAr').innerHTML = '';
    $('#readAr').classList.add('hidden');
    $('#readTrBtn').textContent = 'اعرض الترجمة العربية';
    $$('#readText .w').forEach(function (w) {
      w.onclick = function (e) {
        e.stopPropagation();
        $$('#readText .w.on').forEach(function (x) { x.classList.remove('on'); });
        w.classList.add('on');
        var word = w.getAttribute('data-w');
        var pi = parseInt(w.getAttribute('data-pi'), 10) || 0;
        // الافتراضي في النصوص: ترجمة الفقرة. المعنى بيظهر بس لو الكلمة في قايمة راجعتها بإيدك
        var _kw = String(word).toLowerCase().replace(/'s$/, '');
        var hit = null;
        if (GLOSS[_kw]) hit = dictResolve(word);
        else {
          var _dc = deckCardFor(word);
          if (_dc) hit = { ar: _dc.ar, base: null };
        }
        if (hit && r.x && r.x.indexOf(_kw) >= 0) hit = null;
        // معنى خاص بالنص ده: الكلمة الواحدة ممكن تكون فعل في نص وصفة في نص تاني
        var _ov = w.getAttribute('data-ph') || (r.g && r.g[String(word).toLowerCase().replace(/'s$/, '')]);
        if (_ov) hit = { ar: _ov, base: (hit && hit.base) || null };
        if (hit) {
          var _t = READ_TAPS[r.id] || (READ_TAPS[r.id] = []);
          var _k = String(word).toLowerCase();
          // الكارت بيطلع للناس: بناخد المعاني المصدّرة من القاموس المنسّق بس
          var _cur = !!_ov || !!GLOSS[_k] || (hit.base && !!GLOSS[String(hit.base).toLowerCase()]);
          if (_t.length < 20 && !_t.some(function (x) { return x.w === word; })) _t.push({ w: word, ar: hit.ar, cur: _cur });
        }
        showWordPop(word, hit, (PAIRS[pi] || ['', ''])[1] || '', w);
      };
    });
    $('#readSpeak').onclick = function (e) { e.stopPropagation(); speak(r.en.join(' ')); };
    $('#readTrBtn').onclick = function () {
      var show = $('#readTrBtn').getAttribute('data-on') !== '1';
      $('#readTrBtn').setAttribute('data-on', show ? '1' : '0');
      $$('#readText .read-ar').forEach(function (el) { el.classList.toggle('hidden', !show); });
      var note = $('#readAr');
      if (note) {
        note.innerHTML = show ? '<span>ترجمة للنص — المعاني المصدّرة من القاموس بتظهر لما تدوس على الكلمة</span>' : '';
        note.classList.toggle('hidden', !show);
      }
      $('#readTrBtn').textContent = show ? 'اخفِ الترجمة' : 'اعرض الترجمة العربية';
    };
    $('#readTrBtn').setAttribute('data-on', '0');
    $('#readDone').className = 'btn primary big';
    $('#readDone').onclick = function () {
      if (!S.reading) S.reading = {};
      var first = !S.reading[r.id];
      S.reading[r.id] = dayKey();
      if (first) addXp(25);
      touchDay();
      save(); renderTop(); streakMirror();
      sharePanel(r);
      // الكارت بيقول اللي حصل — التوست العابر كان بيغطي سطور الكلمات
      var _sbNow = $('#shareBox');
      if (!_sbNow || _sbNow.classList.contains('hidden')) {
        toast(first ? 'قرأت نص جديد — +25 نقطة' : 'تمام، النص ده قريته قبل كده');
      }
      var _d = $('#readDone'); if (_d) { _d.textContent = 'ارجع لقايمة النصوص'; _d.className = 'btn ghost big'; _d.onclick = function () { renderRead(); }; }
      setTimeout(function () {
        var sb = $('#shareBox');
        if (sb && !sb.classList.contains('hidden')) sb.scrollIntoView({ block: 'start', behavior: 'smooth' });
      }, 220);
    };
    var _sb = $('#shareBox'); if (_sb) { _sb.classList.add('hidden'); _sb.innerHTML = ''; }
    hideWordPop();
    window.scrollTo(0, 0);
  }
  document.addEventListener('click', function (e) {
    if (!e.target.closest('#wordPop') && !e.target.closest('#readText')) hideWordPop();
  });



  /* ---------------- today card (plan + level + reading) ---------------- */
  function renderToday() {
    var box = $('#todayCard');
    if (!box) return;
    var due = dueList().length;
    var news = Math.min(newAllowance(), newList().length);
    var total = due + news;
    var html = '';
    if (total) {
      var mins = Math.max(1, Math.round(total * 0.4));
      html += '<div class="td-row"><span class="td-ic"><svg class="ic"><use href="#i-star"/></svg></span>' +
        '<div class="td-body"><b>خطة النهارده</b><small>' + news + ' كلمة جديدة + ' + due + ' مراجعة ≈ ' + mins + ' دقيقة</small></div>' +
        '<button class="btn primary td-btn" id="planStart">ابدأ</button></div>' +
        '<div class="td-quick"><button class="btn ghost td-btn wide" id="quickStart">مراجعة سريعة 3 دقايق (15 كلمة)</button></div>';
    } else {
      html += '<div class="td-row"><span class="td-ic done"><svg class="ic"><use href="#i-trophy"/></svg></span>' +
        '<div class="td-body"><b>خطة النهارده خلصت</b><small>مفيش كلمات للمراجعة — العب لعبة أو اقرأ نص</small></div></div>';
    }
    var p = S.placement;
    if (p) {
      html += '<div class="td-row"><span class="td-ic"><svg class="ic"><use href="#i-target"/></svg></span>' +
        '<div class="td-body"><b>مستواك: ' + esc(p.level) + '</b><small>اختبار المستوى ' + p.score + '/' + p.total +
        (p.deckTitle ? ' · ابدأ من «' + esc(p.deckTitle) + '»' : '') + '</small></div>' +
        (p.deckId ? '<button class="btn ghost td-btn" data-deck-open="' + esc(p.deckId) + '">ابدأ</button>' : '') + '</div>';
    } else {
      html += '<div class="td-row"><span class="td-ic"><svg class="ic"><use href="#i-target"/></svg></span>' +
        '<div class="td-body"><b>اعرف مستواك</b><small>20 سؤال يرشّح لك الحزمة اللي تبدأ منها</small></div>' +
        '<button class="btn ghost td-btn" id="placeStart">اختبار</button></div>';
    }
    html += '<div class="td-row"><span class="td-ic"><svg class="ic"><use href="#i-book"/></svg></span>' +
      '<div class="td-body"><b>اقرأ نص قصير</b><small>' + READINGS.length + ' نصًا إنجليزيًا — اضغط أي كلمة تشوف معناها</small></div>' +
      '<button class="btn ghost td-btn" data-go="read">اقرأ</button></div>';
    box.innerHTML = html;
    var ps = $('#planStart');
    if (ps) ps.onclick = function () { startSession(null, {}); };
    var qs = $('#quickStart');
    if (qs) qs.onclick = startQuick;
    var st = $('#placeStart');
    if (st) st.onclick = startPlacement;
    var od = $('[data-deck-open]', box);
    if (od) od.onclick = function () { openDeck(od.getAttribute('data-deck-open')); };
    var rd2 = $('[data-go="read"]', box);
    if (rd2) rd2.onclick = function () { show('read'); renderRead(); };
  }

  /* ---------------- sentence builder ---------------- */
  var Bd = { items: [], i: 0, score: 0, card: null, tokens: [], placed: [], tries: 0, pool: [] };
  function buildPool() {
    return allCards().filter(function (c) {
      var n = (c.ex || '').trim().split(/\s+/).length;
      return (c.ex || '').trim().length > 0 && n >= 3 && n <= 9;
    });
  }
  function startBuild() {
    var pool = shuffle(buildPool()).slice(0, 6);
    if (pool.length < 3) { toast('محتاج جمل أمثلة أكتر الأول'); return; }
    Bd = { items: pool, i: 0, score: 0, card: null, tokens: [], placed: [], tries: 0, pool: [] };
    show('build', { keepSession: true, render: false });
    renderBuildQ();
  }
  function renderBuildQ() {
    if (Bd.i >= Bd.items.length) { finishBuild(); return; }
    Bd.card = Bd.items[Bd.i];
    Bd.tokens = Bd.card.ex.trim().split(/\s+/);
    Bd.placed = [];
    Bd.tries = 0;
    Bd.pool = shuffle(Bd.tokens.map(function (w, idx) { return { w: w, id: idx, used: false }; }));
    $('#buildIdx').textContent = Bd.i + 1;
    $('#buildScore').textContent = Bd.score;
    $('#buildFoot').innerHTML = '';
    drawBuild();
  }
  function drawBuild() {
    var t = $('#buildTarget');
    t.innerHTML = Bd.placed.length
      ? Bd.placed.map(function (x) { return '<span class="bw">' + esc(x.w) + '</span>'; }).join('')
      : '<span class="bt-hint">الجملة هتظهر هنا…</span>';
    $('#buildPool').innerHTML = Bd.pool.map(function (x, i) {
      return '<button class="bw' + (x.used ? ' used' : '') + '" data-bi="' + i + '">' + esc(x.w) + '</button>';
    }).join('');
    $$('#buildPool .bw').forEach(function (b) {
      b.onclick = function () {
        var i = +b.getAttribute('data-bi');
        var item = Bd.pool[i];
        if (!item || item.used) return;
        item.used = true;
        Bd.placed.push(item);
        sndTap();
        drawBuild();
        if (Bd.placed.length === Bd.tokens.length) checkBuild();
      };
    });
  }
  function checkBuild() {
    var mine = Bd.placed.map(function (x) { return x.w; }).join(' ');
    var ok = mine === Bd.tokens.join(' ');
    if (ok) {
      Bd.score += Bd.tries === 0 ? 100 : 60;
      $('#buildScore').textContent = Bd.score;
      sndGood();
      speak(Bd.card.ex);
      $('#buildFoot').innerHTML = '<b style="color:var(--accent)">صح ✔</b> — ' + esc(Bd.card.ex) +
        (Bd.card.exAr ? '<div class="fine" style="margin-top:6px">' + esc(Bd.card.exAr) + '</div>' : '');
      setTimeout(function () { Bd.i++; renderBuildQ(); }, 1500);
    } else {
      Bd.tries++;
      sndBad();
      $('#buildFoot').innerHTML = '<b style="color:var(--danger)">الترتيب مش صح</b> — جرّب تاني';
      setTimeout(function () {
        Bd.placed = [];
        Bd.pool.forEach(function (x) { x.used = false; });
        drawBuild();
        $('#buildFoot').innerHTML = '';
      }, 900);
    }
  }
  function finishBuild() {
    var total = Bd.items.length;
    S.games.build = S.games.build || { best: 0, plays: 0 };
    var prevBest = S.games.build.best || 0;
    var isBest = Bd.score > prevBest;
    S.games.build.best = Math.max(S.games.build.best, Bd.score);
    S.games.build.plays = (S.games.build.plays || 0) + 1;
    var rec = touchDay(); rec.g = (rec.g || 0) + 1;
    addXp(15 + Math.round(Bd.score / 30));
    save(); renderTop();
    $('#buildIdx').textContent = total;
    $('#buildTarget').innerHTML = '<span class="bt-hint">خلصت الجمل</span>';
    $('#buildPool').innerHTML = '';
    $('#buildFoot').innerHTML =
      '<div class="done-stats" style="margin:10px 0 14px;grid-template-columns:repeat(2,1fr)">' +
      '<div class="dstat2"><b>' + Bd.score + '</b><small>نقطة</small></div>' +
      '<div class="dstat2"><b>' + total + '</b><small>جملة</small></div>' +
      bestCard(S.games.build.best, isBest, 'أفضل') +
      '</div>' +
      shareBtnHtml('رتّب الجملة', Bd.score, 0, total) +
      '<button class="btn primary big" id="buildAgain">جولة جديدة</button>' +
      '<button class="btn ghost big" data-go="games">رجوع للألعاب</button>';
    var again = $('#buildAgain');
    if (again) again.onclick = startBuild;
  }
  var buildClearBtn = $('#buildClear');
  if (buildClearBtn) buildClearBtn.onclick = function () {
    Bd.placed = [];
    Bd.pool.forEach(function (x) { x.used = false; });
    drawBuild();
    $('#buildFoot').innerHTML = '';
  };
  var buildSkipBtn = $('#buildSkip');
  if (buildSkipBtn) buildSkipBtn.onclick = function () {
    if (!Bd.card) return;
    $('#buildFoot').innerHTML = 'الجملة الصح: <b dir="ltr">' + esc(Bd.card.ex) + '</b>';
    Bd.i++;
    setTimeout(renderBuildQ, 1400);
  };


  /* ---------------- tips ---------------- */
  var TIPS_LIST = [
    { t: 'الفعل بعد he / she / it بياخد s', b: 'في المضارع البسيط، لو الفاعل هو أو هي أو شيء مفرد، ضيف s للفعل. مع I / you / we / they الفعل بيفضل زي ما هو.',
      ex: 'She works in a call center.', exAr: 'هي بتشتغل في كول سنتر.' },
    { t: 'الحدث دلوقتي: am / is / are + الفعل + ing', b: 'لو بتتكلم عن حاجة بتحصل في اللحظة دي، استخدم المضارع المستمر مش المضارع البسيط.',
      ex: 'I am waiting for the bus.', exAr: 'أنا مستني الاتوبيس دلوقتي.' },
    { t: 'الماضي: الفعل + ed أو التصريف التاني', b: 'الأفعال المنتظمة بتاخد ed، وغير المنتظمة ليها شكل تاني لازم يتحفظ (go ← went، buy ← bought).',
      ex: 'I called him yesterday.', exAr: 'كلمته امبارح.' },
    { t: 'a / an / the', b: 'a أو an لأي حاجة بتذكرها أول مرة (an قبل صوت متحرك)، و the للحاجة المعروفة أو اللي اتكلمت عنها قبل كده.',
      ex: 'I ate an apple. The apple was sweet.', exAr: 'أكلت تفاحة. التفاحة كانت حلوة.' },
    { t: 'at / on / in للوقت', b: 'at للساعة، on لليوم، in للشهر أو السنة.',
      ex: 'The meeting is at nine on Monday.', exAr: 'الاجتماع الساعة تسعة يوم الاتنين.' },
    { t: 'السؤال بـ Do / Does', b: 'في المضارع البسيط السؤال بيبدأ بـ Do مع I/you/we/they و Does مع he/she/it، والفعل بيرجع لأصله.',
      ex: 'Does he work here?', exAr: 'هو بيشتغل هنا؟' },
    { t: 'some / any', b: 'some في الجملة العادية والإيجابية، any في النفي والسؤال.',
      ex: 'I need some water. I don\'t have any money.', exAr: 'محتاج شوية مية. معنديش فلوس.' },
    { t: 'المقارنة: big → bigger → the biggest', b: 'للصفات القصيرة ضيف er وبعدها the + est. للصفات الطويلة استخدم more و the most.',
      ex: 'This room is bigger than mine.', exAr: 'الأوضة دي أكبر من أوضتي.' }
  ];
  function renderTips() {
    var box = $('#tipsList');
    if (!box) return;
    box.innerHTML = TIPS_LIST.map(function (x, i) {
      return '<div class="tip-item"><h3>' + (i + 1) + '. ' + esc(x.t) + '</h3>' +
        '<p>' + esc(x.b) + '</p>' +
        '<div class="tip-ex"><div style="flex:1"><b>' + esc(x.ex) + '</b><small>' + esc(x.exAr) + '</small></div>' +
        '<button class="w-speak tip-speak" data-ex="' + i + '" aria-label="نطق"><svg class="ic"><use href="#i-speaker"/></svg></button></div></div>';
    }).join('');
    $$('#tipsList .tip-speak').forEach(function (b) {
      b.onclick = function () { speak(TIPS_LIST[+b.getAttribute('data-ex')].ex); };
    });
  }


  /* ---------------- quick session ---------------- */
  function startQuick() {
    var t = now();
    var due = dueList().slice(0, 15).map(function (c) { return c.id; });
    var ids = due.slice();
    if (ids.length < 15) {
      var news = newList().filter(function (c) { var p = S.cards[c.id]; return !p || !p.reps; })
        .slice(0, 15 - ids.length).map(function (c) { return c.id; });
      ids = ids.concat(news);
    }
    if (!ids.length) { toast('مفيش كلمات للمراجعة — جرّب لعبة أو اقرأ نص'); return; }
    startSession(null, { ids: ids });
    toast('مراجعة سريعة — ' + ids.length + ' كلمة');
  }


  function normAr(s) {
    return String(s == null ? '' : s)
      .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
      .replace(/[أإآٱ]/g, 'ا')
      .replace(/ى/g, 'ي')
      .replace(/ؤ/g, 'و')
      .replace(/ئ/g, 'ي')
      .replace(/ة/g, 'ه')
      .trim()
      .toLowerCase();
  }
  /* ---------------- global search ---------------- */
  var searchCtx = { q: '', deck: 'all', st: 'all' };
  function renderSearch() {
    var sel = $('#searchDeck');
    if (sel && !sel.options.length) {
      sel.innerHTML = '<option value="all">كل الحزم</option>' + allDecks().map(function (d) {
        return '<option value="' + esc(d.id) + '">' + esc(d.title) + ' (' + d.cards.length + ')</option>';
      }).join('');
    }
    if (sel) sel.value = searchCtx.deck;
    $('#searchInput').value = searchCtx.q;
    $$('#searchStatus .chip').forEach(function (c) {
      c.classList.toggle('on', c.getAttribute('data-st') === searchCtx.st);
    });
    runSearch();
  }
  function runSearch() {
    var q = searchCtx.q.trim().toLowerCase();
    var all = allCards();
    var rows = all.filter(function (c) {
      if (searchCtx.deck !== 'all' && c.deck !== searchCtx.deck) return false;
      var st = statusOf(c.id);
      if (searchCtx.st !== 'all' && st !== searchCtx.st) return false;
      if (!q) return true;
      return c.en.toLowerCase().indexOf(q) >= 0 || normAr(c.ar).indexOf(normAr(searchCtx.q)) >= 0;
    });
    // كلمات القاموس اللي مش بطاقات — بتظهر في البحث بوسم «قاموس»
    var dictRows = [];
    if (q.length >= 2) {
      var haveEn = {};
      all.forEach(function (c) { haveEn[String(c.en).toLowerCase()] = 1; });
      var keys = Object.keys(GLOSS).concat(Object.keys(FDICT));
      for (var i = 0; i < keys.length && dictRows.length < 40; i++) {
        var k = keys[i];
        if (!k || k.indexOf(q) < 0) continue;
        if (haveEn[k]) continue;
        var arv = GLOSS[k] || FDICT[k];
        if (!arv) continue;
        haveEn[k] = 1;
        dictRows.push({ en: k, ar: arv });
      }
    }
    var total = rows.length;
    var shown = rows.slice(0, 120);
    var dictN = dictRows.length;
    $('#searchCount').textContent = q || searchCtx.deck !== 'all' || searchCtx.st !== 'all'
      ? ((total + dictN) + ' نتيجة' + (dictN ? ' (' + dictN + ' من القاموس)' : '') + ' من ' + all.length + ' كلمة')
      : (all.length + ' كلمة في التطبيق');
    if (!shown.length && !dictRows.length) {
      $('#searchResults').innerHTML = '<div class="empty">مفيش كلمة بالبحث ده. جرّب كلمة تانية.</div>';
      return;
    }
    var label = { new: 'جديد', learn: 'يتعلّم', review: 'مراجعة', mastered: 'متقن' };
    $('#searchResults').innerHTML = shown.map(function (c) {
      var st = statusOf(c.id);
      return '<div class="crow" data-card="' + esc(c.id) + '">' +
        '<div class="cw"><span class="en">' + esc(c.en) + '</span><span class="ar">' + esc(c.ar) + '</span></div>' +
        '<span class="st ' + st + '">' + label[st] + '</span>' +
        '<button class="row-speak" data-say="' + esc(c.id) + '" aria-label="نطق"><svg class="ic"><use href="#i-speaker"/></svg></button>' +
        '<button class="row-fix" data-fix="' + esc(c.id) + '" aria-label="عدّل المعنى">✎</button></div>';
    }).join('') + dictRows.map(function (d) {
      return '<div class="crow dictrow">' +
        '<div class="cw"><span class="en">' + esc(d.en) + '</span><span class="ar">' + esc(d.ar) + '</span></div>' +
        '<span class="st new">قاموس</span></div>';
    }).join('') + (total > shown.length ? '<p class="fine center" style="margin-top:10px">بيت عرض أول ' + shown.length + ' نتيجة بس — ضيّق البحث</p>' : '');
    $$('#searchResults .row-speak').forEach(function (b) {
      b.onclick = function (e) {
        e.stopPropagation();
        var cc = cardIndex()[b.getAttribute('data-say')];
        if (cc) speak(cc.en);
      };
    });
    $$('#searchResults .crow').forEach(function (row) {
      row.onclick = function () {
        var cc = cardIndex()[row.getAttribute('data-card')];
        if (cc) cardDetail(cc);
      };
    });
  }
  var searchInputEl = $('#searchInput');
  if (searchInputEl) {
    searchInputEl.addEventListener('input', function () {
      searchCtx.q = searchInputEl.value;
      clearTimeout(searchInputEl._t);
      searchInputEl._t = setTimeout(runSearch, 120);
    });
  }
  var searchDeckEl = $('#searchDeck');
  if (searchDeckEl) searchDeckEl.addEventListener('change', function () { searchCtx.deck = searchDeckEl.value; runSearch(); });
  $$('#searchStatus .chip').forEach(function (c) {
    c.addEventListener('click', function () {
      searchCtx.st = c.getAttribute('data-st');
      $$('#searchStatus .chip').forEach(function (x) { x.classList.toggle('on', x === c); });
      runSearch();
    });
  });

  var placeRedoBtn = $('#placeRedo');
  if (placeRedoBtn) placeRedoBtn.addEventListener('click', startPlacement);

  /* ---------------- offline indicator ---------------- */
  function updateOnline() {
    var chip = $('#offlineChip');
    if (!chip) return;
    chip.classList.toggle('hidden', navigator.onLine !== false);
  }
  window.addEventListener('online', function () { updateOnline(); toast('رجع النت'); });
  window.addEventListener('offline', function () { updateOnline(); });
  updateOnline();

  /* ---------------- boot ---------------- */
  function boot() {
    applyTheme();
    cardIndex();
    autoSnapshot();
    show('home');
    handleShareLaunch();
    streakRestore();
    if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
      navigator.serviceWorker.register('sw.js').then(function (reg) {
        // بنسأل عن تحديث لما المستخدم يرجع للتاب ولما الصفحة تبقى ظاهرة — من غير كده المتصفح مش بيسأل غير مع التنقل
        var askUpdate = function () { try { reg.update(); } catch (e) {} };
        askUpdate();
        document.addEventListener('visibilitychange', function () { if (!document.hidden) askUpdate(); });
        window.addEventListener('focus', askUpdate);
        var tick = 0;
        setInterval(function () {
          tick++;
          // كل دقيقة والتاب ظاهر، وكل 5 دقايق وهو مخفي (توفير نت الموبايل)
          if (document.hidden) { if (tick % 5 === 0) askUpdate(); } else { askUpdate(); }
        }, 60000);
      }).catch(function () {});
      // تحديث ذاتي مرة واحدة: أول ما SW جديد ياخد السيطرة نعمل reload — بس لو المستخدم مش في نص حاجة
      var SW_RELOAD_AT = 'hafez_sw_reload_at';
      var SW_RELOAD_N = 'hafez_sw_reloads';
      var swReloadDone = false;
      function swUserBusy() {
        var m = document.querySelector('#modal');
        if (m && !m.classList.contains('hidden')) return true;
        var w = document.querySelector('#wordPop');
        if (w && !w.classList.contains('hidden')) return true;
        if (document.querySelector('.qcard, .quiz, #quizScreen, .study, #studyScreen')) return true;
        var a = document.activeElement;
        if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return true;
        return false;
      }
      function swMaybeReload(tries) {
        if (swReloadDone) return;
        var last = 0, n = 0;
        try { last = Number(sessionStorage.getItem(SW_RELOAD_AT) || 0); n = Number(sessionStorage.getItem(SW_RELOAD_N) || 0); } catch (e) { last = 0; n = 0; }
        if (n >= 5 || (last && Date.now() - last < 15000)) { swReloadDone = true; return; }
        if (swUserBusy()) {
          if ((tries || 0) < 40) setTimeout(function () { swMaybeReload((tries || 0) + 1); }, 15000);
          return;
        }
        swReloadDone = true;
        try { sessionStorage.setItem(SW_RELOAD_AT, String(Date.now())); sessionStorage.setItem(SW_RELOAD_N, String(n + 1)); } catch (e) {}
        location.reload();
      }
      navigator.serviceWorker.addEventListener('controllerchange', function () { swMaybeReload(0); });
    }
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {});
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden && currentView === 'home') renderHome();
    });
    window.addEventListener('pagehide', function () {
      try { localStorage.setItem(STORE, JSON.stringify(S)); } catch (e) {}
    });
  }
  boot();
})();
