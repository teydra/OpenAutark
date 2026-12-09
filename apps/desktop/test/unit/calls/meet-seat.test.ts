// F4 (meetings, PR 1): the seat's browser, its CDP allow-list, the page's sample helpers and the pump – everything that needs no browser.
// Fails before: the modules in runtime/calls/meet/ do not exist.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import vm from 'node:vm';
import { AUDIO_PORT_FRAME_BYTES } from '../../../src/shared/model/call-live.ts';
import { clearStaleSeats, openSeatBrowser, seatArgs, seatProfileDir, type SeatChild } from '../../../src/runtime/calls/meet/seat-browser.ts';
import { pageEval, PUSH_BATCH_BYTES, SeatPump } from '../../../src/runtime/calls/meet/seat-audio.ts';
import { pipeTransport, SeatCdp, seatMethodAllowed, type CdpTransport } from '../../../src/runtime/calls/meet/seat-cdp.ts';
import { downsample2, floatToPcm16, pcm16ToFloat, seatPageScript } from '../../../src/runtime/calls/meet/seat-page.ts';

const tmp = () => mkdtempSync(path.join(os.tmpdir(), 'seat-test-'));
const channelEnv = { platform: 'linux' as const, env: {}, exists: (file: string) => file === '/usr/bin/google-chrome' };

/** A Chrome that answers over its pipe: records every command, answers the target calls, exits on Browser.close. */
function fakeChrome() {
  const sent: Array<{ method: string; params?: Record<string, unknown>; sessionId?: string }> = [];
  const toChrome = new PassThrough();
  const fromChrome = new PassThrough();
  const events = new EventEmitter();
  let args: string[] = [];
  let rest = '';
  toChrome.on('data', (chunk: Buffer) => {
    rest += chunk.toString('utf8');
    for (let at = rest.indexOf('\0'); at >= 0; at = rest.indexOf('\0')) {
      const message = JSON.parse(rest.slice(0, at)) as { id: number; method: string; params?: Record<string, unknown>; sessionId?: string };
      rest = rest.slice(at + 1);
      sent.push({ method: message.method, params: message.params, sessionId: message.sessionId });
      const result = message.method === 'Target.getTargets' ? { targetInfos: [{ targetId: 'T1', type: 'page' }] }
        : message.method === 'Target.attachToTarget' ? { sessionId: 'S1' } : {};
      fromChrome.write(`${JSON.stringify({ id: message.id, result })}\0`);
      if (message.method === 'Browser.close') setTimeout(() => events.emit('exit', 0), 5);
    }
  });
  const child = Object.assign(events, { pid: 4242, kill: () => true, stdio: [null, null, null, toChrome, fromChrome] }) as unknown as SeatChild;
  return { sent, child, args: () => args, spawn: (_exe: string, a: string[]) => { args = a; return child; } };
}

test('the seat starts a normal off-screen Chrome with a pipe: no automation flag, not headless, own profile', async () => {
  const dataDir = tmp();
  const chrome = fakeChrome();
  const seat = await openSeatBrowser({ dataDir, callId: 'call_1', lang: 'de', channelEnv, spawnBrowser: chrome.spawn });
  const args = chrome.args();
  assert.ok(args.includes('--window-position=-32000,-32000'));
  assert.ok(args.includes('--remote-debugging-pipe'));
  assert.ok(args.includes('--disable-renderer-backgrounding') && args.includes('--disable-background-timer-throttling') && args.includes('--disable-backgrounding-occluded-windows'));
  assert.ok(args.includes('--lang=de'));
  assert.ok(!args.some((arg) => /automation|headless|remote-debugging-port|use-fake-ui/.test(arg)), 'nothing that marks the browser as a robot, and no open port');
  assert.equal(seat.profile, path.join(dataDir, 'browser-profiles', 'seat-call_1'));
  assert.ok(args.includes(`--user-data-dir=${seat.profile}`));
  assert.equal(seat.sessionId, 'S1');
  mkdirSync(seat.profile, { recursive: true });
  await seat.close();
  assert.ok(!existsSync(seat.profile), 'the profile folder goes with the seat');
  assert.deepEqual(chrome.sent.map((m) => m.method), ['Target.getTargets', 'Target.attachToTarget', 'Browser.close']);
});

test('a full join script reaches Chrome only through allow-listed methods; Runtime.enable and bindings are refused', async () => {
  const chrome = fakeChrome();
  const seat = await openSeatBrowser({ dataDir: tmp(), callId: 'call_2', channelEnv, spawnBrowser: chrome.spawn });
  const page = (method: string, params: Record<string, unknown> = {}) => seat.cdp.send(method, params, seat.sessionId);
  await page('Browser.grantPermissions', { permissions: ['audioCapture'], origin: 'https://meet.google.com' });
  await page('Page.enable');
  await page('Page.addScriptToEvaluateOnNewDocument', { source: seatPageScript() });
  await page('Page.navigate', { url: 'https://meet.google.com/aaa-bbbb-ccc' });
  await pageEval(seat.cdp, seat.sessionId)('1 + 1');
  await page('Input.dispatchMouseEvent', { type: 'mousePressed', x: 1, y: 1, button: 'left', clickCount: 1 });
  await page('Input.insertText', { text: 'x' });
  await page('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter' });
  for (const method of ['Runtime.enable', 'Runtime.addBinding', 'Network.enable', 'Emulation.setAutomationOverride', 'DOM.getDocument']) {
    assert.throws(() => seat.cdp.send(method, {}, seat.sessionId), /does not send/, method);
    assert.equal(seatMethodAllowed(method), false);
  }
  const allowed = new Set(['Target.getTargets', 'Target.attachToTarget', 'Browser.grantPermissions', 'Page.enable', 'Page.addScriptToEvaluateOnNewDocument', 'Page.navigate', 'Runtime.evaluate', 'Input.dispatchMouseEvent', 'Input.insertText', 'Input.dispatchKeyEvent']);
  assert.ok(chrome.sent.every((m) => allowed.has(m.method)), `Chrome saw only ${[...new Set(chrome.sent.map((m) => m.method))].join(', ')}`);
  assert.ok(chrome.sent.slice(2).every((m) => m.sessionId === 'S1'), 'commands go to the attached page');
  await seat.close();
});

test('the CDP client times out, fails what waits when the browser closes, and reads NUL-framed pipe messages in pieces', async () => {
  const messages: string[] = [];
  const listeners: Array<(text: string) => void> = [];
  let closed: () => void = () => undefined;
  const transport: CdpTransport = { send: (text) => messages.push(text), onMessage: (l) => { listeners.push(l); }, onClose: (l) => { closed = l; }, close: () => undefined };
  const cdp = new SeatCdp(transport, { timeoutMs: 30 });
  await assert.rejects(cdp.send('Runtime.evaluate', { expression: '1' }), /did not answer/);
  const pending = cdp.send('Runtime.evaluate', { expression: '2' });
  listeners[0]!(JSON.stringify({ id: 2, result: { result: { value: 2 } } }));
  assert.deepEqual(await pending, { result: { value: 2 } });
  const failing = cdp.send('Page.navigate', { url: 'x' });
  closed();
  await assert.rejects(failing, /closed/);
  await assert.rejects(cdp.send('Page.navigate', {}), /closed/);

  const from = new PassThrough();
  const got: string[] = [];
  pipeTransport(new PassThrough(), from).onMessage((text) => got.push(text));
  from.write('{"id":1,"res'); from.write('ult":{}}\0{"id":2}\0{"id"'); from.write(':3}\0');
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(got, ['{"id":1,"result":{}}', '{"id":2}', '{"id":3}']);
});

test('leftover seat profiles are cleared at start, other profiles stay', () => {
  const dataDir = tmp();
  for (const name of ['seat-call_old', 'seat-call_old2', '1.1.5']) { mkdirSync(path.join(dataDir, 'browser-profiles', name), { recursive: true }); writeFileSync(path.join(dataDir, 'browser-profiles', name, 'Cookies'), 'x'); }
  clearStaleSeats(dataDir);
  assert.ok(!existsSync(path.join(dataDir, 'browser-profiles', 'seat-call_old')) && !existsSync(path.join(dataDir, 'browser-profiles', 'seat-call_old2')));
  assert.ok(existsSync(path.join(dataDir, 'browser-profiles', '1.1.5', 'Cookies')), 'an agent profile is not a seat');
  clearStaleSeats(path.join(dataDir, 'nothing')); // no folder: no error
  assert.throws(() => seatProfileDir(dataDir, '../x'), /Invalid call id/);
  assert.ok(seatArgs('/p').every((arg) => typeof arg === 'string'));
  assert.ok(seatArgs('/p').includes('--remote-debugging-pipe') && seatArgs('/p').includes('--disable-blink-features=AutomationControlled'), 'a pipe browser reports webdriver=true and Meet refuses it: the flag stays with the pipe');
});

test('PCM helpers: 24 kHz → float → 24 kHz is the same; a 1 kHz tone at 48 kHz → 24 kHz keeps its frequency and level (±1 dB)', () => {
  const pcm = Int16Array.from([0, 1, -1, 32767, -32768, 12345, -12345, 777]);
  assert.deepEqual([...floatToPcm16(pcm16ToFloat(pcm))], [...pcm]);
  assert.deepEqual([...floatToPcm16(Float32Array.from([2, -2]))], [32767, -32768], 'clipped, not wrapped');

  const tone48 = Float32Array.from({ length: 48_000 }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 1000 * i) / 48_000));
  const tone24 = downsample2(tone48);
  assert.equal(tone24.length, 24_000);
  const rms = (samples: Float32Array) => Math.sqrt(samples.reduce((sum, v) => sum + v * v, 0) / samples.length);
  const db = 20 * Math.log10(rms(tone24) / rms(tone48));
  assert.ok(Math.abs(db) <= 1, `level changed by ${db.toFixed(2)} dB`);
  let crossings = 0;
  for (let i = 1; i < tone24.length; i += 1) if (tone24[i - 1]! < 0 && tone24[i]! >= 0) crossings += 1;
  assert.ok(Math.abs(crossings - 1000) <= 2, `${crossings} rising zero crossings in one second`);
});

test('the page script is valid JavaScript and carries the helpers as text', () => {
  const script = seatPageScript();
  new vm.Script(script); // throws on a syntax error
  assert.match(script, /Autark seat microphone/);
  assert.match(script, /new Proxy\(Native/);
  assert.ok(!/\bRuntime\.|addBinding|exposeBinding/.test(script));
});

test('the pump makes 960-byte frames from odd chunk sizes, loses no sample and times each frame', async () => {
  const total = 24_000 * 2 * 1; // 1 s
  const source = Uint8Array.from({ length: total }, (_, i) => i % 251);
  const sizes = [700, 1900, 33, 4000, 5000, 1201];
  const pulls: Uint8Array[] = [];
  for (let at = 0, k = 0; at < total; k += 1) { const n = Math.min(sizes[k % sizes.length]!, total - at); pulls.push(source.slice(at, at + n)); at += n; }
  let call = 0;
  const page = async (expression: string) => {
    if (expression.startsWith('__autarkSeat.push')) return undefined;
    const part = pulls[call++];
    return { b64: Buffer.from(part ?? new Uint8Array(0)).toString('base64'), under: 0, maxGap: 0, stalls: 0, maxStall: 0, dropped: 0, tracks: 1 };
  };
  const pump = new SeatPump(page);
  const frames: Uint8Array[] = [];
  const times: number[] = [];
  pump.start((frame, at) => { frames.push(frame); times.push(at); });
  await new Promise((resolve) => setTimeout(resolve, 100 * (pulls.length + 2) + 200));
  pump.stop();
  assert.ok(frames.every((frame) => frame.byteLength === AUDIO_PORT_FRAME_BYTES));
  assert.equal(frames.length, Math.floor(total / AUDIO_PORT_FRAME_BYTES));
  assert.deepEqual(Buffer.concat(frames), Buffer.from(source.slice(0, frames.length * AUDIO_PORT_FRAME_BYTES)));
  assert.equal(pump.stats.pulledBytes, total);
  assert.ok(times.every((t, i) => i === 0 || t >= times[i - 1]!), 'times never go back');
});

test('frame times are stamped where the pump pulls: one stamp per pull, the wall clock\'s, never counted from the frames', async () => {
  // a capture clock that runs slow or fast (Windows: 119.7 s of audio in 120 s) must not move a time: each pull brings 3 frames = 60 ms of audio, 100 ms apart
  let call = 0;
  const page = async (expression: string) => {
    if (expression.startsWith('__autarkSeat.push')) return undefined;
    call += 1;
    return { b64: Buffer.alloc(3 * AUDIO_PORT_FRAME_BYTES).toString('base64'), under: 0, maxGap: 0, stalls: 0, maxStall: 0, dropped: 0, tracks: 1 };
  };
  const pump = new SeatPump(page);
  const stamps: number[] = [];
  const before = Date.now();
  pump.start((_frame, at) => { stamps.push(at); });
  await new Promise((resolve) => setTimeout(resolve, 560));
  pump.stop();
  const after = Date.now();
  assert.ok(call >= 4 && stamps.length === 3 * pump.stats.pulls, 'three frames per pull');
  for (let pull = 0; pull < pump.stats.pulls; pull += 1) {
    const three = stamps.slice(3 * pull, 3 * pull + 3);
    assert.equal(new Set(three).size, 1, 'the frames of one pull share the pull\'s stamp');
    assert.ok(three[0]! >= before && three[0]! <= after, 'the stamp is a wall-clock time');
  }
  const gap = stamps[3 * (pump.stats.pulls - 1)]! - stamps[0]!;
  assert.ok(gap >= 80 * (pump.stats.pulls - 1), `stamps follow the pulls (${gap} ms over ${pump.stats.pulls - 1} pulls), not the 60 ms of audio each carried`);
});

test('the pump pushes the call\'s audio in batches of at most 100 ms and counts what it sent', async () => {
  const pushed: number[] = [];
  const page = async (expression: string) => {
    const match = /^__autarkSeat\.push\("([^"]*)"\)$/.exec(expression);
    if (match) pushed.push(Buffer.from(match[1]!, 'base64').byteLength);
    return undefined;
  };
  const pump = new SeatPump(page);
  for (let i = 0; i < 10; i += 1) pump.push(new Uint8Array(AUDIO_PORT_FRAME_BYTES)); // 10 × 20 ms
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.ok(pushed.length >= 1 && pushed.every((n) => n >= PUSH_BATCH_BYTES), 'a full 100 ms goes out at once');
  assert.ok(pushed.every((n) => n < 2 * PUSH_BATCH_BYTES), 'never a batch beyond 200 ms');
  assert.equal(pump.stats.pushedBytes, pushed.reduce((a, b) => a + b, 0));
});
