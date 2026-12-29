// Who may read and use this person's friends (rpc/handlers/friends.ts, rpc/own-events.ts): the window of this very PC and nobody
// else. A paired phone, a linked PC, another person, a guest, a page, a plugin and an agent get no call through and hear no event.

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, beforeEach, test } from 'node:test';
import { intoOwnWindow, useOutsideFolder } from '../../../src/runtime/computer/outside.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { OwnEvents } from '../../../src/runtime/rpc/own-events.ts';
import { scopeDenial, type HandlerContext } from '../../../src/runtime/rpc/table.ts';
import type { EventName } from '../../../src/shared/api/events.ts';
import type { ClientScope, Topic } from '../../../src/shared/api/protocol.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { FRIEND_CALLS } from '../../../src/shared/model/friends.ts';

const outside = mkdtempSync(path.join(os.tmpdir(), 'wf-friend-doors-'));
after(() => rmSync(outside, { recursive: true, force: true }));
let round = 0;
beforeEach(() => useOutsideFolder(path.join(outside, String(++round))));

const table = createHandlerTable();
const WINDOW = { kind: 'owner', desktop: true, person: true } as ClientScope;
const OTHERS: Record<string, ClientScope> = Object.fromEntries(Object.entries({
  'the launch token': { kind: 'owner' }, 'the token over the loopback address': { kind: 'owner', person: true }, 'the main process': { ...WINDOW, main: true },
  'an agent\'s command line': { ...WINDOW, agentId: 'ag_1' }, 'a guest\'s window': { ...WINDOW, guest: 'guest_1' }, 'a page': { ...WINDOW, page: true }, 'a plugin': { ...WINDOW, plugin: 'plugin_1' },
  'a paired phone': { kind: 'device', deviceId: 'dev_1', secure: true }, 'a linked PC': { kind: 'peer', deviceId: 'dev_2' },
  'a person of the company': { kind: 'person', personId: 'per_1', deviceId: 'dev_3', secure: true, role: 'ceo' }, 'an agent': { kind: 'agent', agentId: 'ag_1', runId: 'run_1' },
}).map(([who, scope]) => [who, scope as unknown as ClientScope]));

const STEP = { id: 'f', call: 'call_1' };
const PARAMS: Record<string, object> = {
  friendAdd: { number: '123456789' }, friendEnter: { digits: '1234' }, friendTap: { id: 'f', yes: true }, friendChat: { id: 'f' }, friendSend: { id: 'f', line: 'line_1', text: 'Hello\nthere' },
  friendRead: { id: 'f' }, friendRemove: { id: 'f' }, friendCall: { ...STEP, do: 'ring' },
};
/** What only a press may do; the rest the screen does by itself. */
const PRESSES = ['friendAdd', 'friendEnter', 'friendNo', 'friendTap', 'friendCode', 'friendSend', 'friendRemove', 'friendCall'];

function rig(there = true) {
  const asked: string[] = [];
  const services = there ? { friends: { ask: async (call: string) => { asked.push(call); return {}; } } } : {};
  const call = async (name: string, params: object, scope = WINDOW) =>
    table.get(`myId.${name}` as never)!.handler(params as never, { scope, services, extras: { pwa: { qr: async () => 'data:' } } } as unknown as HandlerContext);
  return { asked, call };
}
const says = (code: string) => (error: unknown) => error instanceof WorkforceError && error.code === code;

test('the window of this PC has all of them, and nobody else a single one', async () => {
  const { asked, call } = rig();
  for (const name of FRIEND_CALLS) await call(name, PARAMS[name] ?? {});
  assert.deepEqual(asked, [...FRIEND_CALLS]);
  for (const [who, scope] of Object.entries(OTHERS)) for (const name of FRIEND_CALLS) await assert.rejects(call(name, PARAMS[name] ?? {}, scope), says('forbidden'), `${who}: ${name}`);
  assert.equal(asked.length, FRIEND_CALLS.length);
});

test('phones, linked PCs, persons and agents are stopped by the table before that', () => {
  for (const name of FRIEND_CALLS) {
    const { rule } = table.get(`myId.${name}` as never)!;
    for (const who of ['a linked PC', 'a person of the company', 'an agent']) assert.notEqual(scopeDenial(rule, OTHERS[who]!), undefined, `${who}: ${name}`);
  }
});

test('while an agent works in Autark\'s own window, nothing goes out in the person\'s name; a call that runs goes on', async () => {
  const { asked, call } = rig();
  await intoOwnWindow(() => {});
  for (const name of FRIEND_CALLS) {
    if (PRESSES.includes(name)) await assert.rejects(call(name, PARAMS[name] ?? {}), says('forbidden'), name);
    else await call(name, PARAMS[name] ?? {});
  }
  await assert.rejects(call('friendCall', { ...STEP, do: 'take' }), says('forbidden'));
  await call('friendCall', { ...STEP, do: 'end' });
  assert.deepEqual(asked, [...FRIEND_CALLS.filter((name) => !PRESSES.includes(name)), 'friendCall']);
});

test('without My ID on this PC every one says so, and what was typed is in no error', async () => {
  const { call } = rig(false);
  for (const name of FRIEND_CALLS) await assert.rejects(call(name, PARAMS[name] ?? {}), says('unavailable'), name);
  const { call: here } = rig();
  for (const [name, params] of [['friendEnter', { digits: '98765432101' }], ['friendAdd', { number: '9'.repeat(41) }], ['friendSend', { id: 'f', line: 'x'.repeat(65), text: 'my secret' }]] as const) {
    await assert.rejects(here(name, params), (error: Error) => !/9876|999|secret/.test(error.message), name);
  }
});

test('the events of friends reach that window alone', () => {
  const events = new OwnEvents(() => ({}) as RuntimeServices);
  for (const event of ['myId.friends', 'myId.friendLine', 'myId.friendCall', 'myId.friendShow'] as EventName[]) {
    assert.equal(events.hides(WINDOW, 'system' as Topic, event, {}), false, event);
    for (const [who, scope] of Object.entries(OTHERS)) assert.equal(events.hides(scope, 'system' as Topic, event, {}), true, `${who}: ${event}`);
  }
});
