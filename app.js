/*
 * Spades Classic — Interactive controller.
 * Dual-pane desktop / 4-tab mobile, Solo + Pass & Play + Zero-trust SRA P2P.
 * MIT License (c) 2026 TaiOne.
 */
'use strict';

(() => {
  const PC = window.PokerCards;
  const C = window.SpadesCore;
  const AI = window.SpadesAI;
  const MP = window.MentalPoker;
  const P2P = window.SpadesP2P;

  const STORAGE_KEY = 'spades:v1:state';
  const LANG_KEY = 'spades:v1:lang';
  const SCHEMA_VER = 1;

  // ---- Safe browser storage wrapper (try/catch for private mode / quota limits) ----
  const storage = {
    get(k) {
      try { return window.localStorage.getItem(k); } catch { return null; }
    },
    set(k, v) {
      try { window.localStorage.setItem(k, v); return true; } catch { return false; }
    },
    remove(k) {
      try { window.localStorage.removeItem(k); return true; } catch { return false; }
    }
  };

  function defaultStats() {
    return {
      solo: { rounds: 0, wins: 0, nsTotal: 0, ewTotal: 0 },
      multi: { rounds: 0, wins: 0, nsTotal: 0, ewTotal: 0 }
    };
  }

  function loadPersisted() {
    const raw = storage.get(STORAGE_KEY);
    if (!raw) return null;
    try {
      const obj = JSON.parse(raw);
      if (!obj || typeof obj !== 'object') return null;
      return obj;
    } catch {
      return null;
    }
  }

  const saved = loadPersisted() || {};

  // ---- App Runtime State ----
  const app = {
    lang: 'en',
    mode: saved.mode === 'local' ? 'local' : 'solo', // 'solo' | 'local' | 'p2p'
    spectating: false,
    activePuzzle: null,
    rules: C.normalizeRules(saved.rules || C.DEFAULT_RULES),
    seatTypes: Array.isArray(saved.seatTypes) && saved.seatTypes.length === 4
      ? saved.seatTypes.slice()
      : ['human', 'ai', 'ai', 'ai'],
    aiLevels: Array.isArray(saved.aiLevels) && saved.aiLevels.length === 4
      ? saved.aiLevels.map(n => Math.max(1, Math.min(6, Number(n) || 4)))
      : [4, 4, 4, 4],
    globalAiLevel: Math.max(1, Math.min(6, Number(saved.globalAiLevel) || 4)),
    assistPolicy: ['off', 'all', 'seat0'].includes(saved.assistPolicy) ? saved.assistPolicy : 'all',
    felt: ['pine', 'linen', 'navy', 'dark'].includes(saved.felt) ? saved.felt : 'pine',
    aiSpeed: ['slow', 'normal', 'fast'].includes(saved.aiSpeed) ? saved.aiSpeed : 'normal',
    shellTheme: typeof saved.shellTheme === 'string' ? saved.shellTheme : 'warm',
    shellCustomColor: typeof saved.shellCustomColor === 'string' ? saved.shellCustomColor : '#e6dfd3',
    sideWidth: Number(saved.sideWidth) || 336,
    fourColor: Boolean(saved.fourColor),
    sortMode: saved.sortMode === 'rank' ? 'rank' : 'suit',
    evalOn: Boolean(saved.evalOn),
    stats: (saved.stats && saved.stats.solo && saved.stats.multi) ? saved.stats : defaultStats(),

    // Live match state
    game: null,
    currentSeed: '',
    confirmNewUntil: 0,
    confirmResetUntil: 0,
    undoStack: [],
    redoStack: [],
    selectedCard: null,
    hintCard: null,
    activeHumanSeat: 0,
    curtainSeat: null,
    aiTimer: null,
    trickPauseTimer: null,
    showingCompleteTrick: false,
    lastCompletedTrick: null,
    replayActive: false,
    pendingUndoReq: null,
    toastTimer: null,

    // P2P / Mental Poker state
    transport: null,
    roomCode: '',
    isHost: false,
    mySeat: 0,
    p2pPeers: new Map(), // peerId -> seat
    spectatorCount: 0,
    cryptoVerified: false,
    cryptoProofOk: null,
    reconnectTimers: new Map(),
    seenRemoteReqIds: new Map(),
    localReqSeq: 0
  };

  function persist() {
    storage.set(STORAGE_KEY, JSON.stringify({
      schemaVersion: SCHEMA_VER,
      mode: app.mode === 'p2p' ? 'solo' : app.mode,
      rules: app.rules,
      seatTypes: app.seatTypes,
      aiLevels: app.aiLevels,
      globalAiLevel: app.globalAiLevel,
      assistPolicy: app.assistPolicy,
      felt: app.felt,
      aiSpeed: app.aiSpeed || 'normal',
      shellTheme: app.shellTheme,
      shellCustomColor: app.shellCustomColor,
      sideWidth: app.sideWidth,
      fourColor: app.fourColor,
      sortMode: app.sortMode,
      evalOn: app.evalOn,
      stats: app.stats
    }));
  }

  // ---- Localization Helpers ----
  function resolveInitialLang() {
    const param = new URLSearchParams(location.search).get('lang');
    if (param && messages[param]) return param;
    const savedLang = storage.get(LANG_KEY);
    if (savedLang && messages[savedLang]) return savedLang;
    const prefs = Array.isArray(navigator.languages) && navigator.languages.length
      ? navigator.languages
      : [navigator.language];
    return detectLanguage(prefs, navigator.language);
  }

  function t(key, vars) {
    const dict = messages[app.lang] || messages.en;
    let str = dict[key] != null ? dict[key] : (messages.en[key] != null ? messages.en[key] : '');
    if (vars) {
      for (const [k, v] of Object.entries(vars)) {
        str = str.replaceAll('{' + k + '}', String(v));
      }
    }
    return str;
  }

  function renderBoldText(el, raw) {
    el.textContent = '';
    const parts = String(raw || '').split(/(\*\*[^*]+\*\*)/g);
    for (const part of parts) {
      if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
        const b = document.createElement('strong');
        b.textContent = part.slice(2, -2);
        el.appendChild(b);
      } else if (part) {
        el.appendChild(document.createTextNode(part));
      }
    }
  }

  function applyLanguage(langCode, savePref) {
    app.lang = messages[langCode] ? langCode : 'en';
    document.documentElement.lang = app.lang;
    document.documentElement.dir = app.lang === 'ar' ? 'rtl' : 'ltr';
    if (savePref === true) storage.set(LANG_KEY, app.lang);
    else if (savePref === 'auto') storage.remove(LANG_KEY);

    document.title = t('appTitle');
    for (const el of document.querySelectorAll('[data-text]')) {
      const key = el.dataset.text;
      if (key.startsWith('help') && key !== 'help') renderBoldText(el, t(key));
      else el.textContent = t(key);
    }
    const swatchKeys = { warm: 'shellWarm', parchment: 'shellParchment', moss: 'shellMoss', stone: 'shellStone', pineDark: 'shellPineDark', walnut: 'shellWalnut' };
    document.querySelectorAll('#helpShellSwatches .shell-swatch').forEach(btn => {
      const lbl = t(swatchKeys[btn.dataset.swatch] || 'shellWarm');
      if (lbl) { btn.setAttribute('aria-label', lbl); btn.title = lbl; }
    });
    const sg = document.getElementById('helpShellSwatches'); if (sg) sg.setAttribute('aria-label', t('shellTheme'));
    const cl = document.getElementById('helpShellColor')?.closest('.shell-swatch-custom'); if (cl) cl.title = t('shellCustom');
    const ci = document.getElementById('helpShellColor'); if (ci) ci.setAttribute('aria-label', t('shellCustom'));

    const levelSel = document.getElementById('levelSelect');
    if (levelSel) {
      levelSel.textContent = '';
      for (let lv = 1; lv <= 6; lv++) {
        const opt = document.createElement('option');
        opt.value = String(lv);
        opt.textContent = t('aiLevel', { n: lv });
        levelSel.appendChild(opt);
      }
      levelSel.value = String(app.globalAiLevel);
    }

    const langSel = document.getElementById('language');
    if (langSel) {
      langSel.textContent = '';
      const autoOpt = document.createElement('option');
      autoOpt.value = 'auto';
      autoOpt.textContent = t('auto');
      langSel.appendChild(autoOpt);
      for (const [code, dict] of Object.entries(messages)) {
        const opt = document.createElement('option');
        opt.value = code;
        opt.textContent = dict.name || code;
        langSel.appendChild(opt);
      }
      langSel.value = storage.get(LANG_KEY) ? app.lang : 'auto';
    }

    const moreApps = document.getElementById('moreApps');
    if (moreApps) moreApps.setAttribute('aria-label', t('moreApps') + ' (opens in new tab)');
    const closeLabel = t('close');
    const resultCloseBtn = document.getElementById('resultCloseBtn');
    if (resultCloseBtn) {
      resultCloseBtn.setAttribute('aria-label', closeLabel);
      resultCloseBtn.setAttribute('title', closeLabel);
    }
    for (const cb of document.querySelectorAll('.dialog-close')) {
      cb.setAttribute('aria-label', closeLabel);
    }
    renderAll();
  }

  function showToast(msg) {
    const el = document.getElementById('appToast');
    if (!el) return;
    el.textContent = msg;
    if (el.showPopover) {
      try { if (!el.matches(':popover-open')) el.showPopover(); } catch { el.hidden = false; }
    } else {
      el.hidden = false;
    }
    clearTimeout(app.toastTimer);
    app.toastTimer = setTimeout(() => {
      if (el.hidePopover) {
        try { if (el.matches(':popover-open')) el.hidePopover(); } catch { el.hidden = true; }
      } else {
        el.hidden = true;
      }
    }, 1800);
  }

  const SHELL_PRESETS = {
    warm: { tone: 'light', bg: '#f4f1e8' },
    parchment: { tone: 'light', bg: '#ded8ca' },
    moss: { tone: 'light', bg: '#d1ddd5' },
    stone: { tone: 'light', bg: '#d7dcd9' },
    pineDark: { tone: 'dark', bg: '#17211d' },
    walnut: { tone: 'dark', bg: '#1e1b18' }
  };
  const SHELL_CUSTOM_VARS = ['--bg', '--surface', '--surface-2', '--line', '--ink', '--muted', '--accent', '--accent-ink', '--danger'];
  function parseHexColor(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
    if (!m) return null;
    const v = parseInt(m[1], 16);
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  }
  function rgbToHex(rgb) {
    return '#' + rgb.map(n => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0')).join('');
  }
  function mixRgb(a, b, r) { return [a[0] + (b[0] - a[0]) * r, a[1] + (b[1] - a[1]) * r, a[2] + (b[2] - a[2]) * r]; }
  function relLum(rgb) {
    const f = c => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]);
  }
  function contrastRatio(a, b) {
    const l1 = relLum(a), l2 = relLum(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }
  function applyShellTheme() {
    const root = document.documentElement;
    const theme = app.shellTheme || 'warm';
    const customHex = parseHexColor(app.shellCustomColor) ? app.shellCustomColor : '#e6dfd3';
    for (const v of SHELL_CUSTOM_VARS) root.style.removeProperty(v);
    let metaBg = '#f4f1e8';
    if (theme === 'custom') {
      const bg = parseHexColor(customHex);
      const isDark = relLum(bg) < 0.25;
      const white = [255, 255, 255], black = [0, 0, 0];
      const surface = isDark ? mixRgb(bg, white, 0.065) : mixRgb(bg, white, relLum(bg) > 0.78 ? 0.55 : 0.28);
      const surface2 = isDark ? mixRgb(bg, white, 0.13) : mixRgb(bg, black, 0.075);
      const line = isDark ? mixRgb(bg, white, 0.26) : mixRgb(bg, black, 0.18);
      let ink = isDark ? [237, 244, 240] : [22, 24, 21];
      if (contrastRatio(ink, bg) < 7 || contrastRatio(ink, surface) < 7) {
        ink = contrastRatio(white, bg) >= contrastRatio(black, bg) ? white : black;
      }
      const tone = relLum(ink) > 0.5 ? 'dark' : 'light';
      let muted = mixRgb(ink, surface, 0.28);
      if (contrastRatio(muted, surface) < 4.8) muted = mixRgb(ink, surface, 0.16);
      root.dataset.shell = 'custom';
      root.dataset.themeTone = tone;
      root.style.setProperty('--bg', rgbToHex(bg));
      root.style.setProperty('--surface', rgbToHex(surface));
      root.style.setProperty('--surface-2', rgbToHex(surface2));
      root.style.setProperty('--line', rgbToHex(line));
      root.style.setProperty('--ink', rgbToHex(ink));
      root.style.setProperty('--muted', rgbToHex(muted));
      root.style.setProperty('--accent', tone === 'dark' ? '#83d4ad' : '#254a3c');
      root.style.setProperty('--accent-ink', tone === 'dark' ? '#102019' : '#f7f9f8');
      root.style.setProperty('--danger', tone === 'dark' ? '#ff8a80' : '#a8261c');
      metaBg = rgbToHex(bg);
    } else {
      const preset = SHELL_PRESETS[theme] || SHELL_PRESETS.warm;
      root.dataset.shell = SHELL_PRESETS[theme] ? theme : 'warm';
      root.dataset.themeTone = preset.tone;
      metaBg = preset.bg;
    }
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', metaBg);
    const activeKey = theme === 'custom' ? 'custom' : (SHELL_PRESETS[theme] ? theme : 'warm');
    document.querySelectorAll('#helpShellSwatches .shell-swatch').forEach(btn => {
      const on = btn.dataset.swatch === activeKey;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-checked', String(on));
    });
    const cw = document.getElementById('helpShellColor')?.closest('.shell-swatch-custom'); if (cw) cw.classList.toggle('active', activeKey === 'custom');
    const ci = document.getElementById('helpShellColor'); if (ci) ci.value = customHex;
  }
  function trackerSuitColor(suit) {
    if (app.fourColor) return ['var(--suit-club)', 'var(--suit-diamond)', 'var(--suit-red)', 'var(--suit-black)'][suit];
    return suit === 1 || suit === 2 ? 'var(--suit-red)' : 'var(--suit-black)';
  }
  function clampSideWidth(w) {
    const maxW = Math.min(640, Math.max(300, Math.floor((window.innerWidth || 1280) * 0.5)));
    return Math.max(300, Math.min(maxW, Math.round(Number(w) || 336)));
  }
  function applySideWidth(w) {
    const clamped = clampSideWidth(w);
    app.sideWidth = clamped;
    document.documentElement.style.setProperty('--side-w', clamped + 'px');
    const res = document.getElementById('sideResizer');
    if (res) {
      res.setAttribute('aria-valuemax', String(Math.min(640, Math.max(300, Math.floor((window.innerWidth || 1280) * 0.5)))));
      res.setAttribute('aria-valuenow', String(clamped));
    }
  }
  function setFelt(theme) {
    app.felt = ['pine', 'linen', 'navy', 'dark'].includes(theme) ? theme : 'pine';
    document.documentElement.dataset.felt = app.felt;
    const el = document.getElementById('helpFeltSelect');
    if (el) el.value = app.felt;
    const sp = document.getElementById('helpAiSpeedSelect');
    if (sp) sp.value = app.aiSpeed || 'normal';
  }

  function setFourColor(on) {
    app.fourColor = Boolean(on);
    const el = document.getElementById('helpFourColor');
    if (el) el.checked = app.fourColor;
  }

  function normalizeSeed(raw) {
    return String(raw || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 12);
  }

  function genDealSeed() {
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
      const buf = new Uint32Array(1);
      crypto.getRandomValues(buf);
      return (buf[0] >>> 0).toString(36).padStart(6, '0').slice(0, 7);
    }
    return Math.floor(Math.random() * 0xffffffff).toString(36).padStart(6, '0').slice(0, 7);
  }

  function seedToUint32(seed) {
    let h = 2166136261 >>> 0;
    const str = String(seed || '1');
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h || 1;
  }

  function relayToOthers(excludePeerId, payload) {
    if (!app.transport || !app.isHost) return;
    for (const [peerId, entry] of app.transport.conns.entries()) {
      if (peerId === excludePeerId || !entry.open) continue;
      if (entry.role === 'spectator') {
        const safe = P2P.filterForSpectator(payload);
        if (safe) entry.send(safe);
      } else {
        entry.send(payload);
      }
    }
  }

  function seatName(s) { return t('seat' + s); }

  function myDisplaySeat() {
    if (app.spectating) return -1;
    if (app.activePuzzle || app.mode === 'solo') return 0;
    if (app.mode === 'p2p') return app.mySeat;
    return app.curtainSeat === null ? app.activeHumanSeat : -1;
  }

  function seatLabel(s) {
    const base = seatName(s);
    return s === myDisplaySeat() ? t('seatSelf', { seat: base }) : base;
  }

  function teamLabel(team) {
    const base = team === 0 ? t('teamNSBase') : t('teamEWBase');
    const me = myDisplaySeat();
    if (me >= 0 && C.teamOf(me) === team) return t('teamSelfFmt', { team: base, seat: seatLabel(me) });
    if (me >= 0) return t('teamOppFmt', { team: base, opp: t('teamOppTag') });
    return base;
  }

  function isHumanSeat(s) {
    if (app.activePuzzle) return s === 0;
    if (app.mode === 'solo') return s === 0;
    if (app.mode === 'p2p') {
      if (app.spectating) return false;
      return s === app.mySeat || Array.from(app.p2pPeers.values()).includes(s);
    }
    return app.seatTypes[s] === 'human';
  }

  function isLocalHumanSeat(s) {
    if (app.spectating) return false;
    if (app.activePuzzle) return s === 0;
    if (app.mode === 'solo') return s === 0;
    if (app.mode === 'p2p') return s === app.mySeat;
    return app.seatTypes[s] === 'human';
  }

  function currentViewerSeat() {
    if (app.spectating) return -1;
    if (app.activePuzzle) return 0;
    if (app.mode === 'solo') return 0;
    if (app.mode === 'p2p') return app.mySeat;
    if (app.curtainSeat !== null) return -1; // strictly hide hand while curtain closed!
    return app.activeHumanSeat;
  }

  function canUseEvalForSeat(seat) {
    if (app.spectating) return false;
    if (app.mode === 'solo' || app.activePuzzle) return true;
    if (app.assistPolicy === 'all') return true;
    if (app.assistPolicy === 'seat0') return seat === 0;
    return false;
  }

  function clearTimers() {
    clearTimeout(app.aiTimer);
    clearTimeout(app.trickPauseTimer);
    app.aiTimer = null;
    app.trickPauseTimer = null;
  }

  function nextReqId() {
    app.localReqSeq = (app.localReqSeq || 0) + 1;
    return `${app.roomCode || 'L'}:${app.mySeat}:${app.localReqSeq}:${Date.now().toString(36)}`;
  }

  function acceptRemoteMeta(msg) {
    if (!app.game) return false;
    if (Number.isInteger(msg.roundNo) && msg.roundNo !== app.game.roundNo) return false;
    if (typeof msg.reqId === 'string' && msg.reqId.length > 0) {
      if (app.seenRemoteReqIds.has(msg.reqId)) return false;
    }
    if (Number.isInteger(msg.controllerEpoch) && msg.controllerEpoch < (app.game.controllerEpoch || 0)) return false;
    if (Number.isInteger(msg.seq) && msg.seq <= (app.game.seq || 0)) return false;
    if (typeof msg.reqId === 'string' && msg.reqId.length > 0) {
      app.seenRemoteReqIds.set(msg.reqId, Date.now());
      if (app.seenRemoteReqIds.size > 512) {
        const firstKey = app.seenRemoteReqIds.keys().next().value;
        app.seenRemoteReqIds.delete(firstKey);
      }
    }
    return true;
  }

  function bumpControllerEpoch(broadcastSync) {
    if (!app.game) return;
    app.game.controllerEpoch = (app.game.controllerEpoch || 0) + 1;
    clearTimeout(app.aiTimer);
    app.aiTimer = null;
    if (broadcastSync && app.mode === 'p2p' && app.isHost && app.transport) {
      app.transport.broadcast({ type: 'epoch_sync', roundNo: app.game.roundNo, controllerEpoch: app.game.controllerEpoch });
    }
  }

  function pushUndoSnapshot() {
    if (!app.game) return;
    app.undoStack.push(C.cloneState(app.game));
    if (app.undoStack.length > 160) app.undoStack.shift();
    app.redoStack = [];
  }

  function startNewRound(opts) {
    clearTimers();
    const o = opts || {};
    app.showingCompleteTrick = false;
    app.lastCompletedTrick = null;
    app.selectedCard = null;
    app.hintCard = null;
    app.replayActive = false;
    app.seenRemoteReqIds.clear();
    if (!o.keepPuzzle) app.activePuzzle = null;
    if (!o.keepCrypto) {
      app.cryptoVerified = false;
      app.cryptoProofOk = null;
    }

    const prev = app.game;
    const isNextInMatch = Boolean(o.continueMatch && prev && prev.phase === 'round_end');
    const dealer = o.dealer != null ? o.dealer : (isNextInMatch ? C.nextSeat(prev.dealer) : 3);
    const roundNo = o.roundNo != null ? o.roundNo : (isNextInMatch ? (prev.roundNo + 1) : 1);
    const matchScores = Array.isArray(o.matchScores) ? o.matchScores.slice() : (isNextInMatch ? prev.matchScores.slice() : [0, 0]);
    const matchBags = Array.isArray(o.matchBags) ? o.matchBags.slice() : (isNextInMatch ? prev.matchBags.slice() : [0, 0]);

    let rng;
    if (!o.hands && !o.remotePublicView) {
      app.currentSeed = normalizeSeed(o.seed) || genDealSeed();
      rng = C.mulberry32(seedToUint32(app.currentSeed));
    } else {
      app.currentSeed = '';
    }

    app.game = C.createRound({
      rules: app.rules,
      dealer,
      roundNo,
      matchScores,
      matchBags,
      hands: o.hands,
      rng
    });

    if (o.remotePublicView) {
      // Guest / Spectator public view: never hold locally shuffled fake cards for hidden seats.
      app.game.hands = [0, 1, 2, 3].map(() => Array(13).fill(-1));
      app.game.initialHands = [[], [], [], []];
      const sync = o.syncState;
      if (sync) {
        if (app.game.phase === 'blind_decision' && Array.isArray(sync.blindDecisions)) {
          for (let i = 1; i <= 4; i++) {
            const s = (app.game.dealer + i) & 3;
            const bd = sync.blindDecisions[s];
            if (bd && app.game.phase === 'blind_decision' && app.game.turn === s) {
              C.submitBlindNil(app.game, s, bd.blindNil);
            }
          }
        }
        if (Array.isArray(sync.bidHistory)) {
          for (const bh of sync.bidHistory) {
            if (bh.blindNil) continue;
            if (app.game.phase === 'bidding' && app.game.turn === bh.seat) {
              C.submitBid(app.game, bh.seat, bh.bid);
            }
          }
        }
        if (Array.isArray(sync.completedTricks)) {
          for (const tr of sync.completedTricks) {
            for (const pl of tr.plays) {
              if (app.game.phase === 'playing' && app.game.turn === pl.seat) {
                C.playRemoteCard(app.game, pl.seat, pl.card, -1);
              }
            }
          }
        }
        if (Array.isArray(sync.currentTrick)) {
          for (const pl of sync.currentTrick) {
            if (app.game.phase === 'playing' && app.game.turn === pl.seat) {
              C.playRemoteCard(app.game, pl.seat, pl.card, -1);
            }
          }
        }
      }
    }

    app.undoStack = [];
    app.redoStack = [];

    if (app.mode === 'local' && !app.activePuzzle) {
      const turn = app.game.turn;
      if (isLocalHumanSeat(turn)) {
        app.activeHumanSeat = turn;
        app.curtainSeat = turn;
      } else {
        const firstH = [0, 1, 2, 3].find(s => isLocalHumanSeat(s));
        app.activeHumanSeat = firstH != null ? firstH : 0;
        app.curtainSeat = null;
      }
    } else {
      app.activeHumanSeat = app.mode === 'p2p' ? app.mySeat : 0;
      app.curtainSeat = null;
    }

    const resOverlay = document.getElementById('roundResult');
    if (resOverlay) resOverlay.hidden = true;
    renderAll();
    scheduleTurnAdvance();
  }

  function recordMatchStatsIfNeeded() {
    if (app.activePuzzle || app.spectating || !app.game) return;
    if (app.game.phase !== 'round_end' && app.game.phase !== 'match_end') return;
    const bucket = app.mode === 'solo' ? app.stats.solo : app.stats.multi;
    bucket.rounds += 1;
    if (app.game.lastRoundScore) {
      bucket.nsTotal += app.game.lastRoundScore[0].totalDelta;
      bucket.ewTotal += app.game.lastRoundScore[1].totalDelta;
    }
    if (app.game.phase === 'match_end' && app.game.matchWinner === 0) {
      bucket.wins += 1;
    }
    persist();
  }

  function applyActionBlindNil(seat, chooseBlindNil, fromRemote, fromPeer, meta) {
    if (!app.game || app.game.phase !== 'blind_decision' || app.game.turn !== seat) return false;
    if (!fromRemote) pushUndoSnapshot();
    C.submitBlindNil(app.game, seat, chooseBlindNil);
    if (app.mode === 'p2p' && app.transport) {
      const payload = {
        type: 'game_blind', seat, blindNil: Boolean(chooseBlindNil),
        roundNo: app.game.roundNo,
        seq: app.game.seq,
        controllerEpoch: app.game.controllerEpoch || 0,
        reqId: (meta && meta.reqId) || nextReqId()
      };
      if (!fromRemote) app.transport.broadcast(payload);
      else if (app.isHost) relayToOthers(fromPeer, payload);
    }
    afterStateStep(false);
    return true;
  }

  function applyActionBid(seat, bid, fromRemote, fromPeer, meta) {
    if (!app.game || app.game.phase !== 'bidding' || app.game.turn !== seat) return false;
    if (!fromRemote) pushUndoSnapshot();
    C.submitBid(app.game, seat, bid);
    if (app.activePuzzle && app.activePuzzle.goal.type === 'bid') {
      if (bid === app.activePuzzle.goal.bid) showToast(t('puzzleSolved'));
      else showToast(t('puzzleTryAgain'));
    }
    if (app.mode === 'p2p' && app.transport) {
      const payload = {
        type: 'game_bid', seat, bid,
        roundNo: app.game.roundNo,
        seq: app.game.seq,
        controllerEpoch: app.game.controllerEpoch || 0,
        reqId: (meta && meta.reqId) || nextReqId()
      };
      if (!fromRemote) app.transport.broadcast(payload);
      else if (app.isHost) relayToOthers(fromPeer, payload);
    }
    afterStateStep(false);
    return true;
  }

  function applyActionPlay(seat, cardId, fromRemote, fromPeer, meta) {
    if (!app.game || app.game.phase !== 'playing' || app.game.turn !== seat) return false;
    const isRemoteHiddenSeat = Boolean(fromRemote && app.mode === 'p2p' && !app.isHost && seat !== app.mySeat);

    if (!isRemoteHiddenSeat) {
      const legal = C.getLegalCards(app.game, seat);
      if (!legal.includes(cardId)) return false;
    }

    if (!fromRemote) pushUndoSnapshot();
    const prevTrickCount = app.game.completedTricks.length;
    if (isRemoteHiddenSeat) {
      try {
        C.playRemoteCard(app.game, seat, cardId, app.mySeat);
      } catch {
        return false;
      }
    } else {
      C.playCard(app.game, seat, cardId);
    }
    app.selectedCard = null;
    app.hintCard = null;

    if (app.activePuzzle && app.activePuzzle.goal.type === 'play' && seat === 0) {
      const code = PC.cardCode(cardId);
      if (app.activePuzzle.goal.cards.includes(code)) showToast(t('puzzleSolved'));
      else showToast(t('puzzleTryAgain'));
    }

    if (app.mode === 'p2p' && app.transport) {
      const payload = {
        type: 'game_play', seat, card: cardId,
        roundNo: app.game.roundNo,
        seq: app.game.seq,
        controllerEpoch: app.game.controllerEpoch || 0,
        reqId: (meta && meta.reqId) || nextReqId()
      };
      if (!fromRemote) app.transport.broadcast(payload);
      else if (app.isHost) relayToOthers(fromPeer, payload);
    }

    const trickJustEnded = app.game.completedTricks.length > prevTrickCount;
    if (trickJustEnded) {
      app.lastCompletedTrick = app.game.completedTricks[app.game.completedTricks.length - 1];
      app.showingCompleteTrick = true;
      if (app.game.phase === 'round_end' || app.game.phase === 'match_end') {
        recordMatchStatsIfNeeded();
        if (app.mode === 'p2p' && app.isHost && app.transport) {
          app.transport.broadcast({
            type: 'showdown_reveal',
            initialHands: app.game.initialHands
          });
        }
      }
      renderAll();
      clearTimeout(app.trickPauseTimer);
      const trickGame = app.game;
      const finishPause = () => {
        app.trickPauseTimer = null;
        app.trickPauseRun = null;
        setAiWaitingFlag(false);
        if (app.game !== trickGame) return;
        app.showingCompleteTrick = false;
        afterStateStep(true);
      };
      app.trickPauseRun = finishPause;
      setAiWaitingFlag(true);
      const pause = app.trickPauseTimer = setTimeout(() => {
        if (app.trickPauseTimer !== pause) return;
        finishPause();
      }, currentSpeedTiming().pause);
      return true;
    }

    afterStateStep(false);
    return true;
  }

  function afterStateStep() {
    if (!app.game) return;
    if (app.mode === 'local' && !app.activePuzzle &&
        (app.game.phase === 'blind_decision' || app.game.phase === 'bidding' || app.game.phase === 'playing')) {
      const turn = app.game.turn;
      if (isLocalHumanSeat(turn) && turn !== app.activeHumanSeat) {
        app.activeHumanSeat = turn;
        app.curtainSeat = turn;
      }
    }
    renderAll();
    scheduleTurnAdvance();
  }

  const AI_SPEED_MS = {
    slow:   { play: 1400, pause: 1300 },
    normal: { play: 900,  pause: 1000 },
    fast:   { play: 450,  pause: 900  }
  };
  function currentSpeedTiming() {
    return AI_SPEED_MS[app.aiSpeed] || AI_SPEED_MS.normal;
  }
  function setAiWaitingFlag(waiting) {
    const felt = document.querySelector('.table-felt');
    if (!felt) return;
    if (waiting) felt.dataset.aiWaiting = '1';
    else delete felt.dataset.aiWaiting;
  }
  function flushPendingPacing() {
    if (app.trickPauseTimer && app.trickPauseRun) {
      const fn = app.trickPauseRun;
      clearTimeout(app.trickPauseTimer);
      app.trickPauseTimer = null;
      app.trickPauseRun = null;
      setAiWaitingFlag(false);
      fn();
      return true;
    }
    if (app.aiTimer && app.aiPendingRun) {
      const fn = app.aiPendingRun;
      clearTimeout(app.aiTimer);
      app.aiTimer = null;
      app.aiPendingRun = null;
      setAiWaitingFlag(false);
      fn();
      return true;
    }
    return false;
  }

  function scheduleTurnAdvance() {
    clearTimeout(app.aiTimer);
    app.aiTimer = null;
    app.aiPendingRun = null;
    setAiWaitingFlag(false);
    if (!app.game || app.showingCompleteTrick || app.curtainSeat !== null) return;
    if (app.game.phase === 'round_end' || app.game.phase === 'match_end') return;

    const seat = app.game.turn;
    if (seat < 0 || seat > 3) return;
    if (app.mode === 'p2p' && !app.isHost) return; // only host drives AI seats in P2P
    if (isHumanSeat(seat)) return;

    const lv = app.mode === 'solo' ? app.globalAiLevel : app.aiLevels[seat];
    const phaseSnap = app.game.phase;
    const roundSnap = app.game.roundNo;
    const trickSnap = app.game.trickNo;
    const seqSnap = app.game.seq || 0;
    const epochSnap = app.game.controllerEpoch || 0;
    const vs = C.createVisibleState(app.game, seat);
    const delay = currentSpeedTiming().play;

    const scheduledGame = app.game;
    const runMove = () => {
      app.aiTimer = null;
      app.aiPendingRun = null;
      setAiWaitingFlag(false);
      if (app.game !== scheduledGame || app.spectating || (app.mode === 'p2p' && !app.isHost)) return;
      if (!app.game || app.showingCompleteTrick || app.curtainSeat !== null) return;
      if (app.game.turn !== seat || app.game.phase !== phaseSnap || app.game.roundNo !== roundSnap ||
          app.game.trickNo !== trickSnap || (app.game.seq || 0) !== seqSnap ||
          (app.game.controllerEpoch || 0) !== epochSnap || isHumanSeat(seat)) return;
      if (app.game.phase === 'blind_decision') {
        const pick = AI.decideBlindNil(vs, lv);
        applyActionBlindNil(seat, pick, false);
      } else if (app.game.phase === 'bidding') {
        const bid = AI.chooseBid(vs, lv);
        applyActionBid(seat, bid, false);
      } else if (app.game.phase === 'playing') {
        const card = AI.chooseCard(vs, lv);
        if (card >= 0) applyActionPlay(seat, card, false);
      }
    };
    app.aiPendingRun = runMove;
    setAiWaitingFlag(true);
    const timer = app.aiTimer = setTimeout(() => {
      if (app.aiTimer !== timer) return;
      runMove();
    }, delay);
  }

  // ---- Undo / Forward (Strict Consent Rule!) ----
  function isPureVsAI() {
    if (app.activePuzzle || app.mode === 'solo') return true;
    const humans = [0, 1, 2, 3].filter(s => isHumanSeat(s));
    return humans.length <= 1;
  }

  function performUndo() {
    if (!app.undoStack.length) return;
    clearTimers();
    app.showingCompleteTrick = false;
    const prevSeq = app.game ? (app.game.seq || 0) : 0;
    const prevEpoch = app.game ? (app.game.controllerEpoch || 0) : 0;
    app.redoStack.push(C.cloneState(app.game));
    // In solo mode, pop back until it's the human's turn so undo feels effortless!
    let prev = app.undoStack.pop();
    if (app.mode === 'solo' && !app.activePuzzle) {
      while (app.undoStack.length && prev.turn !== 0 &&
             (prev.phase === 'blind_decision' || prev.phase === 'bidding' || prev.phase === 'playing')) {
        app.redoStack.push(prev);
        prev = app.undoStack.pop();
      }
    }
    prev.seq = prevSeq + 1;
    prev.controllerEpoch = prevEpoch + 1;
    app.game = prev;
    app.selectedCard = null;
    app.hintCard = null;
    if (app.mode === 'local' && isLocalHumanSeat(app.game.turn)) {
      app.activeHumanSeat = app.game.turn;
      app.curtainSeat = app.game.turn;
    }
    renderAll();
    showToast(t('undoAccepted'));
    scheduleTurnAdvance();
  }

  function requestUndo() {
    if (!app.undoStack.length || app.spectating) return;
    if (isPureVsAI()) {
      performUndo();
      return;
    }
    if (app.mode === 'p2p' && app.transport) {
      app.transport.broadcast({ type: 'undo_request', fromSeat: app.mySeat });
      showToast(t('waitingFor', { name: t('modeP2P') }));
      return;
    }
    // Pass & Play: prompt next human consent modal
    const requester = app.activeHumanSeat;
    const other = [0, 1, 2, 3].find(s => s !== requester && isLocalHumanSeat(s));
    openUndoConsent(other != null ? seatName(requester) : seatName(0), () => performUndo());
  }

  function openUndoConsent(name, onAccept) {
    const dlg = document.getElementById('undoReqDialog');
    const desc = document.getElementById('undoReqDesc');
    if (!dlg || !desc) return;
    desc.textContent = t('undoRequestDesc', { name });
    app.pendingUndoReq = onAccept;
    dlg.showModal();
  }

  function performRedo() {
    if (!app.redoStack.length || app.spectating) return;
    clearTimers();
    app.showingCompleteTrick = false;
    const prevSeq = app.game ? (app.game.seq || 0) : 0;
    const prevEpoch = app.game ? (app.game.controllerEpoch || 0) : 0;
    app.undoStack.push(C.cloneState(app.game));
    const next = app.redoStack.pop();
    next.seq = prevSeq + 1;
    next.controllerEpoch = prevEpoch + 1;
    app.game = next;
    app.selectedCard = null;
    app.hintCard = null;
    if (app.mode === 'local' && isLocalHumanSeat(app.game.turn)) {
      app.activeHumanSeat = app.game.turn;
      app.curtainSeat = app.game.turn;
    }
    renderAll();
    scheduleTurnAdvance();
  }

  // ---- Encrypted P2P + Host-run 257-bit SRA Deal ----
  function buildPublicSyncState() {
    if (!app.game) return null;
    return {
      blindDecisions: app.game.blindDecisions,
      bidHistory: app.game.bidHistory,
      completedTricks: app.game.completedTricks,
      currentTrick: app.game.currentTrick
    };
  }

  function startP2PRound(roomCode, opts) {
    const o = opts || {};
    const playerIds = ['S0', 'S1', 'S2', 'S3'];
    const deckMap = C.deckForRules(app.rules);
    const protocol = MP.runFullProtocol(playerIds, { deckSize: 52, handSize: 13 });
    const rawHands = protocol.dealHands();
    const mappedHands = playerIds.map(pid => rawHands[pid].map(slotVal => deckMap[slotVal]));
    const proof = protocol.buildProofBundle();
    const verified = MP.verifyProofBundle(proof);

    // Note: write crypto verification AFTER startNewRound() so it isn't cleared!
    startNewRound({ hands: mappedHands, keepCrypto: true, continueMatch: Boolean(o.continueMatch) });
    app.cryptoProofOk = verified.ok;
    app.cryptoVerified = verified.ok;
    if (app.transport && app.isHost) {
      app.transport.broadcast({
        type: 'round_init',
        newRound: true,
        rules: app.rules,
        dealer: app.game.dealer,
        roundNo: app.game.roundNo,
        seq: app.game.seq || 0,
        controllerEpoch: app.game.controllerEpoch || 0,
        matchScores: app.game.matchScores,
        matchBags: app.game.matchBags,
        cryptoVerified: app.cryptoVerified
      });
      // Send ONLY each guest's own private hand (strictly sanitized for spectators!)
      for (const [peerId, seat] of app.p2pPeers.entries()) {
        app.transport.sendTo(peerId, {
          type: 'private_hand',
          seat,
          cards: app.game.initialHands[seat]
        });
      }
    }
    renderAll();
    updateRoomInfoUI();
  }

  function handleP2PMessage(msg, fromPeer) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'epoch_sync') {
      if (!app.isHost && app.game && Number.isInteger(msg.roundNo) && msg.roundNo === app.game.roundNo &&
          Number.isInteger(msg.controllerEpoch) && msg.controllerEpoch > (app.game.controllerEpoch || 0)) {
        app.game.controllerEpoch = msg.controllerEpoch;
      }
    } else if (msg.type === 'game_blind') {
      if (!acceptRemoteMeta(msg)) return;
      applyActionBlindNil(msg.seat, msg.blindNil, true, fromPeer, msg);
    } else if (msg.type === 'game_bid') {
      if (!acceptRemoteMeta(msg)) return;
      applyActionBid(msg.seat, msg.bid, true, fromPeer, msg);
    } else if (msg.type === 'game_play') {
      if (!acceptRemoteMeta(msg)) return;
      applyActionPlay(msg.seat, msg.card, true, fromPeer, msg);
    } else if (msg.type === 'seat_assign') {
      app.mySeat = msg.seat;
      app.spectating = msg.role === 'spectator';
      app.rules = C.normalizeRules(msg.rules || app.rules);
      app.cryptoVerified = Boolean(msg.cryptoVerified);
      app.cryptoProofOk = app.cryptoVerified;
      startNewRound({
        keepCrypto: true,
        remotePublicView: true,
        dealer: msg.dealer,
        roundNo: msg.roundNo,
        matchScores: msg.matchScores,
        matchBags: msg.matchBags,
        syncState: msg.syncState
      });
      if (app.game) {
        if (Number.isInteger(msg.seq) && msg.seq > (app.game.seq || 0)) app.game.seq = msg.seq;
        if (Number.isInteger(msg.controllerEpoch)) app.game.controllerEpoch = msg.controllerEpoch;
      }
      showToast(t('roomJoined', { code: app.roomCode }));
    } else if (msg.type === 'private_hand' && !app.spectating) {
      if (app.game && msg.seat === app.mySeat && Array.isArray(msg.cards)) {
        const playedSet = new Set();
        for (const tr of app.game.completedTricks) for (const p of tr.plays) playedSet.add(p.card);
        for (const p of app.game.currentTrick) playedSet.add(p.card);
        const initSorted = C.sortCards(msg.cards, app.sortMode, app.rules);
        app.game.initialHands[msg.seat] = initSorted.slice();
        app.game.hands[msg.seat] = initSorted.filter(c => !playedSet.has(c));
        renderAll();
      }
    } else if (msg.type === 'round_init') {
      app.rules = C.normalizeRules(msg.rules || app.rules);
      app.cryptoVerified = Boolean(msg.cryptoVerified);
      app.cryptoProofOk = app.cryptoVerified;
      if (!app.isHost) {
        if (msg.newRound || !app.game) {
          startNewRound({
            keepCrypto: true,
            remotePublicView: true,
            dealer: msg.dealer,
            roundNo: msg.roundNo,
            matchScores: msg.matchScores,
            matchBags: msg.matchBags
          });
          if (app.game) {
            if (Number.isInteger(msg.seq) && msg.seq > (app.game.seq || 0)) app.game.seq = msg.seq;
            if (Number.isInteger(msg.controllerEpoch)) app.game.controllerEpoch = msg.controllerEpoch;
          }
        } else {
          app.game.rules = app.rules;
          app.game.dealer = msg.dealer;
          app.game.matchScores = msg.matchScores || [0, 0];
          app.game.matchBags = msg.matchBags || [0, 0];
        }
      }
      renderAll();
    } else if (msg.type === 'showdown_reveal') {
      if (!app.isHost && app.game && Array.isArray(msg.initialHands) && msg.initialHands.length === 4) {
        app.game.initialHands = msg.initialHands.map(h => Array.isArray(h) ? h.slice() : []);
        renderResultOverlay();
      }
    } else if (msg.type === 'undo_request') {
      openUndoConsent(seatName(msg.fromSeat), () => {
        if (app.transport) app.transport.broadcast({ type: 'undo_accept' });
        performUndo();
      });
    } else if (msg.type === 'undo_accept') {
      performUndo();
    } else if (msg.type === 'undo_decline') {
      showToast(t('undoDeclined'));
    } else if (msg.type === 'handover_to_ai') {
      if (app.isHost && app.p2pPeers.has(fromPeer)) {
        const oldTm = app.reconnectTimers.get(fromPeer);
        if (oldTm) { clearTimeout(oldTm); app.reconnectTimers.delete(fromPeer); }
        app.p2pPeers.delete(fromPeer);
        bumpControllerEpoch(true);
        showToast(t('peerLeftAi'));
        renderAll();
        scheduleTurnAdvance();
      }
    }
  }

  function startP2PTransport(opts) {
    closeP2P(true);
    const o = opts || {};
    app.mode = 'p2p';
    app.isHost = Boolean(o.isHost);
    app.spectating = o.role === 'spectator';
    app.roomCode = P2P.normalizeRoomCode(o.roomCode) || P2P.genRoomCode();
    app.mySeat = app.isHost ? 0 : (app.spectating ? -1 : 2);
    app.p2pPeers.clear();
    app.seenRemoteReqIds.clear();
    app.spectatorCount = 0;

    app.transport = new P2P.PeerTransport({
      mode: o.transport || 'webrtc',
      roomCode: app.roomCode,
      isHost: app.isHost,
      role: o.role || 'player',
      onStatus: (status, info) => {
        if (status === 'ready') {
          if (app.isHost) {
            showToast(t('roomCreated', { code: app.roomCode }));
            startP2PRound(app.roomCode);
          }
          updateRoomInfoUI();
        } else if (status === 'rejected') {
          showToast(String(info || 'Rejected'));
        }
      },
      onPeerJoin: (peerId, role) => {
        if (!app.isHost) return;
        const oldTm = app.reconnectTimers.get(peerId);
        if (oldTm) { clearTimeout(oldTm); app.reconnectTimers.delete(peerId); }
        const makeAssignPayload = extra => Object.assign({
          rules: app.rules,
          cryptoVerified: app.cryptoVerified,
          dealer: app.game ? app.game.dealer : 3,
          roundNo: app.game ? app.game.roundNo : 1,
          seq: app.game ? (app.game.seq || 0) : 0,
          controllerEpoch: app.game ? (app.game.controllerEpoch || 0) : 0,
          matchScores: app.game ? app.game.matchScores : [0, 0],
          matchBags: app.game ? app.game.matchBags : [0, 0],
          syncState: buildPublicSyncState()
        }, extra);
        if (role === 'spectator') {
          app.spectatorCount += 1;
          app.transport.sendTo(peerId, makeAssignPayload({ type: 'seat_assign', role: 'spectator', seat: -1 }));
        } else {
          const used = new Set([0, ...app.p2pPeers.values()]);
          const assign = [2, 1, 3].find(s => !used.has(s));
          if (assign == null) {
            app.transport.sendTo(peerId, { type: '_rejected', reason: 'room_full' });
            return;
          }
          app.p2pPeers.set(peerId, assign);
          bumpControllerEpoch(true);
          app.transport.sendTo(peerId, makeAssignPayload({ type: 'seat_assign', role: 'player', seat: assign }));
          if (app.game) {
            app.transport.sendTo(peerId, {
              type: 'private_hand', seat: assign, cards: app.game.initialHands[assign]
            });
          }
        }
        updateRoomInfoUI();
        renderAll();
      },
      onPeerLeave: (peerId, reason) => {
        const oldTm = app.reconnectTimers.get(peerId);
        if (oldTm) { clearTimeout(oldTm); app.reconnectTimers.delete(peerId); }
        if (reason === 'voluntary') {
          app.p2pPeers.delete(peerId);
          bumpControllerEpoch(true);
          showToast(t('peerLeftAi'));
          renderAll();
          scheduleTurnAdvance();
        } else {
          showToast(t('peerDisconnected'));
          const tm = setTimeout(() => {
            app.reconnectTimers.delete(peerId);
            app.p2pPeers.delete(peerId);
            bumpControllerEpoch(true);
            renderAll();
            scheduleTurnAdvance();
          }, P2P.RECONNECT_WINDOW_MS);
          app.reconnectTimers.set(peerId, tm);
        }
        updateRoomInfoUI();
      },
      onMessage: handleP2PMessage
    });
    app.transport.start();
    updateRoomInfoUI();
    renderAll();
  }

  function closeP2P(silent) {
    clearTimers();
    app.showingCompleteTrick = false;
    for (const tm of app.reconnectTimers.values()) clearTimeout(tm);
    app.reconnectTimers.clear();
    if (app.transport) {
      app.transport.close();
      app.transport = null;
    }
    app.p2pPeers.clear();
    app.seenRemoteReqIds.clear();
    app.spectatorCount = 0;
    app.roomCode = '';
    if (!silent) {
      app.mode = 'solo';
      app.spectating = false;
      app.mySeat = 0;
      startNewRound();
    }
  }

  function updateRoomInfoUI() {
    const info = document.getElementById('p2pRoomInfo');
    const leaveRow = document.getElementById('p2pLeaveRow');
    if (!info || !leaveRow) return;
    if (app.mode === 'p2p' && app.roomCode) {
      info.hidden = false;
      leaveRow.hidden = false;
      info.textContent = t('roomWaiting', {
        code: app.roomCode,
        p: 1 + app.p2pPeers.size,
        s: app.spectatorCount
      });
    } else {
      info.hidden = true;
      leaveRow.hidden = true;
    }
  }

  // ---- Rendering ----
  function ruleSummaryLabel() {
    const parts = [];
    if (app.rules.deckMode === 'jjdd') parts.push(t('jjddBadge'));
    else parts.push(t('presetClassic').split(' ')[0]);
    parts.push(String(app.rules.targetScore));
    if (app.rules.blindNil) parts.push('B.Nil');
    if (!app.rules.bagPenalty) parts.push('NoBags');
    return parts.join(' · ');
  }

  function seatBidText(s) {
    const st = app.game;
    const b = st.bids[s];
    const w = st.tricksWon[s] || 0;
    if (b === null) return w + '/-';
    if (b === 0) return w + '/' + (st.isBlindNil[s] ? 'BN' : 'N');
    return w + '/' + b;
  }

  function renderHeaderAndBadges() {
    const badge = document.getElementById('modeBadge');
    if (badge) {
      if (app.spectating) badge.textContent = t('modeSpectate');
      else if (app.activePuzzle) badge.textContent = t('modePuzzle');
      else if (app.mode === 'p2p') badge.textContent = t('modeP2P');
      else if (app.mode === 'local') badge.textContent = t('modeLocal');
      else badge.textContent = t('modeSolo');
    }

    const rTag = document.getElementById('ruleTag');
    if (rTag) rTag.textContent = ruleSummaryLabel();

    const spTag = document.getElementById('spadesStatusTag');
    if (spTag && app.game) {
      if (app.rules.allowLeadSpades) {
        spTag.textContent = t('spadesFree');
        spTag.classList.add('broken');
      } else if (app.game.spadesBroken) {
        spTag.textContent = t('spadesBroken');
        spTag.classList.add('broken');
      } else {
        spTag.textContent = t('spadesIntact');
        spTag.classList.remove('broken');
      }
    }

    const cBadge = document.getElementById('cryptoBadge');
    if (cBadge) {
      cBadge.hidden = app.mode !== 'p2p';
      cBadge.textContent = app.cryptoVerified ? t('cryptoVerified') : t('cryptoPending');
    }
    const hBadge = document.getElementById('hostAiBadge');
    if (hBadge) {
      const hasAiInP2P = app.mode === 'p2p' && app.p2pPeers.size < 3;
      hBadge.hidden = !hasAiInP2P;
      hBadge.textContent = t('hostAiNote');
    }

    const pBanner = document.getElementById('puzzleBanner');
    if (pBanner) {
      pBanner.hidden = !app.activePuzzle;
      if (app.activePuzzle) {
        document.getElementById('puzzleTitle').textContent = t(app.activePuzzle.titleKey) + ' — ' + t(app.activePuzzle.descKey);
      }
    }
  }

  function renderSeatsAndTrick() {
    const st = app.game;
    if (!st) return;
    const viewer = currentViewerSeat();

    for (let s = 0; s < 4; s++) {
      const seatEl = document.getElementById('seat' + s);
      if (seatEl) seatEl.classList.toggle('active-turn', st.turn === s && !app.showingCompleteTrick);
      const nameEl = document.getElementById('seat' + s + 'Name');
      if (nameEl) nameEl.textContent = seatLabel(s);
      const roleEl = document.getElementById('seat' + s + 'Role');
      if (roleEl) roleEl.textContent = isHumanSeat(s) ? t('roleHuman') : (t('roleAI') + ' ' + (app.mode === 'solo' ? app.globalAiLevel : app.aiLevels[s]));
      const bidEl = document.getElementById('seat' + s + 'Bid');
      if (bidEl) bidEl.textContent = seatBidText(s);
      const cntEl = document.getElementById('seat' + s + 'Count');
      if (cntEl) cntEl.textContent = String(st.hands[s].length);

      const badges = document.getElementById('seat' + s + 'Badges');
      if (badges) {
        badges.textContent = '';
        if (st.dealer === s) {
          const sp = document.createElement('span');
          sp.className = 's-badge dealer';
          sp.textContent = 'D';
          badges.appendChild(sp);
        }
        if (st.bids[s] === 0) {
          const sp = document.createElement('span');
          sp.className = 's-badge ' + (st.tricksWon[s] > 0 ? 'nil-fail' : (st.isBlindNil[s] ? 'bnil' : 'nil'));
          sp.textContent = st.isBlindNil[s] ? t('blindNilLabel') : t('nilLabel');
          badges.appendChild(sp);
        }
        const voidSuits = st.voidSuits[s] || [];
        const suitSym = ['♣', '♦', '♥', '♠'];
        for (let su = 0; su < 4; su++) {
          if (voidSuits[su]) {
            const sp = document.createElement('span');
            sp.className = 's-badge void';
            sp.textContent = '∅' + suitSym[su];
            badges.appendChild(sp);
          }
        }
      }

      if (s !== 0) {
        const backs = document.getElementById('seat' + s + 'Backs');
        if (backs) {
          backs.innerHTML = '';
          const n = Math.min(13, st.hands[s].length);
          let html = '';
          for (let i = 0; i < n; i++) html += PC.renderMiniBack();
          backs.innerHTML = html;
        }
      }
    }

    // Center Trick Compass
    const shownTrick = app.showingCompleteTrick && app.lastCompletedTrick
      ? app.lastCompletedTrick.plays
      : st.currentTrick;
    const winnerObj = shownTrick.length ? C.getTrickWinner(shownTrick, st.rules) : null;

    for (let s = 0; s < 4; s++) {
      const slot = document.getElementById('trickSlot' + s);
      if (!slot) continue;
      const play = shownTrick.find(p => p.seat === s);
      slot.classList.toggle('empty', !play);
      slot.classList.toggle('winner', Boolean(play && winnerObj && winnerObj.seat === s));
      if (play) {
        slot.innerHTML = '<span class="pcard-wrap">' + PC.renderCardSVG(play.card, { fourColor: app.fourColor }) + '</span>';
      } else {
        slot.innerHTML = '';
      }
    }

    const banner = document.getElementById('turnBanner');
    if (banner) {
      if (st.phase === 'round_end') banner.textContent = t('roundComplete');
      else if (st.phase === 'match_end') banner.textContent = t('teamWins', { team: teamLabel(st.matchWinner) });
      else if (app.showingCompleteTrick && app.lastCompletedTrick) banner.textContent = seatLabel(app.lastCompletedTrick.winner) + ' ✓';
      else if (isLocalHumanSeat(st.turn)) {
        banner.textContent = st.phase === 'playing' ? t('yourTurnPlay') : (st.phase === 'bidding' ? t('yourTurnBid') : t('blindNilPrompt'));
      } else {
        banner.textContent = t('waitingFor', { name: seatLabel(st.turn) });
      }
    }

    const cMeta = document.getElementById('centerMeta');
    if (cMeta) {
      const nsB = st.bids[0] !== null && st.bids[2] !== null
        ? (st.tricksWon[0] + st.tricksWon[2]) + '/' + ((st.bids[0] > 0 ? st.bids[0] : 0) + (st.bids[2] > 0 ? st.bids[2] : 0))
        : '-';
      const ewB = st.bids[1] !== null && st.bids[3] !== null
        ? (st.tricksWon[1] + st.tricksWon[3]) + '/' + ((st.bids[1] > 0 ? st.bids[1] : 0) + (st.bids[3] > 0 ? st.bids[3] : 0))
        : '-';
      cMeta.textContent = `T${st.trickNo}/13 · NS ${nsB} · EW ${ewB}`;
    }

    // Blind Nil & Bidding panels
    const myTurnLocal = isLocalHumanSeat(st.turn) && !app.showingCompleteTrick && app.curtainSeat === null;
    const blindPanel = document.getElementById('blindPanel');
    const bidPanel = document.getElementById('bidPanel');
    if (blindPanel) blindPanel.hidden = !(st.phase === 'blind_decision' && myTurnLocal);
    if (bidPanel) {
      const showBid = st.phase === 'bidding' && myTurnLocal;
      bidPanel.hidden = !showBid;
      if (showBid) {
        const vs = C.createVisibleState(st, st.turn);
        const recBid = (app.evalOn && canUseEvalForSeat(st.turn)) ? AI.chooseBid(vs, 6) : -1;
        const sub = document.getElementById('bidSubInfo');
        if (sub) {
          sub.textContent = (app.evalOn && canUseEvalForSeat(st.turn))
            ? t('evalRecBid', { b: recBid === 0 ? t('nilLabel') : recBid }) + ' · ' + t('evalExpTricks', { v: AI.estimateExpectedTricks(vs.hand, vs.rules).toFixed(1) })
            : '';
        }
        const grid = document.getElementById('bidButtons');
        if (grid) {
          grid.textContent = '';
          for (let b = 0; b <= 13; b++) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'bid-btn' + (b === 0 ? ' nil-btn' : '') + (b === recBid ? ' rec' : '');
            btn.textContent = b === 0 ? t('nilLabel') : String(b);
            btn.addEventListener('click', () => applyActionBid(st.turn, b, false));
            grid.appendChild(btn);
          }
        }
      }
    }

    // Player Hand (viewer seat)
    const handEl = document.getElementById('playerHand');
    const phaseHint = document.getElementById('phaseHint');
    if (handEl) {
      handEl.textContent = '';
      const showSeat = viewer;
      if (showSeat >= 0) {
        const isBlindHidden = st.phase === 'blind_decision' && !st.blindNilDecided[showSeat];
        const sorted = C.sortCards(st.hands[showSeat], app.sortMode, st.rules);
        const legalSet = (st.phase === 'playing' && st.turn === showSeat && !app.showingCompleteTrick)
          ? new Set(C.getLegalCards(st, showSeat))
          : new Set();

        for (const cid of sorted) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.dataset.card = String(cid);
          const isSel = app.selectedCard === cid;
          const isHint = app.hintCard === cid;
          const isPlayTurn = st.phase === 'playing' && st.turn === showSeat && !app.showingCompleteTrick;
          const isIllegal = isPlayTurn && !legalSet.has(cid);
          btn.className = 'card-btn' + (isSel ? ' selected' : '') + (isHint ? ' hinted' : '') + (isIllegal ? ' illegal' : '');
          btn.disabled = isBlindHidden || (isPlayTurn && isIllegal) || app.spectating;
          btn.setAttribute('aria-label', isBlindHidden ? 'Hidden card' : PC.cardLabel(cid));

          let html = PC.renderCardSVG(cid, {
            faceDown: isBlindHidden,
            fourColor: app.fourColor,
            selected: isSel,
            hinted: isHint
          });
          if (!isBlindHidden) {
            if (cid === 53) html += '<span class="sp-pip joker">JR</span>';
            else if (cid === 52) html += '<span class="sp-pip joker">JB</span>';
            else if (st.rules.deckMode === 'jjdd' && cid === 14) html += '<span class="sp-pip trump">♦2★</span>';
            else if (st.rules.deckMode === 'jjdd' && cid === 40) html += '<span class="sp-pip trump">♠2★</span>';
          }
          btn.innerHTML = html;
          btn.addEventListener('click', () => {
            if (st.phase !== 'playing' || st.turn !== showSeat || app.showingCompleteTrick) return;
            if (!legalSet.has(cid)) return;
            if (app.selectedCard === cid) applyActionPlay(showSeat, cid, false);
            else { app.selectedCard = cid; renderAll(); }
          });
          handEl.appendChild(btn);
        }

        if (phaseHint) {
          if (app.selectedCard != null) phaseHint.textContent = PC.cardLabel(app.selectedCard);
          else if (st.phase === 'playing' && st.turn === showSeat && st.currentTrick.length > 0) {
            const leadSuit = C.effSuit(st.currentTrick[0].card, st.rules);
            const hasLead = sorted.some(c => C.effSuit(c, st.rules) === leadSuit);
            phaseHint.textContent = hasLead ? t('mustFollowSuit') : '';
          } else if (st.phase === 'playing' && st.turn === showSeat && !st.spadesBroken && !st.rules.allowLeadSpades) {
            phaseHint.textContent = t('cannotLeadSpades');
          } else {
            phaseHint.textContent = '';
          }
        }
      }
    }

    const actionBtn = document.getElementById('actionBtn');
    if (actionBtn) {
      const canPlay = st.phase === 'playing' && isLocalHumanSeat(st.turn) && !app.showingCompleteTrick && app.selectedCard != null;
      actionBtn.disabled = !canPlay;
    }
    const sortBtn = document.getElementById('sortBtn');
    if (sortBtn) sortBtn.textContent = app.sortMode === 'suit' ? t('sortRank') : t('sortSuit');

    const undoBtn = document.getElementById('undoBtn');
    const redoBtn = document.getElementById('redoBtn');
    if (undoBtn) undoBtn.disabled = !app.undoStack.length || app.spectating;
    if (redoBtn) redoBtn.disabled = !app.redoStack.length || app.spectating;
  }

  function renderScoreboard() {
    const st = app.game;
    const grid = document.getElementById('scoreboardGrid');
    const targetTag = document.getElementById('targetScoreTag');
    const scopeNote = document.getElementById('scoreScopeNote');
    if (!st || !grid) return;

    if (targetTag) targetTag.textContent = t('targetLabel', { n: st.rules.targetScore });
    grid.textContent = '';

    for (let team = 0; team < 2; team++) {
      const seats = team === 0 ? [0, 2] : [1, 3];
      const contract = seats.reduce((sum, s) => sum + (st.bids[s] > 0 ? st.bids[s] : 0), 0);
      const won = seats.reduce((sum, s) => sum + (st.bids[s] > 0 ? st.tricksWon[s] : 0), 0);
      const bags = st.matchBags[team] || 0;
      const card = document.createElement('div');
      card.className = 'team-card ' + (team === 0 ? 'ns' : 'ew');
      card.innerHTML = `<div class="tc-head"><span>${teamLabel(team)}</span><span>${won}/${contract || '-'}</span></div>` +
        `<div class="tc-score ${st.matchScores[team] >= 0 ? 'pos' : 'neg'}" dir="ltr">${st.matchScores[team]}</div>` +
        `<div class="tc-meta"><span>${t('bagsLabel')}: <span class="${bags >= 8 && st.rules.bagPenalty ? 'bag-warn' : ''}">${bags}${st.rules.bagPenalty ? '/10' : ''}</span></span></div>`;
      grid.appendChild(card);
    }

    if (scopeNote) {
      const bucket = app.mode === 'solo' ? app.stats.solo : app.stats.multi;
      scopeNote.textContent = (app.mode === 'solo' ? t('scoreSolo') : t('scoreMulti')) +
        ` · ${t('roundsPlayed', { n: bucket.rounds })} · ${t('winsShort', { n: bucket.wins })}`;
    }
  }

  function renderTracker() {
    const st = app.game;
    const matrix = document.getElementById('deckMatrix');
    const summary = document.getElementById('trackerSummary');
    const voidEl = document.getElementById('voidMatrix');
    const bpEl = document.getElementById('bidProgressList');
    if (!st || !matrix) return;

    const viewer = currentViewerSeat();
    const mySet = new Set(viewer >= 0 && !(st.phase === 'blind_decision' && !st.blindNilDecided[viewer]) ? st.hands[viewer] : []);
    const playedSet = new Set();
    for (const tr of st.completedTricks) for (const p of tr.plays) playedSet.add(p.card);
    for (const p of st.currentTrick) playedSet.add(p.card);

    const outCount = Math.max(0, 52 - playedSet.size - mySet.size);
    if (summary) {
      summary.textContent = viewer >= 0
        ? t('trackerStats', { p: playedSet.size, m: mySet.size, u: outCount })
        : t('trackerStatsPublic', { p: playedSet.size, u: 52 - playedSet.size });
    }
    const mineWrap = document.getElementById('trackerLegendMineWrap');
    if (mineWrap) mineWrap.hidden = viewer < 0;

    // 4×13 Matrix with SPADES (TRUMP) PINNED AT THE TOP ROW!
    matrix.textContent = '';
    const corner = document.createElement('div');
    corner.className = 'dm-head';
    matrix.appendChild(corner);
    const colFaces = ['A', 'K', 'Q', 'J', '10', '9', '8', '7', '6', '5', '4', '3', '2'];
    const faceMap = [0, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1];
    for (const fl of colFaces) {
      const h = document.createElement('div');
      h.className = 'dm-head';
      h.textContent = fl;
      matrix.appendChild(h);
    }

    const rowOrder = [3, 2, 1, 0]; // ♠ pinned TOP, then ♥, ♦, ♣
    const suitSyms = ['♣', '♦', '♥', '♠'];
    const isJJDD = st.rules.deckMode === 'jjdd';

    for (const suit of rowOrder) {
      const sh = document.createElement('div');
      sh.className = 'dm-suit' + (suit === 3 ? ' trump-row' : '');
      sh.textContent = suitSyms[suit];
      sh.style.color = trackerSuitColor(suit);
      matrix.appendChild(sh);

      for (const face of faceMap) {
        let cid = PC.makeCard(suit, face);
        let label = PC.FACE_LABELS[face];
        let extra = '';
        if (isJJDD) {
          if (cid === 1) { cid = 52; label = 'JB'; extra = ' joker-cell'; } // C2 replaced by Little Joker
          else if (cid === 27) { cid = 53; label = 'JR'; extra = ' joker-cell'; } // H2 replaced by Big Joker
          else if (cid === 14 || cid === 40) extra = ' trump-cell';
        }
        const cell = document.createElement('div');
        const isTrumpCard = C.isTrump(cid, st.rules);
        cell.className = 'dm-cell' +
          (playedSet.has(cid) ? ' played' : (mySet.has(cid) ? ' mine' : ' unseen')) +
          (isTrumpCard ? ' trump-cell' : '') + extra;
        cell.textContent = label;
        matrix.appendChild(cell);
      }
    }

    // Detected Void badges
    if (voidEl) {
      voidEl.textContent = '';
      for (let s = 0; s < 4; s++) {
        const vc = document.createElement('div');
        vc.className = 'void-cell';
        const nm = document.createElement('div');
        nm.className = 'void-name';
        nm.textContent = seatLabel(s);
        const ss = document.createElement('div');
        ss.className = 'void-suits';
        let hasAny = false;
        for (let su = 0; su < 4; su++) {
          if (st.voidSuits[s][su]) {
            hasAny = true;
            const tg = document.createElement('span');
            tg.className = 'void-tag';
            tg.textContent = suitSyms[su];
            tg.style.color = trackerSuitColor(su);
            ss.appendChild(tg);
          }
        }
        if (!hasAny) {
          const nn = document.createElement('span');
          nn.className = 'void-none';
          nn.textContent = t('voidNone');
          ss.appendChild(nn);
        }
        vc.append(nm, ss);
        voidEl.appendChild(vc);
      }
    }

    // Bids vs Tricks progress bars + Team bags
    if (bpEl) {
      bpEl.textContent = '';
      for (let s = 0; s < 4; s++) {
        const b = st.bids[s];
        const w = st.tricksWon[s] || 0;
        const row = document.createElement('div');
        row.className = 'bp-row';
        const team = C.teamOf(s);
        let pct = 0;
        let cls = team === 1 ? 'ew' : '';
        let rightTxt = `${w}/-`;
        if (b === 0) {
          rightTxt = `${w}/${st.isBlindNil[s] ? t('blindNilLabel') : t('nilLabel')}`;
          pct = w === 0 ? 100 : 100;
          cls = w === 0 ? 'nil-ok' : 'nil-bad';
        } else if (b !== null) {
          rightTxt = `${w}/${b}`;
          pct = Math.min(100, Math.round((w / Math.max(1, b)) * 100));
          if (w > b) cls = 'over';
        }
        row.innerHTML = `<div class="bp-top"><span>${seatLabel(s)}</span><span dir="ltr">${rightTxt}</span></div>` +
          `<div class="bp-bar"><div class="bp-fill ${cls}" style="width:${pct}%"></div></div>`;
        bpEl.appendChild(row);
      }
    }
  }

  function renderRecordLog() {
    const st = app.game;
    const log = document.getElementById('moveLog');
    if (!st || !log) return;
    log.textContent = '';

    for (const bh of st.bidHistory) {
      const li = document.createElement('li');
      const sp = document.createElement('span');
      sp.className = 'log-seat';
      sp.textContent = seatLabel(bh.seat);
      li.append(sp, document.createTextNode(bh.blindNil ? t('blindNilLabel') : (bh.bid === 0 ? t('nilLabel') : `${t('bidLabel')} ${bh.bid}`)));
      log.appendChild(li);
    }
    for (const tr of st.completedTricks) {
      const li = document.createElement('li');
      li.className = 'log-trick';
      const line = tr.plays.map(p => `${seatLabel(p.seat)}:${PC.cardLabel(p.card)}`).join(' · ');
      li.textContent = `T${tr.no} [${line}] → ${seatLabel(tr.winner)}`;
      log.appendChild(li);
    }
    if (st.currentTrick.length) {
      const li = document.createElement('li');
      li.textContent = `T${st.trickNo} ` + st.currentTrick.map(p => `${seatLabel(p.seat)}:${PC.cardLabel(p.card)}`).join(' · ');
      log.appendChild(li);
    }
    log.scrollTop = log.scrollHeight;
  }

  function renderEvalPanel() {
    const st = app.game;
    const btn = document.getElementById('evalToggleBtn');
    const pill = document.getElementById('evalStatusTag');
    const body = document.getElementById('evalBody');
    const mobBar = document.getElementById('mobileEvalBar');
    if (!st || !body) return;

    const viewer = currentViewerSeat();
    const allowed = canUseEvalForSeat(viewer >= 0 ? viewer : 0);
    if (btn) btn.setAttribute('aria-pressed', app.evalOn && allowed ? 'true' : 'false');
    if (pill) {
      const active = app.evalOn && allowed;
      pill.textContent = !allowed ? t('evalLocked') : (app.evalOn ? t('evalOn') : t('evalOff'));
      pill.classList.toggle('on', active);
      pill.setAttribute('aria-pressed', active ? 'true' : 'false');
      pill.disabled = !allowed;
    }
    if (mobBar) mobBar.hidden = true;

    if (!allowed || !app.evalOn || viewer < 0) {
      body.innerHTML = `<p class="eval-empty">${t('evalPrompt')}</p>`;
      return;
    }

    const vs = C.createVisibleState(st, viewer);
    const oppLv = app.mode === 'solo' ? app.globalAiLevel : 4;
    const ev = AI.evaluatePosition(vs, { opponentLevel: oppLv });

    body.textContent = '';
    if (ev.winPct != null) {
      const sum = document.createElement('div');
      sum.className = 'eval-summary';
      sum.innerHTML = `<span>${t('evalWinPct', { n: oppLv })}</span><span class="eval-rate" dir="ltr">${ev.winPct}%</span>`;
      body.appendChild(sum);
    }

    if (ev.phase === 'blind_decision') {
      const p = document.createElement('div');
      p.className = ev.recommendedBlindNil ? 'eval-warn' : 'eval-good';
      p.textContent = ev.recommendedBlindNil
        ? t('evalBlindGo', { d: Math.abs(ev.scoreDiff) })
        : t('evalBlindLook');
      body.appendChild(p);
      return;
    }

    if (ev.phase === 'bidding') {
      const p = document.createElement('div');
      p.className = 'eval-good';
      p.textContent = `${t('evalRecBid', { b: ev.recommendedBid === 0 ? t('nilLabel') : ev.recommendedBid })} · ${t('evalExpTricks', { v: ev.expectedTricks })} · ${t('evalNilRisk', { v: ev.nilSuccessPct })}`;
      body.appendChild(p);
      const ul = document.createElement('ul');
      ul.className = 'eval-move-list';
      for (const c of ev.candidates || []) {
        const li = document.createElement('li');
        li.className = 'eval-move-item';
        li.innerHTML = `<span class="eval-cards-txt">${c.bid === 0 ? t('nilLabel') : (t('bidLabel') + ' ' + c.bid)}</span><span class="eval-meta" dir="ltr">${t('evalEv', { v: c.ev })}</span>`;
        if (st.phase === 'bidding' && st.turn === viewer) {
          li.addEventListener('click', () => applyActionBid(viewer, c.bid, false));
        }
        ul.appendChild(li);
      }
      body.appendChild(ul);
      return;
    }

    if (ev.phase === 'playing' && ev.moves && ev.moves.length) {
      if (ev.partnerNilRisk) {
        const w = document.createElement('div');
        w.className = 'eval-warn';
        w.textContent = t('evalPartnerNilAlert');
        body.appendChild(w);
      }
      if (ev.bagAlert) {
        const w = document.createElement('div');
        w.className = 'eval-warn';
        w.textContent = t('evalBagAlert', { b: st.matchBags[C.teamOf(viewer)] });
        body.appendChild(w);
      }
      const ul = document.createElement('ul');
      ul.className = 'eval-move-list';
      for (const m of ev.moves) {
        const li = document.createElement('li');
        li.className = 'eval-move-item';
        li.innerHTML = `<span class="eval-cards-txt">${PC.cardLabel(m.card)} · ${t(m.tag)}</span>` +
          `<span class="eval-meta" dir="ltr">${t('evalEv', { v: m.ev })} · ${t('evalTrickPct', { v: m.winTrickPct })}</span>`;
        li.addEventListener('click', () => {
          app.hintCard = m.card;
          renderSeatsAndTrick();
        });
        ul.appendChild(li);
      }
      body.appendChild(ul);
      if (mobBar && st.turn === viewer) {
        mobBar.hidden = false;
        mobBar.textContent = `◎ ${PC.cardLabel(ev.recommendedCard)} (${t(ev.moves[0].tag)})`;
      }
    }
  }

  function renderResultOverlay() {
    const st = app.game;
    const ov = document.getElementById('roundResult');
    if (!st || !ov) return;
    if ((st.phase !== 'round_end' && st.phase !== 'match_end') || app.replayActive) {
      ov.hidden = true;
      return;
    }
    ov.hidden = false;
    document.getElementById('resultHeadline').textContent = st.phase === 'match_end' ? t('matchComplete') : t('roundComplete');
    document.getElementById('resultSub').textContent = st.phase === 'match_end'
      ? t('teamWins', { team: teamLabel(st.matchWinner) })
      : `NS ${st.matchScores[0]} : ${st.matchScores[1]} EW`;

    const rc = document.getElementById('resultCrypto');
    if (rc) {
      rc.hidden = app.mode !== 'p2p';
      rc.textContent = app.cryptoVerified ? t('cryptoVerified') : t('cryptoPending');
    }

    const rs = document.getElementById('resultScores');
    rs.textContent = '';
    for (let i = 0; i < 2; i++) {
      const det = st.lastRoundScore ? st.lastRoundScore[i] : null;
      const box = document.createElement('div');
      box.className = 'rs-row';
      if (det) {
        const sign = det.totalDelta >= 0 ? '+' : '';
        const nilTxt = det.nilDetails.map(n => `${seatLabel(n.seat)} ${n.blind ? 'BN' : 'N'}: ${n.delta >= 0 ? '+' : ''}${n.delta}`).join(' · ');
        const bagTxt = det.bagOuts > 0 ? ` · ${t('bagOutText')}×${det.bagOuts}` : '';
        box.innerHTML = `<strong>${teamLabel(i)} ${sign}${det.totalDelta}</strong>` +
          `<span>${det.madeContract ? t('madeContract') : t('setContract')} ${det.teamTricks}/${det.contract} · ${t('bagsLabel')} +${det.bagsAdded}${bagTxt}</span>` +
          (nilTxt ? `<span>${nilTxt}</span>` : '');
      }
      rs.appendChild(box);
    }

    const sd = document.getElementById('showdownDetails');
    sd.textContent = '';
    for (let s = 0; s < 4; s++) {
      const row = document.createElement('div');
      row.className = 'sd-row';
      const handArr = Array.isArray(st.initialHands[s]) ? st.initialHands[s] : [];
      const handTxt = handArr.length ? handArr.map(c => PC.cardLabel(c)).join(' ') : '-';
      row.textContent = `${seatLabel(s)} (${seatBidText(s)}): ${handTxt}`;
      sd.appendChild(row);
    }

    const nextBtn = document.getElementById('resultNextBtn');
    if (nextBtn) nextBtn.textContent = st.phase === 'match_end' ? t('newMatch') : t('nextRound');
  }

  function renderCurtain() {
    const cur = document.getElementById('passCurtain');
    if (!cur) return;
    if (app.curtainSeat === null || app.mode !== 'local' || app.activePuzzle) {
      cur.hidden = true;
      return;
    }
    cur.hidden = false;
    document.getElementById('curtainTitle').textContent = t('passCurtainTitle');
    document.getElementById('curtainDesc').textContent = t('passCurtainDesc', { name: seatName(app.curtainSeat) });
  }

  function renderAll() {
    renderHeaderAndBadges();
    renderSeatsAndTrick();
    renderScoreboard();
    renderTracker();
    renderRecordLog();
    renderEvalPanel();
    renderResultOverlay();
    renderCurtain();
  }

  // ---- Mode / Rules Dialog Helpers ----
  function renderSeatConfigUI() {
    const box = document.getElementById('seatConfigBox');
    if (!box) return;
    box.textContent = '';
    for (let s = 0; s < 4; s++) {
      const row = document.createElement('div');
      row.className = 'seat-cfg-row';
      const lbl = document.createElement('strong');
      lbl.textContent = seatName(s) + (C.teamOf(s) === 0 ? ' (NS)' : ' (EW)');
      const typeSel = document.createElement('select');
      typeSel.className = 'ctrl-select';
      typeSel.dataset.seatType = String(s);
      typeSel.innerHTML = `<option value="human">${t('roleHuman')}</option><option value="ai">${t('roleAI')}</option>`;
      typeSel.value = app.seatTypes[s];
      const lvSel = document.createElement('select');
      lvSel.className = 'ctrl-select';
      lvSel.dataset.seatLv = String(s);
      for (let lv = 1; lv <= 6; lv++) {
        const o = document.createElement('option');
        o.value = String(lv);
        o.textContent = 'Lv.' + lv;
        lvSel.appendChild(o);
      }
      lvSel.value = String(app.aiLevels[s]);
      row.append(lbl, typeSel, lvSel);
      box.appendChild(row);
    }
  }

  function syncModeDialogFields() {
    for (const btn of document.querySelectorAll('#modeSegRow .seg-btn')) {
      btn.classList.toggle('active', btn.dataset.mode === app.mode);
    }
    const p2pBox = document.getElementById('p2pLobbyBox');
    if (p2pBox) p2pBox.hidden = app.mode !== 'p2p';
    for (const btn of document.querySelectorAll('#presetSegRow .seg-btn')) {
      btn.classList.toggle('active', btn.dataset.preset === app.rules.preset);
    }
    document.getElementById('rTargetScore').value = String(app.rules.targetScore);
    document.getElementById('rDeckMode').value = app.rules.deckMode;
    document.getElementById('rBagPenalty').checked = app.rules.bagPenalty;
    document.getElementById('rBlindNil').checked = app.rules.blindNil;
    document.getElementById('rAllowLeadSpades').checked = app.rules.allowLeadSpades;
    document.getElementById('rNilTricksAsBags').checked = app.rules.nilTricksAsBags;
    document.getElementById('assistPolicySelect').value = app.assistPolicy;
    renderSeatConfigUI();
    updateRoomInfoUI();
  }

  function openShareDialog(opts) {
    const o = opts || {};
    const dlg = document.getElementById('shareDialog');
    const urlInput = document.getElementById('shareUrlInput');
    const qrBox = document.getElementById('shareQrBox');
    const desc = document.getElementById('shareDesc');
    if (!dlg || !urlInput || !qrBox) return;

    const base = location.origin === 'null'
      ? 'https://peterkuo.github.io/spades/'
      : (location.origin + location.pathname);
    const params = new URLSearchParams();
    params.set('lang', app.lang);
    params.set('rules', C.encodeRules(app.rules));
    if (app.mode === 'p2p' && app.roomCode) {
      params.set('room', app.roomCode);
      desc.textContent = t('shareDescRoom', { code: app.roomCode });
    } else if (o.puzzleId || app.activePuzzle) {
      params.set('puzzle', o.puzzleId || app.activePuzzle.id);
      desc.textContent = t('shareDescPuzzle');
    } else {
      if (app.currentSeed) params.set('seed', app.currentSeed);
      desc.textContent = t('shareDescMatch');
    }
    const targetUrl = base + '?' + params.toString();
    urlInput.value = targetUrl;

    try {
      const qr = window.QrEncode(targetUrl, 'L');
      qrBox.innerHTML = qr.toSvg({ pixelSize: 184, margin: 2, fg: '#2c2a26', bg: '#ffffff' });
    } catch {
      qrBox.textContent = targetUrl;
    }

    const natBtn = document.getElementById('shareNativeBtn');
    if (natBtn) natBtn.hidden = !(navigator.share);
    dlg.showModal();
  }

  function openPuzzleDialog() {
    const list = document.getElementById('puzzleList');
    if (!list) return;
    list.textContent = '';
    for (const pz of C.PUZZLES) {
      const card = document.createElement('div');
      card.className = 'puzzle-item';
      const h = document.createElement('h3');
      h.textContent = t(pz.titleKey);
      const p = document.createElement('p');
      p.textContent = t(pz.descKey);
      const act = document.createElement('div');
      act.className = 'puzzle-item-actions';
      const playB = document.createElement('button');
      playB.type = 'button';
      playB.className = 'mini-btn';
      playB.textContent = t('loadPuzzleBtn');
      playB.addEventListener('click', () => {
        document.getElementById('puzzleDialog').close();
        loadPuzzle(pz.id);
      });
      const shareB = document.createElement('button');
      shareB.type = 'button';
      shareB.className = 'mini-btn';
      shareB.textContent = t('share');
      shareB.addEventListener('click', () => openShareDialog({ puzzleId: pz.id }));
      act.append(playB, shareB);
      card.append(h, p, act);
      list.appendChild(card);
    }
    document.getElementById('puzzleDialog').showModal();
  }

  function loadPuzzle(puzzleId) {
    const pz = C.PUZZLES.find(x => x.id === puzzleId);
    if (!pz) return false;
    clearTimers();
    app.activePuzzle = pz;
    app.showingCompleteTrick = false;
    app.lastCompletedTrick = null;
    app.selectedCard = null;
    app.hintCard = null;
    app.curtainSeat = null;
    app.activeHumanSeat = 0;
    app.replayActive = false;
    app.game = pz.build();
    app.rules = C.normalizeRules(app.game.rules);
    app.undoStack = [];
    app.redoStack = [];
    document.getElementById('roundResult').hidden = true;
    renderAll();
    return true;
  }

  function copyText(txt) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(txt).then(() => {
        showToast(t('copied'));
        return true;
      }).catch(() => fallbackCopy(txt));
    }
    return Promise.resolve(fallbackCopy(txt));
  }

  function fallbackCopy(txt) {
    const ta = document.createElement('textarea');
    ta.value = txt;
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
    if (ok) showToast(t('copied'));
    return ok;
  }

  function bindEvents() {
    // Header controls
    document.getElementById('language').addEventListener('change', ev => {
      const val = ev.target.value;
      if (val === 'auto') {
        storage.remove(LANG_KEY);
        const prefs = Array.isArray(navigator.languages) && navigator.languages.length ? navigator.languages : [navigator.language];
        applyLanguage(detectLanguage(prefs, navigator.language), false);
      } else {
        applyLanguage(val, true);
      }
    });

    document.getElementById('levelSelect').addEventListener('change', ev => {
      app.globalAiLevel = Math.max(1, Math.min(6, Number(ev.target.value) || 4));
      persist();
      renderAll();
    });

    document.getElementById('shareBtn').addEventListener('click', () => openShareDialog());
    document.getElementById('resultShareBtn').addEventListener('click', () => openShareDialog());
    document.getElementById('help').addEventListener('click', () => document.getElementById('helpDialog').showModal());

    // Close dialog buttons
    for (const btn of document.querySelectorAll('[data-close]')) {
      btn.addEventListener('click', () => {
        const d = document.getElementById(btn.dataset.close);
        if (d) d.close();
      });
    }

    // Tabs (Desktop side tabs + Mobile 4 bottom tabs)
    const paneSide = document.getElementById('paneSide');
    const workspace = document.querySelector('.workspace');
    function switchSideTab(target) {
      paneSide.dataset.sideTab = target;
      for (const b of document.querySelectorAll('[data-side-target]')) {
        const active = b.dataset.sideTarget === target;
        b.classList.toggle('active', active);
        b.setAttribute('aria-selected', active ? 'true' : 'false');
      }
    }
    function switchMobileTab(target) {
      workspace.dataset.tab = target;
      for (const b of document.querySelectorAll('[data-tab-target]')) {
        b.classList.toggle('active', b.dataset.tabTarget === target);
      }
    }
    for (const btn of document.querySelectorAll('[data-side-target]')) {
      btn.addEventListener('click', () => switchSideTab(btn.dataset.sideTarget));
    }
    for (const btn of document.querySelectorAll('[data-tab-target]')) {
      btn.addEventListener('click', () => switchMobileTab(btn.dataset.tabTarget));
    }

    // Blind Nil decision buttons
    document.getElementById('lookCardsBtn').addEventListener('click', () => {
      if (app.game && app.game.phase === 'blind_decision') applyActionBlindNil(app.game.turn, false, false);
    });
    document.getElementById('blindNilBtn').addEventListener('click', () => {
      if (app.game && app.game.phase === 'blind_decision') applyActionBlindNil(app.game.turn, true, false);
    });

    // Hand actions
    document.getElementById('actionBtn').addEventListener('click', () => {
      if (!app.game || app.selectedCard == null) return;
      applyActionPlay(app.game.turn, app.selectedCard, false);
    });
    document.getElementById('hintBtn').addEventListener('click', () => {
      if (!app.game || !isLocalHumanSeat(app.game.turn)) return;
      const vs = C.createVisibleState(app.game, app.game.turn);
      if (app.game.phase === 'playing') {
        app.hintCard = AI.chooseCard(vs, 6);
        app.selectedCard = app.hintCard;
        renderSeatsAndTrick();
      } else if (app.game.phase === 'bidding') {
        const rec = AI.chooseBid(vs, 6);
        showToast(t('evalRecBid', { b: rec === 0 ? t('nilLabel') : rec }));
      }
    });
    document.getElementById('puzzleHintBtn').addEventListener('click', () => {
      if (app.activePuzzle) showToast(t(app.activePuzzle.hintKey));
    });
    document.getElementById('sortBtn').addEventListener('click', () => {
      app.sortMode = app.sortMode === 'suit' ? 'rank' : 'suit';
      persist();
      renderAll();
    });

    // Toolbar
    function toggleEval(autoSwitchTab) {
      const viewer = currentViewerSeat();
      if (!canUseEvalForSeat(viewer >= 0 ? viewer : 0)) {
        showToast(t('evalLocked'));
        return;
      }
      app.evalOn = !app.evalOn;
      if (app.evalOn && autoSwitchTab) {
        if (window.innerWidth >= 960) switchSideTab('eval');
        else switchMobileTab('eval');
      }
      persist();
      renderAll();
    }
    document.getElementById('undoBtn').addEventListener('click', requestUndo);
    document.getElementById('redoBtn').addEventListener('click', performRedo);
    document.getElementById('evalToggleBtn').addEventListener('click', () => toggleEval(true));
    document.getElementById('evalStatusTag').addEventListener('click', () => toggleEval(false));
    document.getElementById('newRoundBtn').addEventListener('click', () => {
      const st = app.game;
      const inProgress = Boolean(st && st.phase !== 'round_end' && st.phase !== 'match_end' &&
        (st.bidHistory.length > 0 || st.completedTricks.length > 0 || st.currentTrick.length > 0));
      const now = Date.now();
      if (inProgress && now > app.confirmNewUntil) {
        app.confirmNewUntil = now + 3000;
        showToast(t('confirmNewRound'));
        return;
      }
      app.confirmNewUntil = 0;
      if (app.mode === 'p2p') {
        if (app.isHost) startP2PRound(app.roomCode);
        else showToast(t('waitingHostNext'));
      } else {
        startNewRound();
      }
    });
    document.getElementById('modeBtn').addEventListener('click', () => {
      syncModeDialogFields();
      document.getElementById('modeDialog').showModal();
    });
    document.getElementById('modeBadge').addEventListener('click', () => {
      syncModeDialogFields();
      document.getElementById('modeDialog').showModal();
    });
    document.getElementById('resetScoreBtn').addEventListener('click', () => {
      const now = Date.now();
      if (now > app.confirmResetUntil) {
        app.confirmResetUntil = now + 3000;
        showToast(t('confirmResetScores'));
        return;
      }
      app.confirmResetUntil = 0;
      const k = app.mode === 'solo' ? 'solo' : 'multi';
      app.stats[k] = { rounds: 0, wins: 0, nsTotal: 0, ewTotal: 0 };
      persist();
      renderScoreboard();
      showToast(t('scoresReset'));
    });

    // End-of-round overlay buttons
    document.getElementById('resultNextBtn').addEventListener('click', () => {
      const cont = Boolean(app.game && app.game.phase === 'round_end');
      if (app.mode === 'p2p') {
        if (app.isHost) startP2PRound(app.roomCode, { continueMatch: cont });
        else showToast(t('waitingHostNext'));
      } else if (cont) {
        startNewRound({ continueMatch: true });
      } else {
        startNewRound();
      }
    });
    document.getElementById('resultCloseBtn').addEventListener('click', () => {
      app.replayActive = true;
      document.getElementById('roundResult').hidden = true;
    });
    document.getElementById('resultReplayBtn').addEventListener('click', () => {
      app.replayActive = true;
      document.getElementById('roundResult').hidden = true;
      switchSideTab('record');
      if (window.innerWidth < 960) switchMobileTab('record');
    });

    // Pass & Play curtain
    document.getElementById('curtainRevealBtn').addEventListener('click', () => {
      app.curtainSeat = null;
      renderAll();
      scheduleTurnAdvance();
    });

    // Undo consent dialog
    document.getElementById('undoAcceptBtn').addEventListener('click', () => {
      document.getElementById('undoReqDialog').close();
      if (typeof app.pendingUndoReq === 'function') {
        const fn = app.pendingUndoReq;
        app.pendingUndoReq = null;
        fn();
      }
    });
    document.getElementById('undoDeclineBtn').addEventListener('click', () => {
      document.getElementById('undoReqDialog').close();
      app.pendingUndoReq = null;
      if (app.mode === 'p2p' && app.transport) app.transport.broadcast({ type: 'undo_decline' });
      showToast(t('undoDeclined'));
    });

    // Mode dialog interactions
    for (const btn of document.querySelectorAll('#modeSegRow .seg-btn')) {
      btn.addEventListener('click', () => {
        for (const b of document.querySelectorAll('#modeSegRow .seg-btn')) b.classList.toggle('active', b === btn);
        document.getElementById('p2pLobbyBox').hidden = btn.dataset.mode !== 'p2p';
      });
    }
    for (const btn of document.querySelectorAll('#presetSegRow .seg-btn')) {
      btn.addEventListener('click', () => {
        const p = C.RULE_PRESETS[btn.dataset.preset];
        if (!p) return;
        for (const b of document.querySelectorAll('#presetSegRow .seg-btn')) b.classList.toggle('active', b === btn);
        document.getElementById('rTargetScore').value = String(p.targetScore);
        document.getElementById('rDeckMode').value = p.deckMode;
        document.getElementById('rBagPenalty').checked = p.bagPenalty;
        document.getElementById('rBlindNil').checked = p.blindNil;
        document.getElementById('rAllowLeadSpades').checked = p.allowLeadSpades;
        document.getElementById('rNilTricksAsBags').checked = p.nilTricksAsBags;
      });
    }

    document.getElementById('applyModeBtn').addEventListener('click', () => {
      const activeModeBtn = document.querySelector('#modeSegRow .seg-btn.active');
      const nextMode = activeModeBtn ? activeModeBtn.dataset.mode : 'solo';
      app.rules = C.normalizeRules({
        targetScore: Number(document.getElementById('rTargetScore').value),
        deckMode: document.getElementById('rDeckMode').value,
        bagPenalty: document.getElementById('rBagPenalty').checked,
        blindNil: document.getElementById('rBlindNil').checked,
        allowLeadSpades: document.getElementById('rAllowLeadSpades').checked,
        nilTricksAsBags: document.getElementById('rNilTricksAsBags').checked
      });
      for (const sSel of document.querySelectorAll('[data-seat-type]')) {
        app.seatTypes[Number(sSel.dataset.seatType)] = sSel.value;
      }
      for (const lSel of document.querySelectorAll('[data-seat-lv]')) {
        app.aiLevels[Number(lSel.dataset.seatLv)] = Number(lSel.value) || 4;
      }
      app.assistPolicy = document.getElementById('assistPolicySelect').value;
      clearTimers();
      if (nextMode !== 'p2p') {
        if (app.transport) closeP2P(true);
        app.spectating = false;
        app.mySeat = 0;
      }
      app.mode = nextMode;
      persist();
      document.getElementById('modeDialog').close();
      if (app.mode !== 'p2p') startNewRound();
      else renderAll();
    });

    // P2P Lobby buttons
    document.getElementById('createRoomBtn').addEventListener('click', () => {
      const tr = document.getElementById('p2pTransportSelect').value;
      startP2PTransport({ isHost: true, transport: tr, role: 'player' });
    });
    document.getElementById('joinRoomBtn').addEventListener('click', () => {
      const code = document.getElementById('joinRoomInput').value;
      const tr = document.getElementById('p2pTransportSelect').value;
      startP2PTransport({ isHost: false, roomCode: code, transport: tr, role: 'player' });
    });
    document.getElementById('spectateBtn').addEventListener('click', () => {
      const code = document.getElementById('joinRoomInput').value;
      const tr = document.getElementById('p2pTransportSelect').value;
      startP2PTransport({ isHost: false, roomCode: code, transport: tr, role: 'spectator' });
    });
    document.getElementById('leaveToAiBtn').addEventListener('click', () => {
      if (app.transport) app.transport.broadcast({ type: 'handover_to_ai' });
      closeP2P(false);
    });
    document.getElementById('disconnectBtn').addEventListener('click', () => closeP2P(false));

    // Appearance controls in Help dialog
    document.getElementById('helpFeltSelect').addEventListener('change', ev => { setFelt(ev.target.value); persist(); });
    const spEl = document.getElementById('helpAiSpeedSelect');
    if (spEl) spEl.addEventListener('change', ev => { app.aiSpeed = ev.target.value; persist(); });
    const feltArea = document.querySelector('.table-felt');
    if (feltArea) {
      feltArea.addEventListener('click', ev => {
        if (ev.target.closest('button, a, select, input, .player-hand, .round-result')) return;
        flushPendingPacing();
      });
    }
    document.getElementById('helpFourColor').addEventListener('change', ev => { setFourColor(ev.target.checked); persist(); renderAll(); });
    document.querySelectorAll('#helpShellSwatches .shell-swatch').forEach(btn => {
      btn.addEventListener('click', () => { app.shellTheme = btn.dataset.swatch; persist(); applyShellTheme(); });
    });
    const shellColorInp = document.getElementById('helpShellColor');
    if (shellColorInp) {
      shellColorInp.addEventListener('input', ev => {
        app.shellTheme = 'custom';
        app.shellCustomColor = ev.target.value;
        persist();
        applyShellTheme();
      });
    }
    const resizer = document.getElementById('sideResizer');
    if (resizer) {
      let dragging = false;
      const moveAt = clientX => {
        const isRtl = document.documentElement.dir === 'rtl';
        applySideWidth(isRtl ? clientX - 8 : window.innerWidth - clientX - 8);
      };
      resizer.addEventListener('pointerdown', e => {
        if (window.innerWidth < 960) return;
        dragging = true;
        document.body.classList.add('resizing-side');
        try { resizer.setPointerCapture(e.pointerId); } catch { /* ignore */ }
        e.preventDefault();
      });
      resizer.addEventListener('pointermove', e => { if (dragging) moveAt(e.clientX); });
      const stopDrag = () => {
        if (!dragging) return;
        dragging = false;
        document.body.classList.remove('resizing-side');
        persist();
      };
      resizer.addEventListener('pointerup', stopDrag);
      resizer.addEventListener('pointercancel', stopDrag);
      resizer.addEventListener('dblclick', () => { applySideWidth(336); persist(); });
      resizer.addEventListener('keydown', e => {
        if (e.key === 'ArrowLeft') { applySideWidth(app.sideWidth + (document.documentElement.dir === 'rtl' ? -16 : 16)); persist(); e.preventDefault(); }
        else if (e.key === 'ArrowRight') { applySideWidth(app.sideWidth + (document.documentElement.dir === 'rtl' ? 16 : -16)); persist(); e.preventDefault(); }
      });
      window.addEventListener('resize', () => applySideWidth(app.sideWidth));
    }

    // Record IO dialog (#ioDialog)
    document.getElementById('ioBtn').addEventListener('click', () => {
      const ta = document.getElementById('ioTextarea');
      ta.value = app.game ? C.exportRecord(app.game) : '';
      document.getElementById('ioStatus').textContent = '';
      document.getElementById('ioDialog').showModal();
    });
    document.getElementById('ioCopyBtn').addEventListener('click', () => copyText(document.getElementById('ioTextarea').value));
    document.getElementById('ioDownloadBtn').addEventListener('click', () => {
      const txt = document.getElementById('ioTextarea').value;
      const blob = new Blob([txt], { type: 'text/plain;charset=utf-8' });
      const link = document.createElement('a');
      const objUrl = URL.createObjectURL(blob);
      link.setAttribute('href', objUrl);
      link.download = 'spades-record.txt';
      link.click();
      setTimeout(() => URL.revokeObjectURL(objUrl), 500);
    });
    document.getElementById('ioImportBtn').addEventListener('click', () => {
      const txt = document.getElementById('ioTextarea').value;
      const status = document.getElementById('ioStatus');
      try {
        const parsed = C.importRecord(txt);
        clearTimers();
        app.activePuzzle = null;
        app.rules = C.normalizeRules(parsed.rules);
        app.game = parsed;
        app.undoStack = [];
        app.redoStack = [];
        app.showingCompleteTrick = false;
        status.textContent = t('recordLoaded');
        renderAll();
        document.getElementById('ioDialog').close();
        showToast(t('recordLoaded'));
        scheduleTurnAdvance();
      } catch (err) {
        status.textContent = t('recordInvalid', { err: err.message });
      }
    });

    // Puzzles dialog
    document.getElementById('puzzleBtn').addEventListener('click', openPuzzleDialog);

    // Share dialog actions
    document.getElementById('shareCopyLinkBtn').addEventListener('click', () => copyText(document.getElementById('shareUrlInput').value));
    document.getElementById('shareCopyRecordBtn').addEventListener('click', () => copyText(app.game ? C.exportRecord(app.game) : ''));
    document.getElementById('shareNativeBtn').addEventListener('click', () => {
      if (navigator.share) {
        navigator.share({ title: t('appTitle'), url: document.getElementById('shareUrlInput').value }).catch(() => {});
      }
    });

    // Keyboard shortcuts (Esc close handled natively by dialog, ? opens Help)
    document.addEventListener('keydown', ev => {
      const tag = ev.target && ev.target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (ev.key === '?' && !ev.ctrlKey && !ev.metaKey) {
        const hd = document.getElementById('helpDialog');
        if (hd && !hd.open) { ev.preventDefault(); hd.showModal(); }
      }
    });

    // Fatal error escape hatch
    document.getElementById('fatalResetBtn').addEventListener('click', () => {
      storage.remove(STORAGE_KEY);
      location.replace(location.href);
    });
    document.getElementById('fatalReloadBtn').addEventListener('click', () => {
      location.replace(location.href);
    });
  }

  // Global error handler (no dead screen)
  function showFatal(msg) {
    const ov = document.getElementById('fatalOverlay');
    const pm = document.getElementById('fatalMsg');
    if (ov && pm) {
      pm.textContent = String(msg || 'Unknown error');
      ov.hidden = false;
    }
  }
  window.addEventListener('error', ev => {
    if (ev && ev.message) showFatal(ev.message);
  });
  window.addEventListener('unhandledrejection', ev => {
    const reason = ev && ev.reason;
    if (reason) showFatal(reason.message || String(reason));
  });

  // Expose safe update check hook for site.js
  window.spadesCanRefresh = () => !app.game || app.game.completedTricks.length === 0 || app.game.phase === 'round_end' || app.game.phase === 'match_end';

  // Expose testing & automation hook (strictly mirrors public/UI state)
  window.SpadesApp = {
    getState: () => ({
      mode: app.mode,
      preset: app.rules.preset,
      rules: app.rules,
      seed: app.currentSeed,
      mySeat: app.mySeat,
      phase: app.game ? app.game.phase : '',
      room: app.roomCode,
      cryptoVerified: app.cryptoVerified,
      handCount: app.game ? app.game.hands[currentViewerSeat() >= 0 ? currentViewerSeat() : 0].length : 0,
      selected: app.selectedCard,
      trickNo: app.game ? app.game.trickNo : 0,
      completedTricks: app.game ? app.game.completedTricks.length : 0,
      turn: app.game ? app.game.turn : -1
    }),
    setRulesPreset: preset => {
      if (!C.RULE_PRESETS[preset]) return false;
      app.rules = C.normalizeRules(C.RULE_PRESETS[preset]);
      persist();
      startNewRound();
      return true;
    },
    loadPuzzle,
    startLocalP2P: opts => startP2PTransport(Object.assign({}, opts, { transport: 'local' })),
    startNewRound
  };

  // ---- Init ----
  function init() {
    setFelt(app.felt);
    setFourColor(app.fourColor);
    applyShellTheme();
    applySideWidth(app.sideWidth);
    bindEvents();

    const params = new URLSearchParams(location.search);
    const rCode = params.get('rules');
    if (rCode) app.rules = C.decodeRules(rCode);

    applyLanguage(resolveInitialLang(), false);

    const pzId = params.get('puzzle');
    const rmCode = params.get('room');
    const seedParam = params.get('seed');
    if (pzId && loadPuzzle(pzId)) {
      return;
    }
    if (rmCode) {
      document.getElementById('joinRoomInput').value = P2P.normalizeRoomCode(rmCode);
      startP2PTransport({ isHost: false, roomCode: rmCode, transport: 'webrtc', role: 'player' });
      return;
    }
    startNewRound({ seed: seedParam });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
