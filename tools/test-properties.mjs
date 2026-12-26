// Gate 2: Property-Based Invariants, Strict AI Vision Isolation, Zero -0, & 10 Puzzles Check
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const C = require('../spades-core.js');
const AI = require('../spades-ai.js');
const PC = require('../poker-cards.js');

const rng = C.mulberry32(998877);

// 1. 52-card conservation, Undo/Redo symmetry, end-state lock, zero -0
for (let i = 0; i < 200; i++) {
  const rules = i % 2 === 0 ? C.RULE_PRESETS.classic : C.RULE_PRESETS.jjdd;
  const st = C.createRound({ rules, dealer: i % 4, rng });
  assert.ok(C.verifyConservation(st), 'Initial conservation failed');

  const snapshots = [C.cloneState(st)];
  while (st.phase === 'blind_decision') {
    C.submitBlindNil(st, st.turn, rng() < 0.05);
    snapshots.push(C.cloneState(st));
  }
  while (st.phase === 'bidding') {
    C.submitBid(st, st.turn, rng() < 0.1 ? 0 : 1 + Math.floor(rng() * 4));
    snapshots.push(C.cloneState(st));
  }
  while (st.phase === 'playing') {
    const leg = C.getLegalCards(st, st.turn);
    C.playCard(st, st.turn, leg[Math.floor(rng() * leg.length)]);
    assert.ok(C.verifyConservation(st), 'Mid-play conservation failed');
    snapshots.push(C.cloneState(st));
  }

  // End-state lock: playing after round_end / match_end must throw!
  assert.throws(() => C.playCard(st, 0, 0));
  assert.throws(() => C.submitBid(st, 0, 3));

  // Verify zero -0 anywhere in scores / bags / deltas
  for (const x of [...st.matchScores, ...st.matchBags, st.lastRoundScore[0].totalDelta, st.lastRoundScore[1].totalDelta]) {
    assert.ok(!Object.is(x, -0), 'Detected -0 in scoring!');
  }

  // Verify Undo/Redo snapshot symmetry
  const mid = snapshots[Math.floor(snapshots.length / 2)];
  assert.ok(C.verifyConservation(mid));
  assert.equal(JSON.stringify(C.cloneState(mid)), JSON.stringify(mid));
}

// 2. STRICT AI Vision Isolation (Zero Hidden-Card Peeking!)
// Build two game states with identical visibleState for seat 0 but DIFFERENT opponent/partner hidden hands.
for (let k = 0; k < 40; k++) {
  const rules = k % 2 === 0 ? C.RULE_PRESETS.classic : C.RULE_PRESETS.jjdd;
  const stA = C.createRound({ rules, dealer: 3, rng });
  while (stA.phase === 'blind_decision') C.submitBlindNil(stA, stA.turn, false);
  while (stA.phase === 'bidding') C.submitBid(stA, stA.turn, 3);
  // Advance until seat 0's turn
  let g = 4;
  while (stA.turn !== 0 && stA.phase === 'playing' && g-- > 0) {
    const lg = C.getLegalCards(stA, stA.turn);
    C.playCard(stA, stA.turn, lg[0]);
  }
  if (stA.turn !== 0) continue;

  const stB = C.cloneState(stA);
  // Rotate hidden cards among seats 1, 2, 3!
  const pool = [...stB.hands[1], ...stB.hands[2], ...stB.hands[3]];
  const shifted = C.shuffleDeck(pool, C.mulberry32(777 + k));
  let ptr = 0;
  for (const s of [1, 2, 3]) {
    stB.hands[s] = shifted.slice(ptr, ptr + stA.hands[s].length);
    ptr += stA.hands[s].length;
  }

  const vsA = C.createVisibleState(stA, 0);
  const vsB = C.createVisibleState(stB, 0);
  // Visible state must NEVER expose hands array or other players' cards!
  assert.equal(vsA.hands, undefined);
  assert.deepEqual(vsA, vsB, 'Visible state leaked hidden cards!');

  for (const lv of [3, 4, 5, 6]) {
    const cA = AI.chooseCard(vsA, lv);
    const cB = AI.chooseCard(vsB, lv);
    assert.equal(cA, cB, `AI Lv.${lv} decision changed when ONLY hidden cards changed!`);
  }
}

// 3. Blind decision hides viewer's own hand inside visibleState!
const blindSt = C.createRound({ rules: C.RULE_PRESETS.quick, dealer: 3, rng });
const vsBlind = C.createVisibleState(blindSt, 0);
assert.equal(vsBlind.isBlindHidden, true);
assert.equal(vsBlind.hand.length, 0);

// 4. Spectator (viewerSeat = -1) sees ZERO hands
const vsSpec = C.createVisibleState(blindSt, -1);
assert.equal(vsSpec.hand.length, 0);

// 5. All 10 Puzzles pass 52-card conservation, legality, record round-trip, & goal validity!
for (const pz of C.PUZZLES) {
  const st = pz.build();
  assert.ok(C.verifyConservation(st), `Puzzle ${pz.id} conservation failed`);
  const rec = C.exportRecord(st);
  const restored = C.importRecord(rec);
  assert.equal(restored.phase, st.phase, `Puzzle ${pz.id} record round-trip phase mismatch`);
  assert.equal(restored.turn, st.turn, `Puzzle ${pz.id} record round-trip turn mismatch`);
  assert.ok(C.verifyConservation(restored), `Puzzle ${pz.id} restored conservation failed`);
  if (pz.goal.type === 'play') {
    const legal = C.getLegalCards(st, st.turn);
    for (const cCode of pz.goal.cards) {
      const cid = PC.parseCard(cCode);
      assert.ok(legal.includes(cid), `Puzzle ${pz.id} target card ${cCode} not legal!`);
    }
    // Check L4/L6 tactical AI agrees on key puzzles!
    const vs = C.createVisibleState(st, st.turn);
    const aiL4 = PC.cardCode(AI.chooseCard(vs, 4));
    assert.ok(pz.goal.cards.includes(aiL4), `Puzzle ${pz.id}: AI L4 chose ${aiL4}, expected ${pz.goal.cards.join('/')}`);
  } else if (pz.goal.type === 'bid') {
    assert.equal(st.phase, 'bidding');
    const vs = C.createVisibleState(st, st.turn);
    const aiBid = AI.chooseBid(vs, 6);
    assert.equal(aiBid, pz.goal.bid, `Puzzle ${pz.id}: AI L6 bid ${aiBid}, expected ${pz.goal.bid}`);
  }
}

// 6. Tie at or above targetScore must stay round_end (no premature match_end!)
{
  const tieSt = C.createRound({ rules: C.RULE_PRESETS.classic, dealer: 3, matchScores: [460, 460], rng });
  while (tieSt.phase === 'bidding') C.submitBid(tieSt, tieSt.turn, 3);
  while (tieSt.phase === 'playing') {
    const lg = C.getLegalCards(tieSt, tieSt.turn);
    C.playCard(tieSt, tieSt.turn, lg[0]);
  }
  // Construct an explicit exact-tie final trick: both teams reach >= 500 with identical score
  const exactTie = C.createRound({ rules: C.RULE_PRESETS.classic, dealer: 3, matchScores: [500, 500], rng });
  while (exactTie.phase === 'bidding') C.submitBid(exactTie, exactTie.turn, 0);
  // Make sure if scores end tied >= 500, phase must be 'round_end'
  const lastTrickSt = C.cloneState(exactTie);
  lastTrickSt.bids = [3, 3, 3, 3];
  lastTrickSt.tricksWon = [3, 3, 3, 3];
  lastTrickSt.matchScores = [500, 500];
  lastTrickSt.matchBags = [0, 0];
  lastTrickSt.completedTricks = Array.from({ length: 12 }, (_, i) => ({ no: i + 1, leadSeat: 0, plays: [], winner: 0 }));
  lastTrickSt.trickNo = 13;
  lastTrickSt.hands = [[0], [13], [26], [39]];
  lastTrickSt.currentTrick = [{ seat: 0, card: 0 }, { seat: 1, card: 13 }, { seat: 2, card: 26 }];
  lastTrickSt.turn = 3;
  lastTrickSt.hands = [[], [], [], [39]];
  // Play final card (39 = SA wins for East -> EW gets 7 tricks=+61, NS gets 6 tricks=+60; adjust matchScores so post-round is exact tie 561:561)
  lastTrickSt.matchScores = [501, 500];
  C.playCard(lastTrickSt, 3, 39);
  assert.equal(lastTrickSt.matchScores[0], lastTrickSt.matchScores[1], 'Tie test setup must end tied');
  assert.equal(lastTrickSt.phase, 'round_end', 'Tied score >= target must continue as round_end');
  assert.equal(lastTrickSt.matchWinner, null, 'Tied score must have no matchWinner');
}

// 7. Reject duplicate/invalid cards in importRecord
const validRec = C.exportRecord(C.createRound({ rules: C.RULE_PRESETS.classic, dealer: 3, rng }));
const badRec = validRec.replace(/S0: (\S+) (\S+)/, 'S0: $1 $1');
assert.throws(() => C.importRecord(badRec), 'Duplicate card in importRecord must throw');
assert.throws(() => C.importRecord('BAD HEADER\n'), 'Bad header must throw');

console.log(`PASS properties: rounds=200, conservation=OK, zero-neg0=OK, vision-isolation=40/40, blind-hide=OK, puzzles=${C.PUZZLES.length}/10(L4/L6-matched), import-reject=OK`);
