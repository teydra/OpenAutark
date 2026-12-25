// The method by which my PCs ask each other for a wake-up packet (devices/sync/wake-near.ts), as the sync service registers it,
// between PCs that joined one company the real way: another PC of the same person is answered, a member's PC and another
// CEO's are turned away by the link itself, before the method runs.
// Owns: these assertions. Never: sends a packet (every PC asked for here is one nothing can be sent to).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isCeoPc } from '../../../src/runtime/devices/sync/home.ts';
import { WAKE_NEAR_METHOD } from '../../../src/runtime/devices/sync/wake-near.ts';
import { company as companyOf, join, level, makePc, type Pc } from './pcs.ts';
import { World } from './rig.ts';

const ask = (from: Pc, to: Pc, key: string): Promise<unknown> => from.dev.mesh.call(to.dev.identity.deviceId, WAKE_NEAR_METHOD, { key });
const turnedAway = (error: unknown): boolean => (error as { code?: string }).code === 'forbidden' && !/Only your own PCs ask/.test((error as Error).message);

test('a wake-up packet is asked for only between PCs of one person, on the link they joined by', async () => {
  const world = new World({ realNumbers: true });
  const { a, b } = await companyOf(world);
  const c = await makePc(world, 'Gamma', 'http://10.0.0.3:47812');
  await join(c, a);
  await level(a, b, c);
  const key = b.dev.company.selfKey;
  assert.deepEqual(await ask(c, a, key), { sent: false }, 'my other PC is heard; the member\'s PC it names is not started');
  assert.deepEqual(await ask(a, c, key), { sent: false }, 'and the other way round');
  await assert.rejects(ask(b, a, c.dev.company.selfKey), turnedAway, 'a member\'s PC');
  await assert.rejects(ask(a, b, key), turnedAway, 'nor does a member\'s PC serve the CEO\'s');

  const bea = a.dev.numbers.users().find((one) => one.name === 'Bea')!;
  for (const pc of [a, b, c]) { // where her record is held it says so, and everywhere the list does
    pc.s.db.run(`UPDATE people SET scopes = json_set(scopes, '$.role', 'ceo') WHERE id = ?`, [bea.ref]);
    pc.dev.numbers.put({ list: 'users', entry: { ...bea, role: 'ceo' } });
  }
  await level(a, b, c);
  for (const [on, of] of [[a, b], [b, a], [c, b]] as const) assert.equal(isCeoPc(on.s.db, of.dev.identity.deviceId), true, 'she is a CEO of the company now');
  await assert.rejects(ask(b, a, c.dev.company.selfKey), turnedAway, 'another CEO\'s PC');
  await assert.rejects(ask(a, b, c.dev.company.selfKey), turnedAway);
  assert.deepEqual(await ask(c, a, key), { sent: false }, 'mine is heard as before');
});
