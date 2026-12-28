// 28.12.2026: a phone that was off when the company removed it hears it at its next link – one frame, {t:'removed', gone:true},
// then it is refused (4003) as before and nothing of it reaches the phones' links. Everybody else who may not link stays
// refused in the handshake and hears nothing. Over a real database, whose phone lookup leaves the ended rows out.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DeviceIdentity } from '../../../src/runtime/devices/identity.ts';
import { connectSecure } from '../../../src/runtime/devices/channel.ts';
import { b64url } from '../../../src/runtime/devices/keys.ts';
import type { DeviceRecord } from '../../../src/runtime/devices/repo.ts';
import type { Numbers } from '../../../src/runtime/numbers/types.ts';
import { systemClock } from '../../../src/runtime/system/clock.ts';
import { socketPair } from '../devices/socket-pair.ts';
import { fakeHost, memoryDb } from '../devices/fakes.ts';
import { pc, settle, until, type Pc } from './rig.ts';

const handset = () => DeviceIdentity.load({ db: memoryDb(), host: fakeHost(), clock: systemClock, name: 'Pixel' });
/** The phone's row here, under the id it says it has. */
const paired = (desk: Pc, who: DeviceIdentity, extra: Partial<DeviceRecord> = {}): DeviceRecord => desk.repo.upsert({
  id: who.deviceId, name: 'Pixel', kind: 'phone', role: 'client', fingerprint: who.fingerprint, publicKey: b64url(who.publicKey),
  addresses: [], caps: {}, status: 'offline', self: false, pairedAt: 1, ...extra,
});
const removed = { status: 'revoked', revokedAt: 2 } as const;

/** The phone links, directly or through the meeting server: whether its handshake stood, what it heard, and the close code. */
async function links(desk: Pc, who: DeviceIdentity, way: 'direct' | 'tunnel' = 'direct') {
  const [pipe, theirs] = socketPair();
  let code: number | undefined, closed = false;
  pipe.onClose((said) => { code = said; closed = true; });
  const serving = Promise.resolve(way === 'direct' ? desk.bridge.acceptDirect(theirs) : desk.bridge.acceptUnknown(theirs)).then(() => true, () => false);
  const heard: unknown[] = [];
  // the app hears the close after every frame before it (rig.ts link)
  const inOrder: typeof pipe = { ...pipe, onClose: (listener) => pipe.onClose((said) => { setTimeout(() => listener(said), 100); }) };
  const channel = await connectSecure(inOrder, who, desk.identity.fingerprint).catch(() => undefined);
  channel?.onMessage((message) => { heard.push(message); });
  const served = await serving;
  if (!served) await until(() => closed, 'the close');
  await settle(50);
  return { handshake: Boolean(channel), served, heard, code };
}
const REFUSED = { handshake: false, served: false, heard: [], code: 4003 };

for (const way of ['direct', 'tunnel'] as const) {
  test(`a phone that was removed while it was off hears it at its next link and is refused (${way})`, async (t) => {
    const desk = await pc();
    t.after(() => desk.stop());
    const who = await handset();
    paired(desk, who, removed);
    assert.deepEqual(await links(desk, who, way), { handshake: true, served: false, heard: [{ t: 'removed', gone: true }], code: 4003 });
    assert.deepEqual([desk.links.devices(), desk.bridge.counts()], [[], []], 'nothing of it reaches the phones\' links');
  });
}

test('a key this PC never knew is refused as before', async (t) => {
  const desk = await pc();
  t.after(() => desk.stop());
  paired(desk, await handset(), removed);
  assert.deepEqual(await links(desk, await handset()), REFUSED);
});

test('a phone this PC only does not serve is refused as before', async (t) => {
  const desk = await pc();
  t.after(() => desk.stop());
  const who = await handset();
  paired(desk, who, { personId: 'per_elsewhere' });
  assert.deepEqual(await links(desk, who), REFUSED);
});

test('a held phone is refused as before, also when its person is out', async (t) => {
  const numbers = { deviceByKey: () => ({ n: 3, user: 2 }), held: () => true, self: () => ({ user: 1, device: 1 }), user: (n: number) => ({ n, status: 'removed' }) } as unknown as Numbers;
  const desk = await pc({ numbers: () => numbers });
  t.after(() => desk.stop());
  const who = await handset();
  paired(desk, who);
  assert.deepEqual(await links(desk, who), REFUSED);
});

test('a phone paired again under the same key is not told: it links here, and where only its old row is known it is refused', async (t) => {
  const desk = await pc();
  t.after(() => desk.stop());
  const who = await handset();
  paired(desk, who, { id: 'dev_before', ...removed });
  assert.deepEqual(await links(desk, who), REFUSED, 'its new pairing is not known here yet');
  paired(desk, who, { pairedAt: 3 });
  const again = await links(desk, who);
  assert.deepEqual([again.served, again.heard.some((message) => (message as { t?: unknown }).t === 'removed')], [true, false]);
});

test('a phone whose row ended for another entry of the same phone is not told', async (t) => {
  const who = await handset();
  const desk = await pc({ mergedAway: (key) => key === b64url(who.publicKey) });
  t.after(() => desk.stop());
  paired(desk, who, removed);
  assert.deepEqual(await links(desk, who), REFUSED);
});
