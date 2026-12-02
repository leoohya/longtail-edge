// Screenshots for the LongTail Edge submission README — taken with
// Playwright's headless Chromium against the locally running dashboard.
// The server must be running first: `npm start` (-> http://127.0.0.1:3000).
// Four honest shots of the live UI, no mockups:
//   1-trending.png     trending screener (live pools + backtests)
//   2-detail.png       pool detail panel (charts, trades, traders, holders)
//   3-new-pools.png    new-pools tab
//   4-decision-log.png decision log tab (experimental)
// Reuses the shared Playwright install from the makefun shot tooling
// (~/workspace/makefun/shot/node_modules) — no extra install needed.
// Usage: node scripts/screenshot.mjs [baseUrl]
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { mkdirSync } from 'node:fs';

const require = createRequire('/home/hatch/workspace/makefun/shot/node_modules/');
const { chromium } = require('playwright');

const repo = dirname(dirname(fileURLToPath(import.meta.url)));
const outDir = join(repo, 'docs', 'screenshots');
mkdirSync(outDir, { recursive: true });
const base = process.argv[2] || 'http://127.0.0.1:3000';

const browser = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'] });
const errors = [];

async function shot(file, setup) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${file}: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`${file}: ${String(e)}`));
  await page.goto(base, { waitUntil: 'load' });
  await page.waitForSelector('#table-wrap tbody tr', { timeout: 15000 });
  await page.waitForTimeout(500);
  if (setup) await setup(page);
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(outDir, file), fullPage: true });
  console.log('shot', file);
  await page.close();
}

// 1 — trending screener
await shot('1-trending.png');

// 2 — detail panel of the first BUY row
await shot('2-detail.png', async (page) => {
  await page.locator('#table-wrap tbody tr:has(.signal.BUY)').first().click();
  await page.waitForSelector('#detail:not(.hidden)', { timeout: 15000 });
  await page.waitForTimeout(900); // let the canvas charts draw
});

// 3 — new pools tab
await shot('3-new-pools.png', async (page) => {
  await page.locator('.tab[data-kind="new"]').click();
  await page.waitForSelector('#table-wrap tbody tr, #table-wrap .loading', { timeout: 15000 });
  await page.waitForTimeout(600);
});

// 4 — decision log tab
await shot('4-decision-log.png', async (page) => {
  await page.locator('.tab[data-kind="decisions"]').click();
  await page.waitForSelector('#table-wrap tbody tr, #table-wrap .loading', { timeout: 15000 });
  await page.waitForTimeout(600);
});

await browser.close();
if (errors.length) {
  console.log('PAGE ERRORS:');
  for (const e of errors) console.log(' -', e);
  process.exit(1);
}
console.log('done, no page errors');
