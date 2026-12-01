import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { chromium, webkit } from 'playwright';

const directory = new URL('../../deploy/leon-home/files/usr/local/lib/leon-overview/web/dist/', import.meta.url);
const policy = "default-src 'none'; style-src 'self'; script-src 'nonce-fixture' 'strict-dynamic'; connect-src 'self'; worker-src 'self'; img-src 'self' data:";
const shell = `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/assets/leon.css"></head><body><div id="app" class="app"></div><script type="module" nonce="fixture" src="/assets/leon.js"></script></body></html>`;
const session = { login: 'owner@example.test', node: 'leon-test', actionToken: 'token-fixture', features: { automation: false, storage: true, updates: false } };
const subscription = { server: 'https://pi.example.ts.net:8443', topic: 'leon-synthetic', user: 'family_alerts' };

async function start(browserType, view) {
  const browser = await browserType.launch();
  const context = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  const errors = [],
    posts = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error' && !message.text().includes('Failed to load resource')) errors.push(message.text());
  });
  await page.addInitScript(() => {
    globalThis.copied = [];
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => void globalThis.copied.push(text) }, configurable: true });
  });
  await page.clock.install();
  await page.route('https://leon.test/**', async route => {
    const request = route.request(),
      { pathname } = new URL(request.url());
    const json = body => route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
    if (pathname === '/leon/v1/session') return json(session);
    if (pathname === '/leon/v1/notifications') return json(view);
    if (pathname === '/leon/v1/notifications/password') {
      posts.push({ token: request.headers()['x-leon-token'], body: request.postDataJSON() });
      return json({ status: 'shown', message: '', password: 'synthetic alert pass' });
    }
    if (pathname.startsWith('/assets/')) {
      const name = pathname.slice('/assets/'.length);
      return route.fulfill({ contentType: name.endsWith('.css') ? 'text/css' : 'text/javascript', body: await readFile(new URL(name, directory)) });
    }
    if (pathname.startsWith('/settings')) return route.fulfill({ contentType: 'text/html', headers: { 'Content-Security-Policy': policy }, body: shell });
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
  test(`${browserType.name()} the alerts guide copies the sign-in and shows the password only on request`, async () => {
    const app = await start(browserType, { subscription });
    try {
      await app.page.goto('https://leon.test/settings');
      await app.page.getByRole('link', { name: /Phone alerts/ }).click();
      await app.page.getByText('Install the free ntfy app from the App Store.').waitFor();
      assert.equal(await app.page.getByRole('link', { name: 'Open the App Store' }).getAttribute('href'), 'https://apps.apple.com/app/ntfy/id1625396347');
      assert.equal(await app.page.getByText('synthetic alert pass').count(), 0);
      await app.page.getByRole('button', { name: 'Copy the topic name' }).click();
      await app.page.getByRole('button', { name: 'Copy the server' }).first().click();
      await app.page.getByRole('button', { name: 'Show the alerts password' }).click();
      await app.page.getByText('synthetic alert pass').waitFor();
      assert.deepEqual(app.posts, [{ token: 'token-fixture', body: {} }]);
      await app.page.getByRole('button', { name: 'Copy the password' }).click();
      assert.deepEqual(await app.page.evaluate(() => globalThis.copied), ['leon-synthetic', 'https://pi.example.ts.net:8443', 'synthetic alert pass']);
      await app.page.clock.runFor(61_000);
      await app.page.getByRole('button', { name: 'Show the alerts password' }).waitFor();
      assert.equal(await app.page.getByText('synthetic alert pass').count(), 0);
      assert.equal(await app.page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth), true);
      assert.deepEqual(app.errors, []);
    } finally {
      await app.close();
    }
  });

  test(`${browserType.name()} the alerts guide says when this Pi has no alerts`, async () => {
    const app = await start(browserType, { subscription: null });
    try {
      await app.page.goto('https://leon.test/settings/notifications');
      await app.page.getByText('Not set up on this LEÓN Home').waitFor();
      assert.equal(await app.page.getByRole('button', { name: 'Show the alerts password' }).count(), 0);
      assert.deepEqual(app.errors, []);
    } finally {
      await app.close();
    }
  });
}
