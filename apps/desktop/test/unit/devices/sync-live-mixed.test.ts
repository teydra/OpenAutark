// Robustness of the catch-up cursor and the link's round trip against odd answers (stamps.ts, link-quality.ts): a PC whose
// caps carry no version keeps a stable version pair; a ping without `at` gives a round trip and no offset (no NaN).
// identity-sync P2 (30.11.2026): the live exchange with a PC on 0.3.16/0.3.17 went with the version floor – such a PC
// links only for its update (devices/floor.ts), so its tests went too.
// Owns: these assertions only. Never: network, Electron, engines.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { linkQuality, pingLink } from '../../../src/runtime/devices/link-quality.ts';
import { Stamps } from '../../../src/runtime/devices/sync/stamps.ts';
import { Net, link, makePc } from './sync-net.ts';

test('a PC without caps.version: the version pair and the cursor stay stable, nothing is NaN or undefined', () => {
  const net = new Net();
  const a = makePc(net, 'pc_a');
  const b = makePc(net, 'pc_b');
  link(a, b); // record() gives caps: {}
  const stamps = new Stamps(a.h.db, a.h.clock, '0.3.18');
  assert.equal(stamps.pair('pc_b'), '0.3.18>');
  assert.equal(stamps.pair('pc_b'), '0.3.18>', 'the same again');
  assert.equal(stamps.cursor('pc_b'), undefined, 'the first time: from zero');
  stamps.setCursor('pc_b', 700);
  stamps.setCursor('pc_b', 710, 'files');
  assert.equal(stamps.cursor('pc_b'), 700, 'the cursor holds');
  assert.equal(stamps.cursor('pc_b', 'files'), 710);
  a.repo.patch('pc_b', { caps: { version: 7 as unknown as string } }); // a version that is no string reads as none
  assert.equal(stamps.pair('pc_b'), '0.3.18>');
  assert.equal(stamps.cursor('pc_b'), 700, 'still the same cursor');
  assert.equal(stamps.pair('pc_unknown'), '0.3.18>', 'a PC not known at all');
  a.repo.patch('pc_b', { caps: { version: '0.3.17' } });
  assert.equal(stamps.cursor('pc_b'), undefined, 'when its version arrives, one full run (once)');
});

test('a ping answered without `at` (or with a bad one) gives a round trip and no clock offset; no NaN', async () => {
  const net = new Net();
  const a = makePc(net, 'pc_a');
  const b = makePc(net, 'pc_ping_old');
  link(a, b);
  const devices = a.h.services.devices;
  let t = 1_000;
  const now = () => (t += 25);
  for (const reply of [{ ok: true }, { ok: true, at: 'x' }, { ok: true, at: null }, { ok: true, at: Number.NaN }]) { // NaN travels as null in JSON
    b.handlers.set('ping', async () => reply);
    await pingLink(devices, 'pc_ping_old', { now });
  }
  const quality = linkQuality('pc_ping_old', t);
  assert.ok(quality, 'a round trip was measured');
  assert.ok(Number.isFinite(quality.rttMs) && quality.rttMs >= 0);
  assert.equal('offsetMs' in quality, false, 'no offset without a usable `at`');
  assert.ok(Object.values(quality).every((value) => value === undefined || value === true || (typeof value === 'number' && !Number.isNaN(value))), 'nothing is NaN');
  b.handlers.set('ping', async () => ({ ok: true, at: 10_000 })); // a ping with `at`: then there is an offset
  await pingLink(devices, 'pc_ping_old', { now });
  assert.equal(typeof linkQuality('pc_ping_old', t)?.offsetMs, 'number');
});
