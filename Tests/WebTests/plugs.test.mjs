import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { chromium, webkit } from 'playwright';

const directory = new URL('../../deploy/leon-home/files/usr/local/lib/leon-overview/web/dist/', import.meta.url);
const policy = "default-src 'none'; style-src 'self'; script-src 'nonce-fixture' 'strict-dynamic'; connect-src 'self'; worker-src 'self'; img-src 'self' data:";
const shell = `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/assets/leon.css"></head><body><div id="app" class="app"></div><script type="module" nonce="fixture" src="/assets/leon.js"></script></body></html>`;
const session = { login: 'owner@example.test', node: 'leon-test', actionToken: 'token-fixture', features: { automation: false, storage: true, updates: false, speakers: false, plugs: true } };
const PLUG = 'ab00cd11ef22ab33cd44ef';

async function start(browserType, initial) {
  const browser = await browserType.launch();
  const context = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  const errors = [],
    posts = [];
  let view = initial;
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error' && !message.text().includes('Failed to load resource')) errors.push(message.text());
  });
  await page.route('https://leon.test/**', async route => {
    const request = route.request(),
      { pathname } = new URL(request.url());
    const json = body => route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
    if (pathname === '/leon/v1/session') return json(session);
    if (pathname === '/leon/v1/plugs') return json(view);
    if (pathname === '/leon/v1/plugs/switch') {
      const body = request.postDataJSON();
      posts.push({ path: pathname, token: request.headers()['x-leon-token'], body });
      view = { ...view, plugs: view.plugs.map(plug => ({ ...plug, on: body.on })) };
      return json({ status: 'applied', message: '', on: body.on });
    }
    if (pathname === '/leon/v1/plugs/schedule') {
      const body = request.postDataJSON();
      posts.push({ path: pathname, token: request.headers()['x-leon-token'], body });
      view = { ...view, plugs: view.plugs.map(plug => ({ ...plug, schedule: body.schedule })) };
      return json({ status: 'saved', message: '' });
    }
    if (pathname.startsWith('/assets/')) {
      const name = pathname.slice('/assets/'.length);
      return route.fulfill({ contentType: name.endsWith('.css') ? 'text/css' : 'text/javascript', body: await readFile(new URL(name, directory)) });
    }
    if (pathname === '/' || pathname.startsWith('/settings') || pathname.startsWith('/plugs'))
      return route.fulfill({ contentType: 'text/html', headers: { 'Content-Security-Policy': policy }, body: shell });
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
  test(`${browserType.name()} plugs switch on and save a weekly schedule`, async () => {
    const app = await start(browserType, {
      status: 'ok',
      sun: { sunrise: '07:06', sunset: '18:03' },
      plugs: [{ id: PLUG, name: 'Porch lights', on: false, checkedAt: 1_794_000_000, schedule: null }],
    });
    try {
      await app.page.goto('https://leon.test/settings');
      await app.page.getByRole('link', { name: /Plugs/ }).click();
      await app.page.getByRole('heading', { name: 'Porch lights' }).waitFor();

      await app.page.getByRole('switch', { name: 'Porch lights' }).click();
      await app.page.locator('[aria-label="Porch lights"][aria-checked="true"]').waitFor();
      assert.deepEqual(app.posts[0], { path: '/leon/v1/plugs/switch', token: 'token-fixture', body: { plug: PLUG, on: true } });

      await app.page.getByRole('switch', { name: 'Schedule' }).click();
      await app.page.getByRole('button', { name: 'Save schedule' }).click();
      await app.page.getByText('Choose at least one day and two different times.').waitFor();
      assert.equal(app.posts.length, 1);
      for (const day of ['Friday', 'Saturday']) await app.page.getByRole('button', { name: day }).click();
      await app.page.getByRole('textbox', { name: 'Turn on at' }).fill('19:00');
      await app.page.getByRole('textbox', { name: 'Turn off at' }).fill('01:30');
      await app.page.getByRole('button', { name: 'Save schedule' }).click();
      await app.page.getByText('Active: F S · 19:00 → 01:30 (next day). Turns on at the start and off at the end.').waitFor();
      assert.deepEqual(app.posts[1], { path: '/leon/v1/plugs/schedule', token: 'token-fixture', body: { plug: PLUG, schedule: { days: [4, 5], start: '19:00', end: '01:30' } } });

      await app.page.getByRole('button', { name: 'Edit schedule' }).click();
      await app.page.getByRole('radiogroup', { name: 'Turn on at' }).getByRole('radio', { name: 'Sunset 18:03' }).click();
      await app.page.getByRole('button', { name: 'Save schedule' }).click();
      await app.page.getByText('Active: F S · sunset (18:03) → 01:30 (next day). Turns on at the start and off at the end.').waitFor();
      assert.deepEqual(app.posts[2].body, { plug: PLUG, schedule: { days: [4, 5], start: 'sunset', end: '01:30' } });

      await app.page.getByRole('switch', { name: 'Schedule' }).click();
      await app.page.getByText('Disabled. LEÓN will not switch this plug on a schedule.').waitFor();
      assert.deepEqual(app.posts[3].body, { plug: PLUG, schedule: null });
      assert.equal(await app.page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth), true);
      assert.deepEqual(app.errors, []);
    } finally {
      await app.close();
    }
  });

  test(`${browserType.name()} Home switches a plug in one tap, and never one that did not answer`, async () => {
    const plug = { id: PLUG, name: 'Porch lights', on: false, checkedAt: 1_794_000_000, schedule: null };
    const app = await start(browserType, { status: 'ok', plugs: [plug, { ...plug, id: 'zz00cd11ef22ab33cd44ef', name: 'Fan', on: null }] });
    try {
      await app.page.goto('https://leon.test/'); // no Home readings here: the controls do not depend on them
      const tile = app.page.getByRole('button', { name: /Porch lights/ });
      await tile.click();
      await app.page.locator('.tile-control[aria-pressed="true"]', { hasText: 'Porch lights' }).waitFor();
      assert.deepEqual(app.posts, [{ path: '/leon/v1/plugs/switch', token: 'token-fixture', body: { plug: PLUG, on: true } }]);
      assert.match(await tile.textContent(), /On$/);
    } finally {
      await app.close();
    }
    const silent = await start(browserType, { status: 'ok', plugs: [{ ...plug, on: null }] });
    try {
      await silent.page.goto('https://leon.test/');
      const tile = silent.page.getByRole('button', { name: /Porch lights/ });
      await tile.waitFor();
      assert.equal(await tile.isDisabled(), true);
      assert.match(await tile.textContent(), /No answer/);
    } finally {
      await silent.close();
    }
  });

  test(`${browserType.name()} plugs explain a silent plug and a missing service`, async () => {
    for (const [view, text] of [
      [{ status: 'ok', plugs: [{ id: PLUG, name: 'Porch lights', on: null, checkedAt: null, schedule: null }] }, 'The plug did not answer. Check that it has power and Wi-Fi.'],
      [{ status: 'unavailable', plugs: [] }, 'Plugs are not set up on this LEÓN Home'],
      [{ status: 'ok', plugs: [] }, 'No plugs yet'],
    ]) {
      const app = await start(browserType, view);
      try {
        await app.page.goto('https://leon.test/plugs');
        await app.page.getByText(text).waitFor();
        assert.deepEqual(app.errors, []);
      } finally {
        await app.close();
      }
    }
  });
}
