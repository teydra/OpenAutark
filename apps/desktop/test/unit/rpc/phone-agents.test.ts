// phoneUse.agents (22.12.2026, 2.1.101): the phone's own switch "Agents may work on this phone", as the devices list takes
// it: what its person changed on the phone replaces the flag held here, without news an off stands whoever said it, and
// nothing goes on by itself. Only the paired phone itself says it, and this PC's caps name the phones that have a switch.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HandlerTable, allowedScope, secureScope, type HandlerContext } from '../../../src/runtime/rpc/table.ts';
import { register } from '../../../src/runtime/rpc/handlers/phone-use.ts';
import { DevicesRepo, type DeviceRecord } from '../../../src/runtime/devices/repo.ts';
import type { DeviceCaps } from '../../../src/shared/model/devices.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { memoryDb, recordingBus } from '../devices/fakes.ts';

const ID = 'dev_phone0000001';
const PHONE: ClientScope = { kind: 'device', deviceId: ID, secure: true };
const row = (id: string, extra: Partial<DeviceRecord>): DeviceRecord =>
  ({ id, name: id, kind: 'phone', role: 'client', fingerprint: `f${id}`, publicKey: 'B'.repeat(43), addresses: [], caps: {}, status: 'online', self: false, ...extra });

function rig() {
  const table = new HandlerTable();
  register(table);
  const db = memoryDb();
  const repo = new DevicesRepo(db);
  repo.upsert(row('dev_self0000001', { kind: 'pc', role: 'home', self: true, caps: { os: 'win32' } }));
  repo.upsert(row(ID, {}));
  const writes: boolean[] = [];
  const flag = (on: boolean) => db.run('UPDATE devices SET comm_only = ? WHERE id = ?', [on ? 1 : 0, ID]);
  const extras = {
    company: { setCommOnly: (id: string, on: boolean) => { assert.equal(id, ID); writes.push(on); flag(on); } },
    mesh: { updateSelf: ({ caps }: { caps: DeviceCaps }) => { const self = repo.self()!; repo.patch(self.id, { caps: { ...self.caps, ...caps } }); } },
  } as never;
  const say = async (on: unknown, news: unknown, scope: ClientScope = PHONE): Promise<{ on: boolean }> => {
    const entry = table.get('phoneUse.agents')!;
    if (!allowedScope(entry.rule, scope)) throw new WorkforceError('forbidden', 'Not allowed');
    const ctx: HandlerContext = { scope, services: { db, bus: recordingBus().bus } as never, extras, topics: new Set(), signal: new AbortController().signal, secure: secureScope(scope) };
    return await entry.handler({ on, news } as never, ctx) as { on: boolean };
  };
  return { say, repo, writes, flag, off: () => repo.get(ID)!.commOnly === true };
}

test('what the person switches on the phone holds here: off, and on again', async () => {
  const { say, writes, off } = rig();
  assert.deepEqual(await say(false, true), { on: false });
  assert.equal(off(), true);
  assert.deepEqual(await say(false, false), { on: false }, 'the next attach says the same and writes nothing');
  assert.deepEqual(await say(true, true), { on: true });
  assert.equal(off(), false);
  assert.deepEqual(writes, [true, false]);
});

test('without news nothing goes on by itself: an off set here before stays and is told to the phone', async () => {
  const { say, flag, writes } = rig();
  flag(true);
  assert.deepEqual(await say(true, false), { on: false });
  assert.deepEqual(writes, []);
});

test('an off of the phone comes back when this PC still believes it is allowed', async () => {
  const { say, flag, off } = rig();
  await say(false, true);
  flag(false); // an older PC of the company switched it on in the list
  assert.deepEqual(await say(false, false), { on: false });
  assert.equal(off(), true);
});

test('this PC names the phones with a switch of their own once each, gone ones no longer', async () => {
  const { say, repo } = rig();
  repo.patch('dev_self0000001', { caps: { os: 'win32', switchPhones: ['dev_gone0000001'] } });
  await say(true, false);
  await say(true, false);
  assert.deepEqual(repo.self()!.caps, { os: 'win32', switchPhones: [ID] });
});

test('only the paired phone itself says it, with both words', async () => {
  const { say, writes } = rig();
  const refused = (code: string) => (error: unknown) => error instanceof WorkforceError && error.code === code;
  await assert.rejects(say(true, true, { kind: 'owner', person: true }), refused('forbidden'));
  await assert.rejects(say(true, true, { ...PHONE, secure: false }), refused('forbidden'));
  await assert.rejects(say(true, true, { ...PHONE, deviceId: 'dev_self0000001' }), refused('forbidden'));
  await assert.rejects(say('yes', true), refused('bad_request'));
  await assert.rejects(say(true, undefined), refused('bad_request'));
  assert.deepEqual(writes, []);
});
