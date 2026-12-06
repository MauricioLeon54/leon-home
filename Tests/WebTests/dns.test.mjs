import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { chromium, webkit } from 'playwright';

const directory = new URL('../../deploy/leon-home/files/usr/local/lib/leon-overview/web/dist/', import.meta.url);
const policy = "default-src 'none'; style-src 'self'; script-src 'nonce-fixture' 'strict-dynamic'; connect-src 'self'; worker-src 'self'; img-src 'self' data:";
const shell = `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/assets/leon.css"></head><body><div id="app" class="app"></div><script type="module" nonce="fixture" src="/assets/leon.js"></script></body></html>`;
const session = { login: 'owner@example.test', node: 'leon-test', actionToken: 'token-fixture', features: { automation: false, storage: true } };

function homeView(overrides = {}) {
  return {
    observedAt: Math.floor(Date.now() / 1000) - 5,
    status: { issues: [], uptimeSeconds: 90_000, servicesRunning: 4, servicesTotal: 4, temperatureCelsius: 48 },
    internet: { state: 'connected', internetMs: 12.4, routerMs: 1.2, routerDnsMs: null, encryptedDnsMs: 31 },
    pihole: {
      blocking: 'enabled',
      pausedSecondsLeft: null,
      percentBlocked: 18.4,
      queries: 12_345,
      blocked: 2271,
      domainsOnBlocklists: 100_000,
      activeClients: 5,
      hours: [{ hourStart: Math.floor(Date.now() / 3_600_000) * 3600, total: 120, blocked: 20 }],
      topBlocked: [{ name: 'ads.example.test', count: 99 }],
      topClients: [{ name: 'phone.example.test', count: 400 }],
    },
    pi: {
      temperatureCelsius: 48,
      cpuPercent: 7,
      load1: 0.12,
      memoryAvailableBytes: 2 ** 30,
      storageFreeBytes: 20 * 2 ** 30,
      power: { label: 'OK', needsAttention: false },
      rebootRequired: false,
      temperatureHistory: [],
    },
    services: [{ name: 'pihole-FTL', label: 'Pi-hole', running: true, state: 'active' }],
    network: {
      online: 1,
      devices: [{ name: 'Laptop', address: '192.168.1.20', detail: '192.168.1.20', isNew: true, isUnnamed: false, isAuto: false, presence: [true, false, true] }],
      registeredNames: 1,
      moves: [],
    },
    tailscale: [],
    backups: { latest: null, isFresh: false, repositories: [] },
    tablet: null,
    links: { piholeAdmin: '/admin/', routerSettings: null },
    ...overrides,
  };
}

function filtering(allowed = [], paused = false, strict = false) {
  const now = Math.floor(Date.now() / 1000);
  return {
    recentBlocked: [{ domain: 'ads.example.test', device: 'tv', at: now - 60, count: 3 }],
    allowed,
    groups: [{ name: 'TV', devices: ['Samsung TV'] }],
    lists: [
      { name: 'EasyList', entries: 51_631, state: 'ok', updatedAt: now - 3600, groups: ['Default'] },
      { name: 'Samsung trackers', entries: 201, state: 'cached', updatedAt: now - 3600, groups: ['TV'] },
    ],
    listsUpdatedAt: now - 3600,
    protection: [
      { key: 'threats', isOn: true, entries: 876_394, state: 'ok', isUpdating: false },
      { key: 'recommended', isOn: true, entries: 238_865, state: 'ok', isUpdating: false },
      { key: 'strict', isOn: strict, entries: strict ? 252_892 : 0, state: strict ? 'ok' : 'off', isUpdating: false },
    ],
    devices: [
      { address: '192.168.1.50', name: 'tv', queries: 540, pausedUntil: paused ? now + 1800 : null, canPause: true },
      { address: '192.168.1.20', name: 'mac', queries: 9, pausedUntil: null, canPause: false },
    ],
  };
}

async function start(browserType, answer, tasks = []) {
  const browser = await browserType.launch();
  const context = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  const errors = [],
    posts = [],
    state = { allowed: [], paused: false, strict: false, tasks };
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error' && !message.text().includes('Failed to load resource')) errors.push(message.text());
  });
  await page.route('https://leon.test/**', async route => {
    const request = route.request(),
      { pathname } = new URL(request.url());
    const json = body => route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
    if (pathname === '/leon/v1/session') return json(session);
    if (pathname === '/leon/v1/dns') return json({ ...homeView(), filtering: filtering(state.allowed, state.paused, state.strict) });
    if (pathname === '/leon/v1/dns/protection') {
      posts.push({ path: pathname, token: request.headers()['x-leon-token'], body: request.postDataJSON() });
      const status = answer(pathname);
      if (status === 'applied') state.strict = request.postDataJSON().enabled;
      return json({ status });
    }
    if (pathname === '/leon/v1/dns/device-filter') {
      posts.push({ path: pathname, token: request.headers()['x-leon-token'], body: request.postDataJSON() });
      const status = answer(pathname);
      if (status === 'applied') state.paused = request.postDataJSON().paused;
      return json({ status });
    }
    if (pathname === '/leon/v1/dns/allow' || pathname === '/leon/v1/dns/unallow') {
      posts.push({ path: pathname, token: request.headers()['x-leon-token'], body: request.postDataJSON() });
      const status = answer(pathname);
      if (status === 'applied') state.allowed = pathname.endsWith('/allow') ? [{ domain: request.postDataJSON().domain, source: 'panel', addedAt: null }] : [];
      return json({ status });
    }
    if (pathname.startsWith('/assets/')) {
      const name = pathname.slice('/assets/'.length);
      return route.fulfill({ contentType: name.endsWith('.css') ? 'text/css' : 'text/javascript', body: await readFile(new URL(name, directory)) });
    }
    if (pathname === '/leon/v1/home') return json({ ...homeView(), tasks: state.tasks ?? [] });
    if (pathname === '/' || pathname.startsWith('/settings')) return route.fulfill({ contentType: 'text/html', headers: { 'Content-Security-Policy': policy }, body: shell });
    return route.fulfill({ status: 404 });
  });
  return {
    page,
    errors,
    posts,
    async close() {
      await context.close();
      await browser.close();
    },
  };
}

for (const browserType of [chromium, webkit]) {
  test(`${browserType.name()} DNS page switches stricter protection on after confirming`, async () => {
    const app = await start(browserType, () => 'applied');
    try {
      await app.page.goto('https://leon.test/settings/dns');
      await app.page.getByText('2 of 3 on').waitFor();
      await app.page.getByText(/Blocks dangerous sites.*HaGeZi Threat Intelligence · .* sites blocked/).waitFor();
      await app.page.getByRole('switch', { name: 'Stricter tracking protection' }).click();
      await app.page.getByRole('button', { name: 'Turn on', exact: true }).click();
      await app.page.getByText('3 of 3 on').waitFor();
      assert.deepEqual(app.posts, [{ path: '/leon/v1/dns/protection', token: 'token-fixture', body: { list: 'strict', enabled: true } }]);
      assert.deepEqual(app.errors, []);
    } finally {
      await app.close();
    }
  });

  test(`${browserType.name()} DNS page unblocks a recent domain and blocks it again after confirming`, async () => {
    const app = await start(browserType, () => 'applied');
    try {
      await app.page.goto('https://leon.test/settings/dns');
      await app.page.getByText('Samsung TV').waitFor();
      assert.equal(await app.page.getByText('1 need attention').count(), 1);
      await app.page.getByRole('button', { name: /ads\.example\.test/ }).click();
      await app.page.getByRole('button', { name: 'Unblock', exact: true }).last().click();
      await app.page.getByText('Allowed from LEÓN').waitFor();
      await app.page.getByRole('button', { name: /ads\.example\.test.*Block again/ }).click();
      await app.page.getByRole('button', { name: 'Block again', exact: true }).click();
      await app.page.getByText('No unblocked sites').waitFor();
      assert.deepEqual(app.posts, [
        { path: '/leon/v1/dns/allow', token: 'token-fixture', body: { domain: 'ads.example.test' } },
        { path: '/leon/v1/dns/unallow', token: 'token-fixture', body: { domain: 'ads.example.test' } },
      ]);
      assert.deepEqual(app.errors, []);
    } finally {
      await app.close();
    }
  });

  test(`${browserType.name()} pausing one device asks first and resuming does not`, async () => {
    const app = await start(browserType, () => 'applied');
    try {
      await app.page.goto('https://leon.test/settings/dns');
      await app.page.getByRole('button', { name: /tv.*Pause 30 min/ }).click();
      await app.page.getByRole('button', { name: 'Pause 30 min', exact: true }).last().click();
      await app.page.getByText(/Filtering paused until/).waitFor();
      await app.page.getByRole('button', { name: /tv.*Resume/ }).click();
      await app.page.getByText('540 requests today').waitFor();
      assert.equal(await app.page.getByText('Has its own Pi-hole rule').count(), 1);
      assert.deepEqual(
        app.posts.map(post => post.body),
        [
          { address: '192.168.1.50', paused: true },
          { address: '192.168.1.50', paused: false },
        ]
      );
      assert.deepEqual(app.errors, []);
    } finally {
      await app.close();
    }
  });

  test(`${browserType.name()} Home lists pending setup and links to where it is done`, async () => {
    const since = Math.floor(Date.now() / 1000) - 600;
    const home = await start(browserType, () => 'applied', [{ kind: 'storage', code: 'lowVoltage', since }, { kind: 'connectRouter' }, { kind: 'nameDevices', count: 3 }]);
    try {
      await home.page.goto('https://leon.test/');
      await home.page.getByText('3 to do').waitFor();
      const first = home.page.locator('.group', { hasText: 'Pending' }).getByRole('link').first();
      assert.match(await first.textContent(), /not getting enough power.*official Raspberry Pi power supply.*10 min ago/);
      assert.equal(await first.getAttribute('href'), '/storage');
      assert.equal(await home.page.getByRole('link', { name: /Connect your router/ }).getAttribute('href'), '/network');
      assert.equal(await home.page.getByRole('link', { name: /Name 3 devices/ }).getAttribute('href'), '/network');
      assert.deepEqual(home.errors, []);
    } finally {
      await home.close();
    }
  });

  test(`${browserType.name()} a replaced drive is news, not a task`, async () => {
    const home = await start(browserType, () => 'applied', [{ kind: 'storage', code: 'diskAdopted', since: Math.floor(Date.now() / 1000) - 60 }]);
    try {
      await home.page.goto('https://leon.test/');
      await home.page.getByText('For your information').waitFor();
      assert.equal(await home.page.getByText('The new drive is now in use instead of the old one.').count(), 1);
      assert.equal(await home.page.getByText(/to do$/).count(), 0);
      assert.deepEqual(home.errors, []);
    } finally {
      await home.close();
    }
  });

  test(`${browserType.name()} a pasted address unblocks only its host and an unconfirmed change says so`, async () => {
    const app = await start(browserType, () => 'unverified');
    try {
      await app.page.goto('https://leon.test/settings/dns');
      await app.page.getByLabel('Site to unblock').fill(' https://Shop.Example.test:443/cart?x=1 ');
      await app.page.getByLabel('Site to unblock').press('Enter');
      await app.page.getByRole('button', { name: 'Unblock', exact: true }).last().click();
      await app.page.locator('.toast.is-unverified').waitFor();
      assert.deepEqual(
        app.posts.map(post => post.body),
        [{ domain: 'shop.example.test' }]
      );
      assert.deepEqual(app.errors, []);
    } finally {
      await app.close();
    }
  });
}
