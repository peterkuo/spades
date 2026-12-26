# 產品評審團審查意見：`spades`

> 修繕進度：已於 v002 完成 Top 3 與關鍵 Bug 修繕
> 審閱日期：2026-12-26｜審閱模式：多觀點產品評審團（唯讀審閱，未修改任何程式碼）
> 綜合評分：**74 / 100**（🔴 <75 需重構或大修）｜美學 85 · 介面合理性 64 · 極簡 76 · 傳播 78 · 護城河 82
> 一句總評：單機牌理與 L1-L6 搭檔 AI 屬精品水準，但 P2P 跨端實戰會卡死且手機主牌桌藏起了悔棋與模式工具列。

---

## 1. 一句總評與五維短評

**總評**：單機引擎與 AI 底子扎實到像精品，但「線上零信任 P2P 實戰會拒收對手出牌」加上「手機牌桌頁把悔棋／評估／模式整排工具列藏起來」，讓整體停在半成品交界。

| 維度 | 分數 | 一句短評 |
| --- | --- | --- |
| 美學（Aesthetics） | 85 | 無印松綠／亞麻絨布與自製純 SVG 牌面（含 JR/JB 鬼牌與 4 色切換）極乾淨，僅手機左右家 `0.65rem` 名牌與 13 張 `8px` 迷你牌背略顯局促。 |
| 介面合理性（UX Ergonomics） | 64 | 桌機雙欄順手，但手機版主牌桌把 `.side-toolbar`（悔棋／評估／新局／模式）藏進分頁、P2P 客端會因假手牌擋掉遠端出牌、高危重開／清零無防呆。 |
| 極簡（KISS & Minimalism） | 76 | 主牌桌操作克制，但頂列直接擺 18 語選單在手機端被迫折兩行，手牌列留了單選遊戲根本不需要的常駐 `Clear` 鍵，`Mode` 與 `?` 還重複放了外觀設定。 |
| 傳播（Virality） | 78 | 獨立分享鍵＋本地 SVG QR＋規則／房號／題庫深連結做得很完整，但一般對局結束的分享只帶規則參數、沒帶同副牌種子挑戰碼，少了「這把超扯你來打」的傳播鉤子。 |
| 差異化護城河（Moat） | 82 | 完整落實 JJDD（`JR > JB > ♦2 > ♠2`）變體、L1–L6 嚴格隔離搭檔 AI＋殘局 Alpha-Beta 精算、置頂黑桃記牌矩陣與 10 道實戰題庫，護城河深；唯「零信任 SRA P2P」目前僅房主本機跑模擬，尚未真正在線分散執行。 |

---

## 2. 七問直擊

### 2.1 賣點是什麼？
- **核心賣點**：一款「零依賴、可離線、同時吃透經典 500 分與美式 JJDD 大小鬼流派」的 4 人 2v2 搭檔黑桃王，配備不偷看底牌且懂護 Nil／拆 Nil／閃沙包的 L1–L6 搭檔 AI 與即時記牌／評估助手。
- **誰在什麼情境下最受益**：
  1. 想練「Nil 掩護與算沙包」或「JJDD 王牌階梯」的中進階黑桃王玩家（用 `◎ Eval`＋10 道殘局題庫＋置頂黑桃記牌矩陣練習）。
  2. 飛機／高鐵無網路環境下想打幾局乾淨無廣告 2v2 黑桃王的休閒玩家（`offline.html` 單檔即開即玩）。
- **模糊或過度宣稱處**：README 與徽章主打「Zero-Trust Mental Poker (SRA) P2P」，但實際程式裡並非各端互鎖洗牌，而是房主單機跑完加密儀式後明文發牌，實際護城河在**規則完整度＋單機 AI／記牌體驗**，不在已宣稱的去中心化連線。

### 2.2 功能有達到宣稱嗎？（功能核實）
逐條比對 `README.md`、`docs/HANDOFF.md`、`index.html` 與 `app.js` / `spades-core.js` / `spades-ai.js` / `mental-poker.js` / `p2p-net.js`：

1. **【P0 實質漏洞】P2P 連線對戰與觀戰在實戰中會卡死（`app.js:400-403, 587-608`）**
   - 房主開房立刻執行 `startP2PRound()`（`app.js:536`）；但客端加入收到 `seat_assign` 時（`app.js:587-592`）卻呼叫 `startNewRound({ keepCrypto: true })` 在本地另外亂數洗了一副假牌，接著 `private_hand`（`app.js:594-598`）**只覆寫客端自己的 `app.game.hands[mySeat]`**，其餘 3 家（含觀戰者視角的全部 4 家）仍握著客端自己亂洗的假牌。
   - 當遠端玩家打出某張牌廣播 `game_play` 時，客端在 `applyActionPlay`（`app.js:402-403`）執行 `const legal = C.getLegalCards(app.game, seat); if (!legal.includes(cardId)) return false;`——只要那張牌不在客端本地亂數假手牌裡，**遠端出牌會被直接靜默丟棄，牌局無法進行**；連結束畫面 `showdownDetails` 攤開的他家初始手牌也是錯的；按 `resultNextBtn`（`app.js:1215`）也沒有同步開啟下一局 P2P。
   - 註：`test-e2e-edge.mjs` 僅驗證「雙分頁發 13 張牌」，未跑完首墩跨分頁出牌，因此漏抓此致命缺陷。
2. **【P0 宣稱落差】「Zero-Trust Mental Poker」其實是房主本機單人代跑（`app.js:536-573`）**
   - `mental-poker.js` 本身有完整可靠的 257-bit SRA 與 `verifyProofBundle`，但 `app.js` 的 `startP2PRound()` 竟在房主單一瀏覽器內呼叫 `MP.runFullProtocol(['S0','S1','S2','S3'])`（`app.js:539`），由房主一人生成 4 副手牌與所有金鑰、自行驗證後就對房內廣播 `cryptoVerified: true`，再把每家手牌用明文 `private_hand` 傳給客端（`app.js:565-568`）。房主開房瞬間已知全場 52 張牌，客端從未參與 `shuffleAndLock` / `unlockAndRelockEach` 或收到 `proofBundle` 驗證。
3. **【P1 匯出／匯入真實 Bug】JJDD 題庫（如 `p9-jjdd-boss`）匯出牌譜後無法重新匯入（`spades-core.js:783, 630-634, 706-713`）**
   - `makeMidgamePuzzle` 固定把 `blindDecisions` 設為 `[null, null, null, null]`；當匯出有啟用 `blindNil: true` 的題庫（例如 `p9-jjdd-boss`）時，`exportRecord` 會寫出 `RULES: ...-N1-J-...` 但省略 `BLIND:` 行。
   - 使用者在 `Save / Load`（`#ioDialog`）貼上該字串按匯入時，`importRecord` 依規則將初始 `phase` 設為 `'blind_decision'`，因無 `BLIND:` 紀錄便停留在 `'blind_decision'`，下一行執行 `submitBid()` 直接拋出 **`Error: Not in bidding phase`**。
4. **【P2 程式品質與評估一致性】`spades-ai.js` 重複函式與 `◎ Eval`／`Hint` 微小落差**
   - `spades-ai.js:503-519` 定義了舊版 `exactSolve(simState, myTeam)`，隨即在 `587-616` 被 4 參數版 `exactSolve(simState, myTeam, alpha, beta)` 覆蓋成死碼。
   - `evaluatePosition`（`spades-ai.js:823`）呼叫 `evaluateCardsCRN(vs, vs.legalCards, 10, true)` 時未傳入 `heurWeight`，而 `Hint` 按鈕呼叫的 L6（`spades-ai.js:766`）跑 56 worlds 且帶 `heurWeight` `0.30`/`0.10`，同分局面下偶爾會出現 `◎ Eval` 首選與 `Hint` 推薦不同一張牌的情況。
5. **其餘核心規則與 AI 實作確實到位**：標準 52 張與 JJDD（`JR > JB > ♦2 > ♠2 > ♠A..♠3` 全部判定為 `effSuit === 3`）、Blind Nil 看牌前遮罩、沙包 10 袋 `-100`、Nil 誤吃計袋、防偷窺遮罩、悔棋同意制與 10 道戰術題庫（特別是 `p9-jjdd-boss` 考出 `JB` 壓 `♦2`/`♠2`）均有實碼支撐。

---

### 2.3 操作方式、任務流程與介面配置合理且最佳化了嗎？

1. **【P0 手機端重大配置失誤】手機版「牌桌頁」找不到悔棋、評估、新局與模式切換**
   - 在 `index.html:164-174`，整個遊戲主工具列 `.side-toolbar`（`↶ Undo │ ↷ Forward`、`◎ Eval`、`↺ New`、`☰ Mode`）被包在右側欄 `#paneSide` 內。
   - 但 `style.css:853-863` 在 `<= 959px` 時，只要切在預設的 `Table` 分頁，`.pane-side` 就被設成 `display: none`。結果手機玩家打牌打到一半想**悔棋、開 `◎ Eval` 看建議、開新局、或切換成 Pass & Play / JJDD 模式**，必須先跳離牌桌切換到 `Tracker`／`Record`／`Eval` 分頁才能按到！這完全違反「高頻操作與牌桌上下文同屏可達」原則。
2. **【P1 觸控熱區與誤觸風險】**
   - **手機叫墩按鈕低於最小觸控規範**：`.bid-btn` 在手機 CSS 僅 `min-height: 34px`（`style.css:891`），低於系統定義的 `--tap-min: 44px`，在 `390px` 螢幕 7 欄並排且緊鄰手牌區，大拇指很容易誤觸相鄰數字直接送出叫墩（叫墩後無法像出牌那樣先預覽再確認）。
   - **高危清空鍵毫無防呆**：工具列的 `#newRoundBtn`（`↺ New`）一按下去立刻呼叫 `startNewRound()` 並把 `app.undoStack` 清空（`app.js:346`），**零確認、不可復原**；計分板的 `#resetScoreBtn`（`Reset`）也是一按直接清空累計戰績。
   - **出牌確認流順暢，但多了一顆無用的 `Clear` 鍵**：點 1 次選牌浮起、再點同張牌或按 `Play` 出牌，桌機／手機手感都穩；但黑桃王永遠只出 1 張牌，手牌列卻常駐 4 顆等寬按鈕裡的 `#clearSelBtn`（`Clear`，`index.html:146`），手機上擠佔了 25% 的底部主動作條，甚至連 `.combo-preview` 的 CSS 命名都是從大老二複製過來的殘留。
3. **【端到端主流程與視覺回饋】**
   - **打開 → 叫墩 → 出牌 → 結算 → 下一局**：首屏 1 秒即可玩（無遮罩、無登入牆）；但若開啟 `Blind Nil`（如 JJDD），每局開局都會在牌桌下半部額外彈出 `#blindPanel` 再切換成 14 顆按鈕的 `#bidPanel`，而在手機端 `.table-felt` 設了 `overflow: hidden`，若同時開了題庫橫幅 `#puzzleBanner`＋`#mobileEvalBar`，`iPhone SE (667px)` 高度極可能發生垂直壓迫。
   - **收墩節奏**：每墩結束停留 `650ms`（`app.js:424`）並以金邊高亮贏家牌面，對熟手很爽快，但對新手而言若剛好離桌半秒可能沒看清第 4 家出了什麼就被收走（目前只能在 `Record` 分頁翻字看）。

---

### 2.4 KISS 了嗎？最簡了嗎？
距離「80/20 主頁克制」還有 3 處明確減法空間：
1. **頂列資訊密度過高（`index.html:32-48`）**：頂列同時放了標題、模式膠囊、`v001 by TaiOne`、AI 難度選單、18 語選單、`Share`、`?` 共 7 個元件，導致手機 `390px` 強制折成兩列（吃掉約 `86px` 寶貴牌桌高度）。**「語言選單 (`#language`)」屬於開站調一次就不再碰的低頻設定**，應收進 `？` 說明對話框頂端。
2. **外觀設定重複出現兩處**：`桌布主題` 與 `4 色花色` 同時出現在 `#modeDialog`（`index.html:323-336`）與 `#helpDialog`（`index.html:386-399`），該統一收斂：桌布與牌色屬純個人顯示偏好，只留 `？` 即可；`☰ Mode` 專心處理對戰模式、AI 席位與變體規則。
3. **去工程師腔與冗餘按鈕**：
   - `Rules` 標籤裡的 `NoBags`、`B.Nil`、`T1/13 · NS 0/4 · EW 0/3` 與 `#modeDialog` 的 `Transport: WebRTC (PeerJS Cloud)` 偏工程術語，一般牌友看不懂什麼是 `WebRTC (PeerJS Cloud)`（其實直接講「線上連線」vs「本機多分頁測試」或把測試通道收起來更直覺）。
   - 手牌操作條刪除 `#clearSelBtn`（改由點選已選牌取消／或只留 `Play`、`Hint`、`Sort` 三鍵），按鈕更寬更好按。

---

### 2.5 有更好的做法嗎？
1. **把 P2P 狀態機改成「房主權威公開視角＋真正互動式 SRA（或誠實標示）」**：
   - **短期止血（必做）**：在 `p2p-net.js` / `app.js` 明確區分「未參與洗牌」與「公開牌桌狀態」，客端與觀戰者端應維護公開的 `playedCards`、`handCounts[0..3]` 與僅屬於 `mySeat` 的手牌（`applyActionPlay` 在遠端訊息進來時對非己方座位檢查的是「該牌未出過＋跟花/破黑桃規則」，而非拿本地假洗的 `hands[seat]` 來擋）；同時補上 `next_round` 廣播同步與結束後 `showdown_reveal` 亮牌資料。
   - **長期正道**：若要繼續掛「Zero-Trust Mental Poker」，就讓 `p2p-net.js` 真正跑完各連線真人對 `shuffleAndLock` / `unlockAndRelockEach` / `releaseSlotKey` 的訊息交換與 `proofBundle` 廣播驗證；若在 2 人＋2 AI 混打情境無法做到真正的無房主算力，就誠實改標「點對點加密通道（房主代算 AI）」以免誤導懂密碼學的玩家。
2. **「同副牌種子挑戰」分享連結**：結算頁的 `Share` 加上 `?seed=...&rules=...` 與雙方得分摘要，讓朋友點開 QR／連結可以直接打同一副牌、看誰這手 Nil 或沙包處理得比較好（這比單純分享 `?rules=...` 更有社群黏著度）。
3. **手機端把「迷你工具列」置於牌桌上方或頂列**：把 `↶ 悔棋`、`◎ 評估`、`☰ 模式` 三個高頻／關鍵鈕抽出 `.pane-side`，讓手機玩家在 `Table` 頁也能單手點到，再把 `↺ 重開` 收進 `☰` 或加二次確認。

---

## 3. 六大評審犀利點評

- 🎨 **美學與視覺總監**：牌面 SVG 與四款低彩度絨布氣質極佳（連 JJDD 大小鬼與 `♦2★`/`♠2★` 角標都很克制不俗氣），但手機端把 13 張 `8px` 迷你牌背硬塞在 `64px` 寬的東西家欄位、加上頂列兩行擠壓，破壞了原本的留白呼吸感——手機端左右家直接顯示「張數膠囊」就好，不需要那排看不清的 `8px` 牌背。
- 🖐️ **互動／流程與介面合理性審查員**：把 `.side-toolbar` 放進手機會隱藏的 `.pane-side` 是嚴重盲區，等於手機玩家在牌桌上沒有悔棋和選規則鍵；再加上 P2P 客端會用假手牌拒絕房主的合法出牌，這兩處不修不能放上公開目錄。
- ✂️ **80/20 減法極簡師**：主畫面頂列擺 18 語下拉選單、牌桌手牌列擺單張遊戲用不到的 `Clear` 鍵、以及 `Mode` 跟 `？` 兩邊都放外觀開關，都是「怕使用者找不到所以到處放」的典型冗餘；刪掉這三處，整頁瞬間清爽兩成。
- 🚀 **病毒傳播與分享顧問**：你們已經做了這麼強的 10 道殘局題庫跟 `SPADES-RECORD v1` 牌譜，卻在「一般局結算分享」只給一條沒有牌局種子（seed）的空規則網址；加個 `?seed=...` 讓兩組人馬打同一副 Duplicate 牌比總分，傳播力才會真正打開。
- 😈 **魔鬼代言人**：你們自己寫的 `AUDIT_REPORT.md` 寫著 6/6 PASS、SRA/P2P 雙分頁驗收通過，結果 E2E 只測了「發完 13 張牌」沒測「打完第 1 墩」，也沒讓房主以外的人參與 SRA 金鑰交換——測試全綠燈卻掩蓋了「真連線打不完第一墩」跟「偽零信任」兩個大洞。
- 🎯 **領域／目標族群專家**：黑桃王規則與 AI 戰術細節非常地道（懂得只在 `bags >= 8` 或對手已成約時積極避袋、會掩護搭檔 Nil、JJDD 的 `JR > JB > ♦2 > ♠2` 順序也完全正確），對真正會打 Spades 的玩家來說，這套 AI 與記牌器已經贏過市面上九成休閒版 App。

**⚖️ 評審團觀點衝突處**：
- **領域專家 vs 減法極簡師**：領域專家極力捍衛 `4×13 置頂黑桃矩陣`、`斷門標籤`、`Nil/沙包進度條` 與 `◎ Eval`；極簡師認為一般休閒玩家用不到這麼多資訊。共識折衷：這套是該 App 的核心護城河，**桌機保留於右側邊欄、手機收在獨立的 `Tracker / Eval` 分頁**是正確架構，不該刪減，只需把「低頻設定（語言、重複的外觀選單）與多餘的 `Clear` 鍵」砍掉即可。

---

## 4. 🏆 Top 3 最該改的高槓桿升級建議

1. **修復 P2P 跨端出牌同步與安全檢核（`app.js:402-403, 587-615`）——【投入中 × 救命必改】**
   - 改動方式：在 P2P 客端／觀戰者端，只對 `mySeat`（若有）比對己方手牌；對遠端座位的 `game_play` 改以公開狀態驗證「該牌未出現於 `playedCards`、符合跟花與破黑桃規則」，不再拿本地亂洗的假手牌阻擋合法遠端出牌。補上房主按 `resultNextBtn`（`下一局`）時的新局廣播與攤牌公開，並把目前「房主本機代跑 SRA」的文案改實或實作多端金鑰交互。
   - 爽度提升：真正能跨裝置／雙分頁打完一整場 500 分 P2P 黑桃王，不再於第 1 墩靜默卡死。

2. **把 `.side-toolbar` 從手機隱藏區解放＋清除 `Clear` 鍵與防呆（`index.html:142-174`、`style.css:853-895`、`app.js:1199-1210`）——【投入極小 × 手感飆升】**
   - 改動方式：在手機版將 `↶ 悔棋`、`◎ 評估`、`↺ 新局`、`☰ 模式` 保留為牌桌上緣（或頂列第二排）常駐小工具列，不再隨 `.pane-side` 消失；拿掉手牌區冗餘的 `#clearSelBtn`（`Clear`），讓 `Play` / `Hint` / `Sort` 三鍵寬度放大；手機 `.bid-btn` 拉高到 `44px`；`#newRoundBtn`（進行中）與 `#resetScoreBtn` 補上確認提示（或保留 `undoStack` 快照）。
   - 爽度提升：手機單手打牌時悔棋、開評估、切 JJDD 模式零切頁直達，也不再一滑誤清整局或戰績。

3. **修掉 JJDD 題庫牌譜匯出匯入崩潰＋頂列減肥與種子分享（`spades-core.js:783`、`index.html:38-46`、`app.js:879-911`）——【投入小 × 完整度拉滿】**
   - 改動方式：`makeMidgamePuzzle` 依 `rules.blindNil` 填入預設 `blindDecisions`（`false`），讓含 JJDD／Blind Nil 的題庫能順利完成 `SPADES-RECORD v1` 匯出與再匯入；把頂列 `#language` 收進 `？` 對話框頂部讓手機頂列回復單行；分享連結加入 `?seed=...` 支援「同副牌重複挑戰」。
   - 爽度提升：10 道題庫＋牌譜分享閉環零錯誤，手機牌桌多出 ~40px 呼吸感，還多了朋友互尬同一副牌的病毒玩法。

---

## 5. 💎 最值得保留、千萬別改壞的原亮點

1. **JJDD（`JR > JB > ♦2 > ♠2`）全鏈路一致實作與視覺角標**：從核心 `effSuit`/`cardPower`、L1–L6 AI 估墩、`p9-jjdd-boss` 實戰題、記牌矩陣原位換成紅框 `JB`/`JR` 到手牌右上角精巧的 `♦2★`/`♠2★` 小標，完全無撞碼且不破版。
2. **極速零配置 CRN Rollout＋殘局 Alpha-Beta 精算（L6 P95 10.8ms）與嚴格不偷看底牌設計**：AI 僅讀 `visibleState`，實戰懂得只在 `bags >= 8` 或對手已成約時才積極避沙包，且會保護搭檔 Nil，棋力水準極高。
3. **黑桃置頂的 4×13 記牌矩陣＋斷門徽章＋手牌雙擊確認防誤觸**：王牌固定在第一列一眼掃盡剩餘黑桃張數，點兩下才出牌在手機窄螢幕極度防誤觸。

---

## 6. 📋 給開發窗口的討論起手式（精準改版指令）

> 請優先盤點並修復本次唯讀審查抓到的兩個 P0／一個 P1 問題，再做手機端 80/20 減法打磨：
> 1. **修復 P2P 跨端出牌卡死與誠實標示／補完協定（P0）**：修正 `app.js` 客端與觀戰者收到 `seat_assign` 後仍用本地假洗牌阻擋 `applyActionPlay`（`getLegalCards`）的問題，改為客端僅維護公開出牌與剩餘張數（對遠端出牌檢核跟花／破黑桃／未出過即可），同步補上 `next_round` 廣播與攤牌同步；同時評估要實作跨端真 SRA 交換，或將目前「房主單機執行 `MP.runFullProtocol`」的說明調正。
> 2. **解放手機端牌桌工具列與觸控修正（P0）**：勿將 `.side-toolbar`（`undoBtn`/`evalToggleBtn`/`newRoundBtn`/`modeBtn`）藏進手機版預設隱藏的 `.pane-side`；移除手牌列冗餘的 `clearSelBtn`，將手機 `.bid-btn` 升至 `44px`，並為進行中的 `newRoundBtn` 與 `resetScoreBtn` 加上防誤觸確認。
> 3. **修復 JJDD 題庫匯出匯入異常與 80/20 減肥（P1）**：於 `spades-core.js` `makeMidgamePuzzle` 補齊 `blindDecisions` 避免 `p9-jjdd-boss` 匯出後再匯入炸 `Not in bidding phase`；把頂列 `#language` 收進 `#helpDialog`，移除 `#modeDialog` 重複的外觀設定，並建議加上 `?seed=` 同副牌挑戰分享與 `test-e2e-edge.mjs` 跨分頁實打一墩的回歸測試。
