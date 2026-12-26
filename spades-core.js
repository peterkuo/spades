/*
 * Pure, zero-DOM Spades rule engine (2v2 partnership: NS=Team 0 vs EW=Team 1).
 * Standard 52-card deck (default) OR Joker-Joker-Deuce-Deuce (JJDD: removes C2/H2,
 * adds JB=52 Little Joker & JR=53 Big Joker; trump order JR > JB > D2 > S2 > SA..S3).
 * MIT License (c) 2026 TaiOne.
 */
(function (root) {
  'use strict';

  const PC = (typeof module !== 'undefined' && module.exports)
    ? require('./poker-cards.js')
    : root.PokerCards;

  const nz = x => (x === 0 ? 0 : x);
  const teamOf = seat => (seat & 1); // 0,2 -> Team 0 (NS); 1,3 -> Team 1 (EW)
  const partnerOf = seat => (seat ^ 2);
  const nextSeat = seat => ((seat + 1) & 3);

  const STANDARD_DECK = Array.from({ length: 52 }, (_, i) => i);
  // JJDD removes Club 2 (id=1) and Heart 2 (id=27), adds Little Joker (52) & Big Joker (53).
  const JJDD_REMOVED = new Set([1, 27]);
  const JJDD_DECK = STANDARD_DECK.filter(c => !JJDD_REMOVED.has(c)).concat([52, 53]);

  const DEFAULT_RULES = Object.freeze({
    preset: 'classic',
    targetScore: 500,
    bagPenalty: true,
    blindNil: false,
    nilTricksAsBags: true,
    deckMode: 'standard',
    allowLeadSpades: false
  });

  const RULE_PRESETS = Object.freeze({
    classic: Object.freeze({
      preset: 'classic',
      targetScore: 500,
      bagPenalty: true,
      blindNil: false,
      nilTricksAsBags: true,
      deckMode: 'standard',
      allowLeadSpades: false
    }),
    jjdd: Object.freeze({
      preset: 'jjdd',
      targetScore: 500,
      bagPenalty: true,
      blindNil: true,
      nilTricksAsBags: true,
      deckMode: 'jjdd',
      allowLeadSpades: false
    }),
    quick: Object.freeze({
      preset: 'quick',
      targetScore: 200,
      bagPenalty: true,
      blindNil: true,
      nilTricksAsBags: true,
      deckMode: 'standard',
      allowLeadSpades: false
    })
  });

  function normalizeRules(input) {
    const base = (input && input.preset && RULE_PRESETS[input.preset])
      ? RULE_PRESETS[input.preset]
      : DEFAULT_RULES;
    const merged = Object.assign({}, base, input || {});
    const targetScore = [200, 300, 500].includes(Number(merged.targetScore)) ? Number(merged.targetScore) : 500;
    const deckMode = merged.deckMode === 'jjdd' ? 'jjdd' : 'standard';
    const bagPenalty = merged.bagPenalty !== false;
    const blindNil = Boolean(merged.blindNil);
    const nilTricksAsBags = merged.nilTricksAsBags !== false;
    const allowLeadSpades = Boolean(merged.allowLeadSpades);
    let preset = 'custom';
    for (const [k, p] of Object.entries(RULE_PRESETS)) {
      if (p.targetScore === targetScore && p.bagPenalty === bagPenalty &&
          p.blindNil === blindNil && p.deckMode === deckMode &&
          p.nilTricksAsBags === nilTricksAsBags && p.allowLeadSpades === allowLeadSpades) {
        preset = k;
        break;
      }
    }
    return { preset, targetScore, bagPenalty, blindNil, nilTricksAsBags, deckMode, allowLeadSpades };
  }

  function encodeRules(rules) {
    const r = normalizeRules(rules);
    return `T${r.targetScore}-B${r.bagPenalty ? 1 : 0}-N${r.blindNil ? 1 : 0}-${r.deckMode === 'jjdd' ? 'J' : 'S'}-L${r.allowLeadSpades ? 1 : 0}-NB${r.nilTricksAsBags ? 1 : 0}`;
  }

  function decodeRules(code) {
    if (typeof code !== 'string') return normalizeRules(DEFAULT_RULES);
    const s = code.trim().toUpperCase();
    if (RULE_PRESETS[s.toLowerCase()]) return normalizeRules(RULE_PRESETS[s.toLowerCase()]);
    const m = /^T(200|300|500)-B([01])-N([01])-([SJ])-L([01])(?:-NB([01]))?$/.exec(s);
    if (!m) return normalizeRules(DEFAULT_RULES);
    return normalizeRules({
      preset: 'custom',
      targetScore: Number(m[1]),
      bagPenalty: m[2] === '1',
      blindNil: m[3] === '1',
      deckMode: m[4] === 'J' ? 'jjdd' : 'standard',
      allowLeadSpades: m[5] === '1',
      nilTricksAsBags: m[6] === undefined ? true : m[6] === '1'
    });
  }

  function deckForRules(rules) {
    return (rules && rules.deckMode === 'jjdd') ? JJDD_DECK.slice() : STANDARD_DECK.slice();
  }

  // Effective suit for following / leading / breaking spades
  // In JJDD: Big Joker (53), Little Joker (52), Diamond 2 (14), Spade 2 (40) are all Trump (suit 3)
  function effSuit(cardId, rules) {
    if (rules && rules.deckMode === 'jjdd') {
      if (cardId === 53 || cardId === 52 || cardId === 14 || cardId === 40) return 3;
    }
    if (cardId === 53 || cardId === 52) return 3;
    return (cardId / 13) | 0;
  }

  // Relative power inside its effective suit (higher beats lower)
  // Standard: 2=0, 3=1, ..., 10=8, J=9, Q=10, K=11, A=12
  // JJDD trump additions: S2=13, D2=14, JB=15, JR=16 (Big Joker > Little Joker > ♦2 > ♠2 > ♠A..♠3)
  function cardPower(cardId, rules) {
    if (rules && rules.deckMode === 'jjdd') {
      if (cardId === 53) return 16;
      if (cardId === 52) return 15;
      if (cardId === 14) return 14;
      if (cardId === 40) return 13;
    }
    const face = cardId % 13;
    return face === 0 ? 12 : face - 1;
  }

  function isTrump(cardId, rules) {
    return effSuit(cardId, rules) === 3;
  }

  function sortCards(cards, sortMode, rules) {
    const copy = cards.slice();
    if (sortMode === 'rank') {
      // Highest power first, trump ties right-to-left
      copy.sort((a, b) => {
        const pa = cardPower(a, rules);
        const pb = cardPower(b, rules);
        if (pb !== pa) return pb - pa;
        return effSuit(b, rules) - effSuit(a, rules);
      });
      return copy;
    }
    // By suit: Spades (trump) on right/prominent or left? Place Spades first (index 3 -> 0) for instant trump clarity!
    const suitOrder = [3, 2, 1, 0]; // ♠ ♥ ♦ ♣ (Wait: alternating dark/red/red/dark -> use ♠ ♥ ♣ ♦ for visual contrast!)
    const visualOrder = [3, 2, 0, 1]; // ♠(black) ♥(red) ♣(green/black) ♦(blue/red)
    copy.sort((a, b) => {
      const sa = visualOrder.indexOf(effSuit(a, rules));
      const sb = visualOrder.indexOf(effSuit(b, rules));
      if (sa !== sb) return sa - sb;
      return cardPower(b, rules) - cardPower(a, rules);
    });
    return copy;
  }

  // Mulberry32 deterministic PRNG (for tests, calibration, and reproducible shuffles)
  function mulberry32(seed) {
    let a = (seed >>> 0) || 1;
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function shuffleDeck(deck, rng) {
    const arr = deck.slice();
    const rand = rng || (() => {
      if (typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.getRandomValues) {
        const buf = new Uint32Array(1);
        globalThis.crypto.getRandomValues(buf);
        return buf[0] / 4294967296;
      }
      return Math.random();
    });
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  function cloneState(st) {
    return {
      rules: normalizeRules(st.rules),
      deckIds: st.deckIds.slice(),
      phase: st.phase,
      dealer: st.dealer,
      roundNo: st.roundNo,
      turn: st.turn,
      leadSeat: st.leadSeat,
      trickNo: st.trickNo,
      spadesBroken: Boolean(st.spadesBroken),
      hands: st.hands.map(h => h.slice()),
      initialHands: st.initialHands.map(h => h.slice()),
      blindNilDecided: st.blindNilDecided.slice(),
      isBlindNil: st.isBlindNil.slice(),
      blindDecisions: st.blindDecisions.map(d => (d ? Object.assign({}, d) : null)),
      bids: st.bids.slice(),
      bidHistory: st.bidHistory.map(b => Object.assign({}, b)),
      tricksWon: st.tricksWon.slice(),
      currentTrick: st.currentTrick.map(p => ({ seat: p.seat, card: p.card })),
      completedTricks: st.completedTricks.map(t => ({
        no: t.no,
        leadSeat: t.leadSeat,
        plays: t.plays.map(p => ({ seat: p.seat, card: p.card })),
        winner: t.winner
      })),
      voidSuits: st.voidSuits.map(v => v.slice()),
      matchScores: st.matchScores.slice(),
      matchBags: st.matchBags.slice(),
      initialMatchScores: (st.initialMatchScores || st.matchScores).slice(),
      initialMatchBags: (st.initialMatchBags || st.matchBags).slice(),
      lastRoundScore: st.lastRoundScore ? JSON.parse(JSON.stringify(st.lastRoundScore)) : null,
      matchWinner: st.matchWinner,
      seq: Number.isInteger(st.seq) ? st.seq : 0,
      controllerEpoch: Number.isInteger(st.controllerEpoch) ? st.controllerEpoch : 0,
      processedReqIds: Array.isArray(st.processedReqIds) ? st.processedReqIds.slice() : [],
      syntheticTricks: st.syntheticTricks || 0,
      syntheticWon: st.syntheticWon ? st.syntheticWon.slice() : null,
      syntheticLead: st.syntheticLead != null ? st.syntheticLead : null,
      syntheticBroken: Boolean(st.syntheticBroken)
    };
  }

  function createRound(opts) {
    const o = opts || {};
    const rules = normalizeRules(o.rules);
    const deckIds = deckForRules(rules);
    const dealer = Number.isInteger(o.dealer) ? ((o.dealer % 4) + 4) % 4 : 3;
    let hands;
    if (Array.isArray(o.hands) && o.hands.length === 4) {
      hands = o.hands.map(h => sortCards(h, 'suit', rules));
    } else {
      const shuffled = shuffleDeck(deckIds, o.rng);
      hands = [0, 1, 2, 3].map(s => sortCards(shuffled.slice(s * 13, s * 13 + 13), 'suit', rules));
    }
    const first = nextSeat(dealer);
    const skipBlind = !rules.blindNil;
    const initScores = Array.isArray(o.matchScores) ? o.matchScores.map(nz) : [0, 0];
    const initBags = Array.isArray(o.matchBags) ? o.matchBags.map(nz) : [0, 0];
    return {
      rules,
      deckIds,
      phase: skipBlind ? 'bidding' : 'blind_decision',
      dealer,
      roundNo: Number.isInteger(o.roundNo) ? o.roundNo : 1,
      turn: first,
      leadSeat: first,
      trickNo: 1,
      spadesBroken: false,
      hands: hands.map(h => h.slice()),
      initialHands: hands.map(h => h.slice()),
      blindNilDecided: skipBlind ? [true, true, true, true] : [false, false, false, false],
      isBlindNil: [false, false, false, false],
      blindDecisions: [null, null, null, null],
      bids: [null, null, null, null],
      bidHistory: [],
      tricksWon: [0, 0, 0, 0],
      currentTrick: [],
      completedTricks: [],
      voidSuits: [
        [false, false, false, false],
        [false, false, false, false],
        [false, false, false, false],
        [false, false, false, false]
      ],
      matchScores: initScores.slice(),
      matchBags: initBags.slice(),
      initialMatchScores: initScores.slice(),
      initialMatchBags: initBags.slice(),
      lastRoundScore: null,
      matchWinner: null,
      seq: 0,
      controllerEpoch: 0,
      processedReqIds: [],
      syntheticTricks: 0,
      syntheticWon: null,
      syntheticLead: null,
      syntheticBroken: false
    };
  }

  function getLegalCards(state, seat) {
    if (!state || state.phase !== 'playing') return [];
    const hand = state.hands[seat] || [];
    if (!hand.length) return [];
    if (!state.currentTrick.length) {
      if (state.rules.allowLeadSpades || state.spadesBroken) return hand.slice();
      const nonTrump = hand.filter(c => effSuit(c, state.rules) !== 3);
      return nonTrump.length > 0 ? nonTrump : hand.slice();
    }
    const leadSuit = effSuit(state.currentTrick[0].card, state.rules);
    const same = hand.filter(c => effSuit(c, state.rules) === leadSuit);
    return same.length > 0 ? same : hand.slice();
  }

  function getTrickWinner(trick, rules) {
    if (!trick || !trick.length) return null;
    let best = trick[0];
    let bestSuit = effSuit(best.card, rules);
    let bestPow = cardPower(best.card, rules);
    for (let i = 1; i < trick.length; i++) {
      const p = trick[i];
      const s = effSuit(p.card, rules);
      const pow = cardPower(p.card, rules);
      if (s === 3 && bestSuit !== 3) {
        best = p; bestSuit = s; bestPow = pow;
      } else if (s === bestSuit && pow > bestPow) {
        best = p; bestPow = pow;
      }
    }
    return best;
  }

  // Exact team scoring (reused by core, AI rollouts, differential tests & UI)
  function scoreTeam(teamIdx, bids, isBlindNilArr, tricksWon, prevBags, rules) {
    const seats = teamIdx === 0 ? [0, 2] : [1, 3];
    let contract = 0;
    let teamTricks = 0;
    let nilTricks = 0;
    const nilDetails = [];
    let nilDelta = 0;

    for (const s of seats) {
      const b = bids[s];
      const w = tricksWon[s] || 0;
      const bn = Boolean(isBlindNilArr && isBlindNilArr[s]);
      if (b === 0) {
        const value = bn ? 200 : 100;
        const ok = w === 0;
        const delta = ok ? value : -value;
        nilDelta += delta;
        nilTricks += w;
        nilDetails.push({ seat: s, blind: bn, tricks: w, ok, delta: nz(delta) });
      } else {
        contract += b;
        teamTricks += w;
      }
    }

    let madeContract = true;
    let bidDelta = 0;
    let overtricks = 0;
    if (contract > 0) {
      if (teamTricks >= contract) {
        overtricks = teamTricks - contract;
        bidDelta = contract * 10 + overtricks;
      } else {
        madeContract = false;
        bidDelta = -contract * 10;
      }
    }

    const bagsFromNil = rules.nilTricksAsBags ? nilTricks : 0;
    const bagsAdded = overtricks + bagsFromNil;
    const rawBags = (prevBags || 0) + bagsAdded;
    const bagOuts = rules.bagPenalty ? Math.floor(rawBags / 10) : 0;
    const bagPenaltyDelta = bagOuts * -100;
    const newBags = rules.bagPenalty ? (rawBags % 10) : rawBags;
    const totalDelta = bidDelta + nilDelta + bagPenaltyDelta;

    return {
      team: teamIdx,
      seats,
      contract: nz(contract),
      teamTricks: nz(teamTricks),
      nilTricks: nz(nilTricks),
      overtricks: nz(overtricks),
      madeContract,
      bidDelta: nz(bidDelta),
      nilDetails,
      nilDelta: nz(nilDelta),
      bagsAdded: nz(bagsAdded),
      bagOuts: nz(bagOuts),
      bagPenaltyDelta: nz(bagPenaltyDelta),
      newBags: nz(newBags),
      totalDelta: nz(totalDelta)
    };
  }

  function scoreRound(state) {
    const t0 = scoreTeam(0, state.bids, state.isBlindNil, state.tricksWon, state.matchBags[0], state.rules);
    const t1 = scoreTeam(1, state.bids, state.isBlindNil, state.tricksWon, state.matchBags[1], state.rules);
    return [t0, t1];
  }

  function submitBlindNil(state, seat, chooseBlindNil) {
    if (state.phase !== 'blind_decision') throw new Error('Not in blind_decision phase');
    if (seat !== state.turn) throw new Error('Not seat ' + seat + ' turn');
    if (state.blindNilDecided[seat]) throw new Error('Already decided blind nil');

    const pick = Boolean(chooseBlindNil);
    state.blindNilDecided[seat] = true;
    state.blindDecisions[seat] = { seat, blindNil: pick };
    if (pick) {
      state.isBlindNil[seat] = true;
      state.bids[seat] = 0;
      state.bidHistory.push({ seat, bid: 0, blindNil: true });
    }

    // Advance clockwise to next undecided seat
    state.seq = (state.seq || 0) + 1;
    let next = nextSeat(seat);
    for (let i = 0; i < 4; i++) {
      if (!state.blindNilDecided[next]) {
        state.turn = next;
        return state;
      }
      next = nextSeat(next);
    }

    // All decided! Move to regular bidding for seats with bids[s] === null
    state.phase = 'bidding';
    const first = nextSeat(state.dealer);
    for (let i = 0; i < 4; i++) {
      const s = (first + i) & 3;
      if (state.bids[s] === null) {
        state.turn = s;
        return state;
      }
    }
    // All 4 bid Blind Nil -> start playing immediately
    state.phase = 'playing';
    state.leadSeat = first;
    state.turn = first;
    return state;
  }

  function submitBid(state, seat, bid) {
    if (state.phase !== 'bidding') throw new Error('Not in bidding phase');
    if (seat !== state.turn) throw new Error('Not seat ' + seat + ' turn');
    if (!Number.isInteger(bid) || bid < 0 || bid > 13) throw new Error('Invalid bid: ' + bid);
    if (state.bids[seat] !== null) throw new Error('Seat already bid');

    state.bids[seat] = bid;
    state.bidHistory.push({ seat, bid, blindNil: false });
    state.seq = (state.seq || 0) + 1;

    let next = nextSeat(seat);
    for (let i = 0; i < 4; i++) {
      if (state.bids[next] === null) {
        state.turn = next;
        return state;
      }
      next = nextSeat(next);
    }
    state.phase = 'playing';
    const first = nextSeat(state.dealer);
    state.leadSeat = first;
    state.turn = first;
    return state;
  }

  function commitPlayToTrick(state, seat, cardId) {
    const isLead = state.currentTrick.length === 0;
    const leadSuit = isLead ? effSuit(cardId, state.rules) : effSuit(state.currentTrick[0].card, state.rules);
    const playedSuit = effSuit(cardId, state.rules);

    if (!isLead && playedSuit !== leadSuit) {
      state.voidSuits[seat][leadSuit] = true;
    }
    if (playedSuit === 3) {
      state.spadesBroken = true;
    }

    const hand = state.hands[seat];
    const idx = hand.indexOf(cardId);
    if (idx >= 0) hand.splice(idx, 1);
    else hand.pop();
    state.currentTrick.push({ seat, card: cardId });

    if (state.currentTrick.length === 4) {
      const winner = getTrickWinner(state.currentTrick, state.rules);
      state.tricksWon[winner.seat] += 1;
      state.completedTricks.push({
        no: state.trickNo,
        leadSeat: state.leadSeat,
        plays: state.currentTrick.map(p => ({ seat: p.seat, card: p.card })),
        winner: winner.seat
      });
      state.currentTrick = [];

      if (state.completedTricks.length === 13) {
        const res = scoreRound(state);
        state.lastRoundScore = res;
        state.matchScores = [
          nz(state.matchScores[0] + res[0].totalDelta),
          nz(state.matchScores[1] + res[1].totalDelta)
        ];
        state.matchBags = [nz(res[0].newBags), nz(res[1].newBags)];
        const t = state.rules.targetScore;
        if (Math.max(state.matchScores[0], state.matchScores[1]) >= t && state.matchScores[0] !== state.matchScores[1]) {
          state.matchWinner = state.matchScores[0] > state.matchScores[1] ? 0 : 1;
          state.phase = 'match_end';
        } else {
          state.matchWinner = null;
          state.phase = 'round_end';
        }
        state.turn = -1;
      } else {
        state.trickNo += 1;
        state.leadSeat = winner.seat;
        state.turn = winner.seat;
      }
    } else {
      state.turn = nextSeat(seat);
    }
    state.seq = (state.seq || 0) + 1;
    return state;
  }

  function playCard(state, seat, cardId) {
    if (state.phase !== 'playing') throw new Error('Not in playing phase');
    if (seat !== state.turn) throw new Error('Not seat ' + seat + ' turn');
    const legal = getLegalCards(state, seat);
    if (!legal.includes(cardId)) throw new Error('Illegal card ' + cardId + ' for seat ' + seat);
    return commitPlayToTrick(state, seat, cardId);
  }

  // Public-view play handler for P2P guests/spectators who do not hold other seats' private hands.
  function playRemoteCard(state, seat, cardId, viewerSeat) {
    if (!state || state.phase !== 'playing') throw new Error('Not in playing phase');
    if (seat !== state.turn) throw new Error('Not seat ' + seat + ' turn');
    if (!state.deckIds.includes(cardId)) throw new Error('Unknown card ' + cardId);
    if (!state.hands[seat] || state.hands[seat].length === 0) throw new Error('Seat ' + seat + ' has no cards left');

    for (const tr of state.completedTricks) {
      for (const p of tr.plays) {
        if (p.card === cardId) throw new Error('Card already played: ' + cardId);
      }
    }
    for (const p of state.currentTrick) {
      if (p.card === cardId) throw new Error('Card already played in trick: ' + cardId);
    }
    if (Number.isInteger(viewerSeat) && viewerSeat >= 0 && viewerSeat <= 3 && seat !== viewerSeat && state.hands[viewerSeat].includes(cardId)) {
      throw new Error('Remote card conflicts with viewer hand: ' + cardId);
    }
    return commitPlayToTrick(state, seat, cardId);
  }

  const MAX_PROCESSED_REQ_IDS = 256;
  const SECRET_KEYS = new Set([
    'hands', 'initialHands', 'holeCards', 'seed', 'deck', 'wall', 'stock',
    'uraInd', 'rinshan', 'swapSelected', 'undoStack', 'redoStack',
    'processedReqIds', 'proof', 'eval', 'seenCards'
  ]);

  // Unified guarded action dispatcher (checks reqId / controllerEpoch / seq BEFORE terminal phase).
  function applyAction(state, action) {
    if (!state || !action || typeof action !== 'object') return state;
    const reqId = (typeof action.reqId === 'string' && action.reqId.length > 0) ? action.reqId : null;
    if (reqId && Array.isArray(state.processedReqIds) && state.processedReqIds.includes(reqId)) {
      return state;
    }
    if (Number.isInteger(action.controllerEpoch) && action.controllerEpoch < (state.controllerEpoch || 0)) {
      return state;
    }
    if (Number.isInteger(action.seq) && action.seq < (state.seq || 0)) {
      return state;
    }
    if (state.phase === 'round_end' || state.phase === 'match_end') {
      return state;
    }
    const seat = action.seat;
    if (!Number.isInteger(seat) || seat < 0 || seat > 3) {
      throw new Error('Invalid seat: ' + seat);
    }
    const next = cloneState(state);
    if (action.type === 'blind_nil') submitBlindNil(next, seat, action.blindNil);
    else if (action.type === 'bid') submitBid(next, seat, action.bid);
    else if (action.type === 'play') playCard(next, seat, action.card);
    else if (action.type === 'play_remote') playRemoteCard(next, seat, action.card, action.viewerSeat);
    else throw new Error('Unknown action type: ' + action.type);
    if (reqId) {
      next.processedReqIds.push(reqId);
      if (next.processedReqIds.length > MAX_PROCESSED_REQ_IDS) {
        next.processedReqIds.splice(0, next.processedReqIds.length - MAX_PROCESSED_REQ_IDS);
      }
    }
    return next;
  }

  // Strictly isolated visible state — NEVER exposes opponents' hidden cards or partner's hidden cards!
  function createVisibleState(state, viewerSeat) {
    const validViewer = Number.isInteger(viewerSeat) && viewerSeat >= 0 && viewerSeat <= 3;
    const canSeeHand = validViewer &&
      !(state.phase === 'blind_decision' && !state.blindNilDecided[viewerSeat]);
    const hand = canSeeHand ? state.hands[viewerSeat].slice() : [];
    const legal = (canSeeHand && state.phase === 'playing' && state.turn === viewerSeat)
      ? getLegalCards(state, viewerSeat)
      : [];
    const playedCards = [];
    for (const tr of state.completedTricks) {
      for (const p of tr.plays) playedCards.push(p.card);
    }
    for (const p of state.currentTrick) playedCards.push(p.card);

    return {
      viewerSeat,
      rules: normalizeRules(state.rules),
      deckIds: state.deckIds.slice(),
      phase: state.phase,
      dealer: state.dealer,
      roundNo: state.roundNo,
      turn: state.turn,
      leadSeat: state.leadSeat,
      trickNo: state.trickNo,
      spadesBroken: Boolean(state.spadesBroken),
      isBlindHidden: validViewer && state.phase === 'blind_decision' && !state.blindNilDecided[viewerSeat],
      blindNilDecided: state.blindNilDecided.slice(),
      isBlindNil: state.isBlindNil.slice(),
      bids: state.bids.slice(),
      bidHistory: state.bidHistory.map(b => Object.assign({}, b)),
      tricksWon: state.tricksWon.slice(),
      hand,
      legalCards: legal,
      handCounts: state.hands.map(h => h.length),
      playedCards,
      currentTrick: state.currentTrick.map(p => ({ seat: p.seat, card: p.card })),
      completedTricks: state.completedTricks.map(t => ({
        no: t.no,
        leadSeat: t.leadSeat,
        plays: t.plays.map(p => ({ seat: p.seat, card: p.card })),
        winner: t.winner
      })),
      voidSuits: state.voidSuits.map(v => v.slice()),
      matchScores: state.matchScores.slice(),
      matchBags: state.matchBags.slice(),
      lastRoundScore: state.lastRoundScore ? JSON.parse(JSON.stringify(state.lastRoundScore)) : null,
      matchWinner: state.matchWinner
    };
  }

  // Network/UI payload sanitizer: builds isolated view and strips secret keys unconditionally.
  function sanitizeStateForPlayer(state, playerId) {
    const vs = createVisibleState(state, playerId);
    const out = Object.assign({}, vs, {
      seq: Number.isInteger(state.seq) ? state.seq : 0,
      controllerEpoch: Number.isInteger(state.controllerEpoch) ? state.controllerEpoch : 0
    });
    for (const k of Object.keys(out)) {
      if (SECRET_KEYS.has(k)) delete out[k];
    }
    return out;
  }

  function verifyConservation(state) {
    const expected = new Set(deckForRules(state.rules));
    const seen = new Set();
    const add = c => {
      if (!expected.has(c) || seen.has(c)) return false;
      seen.add(c);
      return true;
    };
    for (const h of state.hands) for (const c of h) if (!add(c)) return false;
    for (const p of state.currentTrick) if (!add(p.card)) return false;
    for (const tr of state.completedTricks) for (const p of tr.plays) if (!add(p.card)) return false;
    return seen.size === 52;
  }

  // ---- SPADES-RECORD v1 Export / Strict Import ----
  function exportRecord(state) {
    const r = normalizeRules(state.rules);
    const startScores = state.initialMatchScores || state.matchScores;
    const startBags = state.initialMatchBags || state.matchBags;
    const lines = [
      'SPADES-RECORD v1',
      'RULES: ' + encodeRules(r),
      'DEALER: ' + state.dealer,
      'ROUND: ' + state.roundNo,
      'SCORES: ' + startScores[0] + ',' + startScores[1],
      'BAGS: ' + startBags[0] + ',' + startBags[1]
    ];
    for (let s = 0; s < 4; s++) {
      lines.push(`S${s}: ` + state.initialHands[s].map(c => PC.cardCode(c)).join(' '));
    }
    if (state.syntheticTricks > 0) {
      lines.push(`MIDGAME: ${state.syntheticTricks} ${(state.syntheticWon || [0, 0, 0, 0]).join(',')} ${state.syntheticLead != null ? state.syntheticLead : 0} ${state.syntheticBroken ? 1 : 0}`);
    }
    const bnList = [];
    for (let i = 1; i <= 4; i++) {
      const s = (state.dealer + i) & 3;
      if (state.blindDecisions[s]) bnList.push(`${s}=${state.blindDecisions[s].blindNil ? 1 : 0}`);
    }
    if (bnList.length) lines.push('BLIND: ' + bnList.join(' '));
    if (state.bidHistory.length) {
      lines.push('BIDS: ' + state.bidHistory.map(b => `${b.seat}=${b.blindNil ? 'BN' : b.bid}`).join(' '));
    }
    for (const tr of state.completedTricks) {
      lines.push(`T${tr.no}: ` + tr.plays.map(p => `${p.seat}=${PC.cardCode(p.card)}`).join(' '));
    }
    if (state.currentTrick.length) {
      lines.push(`T${state.trickNo}: ` + state.currentTrick.map(p => `${p.seat}=${PC.cardCode(p.card)}`).join(' '));
    }
    return lines.join('\n');
  }

  function importRecord(text) {
    if (typeof text !== 'string' || !text.trim()) throw new Error('Empty record text');
    const lines = text.replaceAll('\r\n', '\n').split('\n').map(l => l.trim()).filter(Boolean);
    if (lines[0] !== 'SPADES-RECORD v1') throw new Error('Invalid header: expected SPADES-RECORD v1');

    let rules = normalizeRules(DEFAULT_RULES);
    let dealer = 3;
    let roundNo = 1;
    let matchScores = [0, 0];
    let matchBags = [0, 0];
    const initialHands = [null, null, null, null];
    const blindEntries = [];
    const bidEntries = [];
    const trickPlays = [];
    let midgameMeta = null;

    for (let i = 1; i < lines.length; i++) {
      const line = lines[i];
      if (line.startsWith('RULES:')) rules = decodeRules(line.slice(6).trim());
      else if (line.startsWith('DEALER:')) {
        const raw = line.slice(7).trim();
        dealer = raw === '' ? NaN : Number(raw);
      }
      else if (line.startsWith('ROUND:')) roundNo = Math.max(1, Number(line.slice(6).trim()) || 1);
      else if (line.startsWith('MIDGAME:')) {
        const parts = line.slice(8).trim().split(/\s+/);
        const synCount = parts[0] ? Number(parts[0]) : NaN;
        const synWon = (parts[1] || '0,0,0,0').split(',').map(x => (x === '' ? NaN : Number(x)));
        const synLead = (parts[2] != null && parts[2] !== '') ? Number(parts[2]) : NaN;
        const synBroken = parts[3] === '1';
        if (Number.isInteger(synCount) && synCount > 0 && synWon.length === 4 && synWon.every(Number.isInteger)) {
          midgameMeta = { count: synCount, won: synWon, lead: (Number.isInteger(synLead) && synLead >= 0 && synLead <= 3) ? synLead : 0, broken: synBroken };
        }
      }
      else if (line.startsWith('SCORES:')) {
        const parts = line.slice(7).split(',').map(x => Number(x.trim()));
        if (parts.length !== 2 || !parts.every(Number.isFinite)) throw new Error('Invalid SCORES');
        matchScores = [nz(Math.trunc(parts[0])), nz(Math.trunc(parts[1]))];
      } else if (line.startsWith('BAGS:')) {
        const parts = line.slice(5).split(',').map(x => Number(x.trim()));
        if (parts.length !== 2 || !parts.every(x => Number.isInteger(x) && x >= 0)) throw new Error('Invalid BAGS');
        matchBags = [nz(parts[0]), nz(parts[1])];
      } else if (/^S[0-3]:/.test(line)) {
        const s = Number(line[1]);
        const toks = line.slice(3).trim().split(/\s+/).filter(Boolean);
        initialHands[s] = toks.map(tok => {
          const id = PC.parseCard(tok);
          if (id < 0) throw new Error('Unknown card token: ' + tok);
          return id;
        });
      } else if (line.startsWith('BLIND:')) {
        const toks = line.slice(6).trim().split(/\s+/).filter(Boolean);
        for (const tok of toks) {
          const m = /^([0-3])=([01])$/.exec(tok);
          if (!m) throw new Error('Invalid BLIND entry: ' + tok);
          blindEntries.push({ seat: Number(m[1]), blindNil: m[2] === '1' });
        }
      } else if (line.startsWith('BIDS:')) {
        const toks = line.slice(5).trim().split(/\s+/).filter(Boolean);
        for (const tok of toks) {
          const m = /^([0-3])=(BN|\d{1,2})$/.exec(tok);
          if (!m) throw new Error('Invalid BIDS entry: ' + tok);
          bidEntries.push({ seat: Number(m[1]), raw: m[2] });
        }
      } else if (/^T\d{1,2}:/.test(line)) {
        const colon = line.indexOf(':');
        const toks = line.slice(colon + 1).trim().split(/\s+/).filter(Boolean);
        for (const tok of toks) {
          const m = /^([0-3])=(.+)$/.exec(tok);
          if (!m) throw new Error('Invalid play entry: ' + tok);
          const id = PC.parseCard(m[2]);
          if (id < 0) throw new Error('Invalid play card: ' + m[2]);
          trickPlays.push({ seat: Number(m[1]), card: id });
        }
      }
    }

    if (!Number.isInteger(dealer) || dealer < 0 || dealer > 3) throw new Error('Invalid DEALER');
    const expectedDeck = new Set(deckForRules(rules));
    const seen = new Set();
    for (let s = 0; s < 4; s++) {
      if (!Array.isArray(initialHands[s]) || initialHands[s].length !== 13) {
        throw new Error(`Seat ${s} must have exactly 13 cards`);
      }
      for (const c of initialHands[s]) {
        if (!expectedDeck.has(c)) throw new Error('Card not valid for deck mode: ' + PC.cardCode(c));
        seen.add(c);
      }
    }
    if (seen.size !== 52) throw new Error('Record deck must contain 52 unique valid cards');

    const st = createRound({ rules, dealer, roundNo, hands: initialHands, matchScores, matchBags });
    if (st.phase === 'blind_decision') {
      for (const be of blindEntries) {
        submitBlindNil(st, be.seat, be.blindNil);
      }
    }
    for (const bi of bidEntries) {
      if (bi.raw === 'BN') continue; // already applied via BLIND
      submitBid(st, bi.seat, Number(bi.raw));
    }
    let playStart = 0;
    if (midgameMeta && trickPlays.length >= midgameMeta.count * 4) {
      const synCount = midgameMeta.count;
      const wQueue = [];
      for (let s = 0; s < 4; s++) {
        for (let k = 0; k < (midgameMeta.won[s] || 0); k++) wQueue.push(s);
      }
      while (wQueue.length < synCount) wQueue.push(0);
      for (let t = 0; t < synCount; t++) {
        const chunk = trickPlays.slice(t * 4, t * 4 + 4);
        for (const pl of chunk) {
          const idx = st.hands[pl.seat].indexOf(pl.card);
          if (idx < 0) throw new Error('Midgame card not in seat hand: ' + PC.cardCode(pl.card));
          st.hands[pl.seat].splice(idx, 1);
        }
        const winner = wQueue[t];
        st.completedTricks.push({ no: t + 1, leadSeat: winner, plays: chunk, winner });
      }
      st.tricksWon = midgameMeta.won.slice();
      st.trickNo = synCount + 1;
      st.leadSeat = midgameMeta.lead;
      st.turn = midgameMeta.lead;
      st.spadesBroken = midgameMeta.broken;
      st.syntheticTricks = synCount;
      st.syntheticWon = midgameMeta.won.slice();
      st.syntheticLead = midgameMeta.lead;
      st.syntheticBroken = midgameMeta.broken;
      playStart = synCount * 4;
    }
    for (let i = playStart; i < trickPlays.length; i++) {
      const pl = trickPlays[i];
      playCard(st, pl.seat, pl.card);
    }
    return st;
  }

  // ---- 10 Classic Verified Spades Strategy / Nil / Trump / JJDD Puzzles ----
  function fillRemainingHands(fixed, rules) {
    const deck = deckForRules(rules);
    const used = new Set();
    for (let s = 0; s < 4; s++) {
      for (const c of (fixed[s] || [])) {
        if (used.has(c)) throw new Error('Duplicate card in puzzle setup: ' + PC.cardCode(c));
        used.add(c);
      }
    }
    const rest = deck.filter(c => !used.has(c));
    const hands = [0, 1, 2, 3].map(s => (fixed[s] || []).slice());
    let ptr = 0;
    for (let s = 0; s < 4; s++) {
      while (hands[s].length < 13) hands[s].push(rest[ptr++]);
    }
    return hands;
  }

  function makeMidgamePuzzle(spec) {
    const rules = normalizeRules(spec.rules || DEFAULT_RULES);
    const deck = deckForRules(rules);
    const parseList = arr => arr.map(t => PC.parseCard(t));
    const h0 = parseList(spec.hands[0]);
    const h1 = parseList(spec.hands[1]);
    const h2 = parseList(spec.hands[2]);
    const h3 = parseList(spec.hands[3]);
    const cur = (spec.currentTrick || []).map(p => ({ seat: p.seat, card: PC.parseCard(p.card) }));
    const used = new Set([...h0, ...h1, ...h2, ...h3, ...cur.map(p => p.card)]);
    const remaining = deck.filter(c => !used.has(c));
    // Pack remaining cards into completed prior tricks (won as specified in tricksWon)
    const completedTricks = [];
    const trickCount = remaining.length / 4;
    if (!Number.isInteger(trickCount)) throw new Error('Puzzle ' + spec.id + ' card count invalid');
    let p = 0;
    // Distribute winners to match spec.tricksWon
    const wQueue = [];
    for (let s = 0; s < 4; s++) {
      for (let k = 0; k < (spec.tricksWon[s] || 0); k++) wQueue.push(s);
    }
    while (wQueue.length < trickCount) wQueue.push(0);
    for (let t = 0; t < trickCount; t++) {
      const winner = wQueue[t];
      completedTricks.push({
        no: t + 1,
        leadSeat: winner,
        plays: [0, 1, 2, 3].map(s => ({ seat: s, card: remaining[p++] })),
        winner
      });
    }
    const hands = [h0, h1, h2, h3].map(h => sortCards(h, 'suit', rules));
    const initialHands = [0, 1, 2, 3].map(s => {
      const cards = hands[s].slice();
      for (const c of cur) if (c.seat === s) cards.push(c.card);
      for (const tr of completedTricks) for (const pl of tr.plays) if (pl.seat === s) cards.push(pl.card);
      return sortCards(cards, 'suit', rules);
    });
    const st = {
      rules,
      deckIds: deck,
      phase: spec.phase || 'playing',
      dealer: spec.dealer != null ? spec.dealer : 3,
      roundNo: 1,
      turn: spec.turn != null ? spec.turn : 0,
      leadSeat: cur.length ? cur[0].seat : (spec.turn != null ? spec.turn : 0),
      trickNo: trickCount + 1,
      spadesBroken: Boolean(spec.spadesBroken),
      hands,
      initialHands,
      blindNilDecided: [true, true, true, true],
      isBlindNil: spec.isBlindNil ? spec.isBlindNil.slice() : [false, false, false, false],
      blindDecisions: rules.blindNil
        ? [0, 1, 2, 3].map(s => ({ seat: s, blindNil: Boolean(spec.isBlindNil && spec.isBlindNil[s]) }))
        : [null, null, null, null],
      bids: spec.bids.slice(),
      bidHistory: spec.bids.map((b, s) => ({ seat: s, bid: b, blindNil: Boolean(spec.isBlindNil && spec.isBlindNil[s]) })),
      tricksWon: spec.tricksWon.slice(),
      currentTrick: cur,
      completedTricks,
      voidSuits: spec.voidSuits || [
        [false, false, false, false],
        [false, false, false, false],
        [false, false, false, false],
        [false, false, false, false]
      ],
      matchScores: spec.matchScores ? spec.matchScores.slice() : [120, 120],
      matchBags: spec.matchBags ? spec.matchBags.slice() : [0, 0],
      initialMatchScores: spec.matchScores ? spec.matchScores.slice() : [120, 120],
      initialMatchBags: spec.matchBags ? spec.matchBags.slice() : [0, 0],
      lastRoundScore: null,
      matchWinner: null,
      seq: 0,
      controllerEpoch: 0,
      processedReqIds: [],
      syntheticTricks: trickCount,
      syntheticWon: spec.tricksWon.slice(),
      syntheticLead: cur.length ? cur[0].seat : (spec.turn != null ? spec.turn : 0),
      syntheticBroken: Boolean(spec.spadesBroken)
    };
    if (!verifyConservation(st)) throw new Error('Puzzle conservation failed: ' + spec.id);
    return st;
  }

  const PUZZLES = [
    {
      id: 'p1-nil-cover',
      titleKey: 'pz1Title', descKey: 'pz1Desc', hintKey: 'pz1Hint',
      build() {
        return makeMidgamePuzzle({
          id: 'p1-nil-cover',
          hands: [
            ['HQ', 'H2', 'C4', 'D3'],
            ['C9', 'D7', 'S6'],
            ['C2', 'D2', 'S2'],
            ['C8', 'D6', 'S5']
          ],
          currentTrick: [{ seat: 1, card: 'H9' }, { seat: 2, card: 'H10' }, { seat: 3, card: 'H4' }],
          bids: [5, 4, 0, 4],
          tricksWon: [4, 2, 0, 3],
          turn: 0, spadesBroken: false
        });
      },
      goal: { type: 'play', cards: ['HQ'] }
    },
    {
      id: 'p2-set-opponent-nil',
      titleKey: 'pz2Title', descKey: 'pz2Desc', hintKey: 'pz2Hint',
      build() {
        return makeMidgamePuzzle({
          id: 'p2-set-opponent-nil',
          hands: [
            ['C3', 'CA', 'D9'],
            ['C8', 'D4', 'S4'],
            ['CK', 'D5', 'H6'],
            ['C6', 'D2', 'H3']
          ],
          currentTrick: [],
          bids: [4, 5, 3, 0],
          tricksWon: [4, 4, 2, 0],
          turn: 0, spadesBroken: true
        });
      },
      goal: { type: 'play', cards: ['C3'] }
    },
    {
      id: 'p3-avoid-sandbags',
      titleKey: 'pz3Title', descKey: 'pz3Desc', hintKey: 'pz3Hint',
      build() {
        return makeMidgamePuzzle({
          id: 'p3-avoid-sandbags',
          hands: [
            ['DA', 'D2', 'H5'],
            ['C7', 'H8'],
            ['C4', 'H4'],
            ['C3', 'H2']
          ],
          currentTrick: [{ seat: 1, card: 'D10' }, { seat: 2, card: 'D6' }, { seat: 3, card: 'DJ' }],
          bids: [3, 3, 3, 3],
          tricksWon: [4, 2, 3, 1],
          matchScores: [340, 310],
          matchBags: [9, 2],
          turn: 0, spadesBroken: true
        });
      },
      goal: { type: 'play', cards: ['D2'] }
    },
    {
      id: 'p4-make-contract',
      titleKey: 'pz4Title', descKey: 'pz4Desc', hintKey: 'pz4Hint',
      build() {
        return makeMidgamePuzzle({
          id: 'p4-make-contract',
          hands: [
            ['SA', 'C2', 'D3'],
            ['S5', 'D7'],
            ['S4', 'D4'],
            ['SQ', 'D5']
          ],
          currentTrick: [{ seat: 1, card: 'HK' }, { seat: 2, card: 'H5' }, { seat: 3, card: 'H9' }],
          bids: [4, 3, 3, 3],
          tricksWon: [3, 3, 3, 1],
          matchScores: [420, 410],
          turn: 0, spadesBroken: true
        });
      },
      goal: { type: 'play', cards: ['SA'] }
    },
    {
      id: 'p5-break-spades',
      titleKey: 'pz5Title', descKey: 'pz5Desc', hintKey: 'pz5Hint',
      build() {
        return makeMidgamePuzzle({
          id: 'p5-break-spades',
          hands: [
            ['S4', 'SK', 'C3', 'D5'],
            ['C7', 'D6', 'S7'],
            ['C5', 'D4', 'S3'],
            ['C2', 'D3', 'S2']
          ],
          currentTrick: [{ seat: 1, card: 'HA' }, { seat: 2, card: 'H3' }, { seat: 3, card: 'H2' }],
          bids: [4, 3, 3, 3],
          tricksWon: [2, 3, 2, 2],
          turn: 0, spadesBroken: false
        });
      },
      goal: { type: 'play', cards: ['S4'] }
    },
    {
      id: 'p6-pull-trump',
      titleKey: 'pz6Title', descKey: 'pz6Desc', hintKey: 'pz6Hint',
      build() {
        return makeMidgamePuzzle({
          id: 'p6-pull-trump',
          hands: [
            ['SA', 'SK', 'HA'],
            ['S8', 'H7', 'C4'],
            ['S3', 'H2', 'D2'],
            ['SQ', 'H3', 'C2']
          ],
          currentTrick: [],
          bids: [4, 3, 3, 3],
          tricksWon: [3, 3, 2, 2],
          turn: 0, spadesBroken: true
        });
      },
      goal: { type: 'play', cards: ['SA', 'SK'] }
    },
    {
      id: 'p7-nil-bid-eval',
      titleKey: 'pz7Title', descKey: 'pz7Desc', hintKey: 'pz7Hint',
      build() {
        const rules = normalizeRules(DEFAULT_RULES);
        const h0 = ['S2', 'S4', 'H2', 'H3', 'H6', 'D2', 'D4', 'D5', 'D8', 'C2', 'C3', 'C5', 'C7'].map(t => PC.parseCard(t));
        const hands = fillRemainingHands([h0, [], [], []], rules);
        const st = createRound({ rules, dealer: 3, hands, matchScores: [150, 180], matchBags: [1, 2] });
        return st;
      },
      goal: { type: 'bid', bid: 0 }
    },
    {
      id: 'p8-slough-danger',
      titleKey: 'pz8Title', descKey: 'pz8Desc', hintKey: 'pz8Hint',
      build() {
        return makeMidgamePuzzle({
          id: 'p8-slough-danger',
          hands: [
            ['HK', 'H3', 'D2', 'S2'],
            ['H7', 'D6', 'S7'],
            ['H4', 'D4', 'S3'],
            ['H5', 'D3', 'S4']
          ],
          currentTrick: [{ seat: 1, card: 'C9' }, { seat: 2, card: 'CA' }, { seat: 3, card: 'C3' }],
          bids: [0, 4, 5, 4],
          tricksWon: [0, 2, 5, 2],
          turn: 0, spadesBroken: true
        });
      },
      goal: { type: 'play', cards: ['HK'] }
    },
    {
      id: 'p9-jjdd-boss',
      titleKey: 'pz9Title', descKey: 'pz9Desc', hintKey: 'pz9Hint',
      build() {
        return makeMidgamePuzzle({
          id: 'p9-jjdd-boss',
          rules: RULE_PRESETS.jjdd,
          hands: [
            ['JB', 'SA', 'H4'],
            ['S9', 'H7'],
            ['S5', 'H3'],
            ['SK', 'H5']
          ],
          currentTrick: [{ seat: 1, card: 'D2' }, { seat: 2, card: 'S3' }, { seat: 3, card: 'S2' }],
          bids: [4, 3, 3, 3],
          tricksWon: [3, 3, 2, 2],
          turn: 0, spadesBroken: true
        });
      },
      goal: { type: 'play', cards: ['JB'] }
    },
    {
      id: 'p10-exact-endgame',
      titleKey: 'pz10Title', descKey: 'pz10Desc', hintKey: 'pz10Hint',
      build() {
        return makeMidgamePuzzle({
          id: 'p10-exact-endgame',
          hands: [
            ['SA', 'C2'],
            ['S7', 'CK'],
            ['S3', 'C4'],
            ['SQ', 'CA']
          ],
          currentTrick: [],
          bids: [4, 3, 3, 3],
          tricksWon: [3, 4, 3, 1],
          matchScores: [450, 430],
          matchBags: [8, 1],
          turn: 0, spadesBroken: true
        });
      },
      goal: { type: 'play', cards: ['SA'] }
    }
  ];

  const api = {
    STANDARD_DECK,
    JJDD_DECK,
    DEFAULT_RULES,
    RULE_PRESETS,
    nz,
    teamOf,
    partnerOf,
    nextSeat,
    normalizeRules,
    encodeRules,
    decodeRules,
    deckForRules,
    effSuit,
    cardPower,
    isTrump,
    sortCards,
    mulberry32,
    shuffleDeck,
    cloneState,
    createRound,
    getLegalCards,
    getTrickWinner,
    scoreTeam,
    scoreRound,
    submitBlindNil,
    submitBid,
    playCard,
    playRemoteCard,
    applyAction,
    createVisibleState,
    sanitizeStateForPlayer,
    verifyConservation,
    exportRecord,
    importRecord,
    PUZZLES
  };

  root.SpadesCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
