// Gate 5: Mental Poker (SRA) 52-card Standard & JJDD, Tamper Detection, & P2P Spectator Isolation
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const MP = require('../mental-poker.js');
const P2P = require('../p2p-net.js');
const C = require('../spades-core.js');

// 1. Standard & JJDD 52-card commutative SRA round-trip & proof verification
for (const rules of [C.RULE_PRESETS.classic, C.RULE_PRESETS.jjdd]) {
  const playerIds = ['S0', 'S1', 'S2', 'S3'];
  const deckMap = C.deckForRules(rules);
  const proto = MP.runFullProtocol(playerIds, { deckSize: 52, handSize: 13 });
  const rawHands = proto.dealHands();
  const seen = new Set();
  for (const pid of playerIds) {
    assert.equal(rawHands[pid].length, 13);
    for (const slot of rawHands[pid]) {
      const card = deckMap[slot];
      assert.ok(!seen.has(card), 'Duplicate dealt card');
      seen.add(card);
    }
  }
  assert.equal(seen.size, 52);

  const proof = proto.buildProofBundle();
  const okRes = MP.verifyProofBundle(proof);
  assert.equal(okRes.ok, true, 'Valid SRA proof must pass');

  // Tamper test 1: swap two slots in shuffle transcript
  const tamperedShuffle = JSON.parse(JSON.stringify(proof));
  const last = tamperedShuffle.shuffleTranscript[1];
  [last[0], last[1]] = [last[1], last[0]]; // permutation is OK, wait -> replace with wrong value!
  last[0] = tamperedShuffle.shuffleTranscript[0][0];
  assert.equal(MP.verifyProofBundle(tamperedShuffle).ok, false, 'Tampered shuffle must fail');

  // Tamper test 2: forge one participant's outer key
  const tamperedKey = JSON.parse(JSON.stringify(proof));
  tamperedKey.participants[0].outerKey.e = '3';
  assert.equal(MP.verifyProofBundle(tamperedKey).ok, false, 'Forged key must fail');

  // Tamper test 3: corrupt one relock slot
  const tamperedRelock = JSON.parse(JSON.stringify(proof));
  tamperedRelock.relockTranscript[1][5] = tamperedRelock.relockTranscript[1][6];
  assert.equal(MP.verifyProofBundle(tamperedRelock).ok, false, 'Tampered relock must fail');

  // Tamper test 4: wrong prime hex
  const tamperedPrime = JSON.parse(JSON.stringify(proof));
  tamperedPrime.primeHex = 'ff';
  assert.equal(MP.verifyProofBundle(tamperedPrime).ok, false, 'Wrong prime must fail');
}

// 2. Voluntary Leave Key Handover check
{
  const proto = MP.runFullProtocol(['S0', 'S1', 'S2', 'S3'], { deckSize: 52, handSize: 13 });
  const leaving = proto.participants[1];
  const bundle = MP.exportRemainingKeys(leaving, [13, 14, 15]);
  const aiDeputy = MP.createParticipantState('AI1', 52);
  MP.importSeatKeys(aiDeputy, bundle);
  assert.equal(aiDeputy.cardKeys[13].d, leaving.cardKeys[13].d);
}

// 3. Spectator message sanitization (ZERO private card or blind-nil leakage!)
assert.equal(P2P.PEER_PREFIX, 'taione-spd-');
assert.equal(P2P.MAX_SPECTATORS, 8);
assert.ok(P2P.RECONNECT_WINDOW_MS >= 60000 && P2P.RECONNECT_WINDOW_MS <= 120000);
assert.equal(P2P.filterForSpectator({ type: 'private_hand', seat: 2, cards: [1, 2, 3] }), null);
assert.equal(P2P.filterForSpectator({ type: 'blind_nil_private', seat: 1, blindNil: true }), null);
assert.equal(P2P.filterForSpectator({ type: 'mp_card_key', scope: 'private', d: 'abc' }), null);
assert.equal(P2P.filterForSpectator({ type: 'mp_key_handover', keys: {} }), null);
assert.ok(P2P.filterForSpectator({ type: 'game_play', seat: 0, card: 12 }) !== null);
assert.ok(P2P.filterForSpectator({ type: 'game_bid', seat: 1, bid: 4 }) !== null);

console.log('PASS crypto-p2p: SRA(std+jjdd)=52/52, tampers=4/4-rejected, handover=OK, prefix=taione-spd-, spec-filter=OK');
