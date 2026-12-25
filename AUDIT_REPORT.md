# Spades Classic (`spades`) — v001 Audit Report

Date: 2026-12-25
Version: `v001`

## Quality Gates Summary (6/6 PASS + `verify.mjs` 17/17 PASS)

| Gate | Script | Result | Details |
| --- | --- | --- | --- |
| Static & WebApp Kit | `node --test tools/verify.mjs` | **PASS (17/17)** | 18 locales, no duplicate IDs, zero `重做`/`讓子`/`location.reload`/CDN, `offline.html` single file + LICENSE + R042 whitelist, `sw.js` cache + `preview.mjs` allowlist, GoatCounter isolation, `history/index.json`, `QrEncode` direct call, 54-card `PokerCards` bijection (`52=JB`, `53=JR`, `49=SJ`), JS syntax |
| Gate 1: Differential | `node tools/test-differential.mjs` | **PASS** | 2,000 rounds across 5 rule variants (`classic`, `jjdd`, `quick`, no-bag/allow-lead/nil-no-bag, jjdd+open-lead); `nil=897`, `blindNil=429`, `bagOuts=762`, JJDD ladder `JR > JB > ♦2 > ♠2 > ♠A > ♠K > ♠3`, `SPADES-RECORD v1` round-trip OK |
| Gate 2: Properties & Puzzles | `node tools/test-properties.mjs` | **PASS** | 200 rounds 52-card conservation, zero `-0`, end-state lock, strict AI vision isolation `40/40`, blind-decision hides own hand, 10/10 tactical puzzles valid & L4/L6 matched, malformed/duplicate record rejection |
| Gate 3: AI Calibration | `node tools/calibrate-levels.mjs` | **PASS** | Duplicate 2v2 rotating seats, 1,600 rounds, **0% illegal plays**, strictly monotonic `avgEV > 0` across all 5 adjacent pairs: `L2>L1 (+28.3, 70%)`, `L3>L2 (+46.4, 88.4%)`, `L4>L3 (+15.9, 47.2%, 6.54 tricks)`, `L5>L4 (+2.4, 56.9%, 6.57 tricks)`, `L6>L5 (+2.7, 56.3%, 6.60 tricks)`; **P95 ms**: `L1=0.03`, `L2=0.03`, `L3=0.02`, `L4=0.03`, `L5=2.34`, `L6=10.8` |
| Gate 4: Mutation Testing | `node tools/test-mutation.mjs` | **PASS (12/12)** | 12/12 targeted P0/P1 mutants **KILLED (100%)** in isolated temp directory |
| Gate 5: Crypto & P2P | `node tools/test-crypto-p2p.mjs` | **PASS** | 257-bit SRA 52-card round-trip (Standard + JJDD), 4/4 tamper/forge/prime checks rejected, voluntary-leave key handover, `PEER_PREFIX = taione-spd-`, `MAX_SPECTATORS = 8`, `RECONNECT_WINDOW_MS = 90000`, spectator filter blocks `private_hand` & `blind_nil_private` |
| Gate 6: Real Edge CDP E2E | `node tools/test-e2e-edge.mjs` | **PASS** | Desktop `1280×800` dual-pane 0px overflow; Mobile `390×844` 4 tabs preserve selected card & 0px overflow; Spades pinned top of Tracker matrix; JJDD Blind Nil panel + 2 Joker cells; QR `<svg>` 184×184 visible; `SPADES-RECORD v1` paste-to-restore; dual-tab local P2P SRA 13-card deal; standalone `offline.html` `file://` smoke; **0 console/page errors** |

## Known Pending Manual Checks
- Live physical iPhone/iPad Safari & Android Chrome Add-to-Home-Screen installation verification.
- Cross-network WebRTC (PeerJS Cloud) live test after GitHub Pages deployment.
- Live GoatCounter hit check after Pages goes live.
