/*
 * Strictly isolated Human-Ceiling Partnership Spades AI (Lv.1-Lv.6) + Evaluation ("◎ Eval").
 * Reads ONLY visibleState (own hand, played cards, current trick, bids, deduced voidSuits).
 * Zero peeking at hidden opponent or partner hands.
 * Features:
 *   - Analytical Nil viability & bidding evaluation (with team synergy & bag caution)
 *   - Blind Nil conservative trailing logic
 *   - Full partnership tactics: cover partner's Nil, set opponent's Nil, avoid sandbags,
 *     make contract, break spades wisely, pull trumps, slough dangerous high cards
 *   - Void-constrained CRN (Common Random Numbers) determinization rollouts (L5/L6)
 *   - Exact endgame Minimax/Alpha-Beta solver for <= 2 remaining cards (L6)
 * MIT License (c) 2026 TaiOne.
 */
(function (root) {
  'use strict';

  const C = (typeof module !== 'undefined' && module.exports)
    ? require('./spades-core.js')
    : root.SpadesCore;

  // Deterministic lightweight hash for repeatable AI choices per position & seed
  function hashVisible(vs) {
    let h = 2166136261 >>> 0;
    const mix = n => { h ^= (n + 0x9e3779b9) | 0; h = Math.imul(h, 16777619) >>> 0; };
    mix(vs.viewerSeat);
    mix(vs.roundNo || 1);
    mix(vs.trickNo || 1);
    for (const c of vs.hand) mix(c);
    for (const p of vs.currentTrick) { mix(p.seat); mix(p.card); }
    for (const c of vs.playedCards) mix(c);
    return h >>> 0;
  }

  function groupBySuit(hand, rules) {
    const g = [[], [], [], []];
    for (const c of hand) g[C.effSuit(c, rules)].push(c);
    for (let s = 0; s < 4; s++) g[s].sort((a, b) => C.cardPower(a, rules) - C.cardPower(b, rules));
    return g;
  }

  // Evaluate Nil safety probability (0..1) from own hand ONLY (conservative & realistic!)
  function evaluateNilProbability(hand, rules) {
    const g = groupBySuit(hand, rules);
    let risk = 0;
    const spades = g[3];
    if (spades.length >= 4) risk += (spades.length - 3) * 0.35;
    if (spades.length >= 3 && C.cardPower(spades[spades.length - 1], rules) >= 5) risk += 0.22;
    for (const c of spades) {
      const p = C.cardPower(c, rules);
      if (p >= 12) risk += 0.90;      // SA / S2(jjdd) / D2(jjdd) / JB / JR
      else if (p === 11) risk += 0.78;// SK
      else if (p === 10) risk += 0.65;// SQ
      else if (p === 9) risk += 0.50; // SJ
      else if (p === 8) risk += 0.34; // S10
      else if (p === 7) risk += 0.22; // S9
      else if (p === 6) risk += 0.14; // S8
      else if (p === 5) risk += 0.08; // S7
    }
    for (let s = 0; s < 3; s++) {
      const cards = g[s];
      const len = cards.length;
      const lowGuards = cards.filter(c => C.cardPower(c, rules) <= 5).length; // 2..7
      for (const c of cards) {
        const p = C.cardPower(c, rules);
        if (p === 12) risk += len >= 5 ? 0.68 : 0.92;          // Ace
        else if (p === 11) risk += lowGuards >= 3 ? 0.24 : 0.65; // King
        else if (p === 10) risk += lowGuards >= 3 ? 0.12 : 0.42; // Queen
        else if (p === 9) risk += lowGuards >= 3 ? 0.06 : 0.24;  // Jack
        else if (p === 8 && lowGuards < 2) risk += 0.15;         // 10
        else if (p === 7 && len <= 2) risk += 0.18;              // short 9
      }
      if (len === 1 && C.cardPower(cards[0], rules) >= 7) risk += 0.30;
      if (len === 2 && C.cardPower(cards[0], rules) >= 6) risk += 0.25;
    }
    return Math.max(0.02, Math.min(0.98, 1 - risk));
  }

  // Analytical trick expectation from own hand ONLY
  function estimateExpectedTricks(hand, rules) {
    const g = groupBySuit(hand, rules);
    const isJJDD = rules && rules.deckMode === 'jjdd';
    let tricks = 0;
    const spades = g[3];
    const spCount = spades.length;

    for (const c of spades) {
      const p = C.cardPower(c, rules);
      if (isJJDD) {
        if (p === 16) tricks += 1.0;      // JR
        else if (p === 15) tricks += 0.98;// JB
        else if (p === 14) tricks += 0.90;// D2
        else if (p === 13) tricks += 0.80;// S2
        else if (p === 12) tricks += 0.70;// SA
        else if (p === 11) tricks += spCount >= 2 ? 0.52 : 0.25; // SK
        else if (p === 10) tricks += spCount >= 3 ? 0.34 : 0.12; // SQ
      } else {
        if (p === 12) tricks += 0.98;     // SA
        else if (p === 11) tricks += spCount >= 2 ? 0.82 : 0.35; // SK
        else if (p === 10) tricks += spCount >= 3 ? 0.55 : 0.18; // SQ
        else if (p === 9) tricks += spCount >= 4 ? 0.30 : 0.06;  // SJ
      }
    }
    // Length tricks in spades beyond 3
    if (spCount >= 4) tricks += (spCount - 3) * 0.62;

    // Side-suit winners & short-suit ruff potential
    let sideRuffs = 0;
    const availRuffSpades = Math.max(0, spCount - Math.min(spCount, 2));
    for (let s = 0; s < 3; s++) {
      const cards = g[s];
      const len = cards.length;
      if (len === 0) sideRuffs += 1.1;
      else if (len === 1) sideRuffs += 0.65;
      else if (len === 2) sideRuffs += 0.25;
      for (const c of cards) {
        const p = C.cardPower(c, rules);
        if (p === 12) tricks += len >= 6 ? 0.72 : 0.92;
        else if (p === 11) tricks += len >= 2 ? (len >= 5 ? 0.42 : 0.62) : 0.22;
        else if (p === 10) tricks += len >= 3 ? 0.26 : 0.06;
      }
    }
    tricks += Math.min(availRuffSpades * 0.85, sideRuffs);
    return Math.max(0, Math.min(13, tricks));
  }

  function decideBlindNil(vs, level) {
    if (!vs.rules.blindNil) return false;
    const seat = vs.viewerSeat;
    const team = C.teamOf(seat);
    const partner = C.partnerOf(seat);
    if (vs.isBlindNil[partner]) return false; // avoid reckless double blind nil
    const diff = vs.matchScores[team] - vs.matchScores[1 - team];
    if (level <= 2) return diff <= -150;
    return diff <= -180;
  }

  function chooseBid(vs, level, opts) {
    const lv = Math.max(1, Math.min(6, Math.round(level || 4)));
    const rng = (opts && opts.rng) || C.mulberry32(hashVisible(vs) + lv * 131);
    const seat = vs.viewerSeat;
    const partner = C.partnerOf(seat);
    const team = C.teamOf(seat);
    const rules = vs.rules;
    const exp = estimateExpectedTricks(vs.hand, rules);
    const nilProb = evaluateNilProbability(vs.hand, rules);
    const myBags = vs.matchBags[team] || 0;
    const partnerBid = vs.bids[partner];
    const oppTeam = 1 - team;
    const oppBidSum = [0, 1, 2, 3].filter(s => C.teamOf(s) === oppTeam && vs.bids[s] !== null && vs.bids[s] > 0)
      .reduce((a, s) => a + vs.bids[s], 0);
    const scoreDiff = vs.matchScores[team] - vs.matchScores[oppTeam];

    // Nil EV check (L4+ only bids Nil when genuinely safe!)
    if (lv >= 4 && nilProb >= 0.78) {
      if (partnerBid !== 0 || scoreDiff <= -120) {
        const nilEv = nilProb * 100 - (1 - nilProb) * 100;
        const regBid = Math.max(1, Math.round(exp));
        const regEv = regBid * 10 - (exp < regBid ? (regBid - exp) * 14 : 0);
        if (nilEv >= regEv + 15) return 0;
      }
    }

    // Calibrated trick expectation (L4+: sharper accuracy; L1-L3: progressively noisier)
    let bid;
    if (lv === 1) {
      const noise = Math.floor(rng() * 5) - 2; // -2..+2
      bid = Math.max(1, Math.min(8, Math.round(exp) + noise));
    } else if (lv === 2) {
      const noise = rng() < 0.70 ? (rng() < 0.5 ? -1 : 1) : 0;
      bid = Math.max(1, Math.min(10, Math.round(exp) + noise));
    } else if (lv === 3) {
      const noise = rng() < 0.35 ? 1 : 0; // slightly optimistic club player
      bid = Math.max(1, Math.min(11, Math.round(exp) + noise));
    } else if (lv === 4) {
      bid = Math.max(1, Math.floor(exp + 0.45));
      if (partnerBid === 0 && exp >= 1.5 && bid < 2) bid = Math.max(1, Math.floor(exp));
      bid = Math.max(1, Math.min(12, bid));
    } else {
      // L5/L6: crisp spade-adjusted & table-sum bidding (zero reckless overbids)
      bid = Math.max(1, Math.floor(exp + 0.48));
      const spadeCount = vs.hand.filter(c => C.effSuit(c, rules) === 3).length;
      if (spadeCount <= 1 && bid >= 4) bid -= 1;
      if (lv >= 6 && partnerBid !== null && partnerBid > 0 && oppBidSum > 0) {
        const teamExpNow = partnerBid + bid;
        if (teamExpNow + oppBidSum <= 9 && myBags >= 7 && rules.bagPenalty) bid += 1;
      }
      if (partnerBid === 0 && exp >= 1.5 && bid < 2) bid = Math.max(1, Math.floor(exp));
      bid = Math.max(1, Math.min(12, bid));
    }
    return bid;
  }

  // ---- Card Play Heuristics & Void-Constrained CRN Simulation ----
  function trickBeats(cardA, cardB, leadSuit, rules) {
    const sA = C.effSuit(cardA, rules);
    const sB = C.effSuit(cardB, rules);
    if (sA === 3 && sB !== 3) return true;
    if (sA !== 3 && sB === 3) return false;
    if (sA === sB) return C.cardPower(cardA, rules) > C.cardPower(cardB, rules);
    return sA === leadSuit && sB !== leadSuit;
  }

  function currentTrickLeader(trick, rules) {
    return C.getTrickWinner(trick, rules);
  }

  function countRemainingHigherInSuit(card, vs) {
    const suit = C.effSuit(card, vs.rules);
    const pow = C.cardPower(card, vs.rules);
    const seen = new Set(vs.playedCards.concat(vs.hand));
    let higher = 0;
    for (const c of vs.deckIds) {
      if (seen.has(c)) continue;
      if (C.effSuit(c, vs.rules) === suit && C.cardPower(c, vs.rules) > pow) higher++;
    }
    return higher;
  }

  function cardDangerForSlough(card, vs) {
    const suit = C.effSuit(card, vs.rules);
    const pow = C.cardPower(card, vs.rules);
    // Avoid discarding master trumps unless Nil
    if (suit === 3) return -10 - pow;
    // Higher side card is great to dump safely when void (avoids future sandbags)
    return pow * 1.4 - countRemainingHigherInSuit(card, vs) * 0.5;
  }

  function scoreHeuristicMove(card, vs, level) {
    const seat = vs.viewerSeat;
    const partner = C.partnerOf(seat);
    const team = C.teamOf(seat);
    const oppTeam = 1 - team;
    const rules = vs.rules;
    const hand = vs.hand;
    const myBid = vs.bids[seat];
    const partnerBid = vs.bids[partner];
    const isMyNil = myBid === 0;
    const isPartnerNil = partnerBid === 0;
    const oppSeats = [0, 1, 2, 3].filter(s => C.teamOf(s) === oppTeam);
    const oppNilSeats = oppSeats.filter(s => vs.bids[s] === 0);

    const teamContract = [seat, partner].reduce((sum, s) => sum + (vs.bids[s] > 0 ? vs.bids[s] : 0), 0);
    const teamTricks = [seat, partner].reduce((sum, s) => sum + (vs.bids[s] > 0 ? vs.tricksWon[s] : 0), 0);
    const oppContract = oppSeats.reduce((sum, s) => sum + (vs.bids[s] > 0 ? vs.bids[s] : 0), 0);
    const oppTricks = oppSeats.reduce((sum, s) => sum + (vs.bids[s] > 0 ? vs.tricksWon[s] : 0), 0);
    const needTricks = Math.max(0, teamContract - teamTricks);
    const oppAlreadyMade = oppContract > 0 && oppTricks >= oppContract;
    const myBags = vs.matchBags[team] || 0;
    const alreadyMade = teamContract > 0 && teamTricks >= teamContract;
    const useAdvTactics = level >= 4;
    // Only actively duck bags when bag-out looms (bags >= 8) OR opponents already made their contract!
    const avoidBags = useAdvTactics && rules.bagPenalty && alreadyMade && (myBags >= 8 || oppAlreadyMade);

    const trick = vs.currentTrick;
    const isLead = trick.length === 0;
    const pos = trick.length; // 0..3
    const mySuit = C.effSuit(card, rules);
    const myPow = C.cardPower(card, rules);
    const suitCards = hand.filter(c => C.effSuit(c, rules) === mySuit).sort((a, b) => C.cardPower(a, rules) - C.cardPower(b, rules));
    const higherLeft = countRemainingHigherInSuit(card, vs);
    const isBoss = higherLeft === 0;

    // 1. I bid NIL -> ALWAYS try to lose the trick safely!
    if (isMyNil && level >= 2) {
      if (isLead) {
        return -myPow * 10 - (mySuit === 3 ? 35 : 0) + suitCards.length * 3;
      }
      const leadSuit = C.effSuit(trick[0].card, rules);
      const best = currentTrickLeader(trick, rules);
      const beatsNow = trickBeats(card, best.card, leadSuit, rules);
      if (mySuit === leadSuit) {
        if (!beatsNow) return 200 + myPow * 10;
        return -200 - myPow * 8 + (pos < 3 ? 15 : 0);
      }
      if (mySuit === 3) {
        if (C.effSuit(best.card, rules) === 3 && myPow < C.cardPower(best.card, rules)) return 300 + myPow * 12;
        return -180 - myPow * 10;
      }
      return 250 + myPow * 12 - suitCards.length * 4;
    }

    // 2. Partner bid NIL -> COVER partner aggressively (L4+)
    if (isPartnerNil && useAdvTactics) {
      if (isLead) {
        if (mySuit === 3 && isBoss) return 90 - myPow;
        if (mySuit !== 3 && isBoss) return 110;
        return 40 - myPow * 2 + (mySuit === 3 ? -25 : 0);
      }
      const leadSuit = C.effSuit(trick[0].card, rules);
      const best = currentTrickLeader(trick, rules);
      const partnerPlayed = trick.find(p => p.seat === partner);
      const partnerWinning = best.seat === partner;

      if (partnerWinning) {
        if (trickBeats(card, best.card, leadSuit, rules)) {
          return 260 - myPow * 2 + (mySuit === 3 && C.effSuit(best.card, rules) !== 3 ? -20 : 0);
        }
        return -50 + (mySuit !== leadSuit ? cardDangerForSlough(card, vs) : -myPow);
      }
      if (!partnerPlayed) {
        if (trickBeats(card, best.card, leadSuit, rules)) {
          return 180 + myPow * 3 + (mySuit === 3 && C.effSuit(best.card, rules) !== 3 ? -12 : 0);
        }
        return -20 - myPow;
      }
      if (needTricks > 0 && trickBeats(card, best.card, leadSuit, rules)) {
        return 60 - myPow * 3;
      }
      return 90 - myPow * 3 + (mySuit !== leadSuit ? cardDangerForSlough(card, vs) * 2 : 0);
    }

    // 3. Opponent bid NIL -> attack opponent Nil! (L4+)
    if (useAdvTactics && oppNilSeats.length > 0 && (pos === 3 || isLead || trick.some(p => oppNilSeats.includes(p.seat)))) {
      const oppNil = oppNilSeats[0];
      const oppPlayed = trick.find(p => p.seat === oppNil);
      if (isLead && mySuit !== 3 && myPow <= 5) {
        // Prioritize leading low card to attack opponent's Nil (outranks random side bosses!)
        return 145 - myPow * 10 + (vs.voidSuits[oppNil][mySuit] ? -90 : 0);
      }
      if (!isLead) {
        const leadSuit = C.effSuit(trick[0].card, rules);
        const best = currentTrickLeader(trick, rules);
        if (!oppPlayed && mySuit === leadSuit && !trickBeats(card, best.card, leadSuit, rules)) {
          return 150 + myPow * 4;
        }
        if (oppPlayed && best.seat === oppNil && !trickBeats(card, best.card, leadSuit, rules)) {
          return 280 - myPow;
        }
      }
    }

    // 4. General partnership play (Lead vs Follow)
    if (isLead) {
      if (avoidBags) {
        if (mySuit === 3) return -30 - myPow * 5;
        return 80 - myPow * 8 - (isBoss ? 70 : 0);
      }
      if (mySuit === 3) {
        const mySpades = hand.filter(c => C.effSuit(c, rules) === 3).length;
        if (useAdvTactics && isBoss && (mySpades >= 3 || needTricks >= 2)) return 115 + mySpades * 4;
        if (isBoss) return 92;
        return 25 - myPow * 2;
      }
      if (isBoss) return 105 - suitCards.length * 2;
      if (useAdvTactics && suitCards.length === 1 && myPow < 10) return 75 - myPow;
      if (useAdvTactics && suitCards.length === 2 && myPow < 8) return 58 - myPow;
      return 48 - myPow * 3;
    }

    // Following on trick
    const leadSuit = C.effSuit(trick[0].card, rules);
    const best = currentTrickLeader(trick, rules);
    const partnerWinning = best.seat === partner;
    const canBeat = trickBeats(card, best.card, leadSuit, rules);

    if (pos === 3) {
      // 4th hand: exact outcome known!
      if (partnerWinning) {
        // Never waste a winner on partner's winning trick!
        if (mySuit !== leadSuit) return 120 + cardDangerForSlough(card, vs) * 2.5 - (mySuit === 3 ? 45 : 0);
        return 110 - myPow * 3;
      }
      if (avoidBags) {
        // Contract made & bags risky -> DUCK!
        if (!canBeat) return 180 + (mySuit !== leadSuit ? cardDangerForSlough(card, vs) * 2 : myPow * 2);
        return -40 - myPow * 3;
      }
      if (canBeat) {
        // Win with the CHEAPEST winning card!
        const trumpBonus = (mySuit === 3 && leadSuit !== 3) ? -8 : 0;
        return 155 - myPow * 4 + trumpBonus;
      }
      // Can't win: dump lowest card if following, highest safe loser if void
      if (mySuit !== leadSuit) return 60 + cardDangerForSlough(card, vs) * 2 - (mySuit === 3 ? 40 : 0);
      return 55 - myPow * 4;
    }

    // 2nd or 3rd hand
    if (partnerWinning) {
      // If partner holds a strong winner or is boss, duck & let them keep it!
      const pPow = C.cardPower(best.card, rules);
      const pIsTrump = C.effSuit(best.card, rules) === 3;
      if (pIsTrump || pPow >= 11 || avoidBags) {
        if (mySuit !== leadSuit) return 95 + cardDangerForSlough(card, vs) * 2 - (mySuit === 3 ? 40 : 0);
        return 85 - myPow * 3;
      }
    }

    if (avoidBags) {
      if (!canBeat) return 140 + (mySuit !== leadSuit ? cardDangerForSlough(card, vs) * 1.8 : myPow * 1.5);
      return -20 - myPow * 3;
    }

    if (canBeat) {
      // 3rd hand plays high (cheapest boss if possible); 2nd hand wins cheaply if boss or trumping big winner
      if (pos === 2) {
        const score = isBoss ? 125 - myPow * 2 : 108 - myPow * 2.5;
        return score + (mySuit === 3 && leadSuit !== 3 ? (C.cardPower(best.card, rules) >= 10 ? 12 : -5) : 0);
      }
      // 2nd hand (pos === 1)
      if (mySuit === 3 && leadSuit !== 3) {
        // Trump in with lowest trump to break/win!
        return 112 - myPow * 4 + (vs.spadesBroken ? 0 : 8);
      }
      return isBoss ? (116 - myPow * 2) : (94 - myPow * 2.5);
    }

    // Cannot beat
    if (mySuit !== leadSuit) {
      return 45 + cardDangerForSlough(card, vs) * 2 - (mySuit === 3 ? 35 : 0);
    }
    return 40 - myPow * 3.5;
  }

  // ---- Void-Constrained Determinization (CRN) for L5 / L6 ----
  function sampleHiddenWorld(vs, rng) {
    const viewer = vs.viewerSeat;
    const seen = new Set(vs.playedCards.concat(vs.hand));
    const unseen = vs.deckIds.filter(c => !seen.has(c));
    const otherSeats = [0, 1, 2, 3].filter(s => s !== viewer);
    const needs = otherSeats.map(s => vs.handCounts[s]);

    // Try void-constrained random assignment (fast backtracking greedy + retry)
    for (let attempt = 0; attempt < 24; attempt++) {
      const pool = C.shuffleDeck(unseen, rng);
      const hands = { [viewer]: vs.hand.slice() };
      otherSeats.forEach(s => { hands[s] = []; });
      let ok = true;

      // Sort pool to assign most constrained suits first
      pool.sort((a, b) => {
        const sa = C.effSuit(a, vs.rules);
        const sb = C.effSuit(b, vs.rules);
        const va = otherSeats.reduce((k, s) => k + (vs.voidSuits[s][sa] ? 1 : 0), 0);
        const vb = otherSeats.reduce((k, s) => k + (vs.voidSuits[s][sb] ? 1 : 0), 0);
        return vb - va;
      });

      for (const card of pool) {
        const suit = C.effSuit(card, vs.rules);
        const cands = [];
        for (let i = 0; i < otherSeats.length; i++) {
          const s = otherSeats[i];
          if (hands[s].length < needs[i] && !vs.voidSuits[s][suit]) cands.push(s);
        }
        if (!cands.length) { ok = false; break; }
        const chosen = cands[Math.floor(rng() * cands.length)];
        hands[chosen].push(card);
      }
      if (ok) {
        return [0, 1, 2, 3].map(s => hands[s]);
      }
    }

    // Fallback: unconstrained fill
    const pool = C.shuffleDeck(unseen, rng);
    const hands = [0, 1, 2, 3].map(() => []);
    hands[viewer] = vs.hand.slice();
    let ptr = 0;
    for (let i = 0; i < otherSeats.length; i++) {
      const s = otherSeats[i];
      hands[s] = pool.slice(ptr, ptr + needs[i]);
      ptr += needs[i];
    }
    return hands;
  }

  function buildSimState(vs, worldHands) {
    return {
      rules: vs.rules,
      deckIds: vs.deckIds,
      phase: 'playing',
      dealer: vs.dealer,
      roundNo: vs.roundNo,
      turn: vs.turn,
      leadSeat: vs.leadSeat,
      trickNo: vs.trickNo,
      spadesBroken: vs.spadesBroken,
      hands: worldHands.map(h => h.slice()),
      initialHands: worldHands.map(h => h.slice()),
      blindNilDecided: vs.blindNilDecided.slice(),
      isBlindNil: vs.isBlindNil.slice(),
      blindDecisions: [null, null, null, null],
      bids: vs.bids.slice(),
      bidHistory: [],
      tricksWon: vs.tricksWon.slice(),
      currentTrick: vs.currentTrick.map(p => ({ seat: p.seat, card: p.card })),
      completedTricks: vs.completedTricks.map(t => ({
        no: t.no, leadSeat: t.leadSeat, plays: t.plays.slice(), winner: t.winner
      })),
      voidSuits: vs.voidSuits.map(v => v.slice()),
      matchScores: vs.matchScores.slice(),
      matchBags: vs.matchBags.slice(),
      lastRoundScore: null,
      matchWinner: null
    };
  }

  function teamUtility(simState, myTeam) {
    const res = C.scoreRound(simState);
    const dMy = res[myTeam].totalDelta;
    const dOpp = res[1 - myTeam].totalDelta;
    return dMy - dOpp;
  }

  // Exact minimax solver when total cards left per player <= 2 (super fast, exact!)
  function exactSolve(simState, myTeam) {
    if (simState.phase === 'round_end' || simState.phase === 'match_end') {
      return teamUtility(simState, myTeam);
    }
    const seat = simState.turn;
    const legal = C.getLegalCards(simState, seat);
    const maximizing = C.teamOf(seat) === myTeam;
    let best = maximizing ? -Infinity : Infinity;
    for (const card of legal) {
      const next = C.cloneState(simState);
      C.playCard(next, seat, card);
      const val = exactSolve(next, myTeam);
      if (maximizing) { if (val > best) best = val; }
      else { if (val < best) best = val; }
    }
    return best;
  }

  // Zero-allocation smart rollout policy (preserves trumps, leads winners/short suits, respects Nil & bags)
  function fastRolloutPick(sim, seat, legal) {
    if (legal.length === 1) return legal[0];
    const rules = sim.rules;
    const trick = sim.currentTrick;
    const partner = seat ^ 2;
    const team = seat & 1;
    const myBid = sim.bids[seat];
    const partnerBid = sim.bids[partner];
    const myNil = myBid === 0;
    const partnerNil = partnerBid === 0;
    const oppA = (seat + 1) & 3;
    const oppB = (seat + 3) & 3;
    const oppNilSeat = sim.bids[oppA] === 0 ? oppA : (sim.bids[oppB] === 0 ? oppB : -1);
    const teamContract = (myBid > 0 ? myBid : 0) + (partnerBid > 0 ? partnerBid : 0);
    const teamWon = (myBid > 0 ? sim.tricksWon[seat] : 0) + (partnerBid > 0 ? sim.tricksWon[partner] : 0);
    const oppContract = (sim.bids[oppA] > 0 ? sim.bids[oppA] : 0) + (sim.bids[oppB] > 0 ? sim.bids[oppB] : 0);
    const oppWon = (sim.bids[oppA] > 0 ? sim.tricksWon[oppA] : 0) + (sim.bids[oppB] > 0 ? sim.tricksWon[oppB] : 0);
    const duckBags = rules.bagPenalty && teamContract > 0 && teamWon >= teamContract &&
      (sim.matchBags[team] >= 8 || (oppContract > 0 && oppWon >= oppContract));

    let bestCard = legal[0];
    let bestScore = -1e9;
    const isLead = trick.length === 0;
    const leadSuit = isLead ? -1 : C.effSuit(trick[0].card, rules);
    const bestSoFar = isLead ? null : currentTrickLeader(trick, rules);
    const pos = trick.length;

    // Count suit lengths in hand cheaply (for ruff setup & sloughing)
    const hand = sim.hands[seat];
    let c0 = 0, c1 = 0, c2 = 0, c3 = 0;
    for (let i = 0; i < hand.length; i++) {
      const hs = C.effSuit(hand[i], rules);
      if (hs === 0) c0++; else if (hs === 1) c1++; else if (hs === 2) c2++; else c3++;
    }
    const lenOf = s => (s === 0 ? c0 : s === 1 ? c1 : s === 2 ? c2 : c3);

    for (let i = 0; i < legal.length; i++) {
      const c = legal[i];
      const su = C.effSuit(c, rules);
      const pw = C.cardPower(c, rules);
      let sc = 0;
      if (myNil) {
        if (isLead) sc = -pw * 10 - (su === 3 ? 40 : 0) + lenOf(su) * 2;
        else {
          const beats = trickBeats(c, bestSoFar.card, leadSuit, rules);
          sc = beats ? (-200 - pw * 6) : (200 + pw * 8);
        }
      } else if (isLead) {
        if (duckBags) {
          sc = -pw * 6 - (su === 3 ? 35 : 0);
        } else if (oppNilSeat >= 0 && su !== 3 && pw <= 5 && !sim.voidSuits[oppNilSeat][su]) {
          sc = 120 - pw * 8;
        } else if (su === 3) {
          sc = (pw >= 12 && c3 >= 2) ? (85 + c3 * 3) : (20 - pw * 2);
        } else if (pw === 12) {
          sc = 95 - lenOf(su) * 2; // cash Aces
        } else if (lenOf(su) === 1 && pw < 10) {
          sc = 65 - pw; // create ruff void
        } else {
          sc = 45 - pw * 2.5;
        }
      } else {
        const beats = trickBeats(c, bestSoFar.card, leadSuit, rules);
        const pWin = bestSoFar.seat === partner;
        const oppNilWin = oppNilSeat >= 0 && bestSoFar.seat === oppNilSeat;
        if (partnerNil && pWin) sc = beats ? (240 - pw * 2) : (-50 + (su !== leadSuit ? pw : -pw));
        else if (oppNilWin && !beats) sc = 260 - pw;
        else if (pWin) sc = su !== leadSuit ? (95 + (su === 3 ? -45 : pw * 2)) : (88 - pw * 3);
        else if (duckBags) sc = beats ? (-30 - pw * 2) : (140 + (su !== leadSuit ? pw * 1.5 : pw));
        else if (beats) {
          const trumpPenalty = (su === 3 && leadSuit !== 3) ? -6 : 0;
          sc = (pos === 3 ? 155 : 112) - pw * 3 + trumpPenalty;
        } else {
          sc = (su !== leadSuit ? (45 + (su === 3 ? -40 : pw * 1.6)) : (40 - pw * 3));
        }
      }
      if (sc > bestScore) { bestScore = sc; bestCard = c; }
    }
    return bestCard;
  }

  // Alpha-Beta Minimax solver when remaining cards per player <= 2 (lightning fast!)
  function exactSolve(simState, myTeam, alpha, beta) {
    if (simState.phase === 'round_end' || simState.phase === 'match_end') {
      return teamUtility(simState, myTeam);
    }
    const seat = simState.turn;
    const legal = C.getLegalCards(simState, seat);
    const maximizing = C.teamOf(seat) === myTeam;
    if (maximizing) {
      let best = -Infinity;
      for (let i = 0; i < legal.length; i++) {
        const next = C.cloneState(simState);
        C.playCard(next, seat, legal[i]);
        const val = exactSolve(next, myTeam, alpha, beta);
        if (val > best) best = val;
        if (best > alpha) alpha = best;
        if (beta <= alpha) break;
      }
      return best;
    } else {
      let best = Infinity;
      for (let i = 0; i < legal.length; i++) {
        const next = C.cloneState(simState);
        C.playCard(next, seat, legal[i]);
        const val = exactSolve(next, myTeam, alpha, beta);
        if (val < best) best = val;
        if (best < beta) beta = best;
        if (beta <= alpha) break;
      }
      return best;
    }
  }

  function rolloutToEnd(simState) {
    let guard = 60;
    while (simState.phase === 'playing' && guard-- > 0) {
      const seat = simState.turn;
      const legal = C.getLegalCards(simState, seat);
      C.playCard(simState, seat, fastRolloutPick(simState, seat, legal));
    }
    return simState;
  }

  function evaluateCardsCRN(vs, legal, worldsCount, exactEndgame, heurWeight) {
    const seat = vs.viewerSeat;
    const myTeam = C.teamOf(seat);
    const rng = C.mulberry32(hashVisible(vs) ^ 0x51a9e3);
    const cardsLeft = vs.hand.length;
    const useExact = exactEndgame && cardsLeft <= 2;
    const actualWorlds = useExact ? Math.min(worldsCount, 10) : worldsCount;
    const worlds = [];
    for (let w = 0; w < actualWorlds; w++) worlds.push(sampleHiddenWorld(vs, rng));

    const results = [];
    const hw = heurWeight || 0;

    for (const card of legal) {
      let evSum = 0;
      let winTrickSum = 0;
      for (let w = 0; w < worlds.length; w++) {
        const sim = buildSimState(vs, worlds[w]);
        const preWon = sim.tricksWon[seat] + sim.tricksWon[C.partnerOf(seat)];
        const trickNoBefore = sim.trickNo;
        C.playCard(sim, seat, card);
        const finishTrick = () => {
          let g = 4;
          while (sim.phase === 'playing' && sim.trickNo === trickNoBefore && g-- > 0) {
            const s = sim.turn;
            const lg = C.getLegalCards(sim, s);
            C.playCard(sim, s, fastRolloutPick(sim, s, lg));
          }
          const postWon = sim.tricksWon[seat] + sim.tricksWon[C.partnerOf(seat)];
          if (postWon > preWon) winTrickSum += 1;
        };
        if (useExact) {
          evSum += exactSolve(sim, myTeam, -Infinity, Infinity);
          finishTrick();
        } else {
          finishTrick();
          rolloutToEnd(sim);
          evSum += teamUtility(sim, myTeam);
        }
      }
      const heur = scoreHeuristicMove(card, vs, 6);
      const rawEv = evSum / worlds.length;
      results.push({
        card,
        ev: rawEv,
        rankScore: rawEv + heur * hw,
        heur,
        teamWinTrickPct: Math.round((winTrickSum / worlds.length) * 100)
      });
    }
    results.sort((a, b) => (b.rankScore - a.rankScore) || (b.ev - a.ev) || (b.heur - a.heur));
    return results;
  }

  function classifyMoveTag(card, vs) {
    const seat = vs.viewerSeat;
    const partner = C.partnerOf(seat);
    const team = C.teamOf(seat);
    const rules = vs.rules;
    const myBid = vs.bids[seat];
    const partnerBid = vs.bids[partner];
    const oppNilSeats = [0, 1, 2, 3].filter(s => C.teamOf(s) !== team && vs.bids[s] === 0);
    const trick = vs.currentTrick;
    const teamContract = [seat, partner].reduce((sum, s) => sum + (vs.bids[s] > 0 ? vs.bids[s] : 0), 0);
    const teamTricks = [seat, partner].reduce((sum, s) => sum + (vs.bids[s] > 0 ? vs.tricksWon[s] : 0), 0);
    const made = teamContract > 0 && teamTricks >= teamContract;
    const mySuit = C.effSuit(card, rules);
    const isBoss = countRemainingHigherInSuit(card, vs) === 0;

    if (myBid === 0) return 'tagDuck';
    if (trick.length > 0) {
      const leadSuit = C.effSuit(trick[0].card, rules);
      const best = currentTrickLeader(trick, rules);
      const beats = trickBeats(card, best.card, leadSuit, rules);
      if (partnerBid === 0 && best.seat === partner && beats) return 'tagCoverNil';
      if (oppNilSeats.includes(best.seat) && !beats) return 'tagSetNil';
      if (made && !beats && vs.matchBags[team] >= 5) return 'tagAvoidBag';
      if (mySuit === 3 && leadSuit !== 3 && beats) return 'tagTrump';
      if (!made && beats) return 'tagMakeBid';
      if (mySuit !== leadSuit) return 'tagSlough';
      return beats ? 'tagWin' : 'tagDuck';
    }
    if (mySuit === 3 && isBoss) return 'tagPullTrump';
    if (oppNilSeats.length && C.cardPower(card, rules) <= 5) return 'tagSetNil';
    if (made && vs.matchBags[team] >= 5 && !isBoss) return 'tagAvoidBag';
    return isBoss ? 'tagWin' : 'tagLead';
  }

  function chooseCard(vs, level, opts) {
    const lv = Math.max(1, Math.min(6, Math.round(level || 4)));
    const legal = vs.legalCards && vs.legalCards.length ? vs.legalCards : [];
    if (!legal.length) return -1;
    if (legal.length === 1) return legal[0];
    const rng = (opts && opts.rng) || C.mulberry32(hashVisible(vs) + lv * 257);

    // L1: heavily noisy legal play (wasting trumps / ignoring partner Nil & bags)
    if (lv === 1) {
      const scored = legal.map(c => ({ c, s: scoreHeuristicMove(c, vs, 1) * 0.04 + rng() * 230 }));
      scored.sort((a, b) => b.s - a.s);
      return scored[0].c;
    }

    // L2: noisy casual heuristic
    if (lv === 2) {
      const scored = legal.map(c => ({ c, s: scoreHeuristicMove(c, vs, 2) * 0.28 + rng() * 105 }));
      scored.sort((a, b) => b.s - a.s);
      return scored[0].c;
    }

    // L3: basic club-level heuristic (no partnership Nil/bag/pull-trump tactics)
    if (lv === 3) {
      const scored = legal.map(c => ({ c, s: scoreHeuristicMove(c, vs, 3) * 0.78 + rng() * 30 }));
      scored.sort((a, b) => b.s - a.s);
      return scored[0].c;
    }

    // L4: partnership tactical heuristic with minor natural human jitter
    if (lv === 4) {
      const scored = legal.map(c => ({ c, s: scoreHeuristicMove(c, vs, 4) + rng() * 22 }));
      scored.sort((a, b) => b.s - a.s);
      return scored[0].c;
    }

    // L5: deterministic full-partnership heuristics + Void-constrained CRN (12 worlds, damped)
    if (lv === 5) {
      const evals = evaluateCardsCRN(vs, legal, 12, false, 0.45);
      return evals[0].card;
    }

    // L6: Human Ceiling — Void-constrained CRN (56 worlds) + Exact Alpha-Beta Endgame Solver (<= 2 cards)
    const hw = vs.hand.length <= 2 ? 0.10 : 0.30;
    const evals = evaluateCardsCRN(vs, legal, 56, true, hw);
    return evals[0].card;
  }

  // ---- Real-Time Evaluation API ("◎ Eval") ----
  function evaluatePosition(vs, opts) {
    const oppLv = Math.max(1, Math.min(6, Number((opts && opts.opponentLevel) || 4)));
    const seat = vs.viewerSeat;
    if (seat < 0 || seat > 3) return { phase: vs.phase, advice: null };

    if (vs.phase === 'blind_decision') {
      const recBlind = decideBlindNil(vs, 6);
      const team = C.teamOf(seat);
      const diff = vs.matchScores[team] - vs.matchScores[1 - team];
      return {
        phase: 'blind_decision',
        recommendedBlindNil: recBlind,
        scoreDiff: diff,
        winPct: Math.max(10, Math.min(90, Math.round(50 + diff * 0.1 + (6 - oppLv) * 4)))
      };
    }

    if (vs.phase === 'bidding') {
      const exp = estimateExpectedTricks(vs.hand, vs.rules);
      const nilProb = evaluateNilProbability(vs.hand, vs.rules);
      const recBid = chooseBid(vs, 6);
      const candidates = [];
      const base = Math.max(1, Math.round(exp));
      const tryBids = new Set([0, Math.max(1, base - 1), base, Math.min(13, base + 1)]);
      for (const b of tryBids) {
        let ev = 0;
        if (b === 0) {
          ev = Math.round(nilProb * 100 - (1 - nilProb) * 100);
        } else {
          const under = Math.max(0, b - exp);
          const over = Math.max(0, exp - b);
          const bagCost = vs.rules.bagPenalty && vs.matchBags[C.teamOf(seat)] >= 7 ? 12 : 1;
          ev = Math.round(b * 10 - under * (b * 14 + 12) + over * (1 - bagCost * 0.4));
        }
        candidates.push({ bid: b, ev });
      }
      candidates.sort((a, b) => b.ev - a.ev);
      const team = C.teamOf(seat);
      const diff = vs.matchScores[team] - vs.matchScores[1 - team];
      return {
        phase: 'bidding',
        recommendedBid: recBid,
        expectedTricks: Number(exp.toFixed(1)),
        nilSuccessPct: Math.round(nilProb * 100),
        candidates,
        winPct: Math.max(8, Math.min(92, Math.round(50 + diff * 0.08 + (6 - oppLv) * 4)))
      };
    }

    if (vs.phase === 'playing' && vs.legalCards.length) {
      const ranked = evaluateCardsCRN(vs, vs.legalCards, 10, true).map(r => ({
        card: r.card,
        ev: Math.round(r.ev),
        winTrickPct: r.teamWinTrickPct,
        tag: classifyMoveTag(r.card, vs)
      }));
      const team = C.teamOf(seat);
      const diff = vs.matchScores[team] - vs.matchScores[1 - team];
      const topEv = ranked[0]?.ev || 0;
      const winPct = Math.max(5, Math.min(95, Math.round(50 + (diff + topEv) * 0.07 + (6 - oppLv) * 4)));
      const partnerNilRisk = vs.bids[C.partnerOf(seat)] === 0 && vs.tricksWon[C.partnerOf(seat)] === 0;
      const bagAlert = vs.rules.bagPenalty && vs.matchBags[team] >= 8;
      return {
        phase: 'playing',
        recommendedCard: ranked[0].card,
        moves: ranked.slice(0, 5),
        winPct,
        partnerNilRisk,
        bagAlert
      };
    }

    return { phase: vs.phase, moves: [] };
  }

  const api = {
    evaluateNilProbability,
    estimateExpectedTricks,
    decideBlindNil,
    chooseBid,
    chooseCard,
    scoreHeuristicMove,
    evaluatePosition,
    sampleHiddenWorld
  };

  root.SpadesAI = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
