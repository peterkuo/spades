# Spades Classic

Play online: https://peterkuo.github.io/spades/

A zero-dependency, offline-ready 4-player **2v2 partnership trick-taking card game** featuring **Classic Spades (500)**, **Nil & Blind Nil (+200 / -200)**, **Sandbags (10 bags = -100)**, and optional **Joker-Joker-Deuce-Deuce (JJDD: JR > JB > ♦2 > ♠2)** in one minimalist web app.

## Features

- **2v2 Partnership & Flexible Seats (1–4 humans + AI fill)**: Team up North + South vs East + West in Solo vs AI, Pass & Play (with full-screen anti-peek curtain), or zero-CDN Online P2P (4-char room code, QR code, up to 8 read-only spectators).
- **Complete Spades Rules & Variants (synced end-to-end)**: Classic 52-card deck (default) or **JJDD** (removes ♣2 / ♥2, adds Big Joker `JR` and Little Joker `JB`, trump ladder `JR > JB > ♦2 > ♠2 > ♠A > … > ♠3`), target score (`200 / 300 / 500`), Sandbags penalty (`10 bags = -100` toggle), Blind Nil (`+200 / -200` toggle), allow leading Spades anytime toggle, and failed Nil tricks as bags toggle. Encoded into share URLs, puzzles, and `SPADES-RECORD v1`.
- **Zero-Trust Mental Poker (SRA) P2P**: 257-bit safe-prime commutative encryption deals 13 private cards per player with post-round proof verification. Spectators strictly receive sanitized public messages only. AI seats in online rooms run transparently on the host device.
- **Strictly Isolated AI (Lv.1–Lv.6) & Real-Time Evaluation (`◎ Eval`)**: AI never peeks at hidden hands—uses only its own hand, played tricks, bids, and deduced void suits. Covers bidding & Nil safety valuation, covering partner's Nil, attacking opponent's Nil, avoiding sandbags, breaking Spades wisely, pulling trumps, void-constrained CRN determinization, and exact 2-trick endgame Minimax solving.
- **Desktop Dual-Pane & Mobile 4-Tab Layout**: Desktop single-page dual-pane (`1280×800`); mobile full-viewport table (`390×844`) with 4 lightweight bottom tabs (**Table / Tracker / Record / Eval**). The Tracker matrix pins **♠ Spades (trump) at the top row** and displays detected Void badges and Bid vs Won progress bars.
- **10 Tactical Puzzles & `SPADES-RECORD v1`**: Save, copy, download `.txt`, or paste a saved record directly to restore. Undo is always accepted vs AI, and uses accept/decline consent between humans.
- **Pure SVG cards & 4 felt themes**: Crisp large corner indices, 4-color suit option (colorblind-friendly), Pine / Linen / Navy / Dark themes, 18 languages, and standalone offline HTML (`Ctrl+S` / `⌘S`).
- **Free casual play only**: Virtual points only—no real money, deposits, or gambling.

## Add to Home Screen & Offline Use

- **iPhone / iPad (Safari)**: Tap **Share → Add to Home Screen → Add**.
- **Android (Chrome)**: Open the **⋮** menu and choose **Install** or **Add to Home screen**.
- **Offline HTML**: Use **? → Download offline HTML** (or `Ctrl+S` / `⌘S`) to save a single self-contained file. Online P2P requires the web version.

## Privacy & Analytics

- Local preferences and separate solo/multiplayer scoreboards stay in browser storage only.
- On the live GitHub Pages site only, anonymous page-view counts go to GoatCounter (`taione.goatcounter.com`) with no URL query strings, room codes, or card data. Offline files and local previews send no analytics.

## Author & License

Written under the pen name **TaiOne**, which sounds like Taiwan. Released under the [MIT License](LICENSE).

## Development & Verification

```sh
node tools/gen-icons.mjs
node tools/prepare-preview.mjs
node --test tools/verify.mjs
node tools/test-differential.mjs
node tools/test-properties.mjs
node tools/calibrate-levels.mjs
node tools/test-mutation.mjs
node tools/test-crypto-p2p.mjs
node tools/test-e2e-edge.mjs
```
