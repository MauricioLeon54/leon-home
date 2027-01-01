import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { chromium, webkit } from 'playwright';

const directory = new URL('../../deploy/leon-home/files/usr/local/lib/leon-overview/web/dist/', import.meta.url);
const policy = "default-src 'none'; style-src 'self'; script-src 'nonce-fixture' 'strict-dynamic'; connect-src 'self'; worker-src 'self'; img-src 'self' data:";
const shell = `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/assets/leon.css"></head><body><div id="app" class="app"></div><script type="module" nonce="fixture" src="/assets/leon.js"></script></body></html>`;
const session = {
  login: 'owner@example.test',
  node: 'leon-test',
  actionToken: 'token-fixture',
  features: { automation: false, storage: true, updates: false, speakers: true, plugs: true, routines: true },
};
const KEY = 'AbCdEfGhIjKlMnOpQrStUvWxYz012345';
const plugsView = { status: 'ok', sun: null, plugs: [{ id: 'ab00cd11ef22ab33cd44ef', name: 'Porch lights', on: false, checkedAt: 1_794_000_000, schedule: null }] };
const speakersView = { status: 'ok', busy: false, speakers: [{ id: 'AA:BB:CC', name: 'Bedroom', model: 'Era 100' }], history: [] };

function initialRoutines() {
  return {
    shortcuts: { hasKey: false, createdAt: null, lastUsedAt: null },
    goodnight: { speaker: null, text: null },
    home: {
      available: true,
      arrive: false,
      leave: false,
      away: false,
      people: [
        { id: '192.168.3.6', name: 'Phone one', isChosen: false, isHome: true },
        { id: '192.168.3.4', name: 'Phone two', isChosen: false, isHome: false },
      ],
    },
  };
}

async function start(browserType) {
  const browser = await browserType.launch();
  const context = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  const errors = [],
    posts = [];
  const view = initialRoutines();
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error' && !message.text().includes('Failed to load resource')) errors.push(message.text());
  });
  await page.route('https://leon.test/**', async route => {
    const request = route.request(),
      { pathname } = new URL(request.url());
    const json = body => route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
    if (pathname === '/leon/v1/session') return json(session);
    if (pathname === '/leon/v1/routines') return json(view);
    if (pathname === '/leon/v1/plugs') return json(plugsView);
    if (pathname === '/leon/v1/speakers') return json(speakersView);
    if (request.method() === 'POST') {
      const body = request.postDataJSON();
      posts.push({ path: pathname, token: request.headers()['x-leon-token'], body });
      if (pathname === '/leon/v1/routines/goodnight') return json({ status: 'applied', message: '', announced: false });
      if (pathname === '/leon/v1/routines/goodnight/settings') {
        view.goodnight = body;
        return json({ status: 'saved', message: '' });
      }
      if (pathname === '/leon/v1/routines/home') {
        Object.assign(view.home, { arrive: body.arrive, leave: body.leave, away: body.away });
        view.home.people = view.home.people.map(person => ({ ...person, isChosen: body.people.includes(person.id) }));
        return json({ status: 'saved', message: '' });
      }
      if (pathname === '/leon/v1/shortcuts/key') {
        view.shortcuts = { hasKey: true, createdAt: 1_794_000_000, lastUsedAt: null };
        return json({ status: 'created', key: KEY });
      }
    }
    if (pathname.startsWith('/assets/')) {
      const name = pathname.slice('/assets/'.length);
      return route.fulfill({ contentType: name.endsWith('.css') ? 'text/css' : 'text/javascript', body: await readFile(new URL(name, directory)) });
    }
    if (pathname.startsWith('/settings') || pathname.startsWith('/plugs')) return route.fulfill({ contentType: 'text/html', headers: { 'Content-Security-Policy': policy }, body: shell });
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
  test(`${browserType.name()} routines: good night, people, automations and away mode`, async () => {
    const app = await start(browserType);
    try {
      await app.page.goto('https://leon.test/plugs');
      await app.page.getByRole('link', { name: /Routines/ }).click();
      await app.page.getByRole('button', { name: 'Run good night now' }).click();
      await app.page.getByText('Good night. Every plug is off.').waitFor();
      assert.deepEqual(app.posts[0], { path: '/leon/v1/routines/goodnight', token: 'token-fixture', body: {} });

      const arrive = app.page.getByRole('switch', { name: 'When someone arrives after dark' });
      assert.equal(await arrive.isDisabled(), true);
      await app.page.getByRole('switch', { name: 'Phone one' }).click();
      await app.page.getByText('Someone is home.').waitFor();
      assert.deepEqual(app.posts[1].body, { people: ['192.168.3.6'], arrive: false, leave: false, away: false });
      await arrive.click();
      await app.page.locator('[aria-label="When someone arrives after dark"][aria-checked="true"]').waitFor();
      assert.deepEqual(app.posts[2].body, { people: ['192.168.3.6'], arrive: true, leave: false, away: false });
      await app.page.getByRole('switch', { name: 'Away mode' }).click();
      await app.page.locator('[aria-label="Away mode"][aria-checked="true"]').waitFor();
      assert.deepEqual(app.posts[3].body, { people: ['192.168.3.6'], arrive: true, leave: false, away: true });

      await app.page.getByRole('switch', { name: 'Announce on a speaker' }).click();
      await app.page.getByRole('button', { name: 'Save' }).click();
      await app.page.getByText('Choose a speaker and write what to say.').waitFor();
      await app.page.getByRole('textbox', { name: 'What to say' }).fill('  Buenas   noches ');
      await app.page.getByRole('button', { name: 'Save' }).click();
      await app.page.getByText('Says “Buenas noches” on Bedroom.').waitFor();
      assert.deepEqual(app.posts[4].body, { speaker: 'AA:BB:CC', text: 'Buenas noches' });
      assert.equal(await app.page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth), true);
      assert.deepEqual(app.errors, []);
    } finally {
      await app.close();
    }
  });

  test(`${browserType.name()} Siri & Shortcuts shows a new key once with the setup values`, async () => {
    const app = await start(browserType);
    try {
      await app.page.goto('https://leon.test/plugs');
      await app.page.getByRole('link', { name: /Siri & Shortcuts/ }).click();
      await app.page.getByText('Bearer YOUR-KEY').waitFor();
      await app.page.getByRole('button', { name: 'Create key' }).click();
      await app.page.getByText(KEY, { exact: true }).waitFor();
      await app.page.getByText(`Bearer ${KEY}`).waitFor();
      await app.page.getByText('https://leon.test/leon/v1/shortcuts/run').waitFor();
      await app.page.getByText('“Turn on Porch lights”').waitFor();
      assert.deepEqual(app.posts[0], { path: '/leon/v1/shortcuts/key', token: 'token-fixture', body: {} });
      assert.equal(await app.page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth), true);
      assert.deepEqual(app.errors, []);
    } finally {
      await app.close();
    }
  });
}
