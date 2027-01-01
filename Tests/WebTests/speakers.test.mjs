import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { chromium, webkit } from 'playwright';

const directory = new URL('../../deploy/leon-home/files/usr/local/lib/leon-overview/web/dist/', import.meta.url);
const policy = "default-src 'none'; style-src 'self'; script-src 'nonce-fixture' 'strict-dynamic'; connect-src 'self'; worker-src 'self'; img-src 'self' data:; media-src blob:";
const shell = `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/assets/leon.css"></head><body><div id="app" class="app"></div><script type="module" nonce="fixture" src="/assets/leon.js"></script></body></html>`;
const session = { login: 'owner@example.test', node: 'leon-test', actionToken: 'token-fixture', features: { automation: false, storage: true, updates: false, speakers: true } };
const history = [{ id: 'a1b2c3d4e5f60718', at: 1_794_000_000, speaker: 'Bedroom', kind: 'say', text: 'La cena está lista', seconds: 2.4, status: 'played' }];
const speakersView = {
  status: 'ok',
  busy: false,
  speakers: [
    { id: 'AA:BB:CC', name: 'Bedroom', model: 'Era 100' },
    { id: 'DD:EE:FF', name: 'Kitchen', model: 'HomePod' },
  ],
  history,
};

/** A short 44.1 kHz stereo WAV the browser decodes, so the page must convert it to 16 kHz mono. */
function sourceWav(seconds) {
  const rate = 44_100,
    frames = Math.round(seconds * rate),
    data = Buffer.alloc(44 + frames * 4);
  data.write('RIFF', 0);
  data.writeUInt32LE(36 + frames * 4, 4);
  data.write('WAVEfmt ', 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(2, 22);
  data.writeUInt32LE(rate, 24);
  data.writeUInt32LE(rate * 4, 28);
  data.writeUInt16LE(4, 32);
  data.writeUInt16LE(16, 34);
  data.write('data', 36);
  data.writeUInt32LE(frames * 4, 40);
  return data;
}

async function start(browserType, view) {
  const browser = await browserType.launch();
  const context = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  const errors = [],
    posts = [],
    reads = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error' && !message.text().includes('Failed to load resource')) errors.push(message.text());
  });
  await page.route('https://leon.test/**', async route => {
    const request = route.request(),
      url = new URL(request.url()),
      { pathname } = url;
    const json = body => route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
    if (pathname === '/leon/v1/session') return json(session);
    if (pathname === '/leon/v1/speakers') return json(view);
    if (pathname === '/leon/v1/speakers/say') {
      posts.push({ path: pathname, token: request.headers()['x-leon-token'], body: request.postDataJSON() });
      return json({ status: 'played', message: 'The speaker played the whole message.', id: 'b1b2c3d4e5f60718' });
    }
    if (pathname === '/leon/v1/speakers/play') {
      const body = request.postDataBuffer();
      posts.push({ path: pathname, query: url.search, type: request.headers()['content-type'], riff: body.subarray(0, 4).toString(), rate: body.readUInt32LE(24), channels: body.readUInt16LE(22) });
      return json({ status: 'refused', message: 'The speaker refused. In the Home app, allow speaker access for everyone on this network.' });
    }
    if (pathname === '/leon/v1/speakers/message') {
      reads.push(url.searchParams.get('id'));
      const audio = sourceWav(0.2);
      return route.fulfill({ contentType: 'audio/wav', headers: { 'Content-Length': String(audio.length) }, body: audio });
    }
    if (pathname.startsWith('/assets/')) {
      const name = pathname.slice('/assets/'.length);
      return route.fulfill({ contentType: name.endsWith('.css') ? 'text/css' : 'text/javascript', body: await readFile(new URL(name, directory)) });
    }
    if (pathname.startsWith('/settings') || pathname.startsWith('/speakers')) return route.fulfill({ contentType: 'text/html', headers: { 'Content-Security-Policy': policy }, body: shell });
    return route.fulfill({ status: 404 });
  });
  return {
    page,
    errors,
    posts,
    reads,
    async close() {
      await context.close();
      await browser.close();
    },
  };
}

for (const browserType of [chromium, webkit]) {
  test(`${browserType.name()} speakers say text, send an audio file as 16 kHz mono WAV and replay recent messages`, async () => {
    const app = await start(browserType, speakersView);
    try {
      await app.page.goto('https://leon.test/settings');
      await app.page.getByRole('link', { name: /Speakers/ }).click();
      await app.page.getByText('La cena está lista').waitFor();

      await app.page.getByRole('radio', { name: 'Kitchen' }).click();
      await app.page.getByRole('radio', { name: 'Low' }).click();
      const say = app.page.getByRole('button', { name: 'Say it' });
      assert.equal(await say.isDisabled(), true);
      await app.page.getByRole('textbox', { name: 'Text to say' }).fill('  Ya llegué  ');
      await say.click();
      await app.page.getByText('Played on Kitchen').waitFor();
      assert.deepEqual(app.posts[0], { path: '/leon/v1/speakers/say', token: 'token-fixture', body: { speaker: 'DD:EE:FF', text: 'Ya llegué', volume: 30 } });

      await app.page.getByLabel('Choose an audio file').setInputFiles({ name: 'aviso.wav', mimeType: 'audio/wav', buffer: sourceWav(0.5) });
      await app.page.getByText('allow speaker access', { exact: false }).waitFor();
      assert.deepEqual(app.posts[1], { path: '/leon/v1/speakers/play', query: '?speaker=DD%3AEE%3AFF&volume=30', type: 'audio/wav', riff: 'RIFF', rate: 16000, channels: 1 });

      const replay = app.page.waitForRequest(request => request.url().includes('/leon/v1/speakers/message'));
      await app.page.getByRole('button', { name: /La cena está lista/ }).click();
      await replay;
      assert.deepEqual(app.reads, ['a1b2c3d4e5f60718']);
      assert.equal(await app.page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth), true);
      assert.deepEqual(app.errors, []);
    } finally {
      await app.close();
    }
  });

  test(`${browserType.name()} speakers explain when the service is missing or no speaker is on`, async () => {
    for (const [view, text] of [
      [{ status: 'unavailable', busy: false, speakers: [], history: [] }, 'Speakers are not set up on this LEÓN Home'],
      [{ status: 'ok', busy: false, speakers: [], history }, 'No speakers found'],
    ]) {
      const app = await start(browserType, view);
      try {
        await app.page.goto('https://leon.test/speakers');
        await app.page.getByText(text).waitFor();
        assert.equal(await app.page.getByRole('button', { name: 'Say it' }).count(), 0);
        assert.deepEqual(app.errors, []);
      } finally {
        await app.close();
      }
    }
  });
}
