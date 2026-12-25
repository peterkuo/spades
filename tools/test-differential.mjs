// Gate 1: Independent Reference Model Differential Test (2,000+ rounds across all rule variants)
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const C = require('../spades-core.js');
const PC = require('../poker-cards.js');

// ---- Independent Reference Model (shares ZERO logic with spades-core.js) ----
function refEffSuit(id, deckMode) {
  if (deckMode === 'jjdd' && (id === 53 || id === 52 || id === 14 || id === 40)) return 3;
  if (id === 53 || id === 52) return 3;
  return Math.floor(id / 13);
}

function refRank(id, deckMode) {
  if (deckMode === 'jjdd') {
    if (id === 53) return 100; // Big Joker
    if (id === 52) return 99;  // Little Joker
    if (id === 14) return 98;  // Diamond 2
    if (id === 40) return 97;  // Spade 2
  }
  const f = id % 13;
  return f === 0 ? 14 : f + 1; // 2..14
}

function refWinner(plays, deckMode) {
  const leadSuit = refEffSuit(plays[0].card, deckMode);
  let win = plays[0];
  for (let i = 1; i < plays.length; i++) {
    const p = plays[i];
    const sW = refEffSuit(win.card, deckMode);
    const sP = refEffSuit(p.card, deckMode);
    if (sP === 3 && sW !== 3) win = p;
    else if (sP === sW && refRank(p.card, deckMode) > refRank(win.card, deckMode)) win = p;
    else if (sW !== 3 && sP === leadSuit && sW !== leadSuit) win = p;
  }
  return win.seat;
}

function refScoreTeam(seats, bids, blindFlags, tricks, prevBags, cfg) {
  let contract = 0, madeTricks = 0, nilDelta = 0, nilTricks = 0;
  for (const s of seats) {
    if (bids[s] === 0) {
      const val = blindFlags[s] ? 200 : 100;
      nilDelta += tricks[s] === 0 ? val : -val;
      nilTricks += tricks[s];
    } else {
      contract += bids[s];
      madeTricks += tricks[s];
    }
  }
  let bidDelta = 0, over = 0;
  if (contract > 0) {
    if (madeTricks >= contract) {
      over = madeTricks - contract;
      bidDelta = contract * 10 + over;
    } else {
      bidDelta = -contract * 10;
    }
  }
  const addedBags = over + (cfg.nilTricksAsBags ? nilTricks : 0);
  const bagSum = prevBags + addedBags;
  const penalties = cfg.bagPenalty ? Math.floor(bagSum / 10) : 0;
  const newBags = cfg.bagPenalty ? bagSum % 10 : bagSum;
  const total = bidDelta + nilDelta - penalties * 100;
  return { total: total === 0 ? 0 : total, newBags: newBags === 0 ? 0 : newBags, penalties };
}

function refLegal(hand, trick, spadesBroken, deckMode, allowLeadSpades) {
  if (trick.length === 0) {
    if (allowLeadSpades || spadesBroken) return hand.slice();
    const nonSp = hand.filter(c => refEffSuit(c, deckMode) !== 3);
    return nonSp.length ? nonSp : hand.slice();
  }
  const ls = refEffSuit(trick[0].card, deckMode);
  const fl = hand.filter(c => refEffSuit(c, deckMode) === ls);
  return fl.length ? fl : hand.slice();
}

const rng = C.mulberry32(20261225);
const variantConfigs = [
  C.RULE_PRESETS.classic,
  C.RULE_PRESETS.jjdd,
  C.RULE_PRESETS.quick,
  { targetScore: 300, bagPenalty: false, blindNil: true, deckMode: 'standard', allowLeadSpades: true, nilTricksAsBags: false },
  { targetScore: 500, bagPenalty: true, blindNil: false, deckMode: 'jjdd', allowLeadSpades: true, nilTricksAsBags: true }
];

let totalRounds = 0;
let bagOutsSeen = 0;
let nilSeen = 0;
let blindNilSeen = 0;
let tieBreaksSeen = 0;

for (let v = 0; v < variantConfigs.length; v++) {
  const rules = C.normalizeRules(variantConfigs[v]);
  const rCode = C.encodeRules(rules);
  assert.deepEqual(C.decodeRules(rCode), rules, 'rules encode/decode mismatch: ' + rCode);

  for (let r = 0; r < 400; r++) {
    const startBags = [Math.floor(rng() * 10), Math.floor(rng() * 10)];
    const startScores = [Math.floor(rng() * 450), Math.floor(rng() * 450)];
    const st = C.createRound({ rules, dealer: r % 4, matchScores: startScores, matchBags: startBags, rng });
    const deckExpected = rules.deckMode === 'jjdd' ? 52 : 52;
    assert.equal(st.deckIds.length, deckExpected);
    assert.equal(new Set(st.deckIds).size, 52);

    // Blind Nil decisions
    if (rules.blindNil) {
      for (let i = 0; i < 4; i++) {
        const s = st.turn;
        const chooseBN = rng() < 0.08;
        if (chooseBN) blindNilSeen++;
        C.submitBlindNil(st, s, chooseBN);
      }
    }
    // Regular bids
    while (st.phase === 'bidding') {
      const s = st.turn;
      const bid = rng() < 0.12 ? 0 : (1 + Math.floor(rng() * 5));
      if (bid === 0) nilSeen++;
      C.submitBid(st, s, bid);
    }

    // Play 13 tricks checking legality & winner against independent reference model
    let brokenRef = false;
    const tricksRef = [0, 0, 0, 0];
    while (st.phase === 'playing') {
      const s = st.turn;
      const legActual = C.getLegalCards(st, s).slice().sort((a, b) => a - b);
      const legRef = refLegal(st.hands[s], st.currentTrick, brokenRef, rules.deckMode, rules.allowLeadSpades).sort((a, b) => a - b);
      assert.deepEqual(legActual, legRef, `Legality mismatch v=${v} r=${r} s=${s}`);

      const pick = legActual[Math.floor(rng() * legActual.length)];
      if (refEffSuit(pick, rules.deckMode) === 3) brokenRef = true;
      const preLen = st.completedTricks.length;
      C.playCard(st, s, pick);
      if (st.completedTricks.length > preLen) {
        const done = st.completedTricks[st.completedTricks.length - 1];
        const wRef = refWinner(done.plays, rules.deckMode);
        assert.equal(done.winner, wRef, `Winner mismatch v=${v} r=${r} t=${done.no}`);
        tricksRef[wRef]++;
      }
    }

    // Verify end phase & terminal invariants
    assert.ok(st.phase === 'round_end' || st.phase === 'match_end');
    assert.equal(st.tricksWon.reduce((a, b) => a + b, 0), 13, 'Tricks must sum to 13');
    assert.deepEqual(st.tricksWon, tricksRef);

    // Compare team scoring against independent reference model
    const ref0 = refScoreTeam([0, 2], st.bids, st.isBlindNil, tricksRef, startBags[0], rules);
    const ref1 = refScoreTeam([1, 3], st.bids, st.isBlindNil, tricksRef, startBags[1], rules);
    assert.equal(st.lastRoundScore[0].totalDelta, ref0.total, `Team 0 delta mismatch v=${v} r=${r}`);
    assert.equal(st.lastRoundScore[1].totalDelta, ref1.total, `Team 1 delta mismatch v=${v} r=${r}`);
    assert.equal(st.matchBags[0], ref0.newBags, `Team 0 bags mismatch v=${v} r=${r}`);
    assert.equal(st.matchBags[1], ref1.newBags, `Team 1 bags mismatch v=${v} r=${r}`);
    bagOutsSeen += ref0.penalties + ref1.penalties;

    if (Math.max(st.matchScores[0], st.matchScores[1]) >= rules.targetScore && st.matchScores[0] === st.matchScores[1]) {
      assert.equal(st.phase, 'round_end', 'Tied >= target must continue playing!');
      tieBreaksSeen++;
    } else if (Math.max(st.matchScores[0], st.matchScores[1]) >= rules.targetScore) {
      assert.equal(st.phase, 'match_end');
      assert.equal(st.matchWinner, st.matchScores[0] > st.matchScores[1] ? 0 : 1);
    }

    // Check SPADES-RECORD v1 export/import round-trip on every 10th round
    if (r % 10 === 0) {
      const rec = C.exportRecord(st);
      const back = C.importRecord(rec);
      assert.equal(back.phase, st.phase);
      assert.deepEqual(back.matchScores, st.matchScores);
      assert.deepEqual(back.matchBags, st.matchBags);
      assert.deepEqual(back.tricksWon, st.tricksWon);
    }
    totalRounds++;
  }
}

// Explicit JJDD trump ladder check: JR > JB > ♦2 > ♠2 > ♠A > ♠K > ... > ♠3
const jjdd = C.RULE_PRESETS.jjdd;
const ladder = ['JR', 'JB', 'D2', 'S2', 'SA', 'SK', 'S3'].map(c => PC.parseCard(c));
for (let i = 0; i < ladder.length - 1; i++) {
  const w = C.getTrickWinner([{ seat: 0, card: ladder[i + 1] }, { seat: 1, card: ladder[i] }], jjdd);
  assert.equal(w.seat, 1, `${PC.cardCode(ladder[i])} must beat ${PC.cardCode(ladder[i + 1])} in JJDD!`);
}

// Explicit tie-break & bag-out tests (4-seat arrays!)
const tieTest = C.scoreTeam(0, [5, 3, 0, 3], [false, false, false, false], [5, 4, 0, 4], 9, C.RULE_PRESETS.classic);
assert.equal(tieTest.totalDelta, 150);
assert.equal(tieTest.bagOuts, 0);
const bagOutTest = C.scoreTeam(0, [4, 3, 0, 3], [false, false, false, false], [5, 4, 0, 4], 9, C.RULE_PRESETS.classic);
assert.equal(bagOutTest.bagOuts, 1);
assert.equal(bagOutTest.newBags, 0);
assert.equal(bagOutTest.totalDelta, 41); // 40 + 1 + 100 - 100 = 41!

console.log(`PASS differential: rounds=${totalRounds}, variants=${variantConfigs.length}, nil=${nilSeen}, blindNil=${blindNilSeen}, bagOuts=${bagOutsSeen}, tieBreaks=${tieBreaksSeen}, jjdd-ladder=OK, record-rt=OK`);
