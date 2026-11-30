// B-075 (live 04.11.2026): the addresses of this PC pointed at http://localhost:47811 – no phone can open that. Now the
// https address `tailscale serve` forwards to the app's port comes first (read from `tailscale serve status --json`,
// a fake here), and phone access turned on without a choice takes the same network while only this PC's loopback
// answers. (identity-sync P5: the PC serves no pairing link or 6-digit code any more – a phone comes in through the one
// pairing flow, tested in test/unit/company.)

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SettingsService } from '../../../src/runtime/contracts.ts';
import { PushService } from '../../../src/runtime/pwa/push.ts';
import { PwaService, SERVE_CACHE_MS } from '../../../src/runtime/pwa/service.ts';
import { reachableUrls, serveUrls } from '../../../src/runtime/pwa/urls.ts';
import { ManualClock, memoryDb, recordingBus, silentLog } from '../devices/fakes.ts';

type Bind = 'localhost' | 'lan' | 'tailscale';

/** The JSON of `tailscale serve status --json` (shape read on the owner's PC, tailscale 1.104). */
function status(web: Record<string, string>, https: number[] = [443, 8443]): string {
  return JSON.stringify({
    TCP: Object.fromEntries(https.map((port) => [String(port), { HTTPS: true }])),
    Web: Object.fromEntries(Object.entries(web).map(([hostPort, proxy]) => [hostPort, { Handlers: { '/': { Proxy: proxy } } }])),
  });
}
const OWN = status({ 'pc.tail1.ts.net:443': 'http://127.0.0.1:5173', 'pc.tail1.ts.net:8443': 'http://127.0.0.1:47811' });
const LAN = () => ({ eth0: [{ address: '192.168.1.20', family: 'IPv4', internal: false } as never] });

function setup(options: { bind?: Bind; serve?: string; interfaces?: () => Record<string, never[]> } = {}) {
  const settings = { pwa: { enabled: true, bind: options.bind ?? 'localhost' as Bind } };
  const clock = new ManualClock();
  let reads = 0;
  const push = new PushService({ db: memoryDb(), clock, log: silentLog, vapid: async () => { throw new Error('not in these tests'); } });
  const pwa = new PwaService({
    db: memoryDb(), clock, bus: recordingBus().bus, log: silentLog, push, port: () => 47811, qr: async (text) => `qr:${text}`,
    settings: {
      get: () => settings,
      update: (patch: { pwa?: Partial<typeof settings.pwa> }) => { Object.assign(settings.pwa, patch.pwa ?? {}); return settings; },
    } as unknown as SettingsService,
    interfaces: options.interfaces ?? (() => ({})),
    serveStatus: async () => { reads++; return options.serve; },
  });
  return { pwa, settings, clock, reads: () => reads };
}

const rejectsWith = (promise: Promise<unknown> | (() => unknown), code: string, pattern?: RegExp) =>
  assert.rejects(async () => (typeof promise === 'function' ? promise() : promise), (error: { code?: string; message?: string }) => error.code === code && (!pattern || pattern.test(error.message ?? '')));

test('serveUrls: only https handlers of "/" that forward to our port on this PC, 443 without a port', () => {
  assert.deepEqual(serveUrls(OWN, 47811), ['https://pc.tail1.ts.net:8443']);
  assert.deepEqual(serveUrls(status({ 'PC.tail1.ts.net:443': '47811' }), 47811), ['https://pc.tail1.ts.net']);
  assert.deepEqual(serveUrls(status({ 'pc.tail1.ts.net:443': 'localhost:47811' }), 47811), ['https://pc.tail1.ts.net']);
  assert.deepEqual(serveUrls(status({ 'pc.tail1.ts.net:80': 'http://127.0.0.1:47811' }, [443]), 47811), [], 'a plain-http serve port is no https address');
  assert.deepEqual(serveUrls(status({ 'pc.tail1.ts.net:443': 'http://192.168.1.5:47811' }), 47811), [], 'another machine');
  assert.deepEqual(serveUrls(status({ 'pc.tail1.ts.net:443': 'http://127.0.0.1:5173' }), 47811), [], 'the owner\'s own / mapping to another port');
  for (const bad of [undefined, '', 'not json', '[]', '{"Web":3}', '{"Web":{"x:443":{"Handlers":{"/":{}}}}}']) assert.deepEqual(serveUrls(bad, 47811), [], String(bad));
});

test('urls(): the tailscale https address first, then localhost, then the LAN; read once per SERVE_CACHE_MS', async () => {
  const h = setup({ bind: 'lan', serve: OWN, interfaces: LAN as never });
  assert.deepEqual(await h.pwa.freshUrls(), ['https://pc.tail1.ts.net:8443', 'http://localhost:47811', 'http://192.168.1.20:47811']);
  const state = await h.pwa.state();
  assert.equal(state.secure, true, 'https is the first address');
  assert.equal(h.reads(), 1, 'cached');
  h.clock.advance(SERVE_CACHE_MS);
  await h.pwa.state();
  assert.equal(h.reads(), 2, 'read again after the cache time');
  assert.deepEqual(reachableUrls({ port: 47811, bind: 'localhost' }), ['http://localhost:47811'], 'unchanged without tailscale');
});

test('urls() without waiting (people\'s addresses): an old read starts a new one, so the next call has the https address', async () => {
  const h = setup({ serve: OWN });
  assert.deepEqual(h.pwa.urls(), ['http://localhost:47811'], 'nothing read yet');
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(h.pwa.urls(), ['https://pc.tail1.ts.net:8443', 'http://localhost:47811']);
  assert.equal(h.reads(), 1, 'one read, then cached');
  h.clock.advance(SERVE_CACHE_MS);
  h.pwa.urls();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(h.reads(), 2, 'read again once the cache time passed');
});

test('phone access turned on without a choice: the same network while only the loopback answers, otherwise the bind stays', async () => {
  const alone = setup();
  alone.settings.pwa.enabled = false;
  await alone.pwa.enable({ enabled: true });
  assert.deepEqual(alone.settings.pwa, { enabled: true, bind: 'lan' });

  const served = setup({ serve: OWN });
  served.settings.pwa.enabled = false;
  await served.pwa.enable({ enabled: true });
  assert.deepEqual(served.settings.pwa, { enabled: true, bind: 'localhost' }, 'tailscale serve forwards to the loopback');

  const chosen = setup();
  await chosen.pwa.enable({ enabled: true, bind: 'localhost' });
  assert.equal(chosen.settings.pwa.bind, 'localhost', 'an explicit choice wins');
  await chosen.pwa.enable({ enabled: false });
  assert.deepEqual(chosen.settings.pwa, { enabled: true, bind: 'localhost' }, 'D5: no switch – false turns nothing off and keeps the bind');
  const tailnet = setup({ bind: 'tailscale' });
  await tailnet.pwa.enable({ enabled: true });
  assert.equal(tailnet.settings.pwa.bind, 'tailscale', 'only "This PC only" moves');
});

