// Real Electron check: a dashboard's network follows its setting. A dashboard with "internet": true reaches a listener on this
// PC, over a peer connection and over a fetch, by itself and from a frame it makes; without the setting, and in Secure mode
// with it, nothing arrives, and the page works all the same, also after it loaded itself again. A frame that asks where it may
// not can end the dashboard's process: the app's window goes on, and the next version of the page shows. A temp profile, the demo engine.
// Owns: these paths. Never: touches the person's profile or a server on the internet.

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';
import { switchToSecure } from './lib/secure-mode.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
/** Longer than a peer connection takes to ask a second and a third time. */
const LISTEN_MS = 5_000;
const WAYS = ['itself', 'frame', 'script frame'];

/** Counts what arrives, for each way and address on a port of its own; `web`: the requests of a fetch. */
async function listeners() {
  const lan = Object.values(os.networkInterfaces()).flat().find((one) => one?.family === 'IPv4' && !one.internal)?.address;
  assert.ok(lan, 'this computer has a network address');
  const got = {};
  const at = {};
  const sockets = [];
  for (const [name, address] of [['loopback', '127.0.0.1'], ['network', lan]]) for (const way of WAYS) {
    const key = `${way}, ${name}`;
    got[key] = 0;
    const socket = dgram.createSocket('udp4');
    socket.on('message', () => { got[key]++; });
    await new Promise((resolve, reject) => { socket.once('error', reject); socket.bind(0, address, resolve); });
    sockets.push(socket);
    (at[way] ??= []).push(`stun:${address}:${socket.address().port}`);
  }
  got.web = 0;
  const server = createServer((_request, response) => { got.web++; response.writeHead(200, { 'access-control-allow-origin': '*' }); response.end('ok'); });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  return { got, at, web: `http://127.0.0.1:${server.address().port}/`, close: () => { for (const socket of sockets) socket.close(); server.close(); } };
}

/** Script text that asks these servers. */
const ask = (servers) => `for (const urls of ${JSON.stringify(servers)}) {
  const peer = new RTCPeerConnection({ iceServers: [{ urls }] });
  (window.peers ??= []).push(peer);
  peer.createDataChannel('x');
  peer.createOffer().then((offer) => peer.setLocalDescription(offer));
}`;
/** That script as a document of its own, written as a string inside another script. */
const inside = (servers) => JSON.stringify(`<script>${ask(servers)}</script>`).replaceAll('<', '\\u003c');

/** What makes that frame, each way. */
const FRAMES = {
  frame: (servers) => `frame({ srcdoc: ${inside(servers)} });`,
  'script frame': (servers) => `frame({ src: 'javascript:' + encodeURIComponent(JSON.stringify(${inside(servers)})) });`,
};
const FRAME = "const frame = (what) => { try { document.body.append(Object.assign(document.createElement('iframe'), what)); } catch {} };";

/** The page that only makes such a frame; what it keeps says that it came this far. */
const framed = (mark, way, servers) => `<title>Garden</title><h1>Framed</h1><script>
  ${FRAME}
  wf.ready.then(async () => { await wf.state.set({ mark: '${mark}' }); ${way ? FRAMES[way](servers) : ''} });
</script>`;

/** The page: it asks each listener once, by itself and in `frames`, then loads itself again and says so. */
const page = (word, { at, web }, frames) => `<title>Garden</title><h1 id="word">${word}</h1>
<img id="picture" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7">
<script>
  ${FRAME}
  wf.ready.then(async () => {
    await wf.state.set({ seen: 1 });
    if (performance.getEntriesByType('navigation')[0].type === 'reload') {
      document.body.dataset.again = JSON.stringify([(await wf.state.get()).seen, document.getElementById('picture').naturalWidth]);
      return;
    }
    try { ${ask(at.itself)} } catch {}
    ${frames.map((way) => FRAMES[way](at[way])).join('\n    ')}
    await fetch('${web}').catch(() => undefined);
    document.body.dataset.asked = '1';
    setTimeout(() => location.reload(), ${LISTEN_MS});
  });
</script>`;

for (const [name, word, setting] of [
  ['without the setting', 'Without it', { internet: false, held: false }],
  ['in Secure mode, with it', 'Secure mode', { internet: true, held: true }],
]) test(`a dashboard's network follows its setting: ${name}`, { timeout: 300_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-plugins-net-'));
  const app = await electron.launch({
    executablePath: process.env.ELECTRON_BIN ?? path.join(root, 'node_modules/electron/dist', process.platform === 'win32' ? 'electron.exe' : 'electron'),
    args: [root], cwd: root, timeout: 60_000,
    env: testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1' }),
  });
  let rpc;
  t.after(async () => {
    rpc?.close?.();
    await app.close().catch(() => {});
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
  });
  const window = await app.firstWindow();
  window.setDefaultTimeout(30_000);
  await window.waitForSelector('.shell, .mobile-shell', { timeout: 60_000 });
  const info = await runtimeInfo(profile); // the window can show before a fresh profile's runtime wrote it (lib/runtime-info.mjs)
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' } });
  t.diagnostic(`Chromium ${await app.evaluate(() => process.versions.chrome)}`);
  const garden = path.join((await rpc.call('system.root')).path, 'plugins', 'garden');
  const frame = window.frameLocator('.plugin-view iframe');
  await mkdir(garden, { recursive: true });
  await writeFile(path.join(garden, 'index.html'), '<h1 id="word">Empty</h1>');
  await window.locator('.rail-item').getByRole('button', { name: 'Garden', exact: true }).click();
  await frame.locator('#word', { hasText: 'Empty' }).waitFor();

  const until = async (check, what) => {
    for (const end = Date.now() + 60_000; !(await check()); await window.waitForTimeout(150)) assert.ok(Date.now() < end, what);
  };
  /** Shows the dashboard under this setting, and gives what arrived. */
  const arrives = async (word, { internet, held }, frames) => {
    const heard = await listeners();
    try {
      await writeFile(path.join(garden, 'plugin.json'), JSON.stringify({ title: 'Garden', internet }));
      for (let tries = 0; ; tries++) {
        const [plugin] = await rpc.call('plugins.list');
        if (plugin?.internet === internet && (plugin.internetHeld === true) === held) break;
        assert.ok(tries < 60, `the setting shows: ${JSON.stringify(plugin)}`);
        await window.waitForTimeout(150);
      }
      await writeFile(path.join(garden, 'index.html'), page(word, heard, frames));
      await frame.locator('#word', { hasText: word }).waitFor();
      await frame.locator('body[data-asked="1"]').waitFor();
      await frame.locator('body[data-again]').waitFor();
      assert.equal(await frame.locator('body').getAttribute('data-again'), '[1,1]', 'after loading itself again it has its state and its picture');
      t.diagnostic(`${word}: ${JSON.stringify(heard.got)}`);
      return heard.got;
    } finally { heard.close(); }
  };
  const nothing = (got) => Object.values(got).every((count) => count === 0);

  // a fresh company is in Trust AI
  const open = await arrives('With the web', { internet: true, held: false }, Object.keys(FRAMES));
  assert.ok(Object.values(open).every((count) => count > 0), `the listeners hear each way: ${JSON.stringify(open)}`);
  // The page with the frames goes before the setting changes: under the closed one it would load again and end its process here.
  await writeFile(path.join(garden, 'index.html'), '<h1 id="word">Between</h1>');
  await frame.locator('#word', { hasText: 'Between' }).waitFor();
  if (setting.held) {
    const dashboard = await window.evaluate(() => location.hash);
    await switchToSecure({ page: window, rpc, until });
    await window.evaluate((hash) => { location.hash = hash; }, dashboard);
  }
  const closed = await arrives(word, setting, []);
  assert.ok(nothing(closed), `${name}: ${JSON.stringify(closed)}`);

  // Playwright calls the whole page crashed once a frame's process ends, so from here on the main process looks.
  const shell = await app.browserWindow(window);
  const bar = () => shell.evaluate((win) => win.webContents.executeJavaScript("document.querySelectorAll('.rail-item').length"));
  const items = await bar();
  assert.ok(items > 0);
  const shows = async (mark, html) => {
    await writeFile(path.join(garden, 'index.html'), html);
    for (const end = Date.now() + 60_000; (await rpc.call('plugins.state', { id: 'garden' })).state?.mark !== mark; await sleep(150)) assert.ok(Date.now() < end, `the page came to ${mark}`);
  };
  for (const way of Object.keys(FRAMES)) {
    const heard = await listeners();
    try {
      await shows(way, framed(way, way, heard.at[way]));
      await sleep(LISTEN_MS);
      t.diagnostic(`${word}, ${way}: ${JSON.stringify(heard.got)}`);
      assert.ok(nothing(heard.got), `${name}, from a ${way}: ${JSON.stringify(heard.got)}`);
    } finally { heard.close(); }
    assert.equal(await bar(), items, `the app's window goes on after a ${way}`);
    await shows(`after ${way}`, framed(`after ${way}`));
  }
});
