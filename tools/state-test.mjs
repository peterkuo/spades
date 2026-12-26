// 1,000-game headless state-machine & invariant stress test for Spades Classic
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { runStressTest } from '../../webapp-kit/tools/shared-invariants.mjs';

const require = createRequire(import.meta.url);
const C = require('../spades-core.js');
const P2P = require('../p2p-net.js');

const RULE_VARIANTS = [
  C.RULE_PRESETS.classic,
  C.RULE_PRESETS.jjdd,
  C.RULE_PRESETS.quick,
  { targetScore: 300, bagPenalty: false, blindNil: true, deckMode: 'standard', allowLeadSpades: true, nilTricksAsBags: false },
  { targetScore: 500, bagPenalty: true, blindNil: true, deckMode: 'jjdd', allowLeadSpades: true, nilTricksAsBags: true }
];

const FORBIDDEN_KEYS = [
  'hands', 'initialHands', 'holeCards', 'seed', 'deck', 'wall', 'stock',
  'uraInd', 'rinshan', 'swapSelected', 'undoStack', 'redoStack',
  'processedReqIds', 'proof', 'eval', 'seenCards'
];

// Pre-flight checks targeting KNOWN_BUGS #15, #17, #19, #20
{
  // #19: filterForSpectator must block private crypto/hand messages even without global MentalPoker
  const savedMP = globalThis.MentalPoker;
  delete globalThis.MentalPoker;
  try {
    assert.equal(P2P.filterForSpectator({ type: 'mp_card_key', scope: 'private', d: '1' }), null);
    assert.equal(P2P.filterForSpectator({ type: 'mp_hand_private', cards: [1] }), null);
    assert.equal(P2P.filterForSpectator({ type: 'mp_key_handover', keys: {} }), null);
    assert.equal(P2P.filterForSpectator({ type: 'private_hand', seat: 0, cards: [1] }), null);
    assert.equal(P2P.filterForSpectator({ type: 'blind_nil_private', seat: 0 }), null);
    assert.ok(P2P.filterForSpectator({ type: 'game_play', seat: 0, card: 1 }) !== null);
  } finally {
    if (savedMP !== undefined) globalThis.MentalPoker = savedMP;
  }

  // #20: null / '' / false viewerSeat must NOT coerce to seat 0
  const st0 = C.createRound({ rules: C.RULE_PRESETS.classic, dealer: 3, rng: C.mulberry32(7) });
  for (const badViewer of [null, '', false, -1, 4, NaN]) {
    const vs = C.createVisibleState(st0, badViewer);
    assert.equal(vs.hand.length, 0, `Bad viewer ${String(badViewer)} must see 0 cards`);
    assert.equal(vs.isBlindHidden, false);
  }

  // #17 / #20: empty DEALER must be rejected by importRecord
  const rec = C.exportRecord(st0).replace(/DEALER:\s*3/, 'DEALER:');
  assert.throws(() => C.importRecord(rec), 'Empty DEALER must throw');

  // #6: createRound and cloneState share identical JSON key shape
  assert.equal(JSON.stringify(C.cloneState(st0)), JSON.stringify(st0));
}

function getCardTotal(state) {
  let n = 0;
  for (let s = 0; s < 4; s++) n += state.hands[s].length;
  n += state.currentTrick.length;
  for (let i = 0; i < state.completedTricks.length; i++) n += state.completedTricks[i].plays.length;
  return n;
}

const adapter = {
  createGame(seed) {
    const rng = C.mulberry32(seed);
    const rules = RULE_VARIANTS[seed % RULE_VARIANTS.length];
    const startScores = seed % 5 === 0
      ? [440 + Math.floor(rng() * 70), 440 + Math.floor(rng() * 70)]
      : [Math.floor(rng() * 350), Math.floor(rng() * 350)];
    const startBags = [Math.floor(rng() * 10), Math.floor(rng() * 10)];
    return C.createRound({ rules, dealer: seed % 4, roundNo: (seed % 7) + 1, matchScores: startScores, matchBags: startBags, rng });
  },

  getTotalResources(state) {
    return getCardTotal(state);
  },

  isGameOver(state) {
    return state.phase === 'round_end' || state.phase === 'match_end';
  },

  getCurrentActor(state) {
    return state.turn;
  },

  generateRandomAction(state, actorId, rngSeed) {
    const rng = C.mulberry32(rngSeed);
    if (state.phase === 'blind_decision') {
      return { type: 'blind_nil', seat: actorId, blindNil: rng() < 0.12 };
    }
    if (state.phase === 'bidding') {
      return { type: 'bid', seat: actorId, bid: rng() < 0.12 ? 0 : (1 + Math.floor(rng() * 5)) };
    }
    const legal = C.getLegalCards(state, actorId);
    assert.ok(legal.length > 0, `No legal cards for seat ${actorId}`);
    return { type: 'play', seat: actorId, card: legal[Math.floor(rng() * legal.length)] };
  },

  applyAction(state, action) {
    return C.applyAction(state, action);
  },

  simulateReconnectTakeover(state, actorId) {
    const prevEpoch = state.controllerEpoch || 0;
    const next = C.cloneState(state);
    next.controllerEpoch = prevEpoch + 1;
    next.seq = (next.seq || 0) + 1;

    // Verify stale-epoch action is rejected cleanly without mutating state (#3)
    const staleAttempt = C.applyAction(next, {
      type: 'bid',
      seat: actorId,
      bid: 1,
      controllerEpoch: prevEpoch,
      seq: next.seq + 1
    });
    assert.equal(JSON.stringify(staleAttempt), JSON.stringify(next), 'Stale controllerEpoch action must be discarded');
    return next;
  },

  serialize(state) {
    return JSON.stringify(state);
  },

  deserialize(raw) {
    return JSON.parse(raw);
  },

  sanitizeStateForPlayer(state, actorId) {
    return C.sanitizeStateForPlayer(state, actorId);
  },

  deriveUIState(state, actorId) {
    const vs = C.createVisibleState(state, actorId);
    const san = C.sanitizeStateForPlayer(state, actorId);
    const legal = state.phase === 'playing' && actorId >= 0 ? C.getLegalCards(state, actorId) : [];
    const previewScore = C.scoreRound(state);
    return { vs, san, legal, previewScore };
  },

  checkCustomInvariants(state) {
    assert.ok(C.verifyConservation(state), '52-card conservation failed');

    const wonSum = state.tricksWon[0] + state.tricksWon[1] + state.tricksWon[2] + state.tricksWon[3];
    assert.equal(wonSum, state.completedTricks.length, 'tricksWon sum mismatch');

    for (const v of [state.matchScores[0], state.matchScores[1], state.matchBags[0], state.matchBags[1]]) {
      assert.equal(Number.isInteger(v), true, `Non-integer score/bag: ${v}`);
      assert.equal(Object.is(v, -0), false, 'Detected -0 in score/bag');
    }
    if (state.rules.bagPenalty) {
      assert.ok(state.matchBags[0] >= 0 && state.matchBags[0] <= 9, `Invalid NS bags: ${state.matchBags[0]}`);
      assert.ok(state.matchBags[1] >= 0 && state.matchBags[1] <= 9, `Invalid EW bags: ${state.matchBags[1]}`);
    }
    assert.equal(Number.isInteger(state.seq) && state.seq >= 0, true, 'Invalid seq');
    assert.equal(Number.isInteger(state.controllerEpoch) && state.controllerEpoch >= 0, true, 'Invalid controllerEpoch');
    assert.ok(Array.isArray(state.processedReqIds) && state.processedReqIds.length <= 256, 'processedReqIds unbounded');

    // Verify sanitization strips every forbidden key & isolates blind/spectator views
    for (const viewer of [-1, state.turn >= 0 ? state.turn : 0]) {
      const san = C.sanitizeStateForPlayer(state, viewer);
      for (const k of FORBIDDEN_KEYS) {
        assert.equal(Object.prototype.hasOwnProperty.call(san, k), false, `Sanitized payload leaked key ${k}`);
      }
      if (viewer === -1) assert.equal(san.hand.length, 0, 'Spectator must receive empty hand');
      else if (state.phase === 'blind_decision' && !state.blindNilDecided[viewer]) {
        assert.equal(san.hand.length, 0, 'Undecided blind nil viewer must receive empty hand');
      } else {
        assert.deepEqual(san.hand, state.hands[viewer], 'Viewer hand must match own seat only');
      }
    }

    // Terminal guards (#5, #15)
    if (state.phase === 'round_end' || state.phase === 'match_end') {
      assert.equal(wonSum, 13, 'Terminal round must total 13 tricks');
      assert.equal(state.turn, -1, 'Terminal turn must be -1');
      assert.ok(state.lastRoundScore && state.lastRoundScore.length === 2, 'Missing lastRoundScore');

      // #15: duplicate reqId / stale seq / stale epoch checked BEFORE terminal phase without error
      if (state.processedReqIds.length > 0) {
        const dupReq = state.processedReqIds[state.processedReqIds.length - 1];
        const afterDup = C.applyAction(state, { type: 'play', seat: 0, card: 0, reqId: dupReq });
        assert.equal(JSON.stringify(afterDup), JSON.stringify(state));
      }
      const afterStale = C.applyAction(state, { type: 'play', seat: 0, card: 0, seq: Math.max(0, state.seq - 1) });
      assert.equal(JSON.stringify(afterStale), JSON.stringify(state));

      // Direct engine calls still throw on terminal state
      assert.throws(() => C.playCard(state, 0, 0));
      assert.throws(() => C.submitBid(state, 0, 3));

      // Record export/import round-trip check on every 20th round
      if (state.roundNo === 1 && state.seq % 20 === 0) {
        const rec = C.exportRecord(state);
        const restored = C.importRecord(rec);
        assert.equal(restored.phase, state.phase);
        assert.deepEqual(restored.matchScores, state.matchScores);
        assert.deepEqual(restored.matchBags, state.matchBags);
        assert.deepEqual(restored.tricksWon, state.tricksWon);
      }
    }
  },

  cleanup() {
    global.gc?.();
  }
};

runStressTest(adapter, {
  games: 1000,
  maxActionsPerGame: 80,
  baseSeed: 20261226,
  allowedStates: ['blind_decision', 'bidding', 'playing', 'round_end', 'match_end'],
  allowNegativeChips: true,
  maxHeapGrowthMB: 50,
  label: 'spades'
});
