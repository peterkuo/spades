// Gate 6: Real Headless Microsoft Edge CDP Dual-Viewport & Dual-Tab P2P E2E Verification
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, join } from 'node:path';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAllowedPreviewFile } from './preview.mjs';

const EDGE_PATHS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
];
const BROWSER = EDGE_PATHS.find(p => existsSync(p));
if (!BROWSER) throw new Error('No Chromium/Edge binary found for E2E.');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml'
};

function startStaticServer(rootDir) {
  const server = createServer(async (req, res) => {
    const p = new URL(req.url, 'http://127.0.0.1').pathname;
    const file = p === '/' ? 'index.html' : p.slice(1);
    if (isAllowedPreviewFile(file)) {
      try {
        const data = await readFile(join(rootDir, file));
        res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(data);
        return;
      } catch { /* fallthrough */ }
    }
    res.writeHead(404).end();
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r({ server, url: `http://127.0.0.1:${server.address().port}/` })));
}

class CDPClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.ready = new Promise((res, rej) => {
      this.ws.addEventListener('open', res, { once: true });
      this.ws.addEventListener('error', rej, { once: true });
    });
    this.ws.addEventListener('message', ev => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { res, rej } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message));
        else res(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error('Eval error: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result?.value;
  }
  close() { try { this.ws.close(); } catch { /* ignore */ } }
}

const wait = ms => new Promise(r => setTimeout(r, ms));
const rootDir = resolve('.');
const { server, url } = await startStaticServer(rootDir);
const userData = mkdtempSync(join(tmpdir(), 'spd-edge-'));
const debugPort = 9300 + Math.floor(Math.random() * 400);
const proc = spawn(BROWSER, [
  '--headless=new', '--disable-gpu', '--no-sandbox',
  `--remote-debugging-port=${debugPort}`,
  `--user-data-dir=${userData}`,
  'about:blank'
], { stdio: 'ignore' });

async function getJSON(u) {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(u); if (r.ok) return r.json(); } catch { /* retry */ }
    await wait(150);
  }
  throw new Error('CDP endpoint timeout: ' + u);
}

async function openTab(targetUrl) {
  const res = await fetch(`http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(targetUrl)}`, { method: 'PUT' });
  const info = await res.json();
  const c = new CDPClient(info.webSocketDebuggerUrl);
  await c.ready;
  await c.send('Runtime.enable');
  await c.send('Page.enable');
  await c.send('Browser.setDownloadBehavior', { behavior: 'deny' }).catch(() => {});
  await c.send('Page.setDownloadBehavior', { behavior: 'deny' }).catch(() => {});
  return { client: c, id: info.id };
}

try {
  await getJSON(`http://127.0.0.1:${debugPort}/json/version`);
  const errors = [];
  function watchErrors(client, label) {
    client.ws.addEventListener('message', ev => {
      const m = JSON.parse(ev.data);
      if (m.method === 'Runtime.exceptionThrown') errors.push(`[${label}] exception: ${m.params?.exceptionDetails?.text}`);
      if (m.method === 'Runtime.consoleAPICalled' && m.params?.type === 'error') errors.push(`[${label}] console.error: ${JSON.stringify(m.params.args)}`);
    });
  }

  // ---- 1. Desktop 1280x800 single-page dual-pane ----
  const desk = await openTab(url + '?lang=zh-TW');
  watchErrors(desk.client, 'desktop');
  await desk.client.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await wait(800);

  const dInfo = await desk.client.eval(`(() => {
    const tbl = document.querySelector('.pane-table').getBoundingClientRect();
    const top = document.querySelector('.topbar').getBoundingClientRect();
    const side = document.querySelector('.pane-side').getBoundingClientRect();
    const hand = document.getElementById('playerHand');
    const card = document.querySelector('#playerHand .card-btn')?.getBoundingClientRect();
    const seat0 = document.getElementById('seat0Name')?.textContent;
    const seat1 = document.getElementById('seat1Name')?.textContent;
    const seat2 = document.getElementById('seat2Name')?.textContent;
    const seat3 = document.getElementById('seat3Name')?.textContent;
    const sb = document.getElementById('scoreboardGrid')?.textContent;
    return {
      lang: document.documentElement.lang,
      version: document.getElementById('version')?.textContent,
      overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
      handOverflow: hand.scrollWidth > hand.clientWidth + 1,
      tableTop: Math.round(tbl.top),
      tableBottom: Math.round(tbl.bottom),
      topbarLeft: Math.round(top.left),
      tableRight: Math.round(tbl.right),
      sideWidth: Math.round(side.width),
      cardW: card ? Math.round(card.width) : 0,
      hasSide: getComputedStyle(document.querySelector('.pane-side')).display !== 'none',
      mobileTabsHidden: getComputedStyle(document.querySelector('.mobile-tabs')).display === 'none',
      handSvgCount: document.querySelectorAll('#playerHand svg.pcard-svg').length,
      undoText: document.getElementById('undoBtn')?.textContent,
      fwdText: document.getElementById('redoBtn')?.textContent,
      moreAppsHref: document.getElementById('moreAppsLink')?.getAttribute('href'),
      firstSuitRow: document.querySelector('#deckMatrix .dm-suit')?.textContent,
      seat0, seat1, seat2, seat3, sb,
      modeBadgeTag: document.getElementById('modeBadge')?.tagName,
      evalPillTag: document.getElementById('evalStatusTag')?.tagName,
      state: window.SpadesApp?.getState()
    };
  })()`);
  assert.equal(dInfo.lang, 'zh-TW');
  assert.match(dInfo.version, /^v\d{3,} by TaiOne$/);
  assert.equal(dInfo.overflow, false, 'Desktop horizontal overflow!');
  assert.equal(dInfo.handOverflow, false, 'Desktop player hand horizontal overflow!');
  assert.ok(dInfo.tableTop <= 24, `Desktop left table must align near top, got top=${dInfo.tableTop}`);
  assert.ok(dInfo.tableBottom >= 776, `Desktop left table must reach bottom, got bottom=${dInfo.tableBottom}`);
  assert.ok(dInfo.topbarLeft >= dInfo.tableRight - 2, `Desktop .topbar must be inside right sidebar (topbar.left=${dInfo.topbarLeft}, table.right=${dInfo.tableRight})`);
  assert.ok(dInfo.sideWidth >= 308 && dInfo.sideWidth <= 344, `Desktop right sidebar width should be 308..344, got ${dInfo.sideWidth}`);
  assert.ok(dInfo.cardW >= 76, `Desktop card width should be enlarged (>=76px), got ${dInfo.cardW}`);
  assert.equal(dInfo.seat0, '南家（你）', 'Player seat must show compass + (你)');
  assert.equal(dInfo.seat1, '西家');
  assert.equal(dInfo.seat2, '北家');
  assert.equal(dInfo.seat3, '東家');
  assert.match(dInfo.sb, /南家（你）/, 'Scoreboard must show player compass seat');
  assert.equal(dInfo.modeBadgeTag, 'BUTTON', '#modeBadge must be a real button');
  assert.equal(dInfo.evalPillTag, 'BUTTON', '#evalStatusTag must be a real button (no false affordance)');
  assert.equal(dInfo.hasSide, true);
  assert.equal(dInfo.mobileTabsHidden, true);
  assert.equal(dInfo.handSvgCount, 13);
  assert.equal(dInfo.firstSuitRow, '♠', 'Spades trump row must be pinned at top of Tracker matrix!');
  assert.match(dInfo.undoText, /悔棋/);
  assert.match(dInfo.fwdText, /前進/);
  assert.doesNotMatch(dInfo.fwdText, /重做/);
  assert.equal(dInfo.moreAppsHref, 'https://peterkuo.github.io/webApps/');

  // Verify R163 shell swatches + dark-mode tracker separation + #language in Help + Online Lobby in Mode menu + resizer
  await desk.client.eval(`document.getElementById('help').click()`);
  await wait(120);
  const darkCheck = await desk.client.eval(`(() => {
    document.querySelector('#helpShellSwatches [data-swatch="pineDark"]').click();
    const cs = getComputedStyle(document.documentElement);
    const cellBg = getComputedStyle(document.querySelector('#deckMatrix .dm-cell.unseen')).backgroundColor;
    const cardBg = document.querySelector('#playerHand svg.pcard-svg rect')?.getAttribute('fill');
    return {
      shell: document.documentElement.dataset.shell,
      tone: document.documentElement.dataset.themeTone,
      bg: cs.getPropertyValue('--bg').trim(),
      suitRed: cs.getPropertyValue('--suit-red').trim(),
      cellBg,
      cardBg,
      langInHelp: !!document.querySelector('#helpDialog #language'),
      resizerOk: getComputedStyle(document.getElementById('sideResizer')).display !== 'none'
    };
  })()`);
  assert.equal(darkCheck.shell, 'pineDark');
  assert.equal(darkCheck.tone, 'dark');
  assert.equal(darkCheck.bg, '#17211d');
  assert.equal(darkCheck.suitRed, '#ff8c82');
  assert.notEqual(darkCheck.cellBg, 'rgb(255, 255, 255)');
  assert.equal(darkCheck.cardBg, '#fbfaf6');
  assert.equal(darkCheck.langInHelp, true);
  assert.equal(darkCheck.resizerOk, true);
  await desk.client.eval(`document.querySelector('#helpShellSwatches [data-swatch="warm"]').click(); document.getElementById('helpDialog').close();`);
  const lobbyCheck = await desk.client.eval(`(() => {
    const homeP2P = [...document.querySelectorAll('.topbar button, .side-toolbar button')].some(b => /p2p|連線/i.test(b.textContent || ''));
    document.getElementById('modeBtn').click();
    const title = document.querySelector('#p2pLobbyBox .p2p-lobby-title')?.textContent || '';
    document.querySelector('#modeSegRow [data-mode="p2p"]').click();
    const vis = !document.getElementById('p2pLobbyBox').hidden;
    document.getElementById('modeDialog').close();
    return { homeP2P, title, vis };
  })()`);
  assert.equal(lobbyCheck.homeP2P, false);
  assert.ok(lobbyCheck.title.includes('連線大廳'));
  assert.equal(lobbyCheck.vis, true);

  // Verify #modeBadge button opens and closes #modeDialog
  await desk.client.eval(`document.getElementById('modeBadge').click()`);
  await wait(100);
  assert.equal(await desk.client.eval(`document.getElementById('modeDialog').open`), true, '#modeBadge must open modeDialog');
  await desk.client.eval(`document.getElementById('modeDialog').close()`);

  // Verify Tracker 52-card matrix + void matrix + bid progress bars
  await desk.client.eval(`document.getElementById('sideTabTracker').click()`);
  await wait(120);
  const trk = await desk.client.eval(`({
    cells: document.querySelectorAll('#deckMatrix .dm-cell').length,
    voidSeats: document.querySelectorAll('#voidMatrix .void-cell').length,
    bpRows: document.querySelectorAll('#bidProgressList .bp-row').length
  })`);
  assert.equal(trk.cells, 52);
  assert.equal(trk.voidSeats, 4);
  assert.equal(trk.bpRows, 4);

  // Switch preset to JJDD (Blind Nil + Jokers!) and verify Blind Nil panel appears
  await desk.client.eval(`window.SpadesApp.setRulesPreset('jjdd')`);
  await wait(250);
  const jj = await desk.client.eval(`({
    preset: window.SpadesApp.getState().preset,
    phase: window.SpadesApp.getState().phase,
    jokerCells: document.querySelectorAll('#deckMatrix .joker-cell').length,
    blindVisible: !document.getElementById('blindPanel').hidden
  })`);
  assert.equal(jj.preset, 'jjdd');
  assert.equal(jj.phase, 'blind_decision');
  assert.equal(jj.jokerCells, 2);
  assert.equal(jj.blindVisible, true);

  // Open Eval panel ("◎ 評估") — verify auto-switch + #evalStatusTag real toggle button
  await desk.client.eval(`document.getElementById('sideTabTracker').click(); document.getElementById('evalToggleBtn').click()`);
  await wait(250);
  const evalOnCheck = await desk.client.eval(`({
    sideTab: document.getElementById('paneSide').dataset.sideTab,
    pillPressed: document.getElementById('evalStatusTag').getAttribute('aria-pressed'),
    pillText: document.getElementById('evalStatusTag').textContent,
    btnPressed: document.getElementById('evalToggleBtn').getAttribute('aria-pressed'),
    bodyLen: document.getElementById('evalBody').textContent.length
  })`);
  assert.equal(evalOnCheck.sideTab, 'eval', '#evalToggleBtn must auto-switch desktop side tab to eval');
  assert.equal(evalOnCheck.pillPressed, 'true');
  assert.equal(evalOnCheck.btnPressed, 'true');
  assert.match(evalOnCheck.pillText, /開啟中/);
  assert.ok(evalOnCheck.bodyLen > 5);

  await desk.client.eval(`document.getElementById('evalStatusTag').click()`);
  await wait(120);
  const evalOffCheck = await desk.client.eval(`({
    pillPressed: document.getElementById('evalStatusTag').getAttribute('aria-pressed'),
    pillText: document.getElementById('evalStatusTag').textContent,
    btnPressed: document.getElementById('evalToggleBtn').getAttribute('aria-pressed')
  })`);
  assert.equal(evalOffCheck.pillPressed, 'false', '#evalStatusTag click must turn eval off');
  assert.equal(evalOffCheck.btnPressed, 'false');
  assert.match(evalOffCheck.pillText, /關閉/);

  await desk.client.eval(`document.getElementById('evalStatusTag').click()`);
  await wait(180);
  assert.equal(await desk.client.eval(`document.getElementById('evalStatusTag').getAttribute('aria-pressed')`), 'true', '#evalStatusTag click must turn eval back on');

  // Share dialog QR <svg> check
  await desk.client.eval(`document.getElementById('shareBtn').click()`);
  await wait(250);
  const qrCheck = await desk.client.eval(`(() => {
    const svg = document.querySelector('#shareQrBox svg');
    if (!svg) return { ok: false };
    const r = svg.getBoundingClientRect();
    return { ok: r.width >= 100 && r.height >= 100 && !!svg.querySelector('path'), w: r.width, h: r.height };
  })()`);
  assert.equal(qrCheck.ok, true, 'QR <svg> must render visibly');
  await desk.client.eval(`document.getElementById('shareDialog').close()`);

  // Load puzzle p9-jjdd-boss, play JB, verify #ioDialog SPADES-RECORD v1 restore
  await desk.client.eval(`window.SpadesApp.loadPuzzle('p9-jjdd-boss')`);
  await wait(200);
  await desk.client.eval(`document.querySelector('#playerHand .card-btn[data-card="52"]').click()`); // JB
  await wait(100);
  await desk.client.eval(`document.getElementById('actionBtn').click()`);
  await wait(800);
  await desk.client.eval(`document.getElementById('ioBtn').click()`);
  await wait(150);
  const recTxt = await desk.client.eval(`document.getElementById('ioTextarea').value`);
  assert.match(recTxt, /^SPADES-RECORD v1/);
  await desk.client.eval(`document.getElementById('ioImportBtn').click()`);
  await wait(180);
  const ioRes = await desk.client.eval(`({
    open: document.getElementById('ioDialog').open,
    phase: window.SpadesApp.getState().phase,
    status: document.getElementById('ioStatus').textContent
  })`);
  assert.equal(ioRes.open, false, 'JJDD puzzle record import must succeed and close dialog! status=' + ioRes.status);
  assert.equal(ioRes.phase, 'playing');

  // Verify round-end settlement modal shows player compass label in log + scores + showdown, and × closes it
  await desk.client.eval(`window.SpadesApp.loadPuzzle('p10-exact-endgame')`);
  await wait(200);
  for (let step = 0; step < 16; step++) {
    const st = await desk.client.eval(`window.SpadesApp.getState()`);
    if (st.phase === 'round_end' || st.phase === 'match_end') break;
    if (st.phase === 'playing' && st.turn === 0) {
      await desk.client.eval(`(() => {
        const btn = document.querySelector('#playerHand .card-btn:not(:disabled)');
        if (btn) { btn.click(); document.getElementById('actionBtn')?.click(); }
      })()`);
    }
    await wait(380);
  }
  await wait(750);
  const resCheck = await desk.client.eval(`({
    visible: !document.getElementById('roundResult').hidden,
    logTxt: document.getElementById('moveLog').textContent,
    scoresTxt: document.getElementById('resultScores').textContent,
    sdTxt: document.getElementById('showdownDetails').textContent,
    hasClose: Boolean(document.getElementById('resultCloseBtn'))
  })`);
  assert.equal(resCheck.visible, true, 'Settlement modal must appear at round_end');
  assert.equal(resCheck.hasClose, true, 'Settlement modal must have × close button');
  assert.match(resCheck.logTxt, /南家（你）/, 'Move log must show player compass seat');
  assert.match(resCheck.scoresTxt, /南家（你）/, 'Result scores must show player compass seat');
  assert.match(resCheck.sdTxt, /南家（你）/, 'Showdown details must show player compass seat');
  await desk.client.eval(`document.getElementById('resultCloseBtn').click()`);
  await wait(120);
  assert.equal(await desk.client.eval(`document.getElementById('roundResult').hidden`), true, '× close button must dismiss settlement modal');

  // Extreme locale overflow checks on desktop (de longest text, ar RTL)
  for (const l of ['de', 'ar']) {
    const lt = await openTab(url + '?lang=' + l);
    watchErrors(lt.client, 'desktop-' + l);
    await lt.client.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    await wait(500);
    const lOv = await lt.client.eval(`document.documentElement.scrollWidth - window.innerWidth`);
    assert.ok(lOv <= 0, `Desktop ${l} horizontal overflow: ${lOv}px`);
    lt.client.close();
  }

  // ---- 2. Mobile 390x844 + Always-Visible Toolbar + 4 lightweight tabs preserve selection + 0px overflow ----
  const mob = await openTab(url + '?lang=zh-TW');
  watchErrors(mob.client, 'mobile');
  await mob.client.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await wait(650);
  await mob.client.eval(`window.SpadesApp.loadPuzzle('p1-nil-cover')`);
  await wait(200);

  const mobToolbar = await mob.client.eval(`(() => {
    const bar = document.querySelector('.side-toolbar');
    const r = bar ? bar.getBoundingClientRect() : null;
    const m = document.getElementById('modeBtn')?.getBoundingClientRect();
    return { ok: Boolean(r && r.width > 200 && r.height >= 30 && m && m.width > 40), h: r ? r.height : 0 };
  })()`);
  assert.equal(mobToolbar.ok, true, 'Mobile table view must keep .side-toolbar visible and reachable!');

  const mOverflow0 = await mob.client.eval(`document.documentElement.scrollWidth - window.innerWidth`);
  assert.ok(mOverflow0 <= 0, `Mobile table overflow: ${mOverflow0}px`);
  assert.equal(await mob.client.eval(`document.getElementById('seat0Name').textContent`), '南家（你）', 'Mobile seat0 must show 南家（你）');

  await mob.client.eval(`document.querySelector('#playerHand .card-btn[data-card="37"]').click();`); // HQ
  await wait(100);
  const selBefore = await mob.client.eval(`window.SpadesApp.getState().selected`);
  assert.equal(selBefore, 37);

  for (const tabId of ['tabTracker', 'tabRecord', 'tabEval', 'tabTable']) {
    await mob.client.eval(`document.getElementById('${tabId}').click()`);
    await wait(120);
    const ov = await mob.client.eval(`document.documentElement.scrollWidth - window.innerWidth`);
    assert.ok(ov <= 0, `Mobile ${tabId} overflow: ${ov}px`);
  }
  const selAfter = await mob.client.eval(`window.SpadesApp.getState().selected`);
  assert.equal(selAfter, selBefore, 'Switching 4 mobile tabs must preserve selected card!');

  // ---- 3. Dual-window same-browser P2P (SRA 13-card deal + Full Trick 1 Sync!) ----
  const host = await openTab(url + '?lang=en');
  const guest = await openTab(url + '?lang=en');
  watchErrors(host.client, 'p2p-host');
  watchErrors(guest.client, 'p2p-guest');
  await wait(450);
  await host.client.eval(`window.SpadesApp.startLocalP2P({ isHost: true, roomCode: 'SP77', role: 'player' })`);
  await wait(600);
  await guest.client.eval(`window.SpadesApp.startLocalP2P({ isHost: false, roomCode: 'SP77', role: 'player' })`);
  await wait(600);
  const hs = await host.client.eval(`window.SpadesApp.getState()`);
  const gs = await guest.client.eval(`window.SpadesApp.getState()`);
  assert.equal(hs.room, 'SP77');
  assert.equal(gs.room, 'SP77');
  assert.equal(hs.cryptoVerified, true, 'Host SRA proof must verify');
  assert.equal(gs.handCount, 13, 'Guest must receive 13 private cards');

  // Drive full bidding + complete Trick 1 across host & guest tabs!
  for (let step = 0; step < 30; step++) {
    const hst = await host.client.eval(`window.SpadesApp.getState()`);
    const gst = await guest.client.eval(`window.SpadesApp.getState()`);
    if (hst.completedTricks >= 1 && gst.completedTricks >= 1) break;
    for (const tab of [host, guest]) {
      const st = await tab.client.eval(`window.SpadesApp.getState()`);
      if (st.phase === 'blind_decision' && st.turn === st.mySeat) {
        await tab.client.eval(`document.getElementById('lookCardsBtn')?.click()`);
      } else if (st.phase === 'bidding' && st.turn === st.mySeat) {
        await tab.client.eval(`document.querySelector('#bidButtons .bid-btn:nth-child(4)')?.click()`);
      } else if (st.phase === 'playing' && st.turn === st.mySeat) {
        await tab.client.eval(`(() => {
          const btn = document.querySelector('#playerHand .card-btn:not(:disabled)');
          if (btn) { btn.click(); document.getElementById('actionBtn')?.click(); }
        })()`);
      }
    }
    await wait(380);
  }
  const hsAfter = await host.client.eval(`window.SpadesApp.getState()`);
  const gsAfter = await guest.client.eval(`window.SpadesApp.getState()`);
  assert.ok(hsAfter.completedTricks >= 1, 'Host must complete Trick 1 in P2P, got ' + JSON.stringify(hsAfter));
  assert.ok(gsAfter.completedTricks >= 1, 'Guest must sync and complete Trick 1 in P2P, got ' + JSON.stringify(gsAfter));
  assert.equal(hsAfter.trickNo, gsAfter.trickNo, 'Host & Guest trickNo must stay synchronized');
  assert.equal(hsAfter.handCount, 12, 'Host hand count must be 12 after Trick 1');
  assert.equal(gsAfter.handCount, 12, 'Guest hand count must be 12 after Trick 1');

  // ---- 4. Standalone offline.html (file://) smoke ----
  const off = await openTab('file:///' + join(rootDir, 'offline.html').replaceAll('\\', '/'));
  watchErrors(off.client, 'offline');
  await wait(450);
  assert.equal(await off.client.eval(`document.querySelectorAll('#playerHand svg.pcard-svg').length`), 13);

  assert.equal(errors.length, 0, 'Browser errors:\n' + errors.join('\n'));
  console.log(`PASS e2e-edge: desktop(1280x800 full-height top=${dInfo.tableTop} bottom=${dInfo.tableBottom} side=${dInfo.sideWidth} cardW=${dInfo.cardW})=0px, de/ar=0px, seat-compass=OK, eval-pill-btn=OK, result-close=OK, mobile(390x844)=${mOverflow0}px, 4-tabs-keep-sel=OK, spades-top=OK, jjdd-blind=OK, qr-svg=${qrCheck.w}x${qrCheck.h}, io=OK, p2p-sra=OK, offline-file=OK, errors=0`);
  desk.client.close(); mob.client.close(); host.client.close(); guest.client.close(); off.client.close();
} catch (err) {
  console.error('FAIL e2e-edge:', err);
  process.exitCode = 1;
} finally {
  try { proc.kill('SIGKILL'); } catch { /* ignore */ }
  server.close();
  await wait(250);
  try { rmSync(userData, { recursive: true, force: true }); } catch { /* ignore */ }
  process.exit(process.exitCode || 0);
}
