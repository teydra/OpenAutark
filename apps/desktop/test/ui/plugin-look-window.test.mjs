// Real Electron check of plugins.look: four pictures of a dashboard at 360 and 1200 px, light and dark, whole and not blank, drawn
// in a window nobody sees and that is gone right after; the dashboard's calls run as a page's, so what only the person may do is
// refused and changes nothing; its state, its error and the website stay untouched; a look at a wide page and at a stuck one.
// A temp profile, the demo engine.
// Owns: these paths of the hidden window. Never: touches the person's profile, or checks the queue (test/unit/main/plugin-look.test.ts).

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** Longer than a phone's window; at its end a green bar, so a picture shows whether the whole page is on it. */
const GARDEN = (api) => `<title>Garden</title><style>body { margin: 16px; } #end { height: 40px; background: rgb(0, 160, 0); }</style>
<h1>Garden</h1><p>Colleagues: <b id="agents">?</b></p><div style="height: 1100px"></div><div id="end"></div>
<script>
  wf.ready.then(async () => {
    document.getElementById('agents').textContent = String((await wf.rpc('agents.list')).length);
    if ((await wf.call('beds').catch(() => [])).length === 2) await wf.rpc('system.info');
    await wf.call('bees').catch(() => undefined);
    await wf.state.set({ seen: 1 });
    await wf.rpc('plugins.remove', { id: 'garden' }).catch(() => undefined);
    await wf.open('${api}opened').catch(() => undefined);
    await fetch('${api}fetched').catch(() => undefined);
    new Image().src = '${api}image';
    document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: '${api}css' }));
    new FontFace('Far', 'url(${api}font)').load().catch(() => undefined);
    try { new WebSocket('${api.replace('http', 'ws')}socket'); } catch { /* refused at once is as good */ }
    setTimeout(() => nothingHere(), 0);
  });
</script>`;

/** Tries to leave: a form sent away, then the page itself. */
const LEAVING = (api) => `<title>Leaving</title><h1>Leaving</h1><form method="post" action="${api}form"><input name="word" value="kept"></form>
<script>
  setTimeout(() => { document.querySelector('form').submit(); setTimeout(() => { location.href = '${api}away'; }, 50); }, 50);
</script>`;

test('plugins.look: a dashboard as pictures, drawn by the app', { timeout: 300_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-look-'));
  const out = path.resolve(process.env.SCREENSHOTS ?? path.join(profile, 'shots'));
  await mkdir(out, { recursive: true });
  const asked = [];
  const outside = createServer((request, response) => { asked.push(request.url); response.end('from outside'); });
  outside.on('upgrade', (request, socket) => { asked.push(request.url); socket.destroy(); });
  await new Promise((resolve) => { outside.listen(0, '127.0.0.1', resolve); });
  const app = await electron.launch({
    executablePath: process.env.ELECTRON_BIN ?? path.join(root, 'node_modules/electron/dist', process.platform === 'win32' ? 'electron.exe' : 'electron'),
    args: [root], cwd: root, timeout: 60_000,
    env: testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1' }),
  });
  let rpc;
  t.after(async () => {
    outside.close();
    rpc?.close?.();
    await app.close().catch(() => {});
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
  });
  const page = await app.firstWindow();
  await page.waitForSelector('.shell, .mobile-shell', { timeout: 60_000 });
  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' } });
  const folder = path.join((await rpc.call('system.root')).path, 'plugins');
  const plugin = async (id, html) => {
    await mkdir(path.join(folder, id), { recursive: true });
    await writeFile(path.join(folder, id, 'index.html'), html);
  };
  const windows = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
  /** What stands on a picture: its size, how bright its corner is, how many colours it has, and where the green bar ends. */
  const seen = async (file) => app.evaluate(({ nativeImage }, png) => {
    const image = nativeImage.createFromBuffer(Buffer.from(png, 'base64'));
    const { width, height } = image.getSize();
    const bits = image.toBitmap(); // BGRA
    const colours = new Set();
    let green = 0;
    for (let at = 0; at < bits.length; at += 4) {
      const [b, g, r] = [bits[at], bits[at + 1], bits[at + 2]];
      if (colours.size < 50) colours.add((r << 16) | (g << 8) | b);
      if (g > 130 && r < 60 && b < 60) green = Math.floor(at / 4 / width) + 1;
    }
    return { width, height, corner: (bits[0] + bits[1] + bits[2]) / 3, colours: colours.size, green };
  }, (await readFile(file)).toString('base64'));

  // ---- four pictures without a word about width or theme
  const api = `http://127.0.0.1:${outside.address().port}/`;
  await plugin('garden', GARDEN(api));
  const before = await windows();
  const told = await rpc.call('plugins.look', { id: 'garden', answers: { beds: ['Roses', 'Beans'] } });
  assert.deepEqual(told.pictures.map(({ width, dark }) => [width, dark]), [[360, false], [360, true], [1200, false], [1200, true]]);
  for (const picture of told.pictures) {
    const name = path.basename(picture.file);
    await copyFile(picture.file, path.join(out, name));
    const drawn = await seen(picture.file);
    assert.deepEqual([drawn.width, drawn.height], [picture.width, picture.height], `${name}: the size it says`);
    assert.ok(drawn.colours > 10, `${name}: not blank, ${drawn.colours} colours`);
    assert.ok(picture.dark ? drawn.corner < 100 : drawn.corner > 155, `${name}: its theme, ${drawn.corner}`);
    assert.ok(drawn.green > 1100, `${name}: the whole page, the bar ends at ${drawn.green}`);
  }
  assert.equal(await windows(), before, 'the window is gone');

  // ---- as a page, never as the person: the refused call is told and did nothing; nothing else changed or left the look
  assert.ok(told.calls.some(({ method, error }) => method === 'agents.list' && !error));
  assert.match(told.calls.find(({ method }) => method === 'plugins.remove')?.error ?? '', /not one of the calls a page has/);
  assert.ok((await stat(path.join(folder, 'garden', 'index.html'))).isFile(), 'the folder is still there');
  // the plugin's own functions: a sample that came with the look is its answer, one without is named
  assert.ok(told.calls.some(({ method }) => method === 'system.info'), 'wf.call gave the sample');
  assert.ok(told.problems.some((line) => /missing in the picture: "bees"\./.test(line)), JSON.stringify(told.problems));
  assert.ok(told.problems.some((line) => /nothingHere is not defined/.test(line)), JSON.stringify(told.problems));
  const listed = (await rpc.call('plugins.list')).find(({ id }) => id === 'garden');
  assert.equal(listed.problem, undefined, 'its error in a look is no problem of the plugin');
  assert.equal(JSON.stringify(await rpc.call('plugins.state', { id: 'garden' })).includes('seen'), false, 'its state is not kept');
  assert.deepEqual(asked, [], 'no website was opened or asked: no call, picture, stylesheet, font or socket');

  // ---- one picture on request; it takes the place of the last ones
  const one = await rpc.call('plugins.look', { id: 'garden', width: 500, dark: true });
  assert.deepEqual(one.pictures.map(({ width, dark }) => [width, dark]), [[500, true]]);
  await assert.rejects(stat(told.pictures[0].file), 'the last look is cleared');

  // ---- without the internet right a dashboard gets nowhere by leaving either
  await plugin('leaving', LEAVING(api));
  await rpc.call('plugins.look', { id: 'leaving', width: 360, dark: false }).catch(() => undefined);
  assert.deepEqual(asked, [], 'neither its form nor the page itself went out');

  // ---- wider than its window is said; a page that never lets go ends with an error, and the next look works
  await plugin('wide', '<title>Wide</title><div style="width: 900px">Too wide</div>');
  const wide = await rpc.call('plugins.look', { id: 'wide', width: 360, dark: false });
  assert.ok(wide.problems.some((line) => /wide/i.test(line)), JSON.stringify(wide.problems));
  await plugin('stuck', '<title>Stuck</title><h1>Stuck</h1><script>setTimeout(() => { for (;;); }, 50);</script>');
  await rpc.call('plugins.look', { id: 'stuck', width: 360, dark: false }).catch(() => undefined);
  assert.equal(await windows(), before, 'gone after a stuck page too');
  assert.equal((await rpc.call('plugins.look', { id: 'garden', width: 360, dark: false })).pictures.length, 1);
});
