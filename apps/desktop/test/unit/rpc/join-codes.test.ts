// Who sees a device's join code (2.1.82, review 2 of PR 904; rpc/join-codes.ts), over the real RPC server and the remote.*
// handlers in Trust AI mode: the person – the window, the person token, a paired phone on a secure transport – gets a waiting
// row's code in remote.state, in remote.updated and in the join notice; an agent's own wf, the runtime.json token and a
// guest get all three without it, and remote.decide accepts only for the person: a wf declines there, or accepts with
// devices.decide and the code the joining device shows (devices/requests-tool.ts, which calls the service directly).
// Owns: these assertions only. Never: a real pairing exchange.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { connectNotice, withoutJoinCode } from '../../../src/runtime/devices/connect-signals.ts';
import { joinStateFor } from '../../../src/runtime/rpc/join-codes.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import type { RemoteIncoming, RemoteState } from '../../../src/shared/model/remote.ts';
import { OWNER, TestClient, rpcFixture, settle } from './s1-helpers.ts';

const ROW: RemoteIncoming = {
  id: 'rr_0123456789abcdef', kind: 'company', deviceKind: 'pc', deviceId: 'dev_note', name: 'Notebook', fingerprint: 'f'.repeat(64),
  code: '4821', expiresAt: Date.UTC(2026, 11, 21, 16, 30), user: { n: 1, name: 'Stanislaus' }, as: '1:Stanislaus',
};
const STATE: RemoteState = {
  self: { deviceId: 'dev_desk', name: 'Desk', fingerprint: 'a', findable: true }, incoming: [ROW],
  outgoing: { id: 'ro_1', typed: '482913071', kind: 'company', deviceId: 'dev_desk', name: 'Desk', fingerprint: 'a', code: '7730', status: 'waiting', expiresAt: ROW.expiresAt },
};
const PERSON: Record<string, ClientScope> = { window: { kind: 'owner', person: true, desktop: true }, token: OWNER, phone: { kind: 'device', deviceId: 'dev_phone', secure: true } };
const NOT_PERSON: Record<string, ClientScope> = { agentWf: { kind: 'owner', agentId: 'ag_tom' }, runtimeJson: { kind: 'owner' }, guest: { kind: 'owner', guest: true, agentId: 'ag_far' } };

function setup() {
  const f = rpcFixture({ table: createHandlerTable() });
  const decided: Array<[string, boolean]> = [];
  Object.assign(f.extras, { remote: { codesShown: () => {}, state: () => STATE, decide: async (id: string, accept: boolean) => { decided.push([id, accept]); } } });
  Object.assign(f.services, { security: { current: () => ({ mode: 'trust' }), check: () => 'open', gate: async () => ({ ok: true }) } });
  return { ...f, decided };
}

const codesOf = (state: RemoteState) => state.incoming.map((row) => row.code);

test('remote.state: the person gets a waiting row\'s code; an agent\'s wf, the runtime.json token and a guest get the row without it', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  for (const [who, scope] of Object.entries(PERSON)) {
    assert.deepEqual(codesOf(await new TestClient(f.server, scope).call<RemoteState>('remote.state')), ['4821'], who);
  }
  for (const [who, scope] of Object.entries(NOT_PERSON)) {
    const state = await new TestClient(f.server, scope).call<RemoteState>('remote.state');
    assert.deepEqual(codesOf(state), [''], `${who}: a code read from here would prove nothing at devices.decide`);
    assert.equal(state.incoming[0]!.name, 'Notebook', `${who}: the row itself stays`);
    assert.equal(state.outgoing?.code, '7730', `${who}: this device's own request shows its code – the joining side's`);
  }
  assert.equal(joinStateFor(undefined, STATE), STATE, 'the runtime itself (no scope) keeps it');
});

test('remote.updated and the join notice: the person hears the code, a wf hears them without it; other notices are unchanged', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const person = new TestClient(f.server, OWNER);
  const phone = new TestClient(f.server, PERSON.phone!);
  const wf = new TestClient(f.server, NOT_PERSON.agentWf!);
  const token = new TestClient(f.server, NOT_PERSON.runtimeJson!);
  for (const client of [person, phone, wf, token]) await client.call('events.subscribe', { topics: ['system'] });
  f.bus.emit('remote.updated', STATE);
  f.bus.emit('notify', connectNotice(ROW));
  f.bus.emit('notify', { kind: 'reply', title: 'Mira · code review done', body: '' });
  await settle();
  const heard = (client: TestClient) => ({
    codes: client.events('remote.updated').map((e) => codesOf(e.data as RemoteState)),
    titles: client.events('notify').map((e) => (e.data as { title: string }).title),
  });
  for (const client of [person, phone]) {
    assert.deepEqual(heard(client), { codes: [['4821']], titles: ['Notebook asks to join · code 4821', 'Mira · code review done'] });
  }
  for (const client of [wf, token]) {
    assert.deepEqual(heard(client), { codes: [['']], titles: ['Notebook asks to join', 'Mira · code review done'] });
    assert.ok(!JSON.stringify(client.events()).includes('4821'), 'no copy of the code anywhere in what a wf hears');
  }
});

test('remote.decide accepts only for the person; a wf declines there and is pointed to devices.decide for Accept', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  for (const [who, scope] of Object.entries(NOT_PERSON)) {
    const refused = await new TestClient(f.server, scope).request('remote.decide', { id: ROW.id, accept: true });
    assert.equal(refused.error?.code, 'forbidden', who);
  }
  const wf = new TestClient(f.server, NOT_PERSON.agentWf!);
  const why = (await wf.request('remote.decide', { id: ROW.id, accept: true })).error!.message;
  assert.match(why, /Settings › Devices in the window or on their paired phone\. An agent of this company accepts with devices\.decide and the 4-digit code the joining device shows/);
  assert.doesNotMatch(why, /\bI\b/, 'neutral: a person\'s own wf reads it too, not only an agent');
  assert.deepEqual(f.decided, [], 'nothing accepted');
  assert.deepEqual(await wf.call('remote.decide', { id: ROW.id, accept: false }), { ok: true }, 'a decline needs no code');
  assert.deepEqual(await new TestClient(f.server, OWNER).call('remote.decide', { id: ROW.id, accept: true }), { ok: true });
  assert.deepEqual(await new TestClient(f.server, PERSON.phone!).call('remote.decide', { id: ROW.id, accept: true }), { ok: true });
  assert.deepEqual(f.decided, [[ROW.id, false], [ROW.id, true], [ROW.id, true]]);
});

test('withoutJoinCode: only a pairing request\'s notice loses its code; its route and body stay', () => {
  const notice = connectNotice({ ...ROW, deviceKind: 'phone', name: 'Pixel', kind: 'personal', user: { n: 2, name: 'Lena' } });
  assert.equal(notice.title, 'The phone Pixel asks to join · code 4821');
  const told = withoutJoinCode(notice);
  assert.deepEqual(told, { ...notice, title: 'The phone Pixel asks to join' });
  assert.ok(!told.body.includes('4821'));
  const other = { kind: 'reply', title: 'Done · code 1234', route: '#/chats' };
  assert.equal(withoutJoinCode(other), other);
});
