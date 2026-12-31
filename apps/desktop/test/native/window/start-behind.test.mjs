// The app window starts maximized behind another program's maximized window (an update restarts Autark while a browser is
// in front) and then comes to the front: its page must be painted. Seen white on 30.12.2026 (0.3.77-beta.10): maximize()
// showed the window before its page loaded, Windows' occlusion made the page hidden from the start, and coming to the
// front did not wake it (src/main/window.ts). A second show() before the page has painted (index.ts, the tray, a notice) and a
// window loaded in the background and shown right after must not bring
// that back. The real MainWindow in the real Electron, with a page and a cover of its own.
// Runs in build.yml's Windows job: node --test test/native/window/start-behind.test.mjs
// Owns: these assertions only. Never: the runtime or the app's own page.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const electron = path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe');

const COVER = `
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const order = process.env.COVER_ORDER;
app.whenReady().then(() => {
  const window = new BrowserWindow({ show: false, backgroundColor: '#0000ff' });
  window.once('ready-to-show', () => {
    window.maximize(); window.setAlwaysOnTop(true); window.show(); window.focus();
    setTimeout(() => fs.writeFileSync(order, 'ready'), 1000);
  });
  window.loadURL('data:text/html,<body style="background:blue">');
  setInterval(() => {
    if (fs.readFileSync(order, 'utf8') !== 'behind') return;
    window.setAlwaysOnTop(false);
    fs.writeFileSync(order, 'done');
  }, 100);
});
`;

const APP = `
import { app, protocol } from 'electron';
import fs from 'node:fs';
import { APP_URL, MainWindow } from ${JSON.stringify(path.join(root, 'src', 'main', 'window.ts'))};
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true } }]);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const order = process.env.COVER_ORDER;
const none = () => {};
app.whenReady().then(async () => {
  protocol.handle('app', async () => { await wait(3000); return new Response('<!doctype html><body style="background:#00c000">page', { headers: { 'content-type': 'text/html' } }); });
  const saved = [];
  const main = new MainWindow({
    paths: { preload: process.env.EMPTY_PRELOAD, icon: '' }, title: 'start behind', platform: process.platform, devTools: false,
    renderer: { attach: none, detach: none, loading: none, finishedLoading: none, setVoiceLive: none },
    state: { bounds: { x: 40, y: 40, width: 900, height: 650 }, maximized: true, theme: 'light' }, saveState: state => saved.push(state),
    closing: () => false, ending: () => false, onClosed: none, onFocus: none, log: line => console.error(line),
  });
  if (process.env.START === 'background') main.load(); else main.show();
  const window = main.browserWindow;
  await wait(100);
  if (!window.isVisible()) window.setPosition(60, 60); // moved meanwhile: saved, and still as maximized
  main.show(); // asked for once more before its page has painted
  await wait(1600); // the move is saved after a second, the page answers after three
  const early = window.isVisible();
  const savedEarly = saved.length;
  const look = () => window.webContents.executeJavaScript(\`new Promise(resolve => {
    let frames = 0; const count = () => { frames++; requestAnimationFrame(count); }; requestAnimationFrame(count);
    setTimeout(() => resolve({ url: location.href, page: document.visibilityState, frames, painted: performance.getEntriesByType('paint').length > 0 }), 1000);
  })\`);
  const state = async () => ({ ...await look(), shown: window.isVisible(), maximized: window.isMaximized() });
  await wait(4000);
  const behind = await state();
  fs.writeFileSync(order, 'behind');
  while (fs.readFileSync(order, 'utf8') !== 'done') await wait(100);
  // The person comes to it from the other window. Started under the always-on-top cover, the app is still Windows' active window; raised
  // like that, a page that Windows counted as covered is not told that it is seen (once in 38 runs, 31.12.2026).
  window.blur();
  main.show(); // tray, taskbar, a second start
  await wait(2000);
  const front = await state();
  fs.writeFileSync(process.env.RESULT, JSON.stringify({ url: APP_URL, early, savedEarly, behind, front, saved }));
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
`;

for (const kind of ['shown', 'background']) test(`a window that starts maximized behind another one is painted when it comes to the front (${kind}, and asked for again before it painted)`, { skip: process.platform !== 'win32', timeout: 120_000 }, async t => {
  assert.ok(existsSync(electron), 'the Electron binary is installed (node node_modules/electron/install.js)');
  const { build } = await import('esbuild');
  const base = mkdtempSync(path.join(os.tmpdir(), 'autark-behind-'));
  const running = [];
  t.after(async () => {
    for (const child of running) if (child.exitCode === null) { const gone = new Promise(resolve => child.once('exit', resolve)); child.kill(); await gone; }
    rmSync(base, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  });
  const at = name => path.join(base, name);
  const { ELECTRON_RUN_AS_NODE: _node, ...rest } = process.env;
  const env = { ...rest, COVER_ORDER: at('order.txt'), RESULT: at('result.json'), EMPTY_PRELOAD: at('preload.cjs'), START: kind };
  const start = (script, profile) => {
    const child = spawn(electron, [`--user-data-dir=${at(profile)}`, script], { env, stdio: ['ignore', 'inherit', 'inherit'] });
    running.push(child);
    return child;
  };
  writeFileSync(at('order.txt'), '');
  writeFileSync(at('preload.cjs'), '');
  writeFileSync(at('cover.cjs'), COVER);
  await build({ stdin: { contents: APP, resolveDir: root, loader: 'ts' }, outfile: at('app.cjs'), bundle: true, platform: 'node', format: 'cjs', target: 'node24', external: ['electron'], logLevel: 'warning' });

  start(at('cover.cjs'), 'cover');
  for (let i = 0; i < 300 && readFileSync(at('order.txt'), 'utf8') !== 'ready'; i++) await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(readFileSync(at('order.txt'), 'utf8'), 'ready', 'the other window is in front');

  const app = start(at('app.cjs'), 'app');
  const code = await new Promise(resolve => app.once('exit', resolve));
  assert.equal(code, 0, 'the app under test ended by itself');
  const { url, early, savedEarly, behind, front, saved } = JSON.parse(readFileSync(at('result.json'), 'utf8'));
  t.diagnostic(JSON.stringify({ early, savedEarly, behind, front, saved }));
  assert.equal(front.url, url);
  assert.ok(behind.painted, 'it has painted while the other window covered it');
  assert.equal(front.page, 'visible', 'the page knows that it is seen');
  assert.ok(front.painted, 'it has painted');
  assert.ok(front.frames > 5, `it paints on (${front.frames} frames in a second)`);
  assert.ok(front.shown && front.maximized, 'shown, and maximized as it was left');
  assert.equal(early, false, 'not shown before its page has painted');
  assert.ok(savedEarly > 0 && saved.every(state => state.maximized), 'saved as maximized all along, also before the first show');
});
