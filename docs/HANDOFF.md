# 黑桃王 (`spades`) 專案交接

## 目標與使用情境
- 撲克牌類家族第十二款作品，歐美最受歡迎 4 人 2v2 搭檔叫墩吃墩撲克（南＋北 vs 東＋西）。
- 完整支援標準 52 張（預設 500 分）、Nil（+100/-100）、Blind Nil（看牌前決定 +200/-200）、沙包罰分（10 袋 -100）、以及 **Joker-Joker-Deuce-Deuce（JJDD：JR > JB > ♦2 > ♠2 > ♠A..♠3）** 流派；支援單人對電腦、同機傳玩（全螢幕防偷窺遮罩）、線上 P2P（4 碼房號＋QR＋最多 8 人唯讀觀戰）與離線單檔 `offline.html`（`Ctrl+S`／`⌘S`）。

## 使用者已確認的偏好、專案例外及原因
- 遵循 `POKER-GAME-SPEC.md` 全部 10 項憲法核對清單，無任何省略項。
- 依使用者本次授權：完成 6 道品質驗收與本機 Git 提交後，嘗試一次 `gh repo create peterkuo/spades` 推送與啟用 GitHub Pages；若遇 HTTP 403 rate limit 則不重試並於本檔留下一鍵補發布指令。

## 檔案分工、資料保存、版本與快取機制
- 共用四件套：`poker-cards.js`（52＋`52=JB`/`53=JR` 零撞碼）、`mental-poker.js`（257-bit SRA）、`p2p-net.js`（前綴 `taione-spd-`，排除於 `offline.html`）、`qr.js`。
- 核心與 AI：`spades-core.js`、`spades-ai.js`、`app.js`、`locales.js`（18 語系）。
- 網站與離線：`index.html`、`style.css`、`version.js`（`v002`）、`sw.js`、`site.js`、`download.js`、`versions.js`、`offline.html`、`manifest.webmanifest`、`history/index.json`（`[]`）。
- 瀏覽器本地保存鍵：`spades:v1:state`（偏好＋單／多人分離累計戰績）、`spades:v1:lang`（手動語系偏好），全數包覆安全 `try/catch`。

## 單檔離線版產生與驗收、授權和素材來源
- 以 `node tools/prepare-preview.mjs` 產生 `offline.html`，已排除 `site.js`、`download.js`、`versions.js`、`p2p-net.js`，並保留 R042 `moreAppsLink` 單一白名單外連（僅點擊開啟）。
- 全部程式、SVG 牌面與 PNG 圖示（`tools/gen-icons.mjs` 黑桃 A＋松綠絨布）皆為原創自製，採用 MIT License（`LICENSE`，© 2026 TaiOne）。

## 本次更新的通用偏好與範本同步狀態
- 已完整核對 `C:\projects\AGENTS.md`、`webapp-kit/AGENTS.md`、`design.md`、`publishing.md`、`languages.md`、`legal.md`、`POKER-GAME-SPEC.md`、`KNOWLEDGE-POKER.md`。
- 避坑項目全數通過：無 `location.reload`（含註解）、無裸寫儲存鍵註解、無 `src=`/`href=` 變數名、`app.js` 無 `data-text="browserUpdates"`、`directory-names.json` 避開與 `spades` 同名（`en: "Spades Classic"`, `fr: "Atout Pique"`, `tr: "Maça Ası"`）、零 `-0`、無 BOM UTF-8。

## 共用 webApps.html 與 GitHub 公開 webApps 目錄各自的登記及驗收狀態
- **待總控窗口同步**：本機 `catalog.mjs --add/--refresh` 因 Local 清單服務（port 4417）未啟動回傳 `fetch failed`；GitHub 公開目錄 `webApps` 目前由 `polish-r2-webApps` 持有寫入鎖，請於該批次釋放後執行首次收錄並同步 `webApps.html`。

## 本機預覽、測試、建置及發布指令
```powershell
Set-Location C:\projects\webApp\spades
node tools/gen-icons.mjs
node tools/prepare-preview.mjs
node tools/preview.mjs
node --test tools/verify.mjs
node tools/test-differential.mjs
node tools/test-properties.mjs
node tools/calibrate-levels.mjs
node tools/test-mutation.mjs
node tools/test-crypto-p2p.mjs
node tools/test-e2e-edge.mjs
```

## GitHub 儲存庫、分支、Pages 來源、正式網址
- 儲存庫：`https://github.com/peterkuo/spades`（公開，預設分支 `main`）
- 初始發布提交：`8fbd97bf493d66b510402e312f5433dd002f22b1`（`LOCAL === REMOTE` 已比對一致）
- Pages 來源：`main` / `/`（`https_enforced: true`，`gh api -X POST repos/peterkuo/spades/pages` 已啟用，觸發首次部署）
- 正式網址：`https://peterkuo.github.io/spades/`

## 如何查核線上版本與本機待發布內容
- 正式站：`https://peterkuo.github.io/spades/version.js`（預期 `const RELEASE = 'v002';`）
- 檢查部署：`gh api repos/peterkuo/spades/pages/builds --jq '.[0] | {status, commit, updated_at, error}'`

## 統計、搜尋驗證及索引狀態
- `site.js` 已配置 GoatCounter 正式站條件（`https://taione.goatcounter.com/count?p=/spades/&t=spades`），本機／離線不送請求。

## 已測項目與結果、實機待測項目
- **v002（2026-12-26 Wave4A-PokerRed 依 `docs/REVIEW.md` Top 3 修繕）**：
  1. **P2P 跨端同步修復**：`spades-core.js` 新增 `playRemoteCard` 處理客端／觀戰者隱藏手牌的公開出牌驗證；`app.js` 客端不再本地亂洗假手牌，補上中途同步、房主多端轉發（relay）、局末 `showdown_reveal` 攤牌廣播與 `resultNextBtn` 續局廣播，並調正 P2P SRA 文案為誠實描述。
  2. **手機端工具列解放與觸控防呆**：將 `.side-toolbar`（悔棋／前進／評估／新局／模式）搬離手機會隱藏的 `.pane-side`，於牌桌頂端常駐單手可達；刪除手牌列冗餘 `Clear` 鍵；手機 `.bid-btn` 高度升至 `44px`、隱藏左右家難辨迷你牌背；`#newRoundBtn`（進行中）與 `#resetScoreBtn` 補上兩段式防誤觸確認。
  3. **JJDD 殘局牌譜往返＋80/20 減肥＋同副牌種子**：修復 `makeMidgamePuzzle` 的 `blindDecisions` 與 `MIDGAME:` 標記，10 道殘局（含 `p9-jjdd-boss`）全數支援 `SPADES-RECORD v1` 匯出與還原；頂列 `#language` 收進 `？` 對話框、移除 `#modeDialog` 重複外觀設定；一般對局分享連結加入 `?seed=` 支援同副牌挑戰；清理 `spades-ai.js` 重複 `exactSolve` 死碼並對齊 `◎ Eval` 與 `Hint` 權重。
  4. **自動化驗證全數通過**：`verify.mjs` 17/17 PASS、`test-properties.mjs`（含 10/10 殘局牌譜往返）PASS、`test-crypto-p2p.mjs` PASS、`test-e2e-edge.mjs`（含雙分頁 P2P 實打完整第 1 墩同步與手機工具列可見性）PASS、`stability-lint` 0 error / 0 warn、`stability-smoke` 5/5 gates、`offline.html` 已重建同步至 `v002`。
- 歷史紀錄詳見 [AUDIT_REPORT.md](../AUDIT_REPORT.md)。
- 待實機項目：iPhone／Android 實機安裝與跨網路 WebRTC 對戰測試。

## 已知限制與下一步
- 公開清單一行介紹建議草稿（供總控窗口確認）：
  - 繁中：「經典 4 人 2v2 黑桃王叫墩吃墩撲克，支援 Nil／Blind Nil、沙包罰分、JJDD 大小鬼王牌流派、Lv.1–6 搭檔電腦與加密連線。」
  - 英文：「Classic 4-player 2v2 partnership Spades with Nil, Blind Nil, Sandbags, optional JJDD trump deck, Lv.1–6 AI, void tracker, and encrypted P2P.」
