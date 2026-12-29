// The public relays and our server side by side (devices/reach.ts waysTo), until the server is switched off: a pair that has heard
// each other on the relays asks the server only after they failed; any other pair, also one with an old version, as before.

import test from 'node:test';
import assert from 'node:assert/strict';
import { openChannel, waysTo, type MeshRelays } from '../../../src/runtime/devices/reach.ts';
import type { DeviceRecord } from '../../../src/runtime/devices/repo.ts';
import type { SocketLike } from '../../../src/runtime/devices/channel.ts';

const record = { id: 'dev_b', fingerprint: 'fp', addresses: [] } as unknown as DeviceRecord;
/** Which ways a dial asked, in their order; no handshake gets through here. */
async function dialed(known: boolean, reach: string): Promise<{ asked: string[]; fellBack: string[] }> {
  const asked: string[] = [], fellBack: string[] = [];
  const relays: MeshRelays = { known: () => known, reach: async () => { asked.push('relays'); return reach; }, needed: () => undefined, blocked: () => false };
  const meeting = { rtc: () => { asked.push('server'); return Promise.reject<SocketLike>(new Error('no')); } };
  const { routes } = waysTo(record, [], async () => { throw new Error('no address'); }, meeting, relays, (reason) => fellBack.push(reason));
  await openChannel(routes, undefined as never, 'fp');
  return { asked, fellBack };
}

test('heard on the relays before: they come first, and the server only after them, with the reason', async () => {
  assert.deepEqual(await dialed(true, 'silent'), { asked: ['relays', 'server'], fellBack: ['silent'] });
  assert.deepEqual(await dialed(true, 'network'), { asked: ['relays', 'server'], fellBack: ['network'] });
});

test('never heard there, as with an old version: the server at once, and it is no fall back', async () => {
  assert.deepEqual(await dialed(false, 'silent'), { asked: ['server', 'relays'], fellBack: [] });
});
