// Robustness of the link's round trip against odd answers (link-quality.ts): a ping without `at` gives a round trip and no
// offset (no NaN). identity-sync P6: the catch-up cursor and its version pair went with the version-vector sync.
// identity-sync P2 (30.11.2026): the live exchange with a PC on 0.3.16/0.3.17 went with the version floor – such a PC
// links only for its update (devices/floor.ts), so its tests went too.
// Owns: these assertions only. Never: network, Electron, engines.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { linkQuality, pingLink } from '../../../src/runtime/devices/link-quality.ts';
import { Net, link, makePc } from './sync-net.ts';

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
