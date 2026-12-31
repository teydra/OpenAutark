// Electron window check of large pictures and recordings in a chat (the owner, 25.12.2026: no more "too large to show here"),
// in an isolated profile with the demo engine:
//   * a voice message of 22 MB stands there as its player, knows its length, plays, and a tap on its bars seeks (Range);
//   * another recording of 13 MB plays in the plain player, wide enough for its buttons, and seeks near its end;
//   * a picture of 9 MB shows in its message and, pasted or picked, in the composer;
//   * each comes from its own address, none is loaded whole into the page, no chip says "too large";
//   * a recording and a voice message without any sound in them, small ones, say on their chip that they cannot be played;
//   * light, dark and phone width, no horizontal page scroll, no renderer errors.
// Which size shows from where is test/unit/ui/shown-url.test.ts.
// Run: npm run test:ui (needs a fresh build). SCREENSHOTS=<dir> keeps the shots.

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');

const MB = 1024 * 1024;
const PREVIEW_MAX = 8 * MB; // src/ui/lib/files.ts: above it the page does not load a file itself
const VOICE_SECONDS = 700;
const SOUND_SECONDS = 400;
const WORDS = 'The whole walk through the new shop, room by room.';
/** A stored file's own address (src/ui/lib/media-stream.ts) as an element gives it back: the browser ends the host with a slash. */
const own = (fileId) => `wf-file://${fileId}/`;

/** 16 kHz mono 16-bit PCM, 32,000 bytes a second: a hum that rises and falls. */
function hum(seconds) {
  const data = Buffer.alloc(32_000 * seconds);
  for (let i = 0; i < data.length / 2; i += 1) data.writeInt16LE(Math.round(9000 * Math.sin(i / 18) * Math.sin(i / 9000)), i * 2);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii'); header.writeUInt32LE(36 + data.length, 4); header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii'); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(16_000, 24); header.writeUInt32LE(32_000, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii'); header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

const WIDE = 2000;
const HIGH = 1500;
/** An uncompressed picture of WIDE × HIGH, about 9 MB, with a slope of colour so that a shot shows it was drawn. */
function picture() {
  const bytes = Buffer.alloc(54 + WIDE * HIGH * 3);
  bytes.write('BM');
  for (const [at, value] of [[2, bytes.length], [10, 54], [14, 40], [18, WIDE], [22, HIGH], [26, 1 + (24 << 16)]]) bytes.writeUInt32LE(value, at);
  for (let y = 0; y < HIGH; y += 1) for (let x = 0; x < WIDE; x += 1) {
    const at = 54 + (y * WIDE + x) * 3;
    bytes[at] = 200; bytes[at + 1] = (x * 255 / WIDE) | 0; bytes[at + 2] = (y * 255 / HIGH) | 0;
  }
  return bytes;
}

test('a long voice message, a long recording and a large picture show in the chat itself', { timeout: 240_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'wf-large-media-window-'));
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
  page.on('console', (message) => { if (message.type() === 'error' && !/Autofill|DevTools|Electron Security Warning/i.test(message.text())) errors.push(message.text()); });
  await page.waitForSelector('.shell', { timeout: 60_000 });
  const size = async (width, height) => {
    await app.evaluate(({ BrowserWindow }, [w, h]) => { const [win] = BrowserWindow.getAllWindows(); win.setMinimumSize(320, 320); win.setContentSize(w, h); }, [width, height]);
    await page.waitForTimeout(400);
  };
  const shot = async (name) => { await page.waitForTimeout(400); await page.screenshot({ path: path.join(shots, `large-media-${name}.png`) }); };
  await size(1180, 860);

  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' } });
  const manager = (await rpc.call('agents.list')).find((agent) => agent.template === 'manager');
  const anna = await rpc.call('people.save', { name: 'Anna Berg', title: '', managerId: 'human' });
  const chat = await rpc.call('chats.create', { title: 'New shop', agentIds: [manager.id], people: [anna.id] });

  /** Stores a file in pieces, as the app does, and gives it as an attachment. */
  const store = async (uploadId, name, mime, bytes, large = true) => {
    let file;
    for (let index = 0; index * 2 * MB < bytes.length; index += 1) {
      ({ file } = await rpc.call('files.uploadChunk', { uploadId, index, dataBase64: bytes.subarray(index * 2 * MB, (index + 1) * 2 * MB).toString('base64'), final: (index + 1) * 2 * MB >= bytes.length, name, mime }));
    }
    assert.equal(file.size > PREVIEW_MAX, large, `over the limit or not, ${name}: ${file.size}`);
    return { fileId: file.id, name: file.name, mime: file.mime, size: file.size };
  };
  const voice = await store('up_largevoice001', 'voice.wav', 'audio/wav', hum(VOICE_SECONDS));
  const sound = await store('up_largesound001', 'interview.wav', 'audio/wav', hum(SOUND_SECONDS));
  const bmp = picture();
  const photo = await store('up_largephoto001', 'shop.bmp', 'image/bmp', bmp);
  assert.ok(voice.size > 20 * MB, 'more than a voice message could have before');

  await rpc.call('messages.send', { conversationId: chat.id, body: 'The front of the shop', attachments: [photo] });
  await rpc.call('messages.send', { conversationId: chat.id, body: 'The interview', attachments: [sound] });
  const sent = await rpc.call('messages.send', { conversationId: chat.id, body: WORDS, attachments: [voice], speech: { source: 'endpoint', recording: voice.fileId } });
  await page.evaluate((id) => { location.hash = `#/chat/${id}`; }, chat.id);
  const inChat = (selector) => page.locator(`.message-scroller .message ${selector}`);

  // The voice message: its player, its length from the header, 48 bars
  const player = inChat('.voice-player').first();
  await player.waitFor().catch((error) => { throw new Error(`no player for the voice message (${JSON.stringify(sent?.meta ?? sent)}): ${error.message}`); });
  const bars = player.locator('.voice-player-bars[role="slider"]');
  const now = () => player.locator('audio').evaluate((el) => ({ at: el.currentTime, length: el.duration, paused: el.paused, src: el.src, error: el.error?.message }));
  /** Reads the player again until `right` holds. */
  const until = async (right, what) => {
    let seen;
    for (let i = 0; i < 100; i += 1) { seen = await now(); if (right(seen)) return seen; await page.waitForTimeout(100); }
    throw new assert.AssertionError({ message: `${what}: ${JSON.stringify(seen)}` });
  };
  const ready = await until((seen) => Math.abs(seen.length - VOICE_SECONDS) < 1, 'the voice message knows its length');
  assert.equal(ready.src, own(voice.fileId), 'from its own address');
  assert.equal(await bars.getAttribute('aria-valuemax'), String(VOICE_SECONDS));
  assert.equal(await player.locator('rect').count(), 48);

  // It plays, and a tap on the middle of its bars goes on from there: bytes from the middle of the file came
  await player.locator('.voice-player-toggle').click();
  await until((seen) => !seen.paused && seen.at > 0.3, 'it plays');
  const box = await bars.boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  const middle = await until((seen) => !seen.paused && seen.at > VOICE_SECONDS / 2 + 0.3, 'it plays on from the middle');
  assert.ok(Math.abs(middle.at - VOICE_SECONDS / 2) < 30, `near the middle: ${middle.at}`);
  await shot('1-voice-light');
  await player.locator('.voice-player-toggle').click();
  await until((seen) => seen.paused, 'it stops');

  // The other recording: the plain player, near its end
  const plain = inChat('audio.attachment-audio').first();
  await plain.scrollIntoViewIfNeeded();
  // Under a short line it keeps its own width, so its play button and its time have room, and it stays inside its bubble
  const roomy = async (least) => {
    const [sound, bubble] = await plain.evaluate((el) => [el, el.closest('.message-content')].map((part) => { const { left, right, width } = part.getBoundingClientRect(); return { left, right, width }; }));
    assert.ok(sound.width >= least && sound.left >= bubble.left && sound.right <= bubble.right, `the plain player: ${JSON.stringify({ sound, bubble })}`);
  };
  await roomy(355);
  const far = await plain.evaluate(async (el, to) => {
    const once = (name) => new Promise((done, fail) => { el.addEventListener(name, done, { once: true }); setTimeout(() => fail(new Error(`no ${name}: ${el.error?.message ?? el.readyState}`)), 15_000); });
    if (el.readyState < 1) await once('loadedmetadata');
    const seeked = once('seeked');
    el.currentTime = to;
    await seeked;
    return { at: el.currentTime, length: el.duration, src: el.src, bytes: el.readyState };
  }, SOUND_SECONDS - 10);
  assert.equal(far.src, own(sound.fileId));
  assert.ok(Math.abs(far.length - SOUND_SECONDS) < 1 && Math.abs(far.at - (SOUND_SECONDS - 10)) < 1, JSON.stringify(far));
  assert.ok(far.bytes >= 2, `the sound there is loaded: ${far.bytes}`);

  // The picture, drawn from all of its bytes
  const drawn = async (img, what) => {
    await img.scrollIntoViewIfNeeded();
    let seen;
    for (let i = 0; i < 100; i += 1) {
      seen = await img.evaluate((el) => ({ width: el.naturalWidth, high: el.naturalHeight, done: el.complete, src: el.src }));
      if (seen.done && seen.width > 0) return seen;
      await page.waitForTimeout(100);
    }
    throw new assert.AssertionError({ message: `${what}: ${JSON.stringify(seen)}` });
  };
  const seenPicture = await drawn(inChat('.attachment-image img').first(), 'the picture in its message');
  assert.deepEqual([seenPicture.width, seenPicture.high, seenPicture.src], [WIDE, HIGH, own(photo.fileId)]);
  await shot('2-picture-light');

  // A click opens it large over the chat, with its actions there; Escape closes it and nothing else
  await inChat('.attachment-image').first().click();
  const large = page.locator('.viewer');
  assert.equal((await drawn(large.locator('.viewer-room > img'), 'the picture large')).width, WIDE);
  for (const name of ['Close', 'Copy picture', 'Save and show in folder', 'Open']) await large.getByRole('button', { name, exact: true }).waitFor();
  assert.equal(await page.locator('.chat-area').count(), 0, 'no tab opens beside the chat');
  await shot('2b-picture-large');
  await page.keyboard.press('Escape');
  await large.waitFor({ state: 'detached' });
  assert.ok(await page.locator('.composer').first().isVisible(), 'the chat is where it was');

  // A picture as large, pasted into the field: its small picture, not a chip. It is this window's own file until it is sent
  await page.locator('.composer textarea, .composer [contenteditable="true"]').first().evaluate(async (field, id) => {
    const bytes = new Uint8Array(54 + id.wide * id.high * 3).fill(120, 54);
    const view = new DataView(bytes.buffer);
    bytes.set([0x42, 0x4d]);
    for (const [at, value] of [[2, bytes.length], [10, 54], [14, 40], [18, id.wide], [22, id.high], [26, 1 + (24 << 16)]]) view.setUint32(at, value, true);
    const data = new DataTransfer();
    data.items.add(new File([bytes], 'door.bmp', { type: 'image/bmp' }));
    field.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, { wide: WIDE, high: HIGH });
  const thumbs = page.locator('.composer .composer-thumb img');
  await thumbs.first().waitFor();
  const pasted = await drawn(thumbs.first(), 'the pasted picture in the composer');
  assert.equal(pasted.width, WIDE);
  assert.match(pasted.src, /^blob:/, 'the window has it already');

  // Another one picked with "Photos & videos" is stored at once: it shows from its own address
  bmp.fill(60, 54);
  const picked = path.join(profile, 'yard.bmp');
  await writeFile(picked, bmp);
  await app.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, picked);
  await page.locator('.composer-plus[aria-label="Add"]').click();
  await page.getByRole('menuitem', { name: 'Photos & videos' }).click();
  await thumbs.nth(1).waitFor();
  const stored = await drawn(thumbs.nth(1), 'the picked picture in the composer');
  assert.equal(stored.width, WIDE);
  assert.match(stored.src, /^wf-file:\/\/[0-9a-f]{64}\/$/, 'stored, and shown from its address');
  assert.equal(await page.locator('.composer .file-chip').count(), 0, 'no chip in the composer');
  await shot('3-composer-light');

  // No chip stands in for any of them, and none says "too large"
  const noChips = async () => {
    assert.equal(await inChat('.file-chip').count(), 0, 'no chip in the messages');
    assert.equal(await page.getByText('Too large to show here').count(), 0);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 0, 'no horizontal page scroll');
  };
  await noChips();
  await page.emulateMedia({ colorScheme: 'dark' });
  const toEnd = () => page.locator('.message-scroller').evaluate((node) => { node.scrollTop = node.scrollHeight; });
  await toEnd();
  await shot('4-all-dark');
  await size(420, 820);
  await page.locator('.mobile-shell .composer').waitFor({ timeout: 10_000 });
  await inChat('.voice-player').first().waitFor();
  await toEnd();
  await roomy(250);
  await noChips();
  await shot('5-narrow-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await drawn(inChat('.attachment-image img').first(), 'the picture in a narrow window');
  await shot('6-narrow-light');

  // Two small recordings that are none: the start of a WAV file and nothing that can be played
  const junk = async (n) => store(`up_brokensound0${n}`, `broken${n}.wav`, 'audio/wav', Buffer.concat([hum(0).subarray(0, 12), Buffer.alloc(3000, 40 + n)]), false);
  const [dumb, mute] = [await junk(1), await junk(2)];
  assert.equal(dumb.mime, 'audio/wav');
  await rpc.call('messages.send', { conversationId: chat.id, body: 'This one arrived broken', attachments: [dumb] });
  await rpc.call('messages.send', { conversationId: chat.id, body: 'And this one too.', attachments: [mute], speech: { source: 'endpoint', recording: mute.fileId } });
  const said = inChat('.file-chip .file-chip-why').filter({ hasText: "This recording can't be played here" });
  for (let i = 0; i < 100 && await said.count() < 2; i += 1) await page.waitForTimeout(100);
  assert.equal(await said.count(), 2, 'both say so on their chip');
  assert.equal(await inChat('audio').count(), 2, 'the two that play keep their players');
  await toEnd();
  await shot('7-broken-narrow-light');
  await size(1180, 860);
  await said.first().waitFor();
  await toEnd();
  await shot('8-broken-light');
  assert.deepEqual(errors, []);
});
