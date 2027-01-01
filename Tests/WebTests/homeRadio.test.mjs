import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { chromium, webkit } from 'playwright';

const directory = new URL('../../deploy/leon-home/files/usr/local/lib/leon-overview/web/dist/', import.meta.url);
const module = path => import(new URL(`../../.build/web-modules/${path}`, import.meta.url));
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
const point = (at, x, y, dbm) => ({ at, x, y, dbm, low: dbm, high: dbm });
const points = [point(1, 2, 0.5, -45), point(2, 3.5, 2.5, -55), point(3, 0.5, 1, -57), point(4, 2, 7, -70)];
const now = Math.floor(Date.now() / 1000);
const bodies = {
  '/leon/v1/signal-map': { plan, points, router: { status: 'current', observedAt: now, devices: [{ address: '192.168.1.9', name: 'iPhone', signalDbm: -56 }] } },
  '/leon/v1/home-day': {
    binSeconds: 600,
    start: now - 143 * 600,
    devices: [{ address: '192.168.1.9', name: 'iPhone', periods: Array.from({ length: 144 }, (_, index) => (index < 100 ? null : index < 110 ? 0 : [-55, -58, -52, index < 120 ? 3 : 0.01])) }],
  },
  '/leon/v1/radar': {
    ownNetworks: ['Home'],
    scan: {
      at: now,
      wifi: [
        { ssid: 'Home', band: '2.4', channel: 11, dbm: -30, busyPercent: null },
        { ssid: 'Next door', band: '2.4', channel: 3, dbm: -60, busyPercent: 20 },
        { ssid: '', band: '5', channel: 36, dbm: -70, busyPercent: null },
      ],
      bluetooth: { near: 2, mid: 5, far: 9 },
      history: [
        [now - 1800, null, 12],
        [now, 3, 16],
      ],
    },
  },
};

test('a phone could be at every measured place its signal fits, best first', async () => {
  const { likelyPlaces } = await module('pages/network/livePhones.js');
  assert.deepEqual(likelyPlaces(plan, points, -55), ['Bed', 'Bathroom']);
  assert.deepEqual(likelyPlaces(plan, points, -90), []);
});

test('the quietest channel ignores faint crowds and counts overlapping neighbours', async () => {
  const { lanes, quietest } = await module('pages/network/radar.js');
  const network = (channel, dbm) => ({ ssid: 'x', band: '2.4', channel, dbm, busyPercent: null });
  const options = lanes([network(3, -50), network(11, -90), network(11, -91), network(11, -92)], '2.4');
  assert.deepEqual(
    options.map(option => option.networks.length),
    [1, 1, 3]
  );
  assert.equal(quietest(options).label, 'Channel 11');
});

for (const browserType of [chromium, webkit]) {
  test(`${browserType.name()} shows live phones, the home timeline and the radio radar`, async () => {
    const browser = await browserType.launch();
    const context = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('https://leon.test/**', async route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/leon/v1/session') return route.fulfill({ contentType: 'application/json', body: JSON.stringify(session) });
      if (bodies[url.pathname]) return route.fulfill({ contentType: 'application/json', body: JSON.stringify(bodies[url.pathname]) });
      if (url.pathname.startsWith('/assets/')) {
        const name = url.pathname.slice('/assets/'.length);
        return route.fulfill({ contentType: name.endsWith('.css') ? 'text/css' : 'text/javascript', body: await readFile(new URL(name, directory)) });
      }
      if (url.pathname.startsWith('/network')) return route.fulfill({ contentType: 'text/html', headers: { 'Content-Security-Policy': policy }, body: shell });
      return route.fulfill({ status: 404 });
    });
    const fits = () => page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth);
    try {
      await page.goto('https://leon.test/network/signal-map');
      await page.getByRole('radio', { name: 'Live phones' }).click();
      assert.equal(await page.getByRole('button', { name: 'Measure here' }).isVisible(), false);
      await page.getByRole('button', { name: /iPhone/ }).click();
      await page.getByText('-56 dBm · could be near: Bed, Bathroom').waitFor();
      await page.reload();
      await page.getByRole('radio', { name: 'Live phones' }).click();
      await page.getByText('could be near: Bed, Bathroom').waitFor();
      assert.equal(await fits(), true);

      await page.goto('https://leon.test/network/home-day');
      await page.getByText('Connected 5 h 40 min · busy 1 h 40 min').waitFor();
      assert.equal(await page.locator('.day-strip').first().locator('rect').count(), 44);
      assert.equal(await fits(), true);

      await page.goto('https://leon.test/network/radar');
      await page.getByText('Quietest: Channel 11').waitFor();
      await page.getByText('Next door').waitFor();
      await page.getByText('Hidden name').waitFor();
      assert.equal(await page.getByText('Home', { exact: true }).count(), 1); // the tab, not the owner's own network
      assert.equal(await fits(), true);
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
      await browser.close();
    }
  });
}
