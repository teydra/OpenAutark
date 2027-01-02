// Electron window check of the seat on a meeting page that is none of the three services (27.12.2026): main/meeting-window.ts
// with its real preload, bundled by the test (esbuild), against stand-in pages answered for https://*.example.test inside the
// test's own app – no page is loaded from anywhere else.
//   * the common words get it in; another site's frame gets no microphone and nothing reaches this PC's own network;
//   * where they are stuck, the numbered controls take a name and a press, a sign-in is never pressed, and "in" needs a way out;
//   * a page that goes on at another host reads as a sign-in;
//   * a page that asks for a passkey by itself opens no window of the system.
// Owns: these paths. Never: a real meeting, a real microphone, the person's profile.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { _electron as electron } from 'playwright-core';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const HOST = 'talk.example.test';

const pages = (port) => ({
  '/room': `<input aria-label="Your name"><button id="early">Leave the meeting</button><button onclick="const field = document.querySelector('input'); const name = field.value; if (!name) return; document.title = 'in as ' + name; field.remove(); document.getElementById('early').remove(); this.outerHTML = '<button>Leave</button>'">Join meeting</button>
<iframe allow="microphone; camera" src="https://other.example.test/frame"></iframe>
<script>
  addEventListener('message', (event) => { window.frameGot = event.data; });
  fetch('http://127.0.0.1:${port}/router', { mode: 'no-cors' }).then(() => { window.local = 'reached'; }, () => { window.local = 'refused'; });
</script>`,
  '/devices': `<iframe src="about:blank"></iframe><script>
  const labels = async (from) => (await from.navigator.mediaDevices.enumerateDevices()).map((one) => one.label);
  addEventListener('load', async () => {
    const past = await MediaDevices.prototype.enumerateDevices.call(navigator.mediaDevices);
    const child = document.querySelector('iframe').contentWindow;
    window.found = { past: past.map((one) => one.label), blank: await labels(child), borrowed: (await child.MediaDevices.prototype.enumerateDevices.call(navigator.mediaDevices)).map((one) => one.label) };
  });
</script>`,
  '/frame': `<script>navigator.mediaDevices.getUserMedia({ audio: true }).then(() => 'a microphone', (error) => error.name).then((got) => parent.postMessage(got, '*'));</script>`,
  '/odd': `<p>Welcome to the hangout</p><input aria-label="Handle"><button onclick="document.title = 'signing in'">Sign in</button>
<button onclick="document.title = 'in as ' + document.querySelector('input').value; this.outerHTML = '<button>Leave the hangout</button>'">Proceed as guest</button>`,
  '/passkey': `<script>navigator.credentials.get({ publicKey: { challenge: new Uint8Array(16) } }).then(() => 'a passkey', (error) => error.message).then((got) => { window.asked = got; });</script><p>One moment</p>`,
  '/away': `<script>setTimeout(() => { location.href = 'https://accounts.example.test/start'; }, 200);</script><p>One moment</p>`,
});

const HARNESS = `const { app, BrowserWindow, session } = require('electron');
app.setPath('userData', process.env.WEB_SEAT_DATA);
const pages = JSON.parse(process.env.WEB_SEAT_PAGES);
app.on('session-created', (made) => made.protocol.handle('https', (request) => new Response('<!doctype html><meta charset="utf-8">' + (pages[new URL(request.url).pathname] ?? ''), { headers: { 'content-type': 'text/html; charset=utf-8' } })));
app.on('window-all-closed', () => {});
const { MeetingWindows } = require(process.env.WEB_SEAT_BUNDLE);
app.whenReady().then(() => {
  globalThis.seats = new MeetingWindows({ BrowserWindow, fromPartition: (name, options) => session.fromPartition(name, options), preload: process.env.WEB_SEAT_PRELOAD, platform: process.platform, screens: () => [], getSources: async () => [], bridgeScript: () => '' });
});`;

async function until(what, read, good, ms = 30_000) {
  for (const end = Date.now() + ms; ; await new Promise((done) => { setTimeout(done, 300); })) {
    const value = await read();
    if (good(value)) return value;
    if (Date.now() > end) assert.fail(`${what}: ${JSON.stringify(value)}`);
  }
}

test('any other meeting page: the common words, then assisted steps, within what main allows', { timeout: 180_000 }, async (t) => {
  const hits = [];
  const local = createServer((request, response) => { hits.push(request.url); response.end('router'); });
  await new Promise((resolve) => local.listen(0, '127.0.0.1', resolve));
  t.after(() => local.close());
  const dir = await mkdtemp(path.join(os.tmpdir(), 'workforce-web-seat-'));
  const bundle = async (entry, name) => {
    const outfile = path.join(dir, name);
    await build({ entryPoints: [path.join(root, entry)], outfile, bundle: true, platform: 'node', format: 'cjs', external: ['electron'], logLevel: 'error' });
    return outfile;
  };
  const main = path.join(dir, 'harness.cjs');
  await writeFile(main, HARNESS);
  const app = await electron.launch({
    executablePath: process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron'),
    args: [main, '--mute-audio', '--use-fake-device-for-media-stream'], cwd: root, timeout: 60_000,
    env: { ...process.env, WEB_SEAT_DATA: path.join(dir, 'profile'), WEB_SEAT_PAGES: JSON.stringify(pages(local.address().port)), WEB_SEAT_BUNDLE: await bundle('src/main/meeting-window.ts', 'meeting-window.cjs'), WEB_SEAT_PRELOAD: await bundle('src/preload/meeting.ts', 'meeting.cjs') },
  });
  t.after(async () => {
    await app.close().catch(() => undefined);
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
  });
  await until('the harness', () => app.evaluate(() => Boolean(globalThis.seats)), Boolean);

  const ask = (what) => app.evaluate((_electron, one) => globalThis.seats.ask(one), what);
  const open = (seat, at) => ask({ seat, do: 'open', link: `https://${HOST}${at}`, name: 'Ava (AI)' });
  const inPage = (at, code) => app.evaluate(({ BrowserWindow }, [path_, script]) => BrowserWindow.getAllWindows().find((one) => one.webContents.getURL().endsWith(path_))?.webContents.executeJavaScript(script), [at, code]);
  const looks = (seat, phase) => until(`${seat} is ${phase}`, () => ask({ seat, do: 'look' }), (seen) => seen.phase === phase);

  await open('a', '/room');
  await looks('a', 'in');
  assert.equal(await inPage('/room', 'document.title'), 'in as Ava (AI)');
  assert.equal(await until('the frame answered', () => inPage('/room', 'window.frameGot'), Boolean), 'NotAllowedError', 'another site gets no microphone');
  assert.equal(await until('the local request ended', () => inPage('/room', 'window.local'), Boolean), 'refused');
  assert.deepEqual(hits, [], 'nothing reached this PC');
  await ask({ seat: 'a', do: 'close' });

  await open('b', '/odd');
  const { view } = await until('the controls', () => ask({ seat: 'b', do: 'controls' }), (told) => told.view.controls.length === 3);
  assert.deepEqual(view.controls.map((one) => `${one.kind} ${one.label}`), ['field Handle', 'button Sign in', 'button Proceed as guest']);
  assert.match(view.text, /Welcome to the hangout/);
  assert.deepEqual(await ask({ seat: 'b', do: 'inside' }), {}, 'no way out yet, so not inside');
  assert.deepEqual(await ask({ seat: 'b', do: 'act', action: 'press', control: 1, label: 'Sign in' }), { needs: 'Sign in' });
  await ask({ seat: 'b', do: 'act', action: 'name', control: 0, label: 'Handle' });
  await ask({ seat: 'b', do: 'act', action: 'press', control: 2, label: 'Proceed as guest' });
  assert.equal(await inPage('/odd', 'document.title'), 'in as Ava (AI)');
  assert.equal((await ask({ seat: 'b', do: 'look' })).phase, 'joining', 'the common words miss this way out');
  assert.deepEqual(await ask({ seat: 'b', do: 'inside' }), { phase: 'in' });
  assert.equal((await ask({ seat: 'b', do: 'look' })).phase, 'in');
  await ask({ seat: 'b', do: 'close' });

  // The stand-ins sit on the prototype: a page that goes past navigator.mediaDevices still learns of no device of this PC.
  await open('d', '/devices');
  const found = await until('the devices', () => inPage('/devices', 'window.found'), Boolean);
  const own = (labels) => labels.every((label) => label === '' || label === 'Autark');
  assert.deepEqual(found.past, ['Autark', 'Autark'], 'its microphone and its loudspeaker');
  assert.ok(own(found.blank) && own(found.borrowed), JSON.stringify(found));
  await ask({ seat: 'd', do: 'close' });

  await open('e', '/passkey');
  assert.equal(await until('the passkey request ended', () => inPage('/passkey', 'window.asked'), Boolean), 'A passkey window opens only after a click on the page.');
  await ask({ seat: 'e', do: 'close' });

  await open('c', '/away');
  assert.equal((await looks('c', 'signin')).words, 'the page goes on at accounts.example.test');
  await ask({ seat: 'c', do: 'close' });
});
