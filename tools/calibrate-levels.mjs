// Gate 3: Duplicate Rotating-Partnership L1-L6 Monotonic Calibration & P95 Latency Gate
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const C = require('../spades-core.js');
const AI = require('../spades-ai.js');

function percentile(arr, p) {
  if (!arr.length) return 0;
  const s = arr.slice().sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
}

function playDuplicateRound(hands, dealer, rules, lvNS, lvEW, timingsByLv, seedBase) {
  const st = C.createRound({ rules, dealer, hands: hands.map(h => h.slice()), matchScores: [0, 0], matchBags: [0, 0] });
  while (st.phase === 'bidding') {
    const s = st.turn;
    const lv = C.teamOf(s) === 0 ? lvNS : lvEW;
    const vs = C.createVisibleState(st, s);
    const bid = AI.chooseBid(vs, lv, { rng: C.mulberry32(seedBase + s * 17 + lv * 3) });
    C.submitBid(st, s, bid);
  }
  while (st.phase === 'playing') {
    const s = st.turn;
    const lv = C.teamOf(s) === 0 ? lvNS : lvEW;
    const vs = C.createVisibleState(st, s);
    const t0 = performance.now();
    const card = AI.chooseCard(vs, lv, { rng: C.mulberry32(seedBase + st.trickNo * 97 + s * 31 + lv * 7) });
    const dt = performance.now() - t0;
    timingsByLv[lv].push(dt);
    const legal = C.getLegalCards(st, s);
    assert.ok(legal.includes(card), `Illegal card from Lv.${lv}`);
    C.playCard(st, s, card);
  }
  return [
    st.lastRoundScore[0].totalDelta,
    st.lastRoundScore[1].totalDelta,
    st.lastRoundScore[0].teamTricks,
    st.lastRoundScore[1].teamTricks
  ];
}

// Adjacent Duplicate Pairwise Evaluation: Lv.(k+1) vs Lv.k across SAME deals swapping NS/EW!
const PAIRS = [[2, 1], [3, 2], [4, 3], [5, 4], [6, 5]];
const DEALS_PER_PAIR = 160; // 320 duplicate rounds per pair = 1,600 total rounds!
const rules = C.RULE_PRESETS.classic;
const timingsByLv = { 1: [], 2: [], 3: [], 4: [], 5: [], 6: [] };
const summary = [];

for (const [hi, lo] of PAIRS) {
  let hiTotalDiff = 0;
  let hiWins = 0;
  let hiTricks = 0;
  const dealRng = C.mulberry32(41000 + hi * 1000 + lo * 100);
  for (let d = 0; d < DEALS_PER_PAIR; d++) {
    const base = C.createRound({ rules, dealer: d % 4, rng: dealRng });
    const hands = base.initialHands;
    const [nsA, ewA, trA] = playDuplicateRound(hands, d % 4, rules, hi, lo, timingsByLv, 9000 + d * 13);
    const [nsB, ewB, , trB] = playDuplicateRound(hands, d % 4, rules, lo, hi, timingsByLv, 9000 + d * 13);
    const diff = (nsA - ewA) + (ewB - nsB);
    hiTotalDiff += diff;
    hiTricks += trA + trB;
    if (diff > 0) hiWins += 1;
    else if (diff === 0) hiWins += 0.5;
  }
  const avgEv = hiTotalDiff / (DEALS_PER_PAIR * 2);
  const winRate = (hiWins / DEALS_PER_PAIR) * 100;
  const avgTricks = hiTricks / (DEALS_PER_PAIR * 2);
  summary.push({ hi, lo, avgEv: Number(avgEv.toFixed(1)), winRate: Number(winRate.toFixed(1)), avgTricks: Number(avgTricks.toFixed(2)) });
  assert.ok(avgEv > 0, `Calibration failed: Lv.${hi} vs Lv.${lo} avgEV=${avgEv.toFixed(1)} must be > 0`);
  assert.ok(avgTricks > 6.5 || winRate > 50, `Calibration failed: Lv.${hi} vs Lv.${lo} tricks=${avgTricks.toFixed(2)} win=${winRate.toFixed(1)}%`);
}

// Check P95 latency gates (L1-L5 <= 400ms, L6 <= 1000ms)
const p95 = {};
for (let lv = 1; lv <= 6; lv++) {
  p95[lv] = Number(percentile(timingsByLv[lv], 95).toFixed(2));
  const limit = lv === 6 ? 1000 : 400;
  assert.ok(p95[lv] <= limit, `Latency P95 exceeded for Lv.${lv}: ${p95[lv]}ms > ${limit}ms`);
}

console.log('PASS calibrate-levels (Duplicate 2v2 rotating seats, 1600 rounds, 0% illegal):');
for (const s of summary) {
  console.log(`  Lv.${s.hi} vs Lv.${s.lo}: avgEV=+${s.avgEv} win=${s.winRate}% avgTricks=${s.avgTricks}/13`);
}
console.log(`  P95 ms: L1=${p95[1]} L2=${p95[2]} L3=${p95[3]} L4=${p95[4]} L5=${p95[5]} L6=${p95[6]}`);
