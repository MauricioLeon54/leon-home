import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import test from 'node:test';

import { chromium, webkit } from 'playwright';

const directory = new URL('../../deploy/leon-home/files/usr/local/lib/leon-overview/web/dist/', import.meta.url);
const policy = "default-src 'none'; style-src 'self'; script-src 'nonce-fixture' 'strict-dynamic'; connect-src 'self'; worker-src 'self'; img-src 'self' data:";
const shell = `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/assets/leon.css"></head><body><div id="app" class="app"></div><script type="module" nonce="fixture" src="/assets/leon.js"></script></body></html>`;
const session = { login: 'owner@example.test', node: 'leon-test', actionToken: 'token-fixture', features: { automation: false, storage: true, updates: false } };
const plan = {
  router: { x: 4, y: 0.2 },
  rooms: [
    { name: 'Main room', zone: 'main', x: 1, y: 0, width: 4, length: 8 },
    { name: 'Bathroom', zone: 'bathroom', x: 0, y: 0, width: 1, length: 3 },
  ],
  items: [{ name: 'Bed', x: 3, y: 3, z: 0, width: 2, length: 1.5, height: 0.5, color: '#7a8766' }],
};

test('the built app fits the size the Pi agrees to serve', async () => {
  const limit = Number(/MAX_BYTES = ([\d_]+)/.exec(await readFile(new URL('../../web_assets.py', directory), 'utf8'))[1].replaceAll('_', ''));
  assert.ok((await stat(new URL('leon.js', directory))).size <= limit);
});

test('signal is estimated only near spots of the same zone', async () => {
  const { estimate } = await import(new URL('../../.build/web-modules/pages/network/planCanvas.js', import.meta.url));
  const point = { at: 1, x: 1.5, y: 1, dbm: -50, low: -51, high: -49 };
  assert.equal(Math.round(estimate(plan, [point], { x: 2, y: 1 }, 'main')), -50);
  assert.equal(estimate(plan, [point], { x: 0.5, y: 1 }, 'bathroom'), null);
  assert.equal(estimate(plan, [point], { x: 2, y: 7 }, 'main'), null);
  const between = estimate(plan, [point, { ...point, x: 3.5, dbm: -70 }], { x: 2.5, y: 1 }, 'main');
  assert.equal(Math.round(between), -60);
});

for (const browserType of [chromium, webkit]) {
  test(`${browserType.name()} measures a tapped spot from three separate router readings`, async () => {
    const browser = await browserType.launch();
    const context = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    const errors = [],
      saved = [],
      signals = [-52, -58, -55];
    let observedAt = 1_798_000_000,
      isRouterMoving = false,
      reads = 0;
    page.on('pageerror', error => errors.push(error.message));
    await page.clock.install();
    await page.route('https://leon.test/**', async route => {
      const url = new URL(route.request().url());
      const json = body => route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
      if (url.pathname === '/leon/v1/session') return json(session);
      if (url.pathname === '/leon/v1/signal-map') {
        // Every router reading is served twice: the page must count it once.
        if (isRouterMoving && reads++ % 2 === 0) observedAt += 15;
        const signalDbm = isRouterMoving ? signals[Math.min(2, Math.floor((reads - 1) / 2))] : -90;
        return json({
          plan,
          points: saved.map((point, index) => ({ ...point, at: index + 1 })),
          router: { status: 'current', observedAt, devices: [{ address: '192.168.1.9', name: 'iPhone', signalDbm }] },
        });
      }
      if (url.pathname === '/leon/v1/signal-map/point') {
        saved.push(route.request().postDataJSON());
        return json({ status: 'saved', message: '' });
      }
      if (url.pathname === '/leon/v1/signal-map/remove') {
        saved.pop();
        return json({ status: 'saved', message: '' });
      }
      if (url.pathname.startsWith('/assets/')) {
        const name = url.pathname.slice('/assets/'.length);
        return route.fulfill({ contentType: name.endsWith('.css') ? 'text/css' : 'text/javascript', body: await readFile(new URL(name, directory)) });
      }
      if (url.pathname.startsWith('/network')) return route.fulfill({ contentType: 'text/html', headers: { 'Content-Security-Policy': policy }, body: shell });
      return route.fulfill({ status: 404 });
    });
    try {
      await page.goto('https://leon.test/network/signal-map');
      const measure = page.getByRole('button', { name: 'Measure here' });
      await measure.waitFor();
      assert.equal(await measure.isDisabled(), true);
      await page.getByLabel('Phone you are carrying').selectOption('192.168.1.9');
      await page.getByText('Tap the floor where you are standing.').waitFor();
      assert.equal(await measure.isDisabled(), true);
      const canvas = page.locator('canvas'),
        box = await canvas.boundingBox();
      await canvas.click({ position: { x: box.width / 2, y: box.height / 2 } });
      await page.getByText('Spot chosen: Main room.').waitFor();
      isRouterMoving = true;
      await measure.click();
      for (let step = 0; step < 12 && saved.length === 0; step++) {
        await page.clock.runFor(5000);
        await page.waitForTimeout(50);
      }
      await page.getByText('Saved: -55 dBm').waitFor();
      assert.equal(saved.length, 1);
      const { x, y, ...levels } = saved[0];
      assert.deepEqual(levels, { dbm: -55, low: -58, high: -52 });
      assert.ok(x >= 1 && x <= 5 && y >= 0 && y <= 8);
      await page.getByText('Weakest, Main room').waitFor();
      await page.getByRole('button', { name: 'Undo last' }).click();
      await page.waitForFunction(() => globalThis.document.querySelector('canvas').getAttribute('aria-label').includes(' 0 '));
      assert.equal(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth), true);
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
      await browser.close();
    }
  });
}
