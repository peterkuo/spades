// Gate 4: Targeted P0/P1 Mutation Testing in isolated temp directory (target: 100% KILLED)
import assert from 'node:assert/strict';
import { mkdtempSync, copyFileSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

const root = resolve('.');
const FILES = ['poker-cards.js', 'mental-poker.js', 'p2p-net.js', 'spades-core.js', 'spades-ai.js'];
const TESTS = ['tools/test-differential.mjs', 'tools/test-properties.mjs', 'tools/test-crypto-p2p.mjs'];

const MUTANTS = [
  { id: 'M01_trump_beat', file: 'spades-core.js', from: 'if (s === 3 && bestSuit !== 3)', to: 'if (false && s === 3 && bestSuit !== 3)' },
  { id: 'M02_follow_suit', file: 'spades-core.js', from: 'return same.length > 0 ? same : hand.slice();', to: 'return hand.slice();' },
  { id: 'M03_spades_broken', file: 'spades-core.js', from: 'const nonTrump = hand.filter(c => effSuit(c, state.rules) !== 3);', to: 'const nonTrump = hand.slice();' },
  { id: 'M04_contract_make', file: 'spades-core.js', from: 'bidDelta = contract * 10 + overtricks;', to: 'bidDelta = contract * 10;' },
  { id: 'M05_contract_set', file: 'spades-core.js', from: 'bidDelta = -contract * 10;', to: 'bidDelta = 0;' },
  { id: 'M06_bag_penalty', file: 'spades-core.js', from: 'const bagPenaltyDelta = bagOuts * -100;', to: 'const bagPenaltyDelta = 0;' },
  { id: 'M07_nil_bonus', file: 'spades-core.js', from: 'const value = bn ? 200 : 100;', to: 'const value = bn ? 100 : 50;' },
  { id: 'M08_jjdd_order', file: 'spades-core.js', from: 'if (cardId === 14) return 14;', to: 'if (cardId === 14) return 12;' },
  { id: 'M09_tie_continue', file: 'spades-core.js', from: '&& state.matchScores[0] !== state.matchScores[1]', to: '&& true' },
  { id: 'M10_record_bijection', file: 'spades-core.js', from: 'if (seen.size !== 52) throw new Error(', to: 'if (seen.size < 0) throw new Error(' },
  { id: 'M11_ai_isolation', file: 'spades-core.js', from: 'const hand = canSeeHand ? state.hands[viewerSeat].slice() : [];', to: 'const hand = state.hands[Math.max(0, viewerSeat)].slice();' },
  { id: 'M12_spec_filter', file: 'p2p-net.js', from: "if (msg.type === 'private_hand' || msg.type === 'blind_nil_private') return null;", to: 'if (false) return null;' }
];

let killed = 0;
const survived = [];

for (const m of MUTANTS) {
  const dir = mkdtempSync(join(tmpdir(), 'spd-mut-'));
  try {
    for (const f of FILES) copyFileSync(join(root, f), join(dir, f));
    for (const t of TESTS) {
      const dest = join(dir, 'tools');
      try { writeFileSync(join(dest, t.split('/')[1]), ''); } catch {
        execFileSync(process.execPath, ['-e', `require('fs').mkdirSync(${JSON.stringify(dest)}, { recursive: true })`]);
      }
      copyFileSync(join(root, t), join(dir, t));
    }
    const target = join(dir, m.file);
    const orig = readFileSync(target, 'utf8');
    assert.ok(orig.includes(m.from), `Mutant anchor not found: ${m.id}`);
    writeFileSync(target, orig.replace(m.from, m.to));

    let failed = false;
    for (const t of TESTS) {
      try {
        execFileSync(process.execPath, [t], { cwd: dir, stdio: 'pipe', timeout: 25000 });
      } catch {
        failed = true;
        break;
      }
    }
    if (failed) killed++;
    else survived.push(m.id);
  } finally {
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

assert.equal(survived.length, 0, 'Mutants survived: ' + survived.join(', '));
console.log(`PASS mutation: ${killed}/${MUTANTS.length} KILLED (100%)`);
