// Verify the static GitHub Pages export (docs/) end to end in a browser.
//
//   npm run export-static        # build docs/ first
//   npm run verify-static        # serves docs/ on :8123 and checks it
//   node scripts/verify-static.mjs [baseUrl]
//
// Checks: page loads with no console errors / page errors, the snapshot
// badge + timestamp render, trending rows come from the snapshot, the
// detail panel opens with charts + traders + holders, the New-pools tab
// renders INSUFFICIENT_DATA rows, and the Decision log tab renders its
// entries. Exits non-zero on any failure.
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const require = createRequire('/home/hatch/workspace/makefun/shot/node_modules/');
const { chromium } = require('playwright');

const repo = dirname(dirname(fileURLToPath(import.meta.url)));
const docsDir = join(repo, 'docs');
const base = process.argv[2] || 'http://127.0.0.1:8123';

let server = null;
async function ensureServer() {
  try {
    const res = await fetch(base + '/index.html');
    if (res.ok) return; // already served (e.g. by the user)
  } catch { /* not up — start one */ }
  server = spawn('python3', ['-m', 'http.server', '8123', '--directory', docsDir], { stdio: 'ignore' });
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 500));
    try {
      const res = await fetch(base + '/index.html');
      if (res.ok) return;
    } catch { /* keep waiting */ }
  }
  throw new Error('static server did not come up on :8123');
}

const failures = [];
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`);
  if (!ok) failures.push(name);
};

await ensureServer();
const browser = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'] });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('requestfailed', (r) => errors.push(`request failed: ${r.url()} ${r.failure()?.errorText || ''}`));

  await page.goto(base, { waitUntil: 'load' });
  await page.waitForSelector('#table-wrap tbody tr', { timeout: 15000 });
  await page.waitForTimeout(500);

  const badge = await page.textContent('#source-badge');
  check('snapshot badge', /SNAPSHOT/.test(badge || ''), badge);
  const note = await page.textContent('#snapshot-note');
  check('snapshot timestamp visible', /Data per .* WIB, snapshot/.test(note || ''), note);
  const markets = await page.textContent('#markets');
  check('markets strip renders', /BTC/.test(markets || '') && /SOL/.test(markets || ''), (markets || '').slice(0, 80));
  const trendingRows = await page.locator('#table-wrap tbody tr').count();
  check('trending rows from snapshot', trendingRows === 20, `${trendingRows} rows`);
  const firstRow = await page.locator('#table-wrap tbody tr').first().textContent();
  check('first row has signal + backtest', /BUY|WATCH|NEUTRAL|INSUFFICIENT_DATA/.test(firstRow || '') && /%/.test(firstRow || ''));

  // Detail panel: click the first row, charts + traders + holders must draw.
  await page.locator('#table-wrap tbody tr').first().click();
  await page.waitForSelector('#detail:not(.hidden)', { timeout: 15000 });
  await page.waitForTimeout(900);
  const detailText = await page.textContent('#detail');
  check('detail panel renders', /Top traders/.test(detailText || '') && /Top holders/.test(detailText || ''));
  const priceCanvas = await page.locator('#price-chart').evaluate((c) => c.width > 0 && c.height > 0);
  const equityCanvas = await page.locator('#equity-chart').evaluate((c) => c.width > 0 && c.height > 0);
  check('price + equity charts drawn', priceCanvas && equityCanvas);

  // New-pools tab: INSUFFICIENT_DATA rows with bar counts.
  await page.locator('.tab[data-kind="new"]').click();
  await page.waitForSelector('#table-wrap tbody tr', { timeout: 15000 });
  await page.waitForTimeout(400);
  const newRows = await page.locator('#table-wrap tbody tr').count();
  const newText = await page.textContent('#table-wrap');
  check('new-pools tab renders', newRows > 0 && /INSUFFICIENT_DATA/.test(newText || ''), `${newRows} rows`);
  // Open a 1-bar pool detail — must show the "not enough history" note.
  await page.locator('#table-wrap tbody tr').first().click();
  await page.waitForSelector('#detail:not(.hidden)', { timeout: 15000 });
  await page.waitForTimeout(500);
  const newDetail = await page.textContent('#detail');
  check('short-history detail explains itself', /Not enough history/.test(newDetail || ''));

  // Decision log tab.
  await page.locator('.tab[data-kind="decisions"]').click();
  await page.waitForSelector('#table-wrap tbody tr', { timeout: 15000 });
  await page.waitForTimeout(400);
  const decRows = await page.locator('#table-wrap tbody tr').count();
  const decText = await page.textContent('#table-wrap');
  check('decision log renders entries', decRows === 9 && /Decision log/.test(decText || ''), `${decRows} rows`);

  check('no console/page/request errors', errors.length === 0, errors.join(' | ').slice(0, 300));
  await page.close();
} finally {
  await browser.close();
  if (server) server.kill();
}

if (failures.length) {
  console.error(`\nverify-static: ${failures.length} check(s) failed: ${failures.join(', ')}`);
  process.exit(1);
}
console.log('\nverify-static: all checks passed');
