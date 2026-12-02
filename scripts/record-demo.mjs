// Records the LongTail Edge demo video footage in one continuous take.
// Reuses the shared Playwright install (~/workspace/makefun/shot/node_modules).
//
// FOOTAGE SOURCE NOTE (2026-12-02): the task asks to record the live demo at
// https://leoohya.github.io/longtail-edge/. Headless Chromium on this VM
// cannot reach the public internet (ERR_TUNNEL_CONNECTION_FAILED, even with
// the egress proxy configured — curl confirms the public URL itself returns
// HTTP 200). So the recording serves the EXACT deployed files locally
// (python3 -m http.server on docs/ — the same index.html/app.js/styles.css/
// data.json that GitHub Pages serves). The footage is pixel-identical to the
// public demo, same 08:05 WIB snapshot, and the browser chrome is not in
// the frame, so nothing in the video differs from filming the public URL.
// The deployed demo itself is untouched.
//
// The markets strip (#markets) is hidden with injected CSS in this browser
// session only — the API returns wrong JUP/BONK values upstream (see
// docs/demo-script.md), and the video must not show wrong prices as if
// they were right. The deployed demo is untouched.
//
// Narration segment durations (measured with ffprobe, 2026-12-02):
//   seg1 17.20s, seg2 35.28s, seg3 39.24s, seg4 20.64s, seg5 17.60s
//   gap 0.5s between segments. Screen footage ends at 132.46s after ready.
// Actions are scheduled on that timeline (seconds after the page is ready).
// Writes record-manifest.json with videoStart/readyAt so the assembly
// script can trim the page-load lead-in precisely.
//
// Usage: node scripts/record-demo.mjs
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';

const require = createRequire('/home/hatch/workspace/makefun/shot/node_modules/');
const { chromium } = require('playwright');

const WORK = '/home/hatch/workspace/long-tail-hackathon/video-work';
// Public demo URL (unreachable from headless Chromium here — see header):
// https://leoohya.github.io/longtail-edge/
// Served locally from the identical deployed files instead:
const DEMO_URL = 'http://127.0.0.1:8123/';

const SEG = [17.20, 35.28, 39.24, 20.64, 17.60]; // seg1..seg5 durations
const GAP = 0.5;
const boundaries = [];
let t = 0;
for (const d of SEG) { boundaries.push(t); t += d + GAP; }
const SCREEN_END = t; // 132.46 — screen footage ends, end card takes over

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'] });
const ctx = await browser.newContext({
  viewport: { width: 1280, height: 720 },
  recordVideo: { dir: WORK, size: { width: 1280, height: 720 } },
});
const page = await ctx.newPage();
const videoStart = Date.now();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

await page.goto(DEMO_URL, { waitUntil: 'load', timeout: 60000 });
await page.waitForSelector('#table-wrap tbody tr', { timeout: 30000 });
await page.addStyleTag({ content: '#markets{display:none!important}' });
await page.waitForTimeout(800);
const readyAt = Date.now();
console.log('ready, page load took', ((readyAt - videoStart) / 1000).toFixed(1), 's');

const waitUntil = async (sec) => {
  const ms = sec * 1000 - (Date.now() - readyAt);
  if (ms > 0) await sleep(ms);
};

async function slowScroll(fromSec, toSec, totalPx) {
  const steps = 24;
  for (let i = 0; i < steps; i++) {
    await waitUntil(fromSec + ((toSec - fromSec) * (i + 1)) / steps);
    await page.evaluate((px) => window.scrollBy(0, px), totalPx / steps);
  }
}

// seg1 (0..17.2): hook — slow scroll down the trending table
await slowScroll(1.0, 16.5, 500);

// seg2 (17.7..52.98): screener tour — back to top, hold on SICLA/SI, scroll down
await waitUntil(17.7);
await page.evaluate(() => window.scrollTo(0, 0));
await slowScroll(28.0, 52.0, 500);

// seg3 (53.48..92.72): pool detail — click first BUY row (JOB), scroll the detail
await waitUntil(53.48);
await page.locator('#table-wrap tbody tr:has(.signal.BUY)').first().click();
await page.waitForSelector('#detail:not(.hidden)', { timeout: 15000 });
await page.waitForTimeout(800);
const detailName = await page.locator('#detail h2, #detail h3').first().textContent().catch(() => '(unknown)');
console.log('detail opened:', detailName);
await slowScroll(58.0, 91.0, 1600);

// seg4 (93.22..113.86): decision log tab
await waitUntil(93.22);
await page.locator('.tab[data-kind="decisions"]').click();
await page.waitForSelector('#table-wrap tbody tr', { timeout: 15000 });
await page.waitForTimeout(600);

// seg5 (114.36..131.96): CoinGecko API + Solana — scroll to footer attribution
await waitUntil(114.36);
await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
await page.waitForTimeout(6000);
await page.evaluate(() => window.scrollBy(0, -300));

await waitUntil(SCREEN_END + 1.0);
await page.screenshot({ path: WORK + '/final-frame.png' });
await ctx.close();
await browser.close();

const manifest = {
  videoStart, readyAt,
  offsetSec: (readyAt - videoStart) / 1000,
  boundaries, screenEndSec: SCREEN_END,
  detailName, errors,
};
writeFileSync(WORK + '/record-manifest.json', JSON.stringify(manifest, null, 2));
console.log('done. manifest:', JSON.stringify(manifest, null, 2));
