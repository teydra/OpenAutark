// Owns: the real-window check of R41 – the Media list shows real thumbnails: stored images (a large JPEG photo, a portrait
// PNG, a wide banner, a small icon) and a video (its first frame, with a play mark) show a picture in the row's start cell;
// a text file keeps its icon; the pictures are small (≤ 160 px, made by the hidden media analyzer window) and kept in
// <profile>/media-thumbs, so opening the list again makes none; rows keep their height. Light and dark.
// Shots: 1-list (light), 2-dark. MEDIA_THUMBS_BEFORE=1 only seeds the files and takes 1-list (the build without
// thumbnails, for the before shot).
// Never: touches the person's profile or the network (isolated demo profile, the demo engine).
import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readdir, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
const before = process.env.MEDIA_THUMBS_BEFORE === '1';

/** Pictures drawn in the page (a canvas), as base64: something a thumbnail visibly shows. */
function drawPictures() {
  const draw = (width, height, type, paint) => {
    const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
    paint(canvas.getContext('2d'), width, height);
    return canvas.toDataURL(type, 0.9).split(',')[1];
  };
  return {
    photo: draw(2400, 1600, 'image/jpeg', (ctx, w, h) => { // a sunset over the sea
      const sky = ctx.createLinearGradient(0, 0, 0, h * 0.62); sky.addColorStop(0, '#1d3b8a'); sky.addColorStop(1, '#f59e42');
      ctx.fillStyle = sky; ctx.fillRect(0, 0, w, h * 0.62);
      ctx.fillStyle = '#ffd36b'; ctx.beginPath(); ctx.arc(w * 0.62, h * 0.6, h * 0.16, 0, Math.PI * 2); ctx.fill();
      const sea = ctx.createLinearGradient(0, h * 0.62, 0, h); sea.addColorStop(0, '#0f5a7a'); sea.addColorStop(1, '#06283d');
      ctx.fillStyle = sea; ctx.fillRect(0, h * 0.62, w, h);
    }),
    portrait: draw(600, 900, 'image/png', (ctx, w, h) => { // a tree on a hill
      ctx.fillStyle = '#cfe8ff'; ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#3f9b4f'; ctx.beginPath(); ctx.ellipse(w / 2, h, w * 0.8, h * 0.3, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#6b4226'; ctx.fillRect(w * 0.46, h * 0.38, w * 0.08, h * 0.36);
      ctx.fillStyle = '#2f7d32'; ctx.beginPath(); ctx.arc(w / 2, h * 0.34, w * 0.26, 0, Math.PI * 2); ctx.fill();
    }),
    banner: draw(1600, 400, 'image/png', (ctx, w, h) => { // stripes
      ['#e63946', '#f1a208', '#2a9d8f', '#264653'].forEach((color, i) => { ctx.fillStyle = color; ctx.fillRect((i * w) / 4, 0, w / 4, h); });
    }),
    icon: draw(96, 96, 'image/png', (ctx, w) => { // a purple dot
      ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, w);
      ctx.fillStyle = '#7c3aed'; ctx.beginPath(); ctx.arc(w / 2, w / 2, w * 0.38, 0, Math.PI * 2); ctx.fill();
    }),
  };
}

test('the Media list shows real thumbnails for images and a poster frame for videos', { timeout: 240_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'wf-media-thumbs-window-'));
  const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : path.join(profile, 'shots');
  await mkdir(shots, { recursive: true });
  let app;
  let rpc;
  t.after(async () => {
    rpc?.close?.();
    await app?.close().catch(() => undefined);
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
  }, { timeout: 30_000 });
  app = await electron.launch({ executablePath: electronPath, args: [root], cwd: root, timeout: 60_000,
    env: testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0' }) });
  const page = await app.firstWindow();
  page.setDefaultTimeout(20_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.waitForSelector('.shell', { timeout: 60_000 });
  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' } });
  const size = async (width, height) => {
    await app.evaluate(({ BrowserWindow }, [w, h]) => { const win = BrowserWindow.getAllWindows()[0]; win.setMinimumSize(320, 320); win.setContentSize(w, h); }, [width, height]);
    // the window can stop above the width asked (the open pane's minimum); the list is checked at whatever it got
    await page.waitForFunction(([w]) => Math.abs(innerWidth - w) <= 40, [width, height], { timeout: 3000 }).catch(() => undefined);
    await page.waitForTimeout(400);
  };
  await size(1180, 760);
  const shot = async (name) => { await page.waitForTimeout(300); await page.screenshot({ path: path.join(shots, `${name}.png`) }); };

  // ---- the files: four pictures, a video and a text file, stored as an upload stores them
  const pictures = await page.evaluate(drawPictures);
  const upload = (name, mime, dataBase64) => rpc.call('files.upload', { name, mime, dataBase64 });
  const stored = [
    await upload('notes.txt', 'text/plain', Buffer.from('Shopping list: bread, milk, apples.').toString('base64')),
    await upload('team-logo.png', 'image/png', pictures.icon),
    await upload('banner.png', 'image/png', pictures.banner),
    await upload('clip.webm', 'video/webm', (await readFile(path.join(root, 'test/ui/fixtures/clip.webm'))).toString('base64')),
    await upload('tree.png', 'image/png', pictures.portrait),
    await upload('sunset.jpg', 'image/jpeg', pictures.photo),
  ];
  const visual = stored.filter((file) => file.name !== 'notes.txt');

  // ---- the Media list (New tab › Media)
  const strip = page.locator('.browser-strip');
  const cell = page.locator('.frame-workspace-cell button');
  if ((await cell.getAttribute('aria-expanded')) !== 'true') await cell.click();
  await strip.waitFor();
  await strip.getByRole('button', { name: 'New tab', exact: true }).click();
  await page.locator('.new-tab .new-tab-row', { has: page.locator('.new-tab-label', { hasText: /^Media$/ }) }).click();
  await page.locator('.pane-search-field').waitFor();
  await page.waitForFunction((names) => names.every((name) => [...document.querySelectorAll('.new-tab-row')].some((row) => row.textContent.includes(name))),
    stored.map((file) => file.name), { timeout: 30_000 });
  if (before) { await page.waitForTimeout(3000); await shot('1-list'); return; }

  const pictured = () => page.evaluate(() => [...document.querySelectorAll('.media-list .new-tab-row')].map((row) => ({
    name: row.querySelector('.new-tab-label')?.textContent,
    loaded: (() => { const img = row.querySelector('.media-thumb img'); return img && img.complete && img.naturalWidth > 0 ? [img.naturalWidth, img.naturalHeight] : null; })(),
    play: Boolean(row.querySelector('.media-thumb-play')),
    thumbCell: Boolean(row.querySelector('.media-thumb')),
    height: row.getBoundingClientRect().height,
    cell: (() => { const box = row.querySelector('.new-tab-icon').getBoundingClientRect(); return [box.width, box.height]; })(),
  })));
  const heights = (await pictured()).map((row) => row.height);
  await page.waitForFunction((count) => [...document.querySelectorAll('.media-list .media-thumb img')].filter((img) => img.complete && img.naturalWidth > 0).length === count,
    visual.length, { timeout: 90_000 });
  const shown = await pictured();
  for (const row of shown) {
    if (row.name === 'notes.txt') {
      assert.equal(row.thumbCell, false, 'a text file keeps its icon');
    } else {
      assert.ok(row.loaded, `${row.name}: a picture`);
      assert.ok(Math.max(...row.loaded) <= 160, `${row.name}: small (${row.loaded})`);
      assert.equal(row.play, row.name === 'clip.webm', `${row.name}: the play mark only on the video`);
    }
    assert.deepEqual(row.cell, [28, 28], `${row.name}: one square cell`);
  }
  assert.deepEqual(shown.map((row) => row.height), heights, 'no row moved when its picture came');
  const sunset = shown.find((row) => row.name === 'sunset.jpg');
  assert.deepEqual(sunset.loaded, [160, 107], 'the 2400×1600 photo at 160 px, its shape kept');

  // ---- kept on disk: one per picture; the RPC answers from there
  const kept = async () => (await readdir(path.join(profile, 'media-thumbs'))).filter((name) => !name.startsWith('.')).sort();
  const files = await kept();
  assert.deepEqual(files.map((name) => name.slice(0, 64)).sort(), visual.map((file) => file.id).sort());
  assert.ok(files.every((name) => /\.(jpg|png)$/.test(name)), files.join(', '));
  const thumb = await rpc.call('media.thumb', { fileId: visual.find((file) => file.name === 'clip.webm').id });
  assert.equal(thumb.mime, 'image/jpeg');
  assert.equal(await rpc.call('media.thumb', { fileId: stored[0].id }), null, 'a text file has none');
  await shot('1-list');

  // ---- dark; then the list closed and opened again: the pictures at once (the page's cache), nothing made again
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot('2-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await strip.locator('.browser-strip-tab', { hasText: /^Media$/ }).getByRole('button', { name: /Close/ }).click();
  await page.locator('.media-list').waitFor({ state: 'detached' });
  await strip.getByRole('button', { name: 'New tab', exact: true }).click();
  await page.locator('.new-tab .new-tab-row', { has: page.locator('.new-tab-label', { hasText: /^Media$/ }) }).click();
  await page.waitForFunction((count) => [...document.querySelectorAll('.media-list .media-thumb img')].filter((img) => img.complete && img.naturalWidth > 0).length === count,
    visual.length, { timeout: 5_000 });
  assert.deepEqual(await kept(), files, 'nothing was made twice');
  assert.deepEqual(errors, []);
});
