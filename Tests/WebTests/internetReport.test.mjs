import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { chromium, webkit } from 'playwright';

const directory = new URL('../../deploy/leon-home/files/usr/local/lib/leon-overview/web/dist/', import.meta.url);
const policy = "default-src 'none'; style-src 'self'; script-src 'nonce-fixture' 'strict-dynamic'; connect-src 'self'; worker-src 'self'; img-src 'self' data:";
const shell = `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/assets/leon.css"></head><body><div id="app" class="app"></div><script type="module" nonce="fixture" src="/assets/leon.js"></script></body></html>`;
const session = { login: 'owner@example.test', node: 'leon-test', actionToken: 'token-fixture', features: { automation: false, storage: true, updates: false } };
const speed = { tests: 20, medianDownMbps: 320.4, minDownMbps: 180, medianUpMbps: 300, minUpMbps: 210 };

function report(month) {
  return {
    months: ['2026-12', '2026-11'],
    month,
    daysWatched: month === '2026-12' ? 22 : 6,
    firstDay: `${month}-01`,
    lastDay: `${month}-22`,
    monitoredSeconds: 22 * 86_400,
    availabilityPercent: month === '2026-12' ? 99.12 : 100,
    downSeconds: { provider: 1500, home: month === '2026-12' ? 60 : 0 },
    outages: month === '2026-12' ? [{ start: 1_797_000_000, end: 1_797_001_500, seconds: 1500, cause: 'provider' }] : [],
    outageCount: month === '2026-12' ? 1 : 0,
    longestSeconds: month === '2026-12' ? 1500 : null,
    medianMs: 21.4,
    speed,
  };
}

for (const browserType of [chromium, webkit]) {
  test(`${browserType.name()} monthly internet report moves between months`, async () => {
    const browser = await browserType.launch();
    const context = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    const errors = [],
      asked = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('https://leon.test/**', async route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/leon/v1/session') return route.fulfill({ contentType: 'application/json', body: JSON.stringify(session) });
      if (url.pathname === '/leon/v1/internet/report') {
        asked.push(url.search);
        return route.fulfill({ contentType: 'application/json', body: JSON.stringify(report(url.searchParams.get('month') ?? '2026-12')) });
      }
      if (url.pathname.startsWith('/assets/')) {
        const name = url.pathname.slice('/assets/'.length);
        return route.fulfill({ contentType: name.endsWith('.css') ? 'text/css' : 'text/javascript', body: await readFile(new URL(name, directory)) });
      }
      if (url.pathname.startsWith('/network')) return route.fulfill({ contentType: 'text/html', headers: { 'Content-Security-Policy': policy }, body: shell });
      return route.fulfill({ status: 404 });
    });
    try {
      await page.goto('https://leon.test/network/internet-report');
      await page.getByText('99.12 %').waitFor();
      await page.getByText('Provider or modem: 25 min. Home network: 1 min.').waitFor();
      await page.getByText('320 Mbps').waitFor();
      assert.equal(await page.getByRole('button', { name: '›' }).isDisabled(), true);
      await page.getByRole('button', { name: '‹' }).click();
      await page.getByText('No outages this month.').waitFor();
      await page.getByText('Provider or modem: 25 min. Home network: None.').waitFor();
      assert.deepEqual(asked, ['', '?month=2026-11']);
      assert.equal(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth), true);
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
      await browser.close();
    }
  });
}
