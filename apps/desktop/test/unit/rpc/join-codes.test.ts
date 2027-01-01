// Accepting a device over the real RPC server and the remote.* handlers in Trust AI mode (rpc/join-codes.ts): a waiting row,
// remote.updated and the join notice name no code for anybody – it is read on the joining device –, and remote.decide accepts
// only for the person – the window, the person token, a paired phone on a secure transport – with the code as they typed it:
// a wf declines there, or accepts with devices.decide and the code the joining device shows (devices/requests-tool.ts,
// which calls the service directly).
// Owns: these assertions only. Never: a real pairing exchange.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { connectNotice } from '../../../src/runtime/devices/connect-signals.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import type { RemoteIncoming, RemoteState } from '../../../src/shared/model/remote.ts';
import { OWNER, TestClient, rpcFixture, settle } from './s1-helpers.ts';

const ROW: RemoteIncoming = {
  id: 'rr_0123456789abcdef', kind: 'company', deviceKind: 'pc', deviceId: 'dev_note', name: 'Notebook', fingerprint: 'f'.repeat(64),
  types: true, digits: 8, expiresAt: Date.UTC(2026, 11, 21, 16, 30), user: { n: 1, name: 'Stanislaus' }, as: '1:Stanislaus',
};
const STATE: RemoteState = {
  self: { deviceId: 'dev_desk', name: 'Desk', fingerprint: 'a', findable: true }, incoming: [ROW],
  outgoing: { id: 'ro_1', typed: '482913071', kind: 'company', deviceId: 'dev_desk', name: 'Desk', fingerprint: 'a', code: '77301945', types: true, status: 'waiting', expiresAt: ROW.expiresAt },
};
const PERSON: Record<string, ClientScope> = { window: { kind: 'owner', person: true, desktop: true }, token: OWNER, phone: { kind: 'device', deviceId: 'dev_phone', secure: true } };
const NOT_PERSON: Record<string, ClientScope> = { agentWf: { kind: 'owner', agentId: 'ag_tom' }, runtimeJson: { kind: 'owner' }, guest: { kind: 'owner', guest: true, agentId: 'ag_far' } };

function setup() {
  const f = rpcFixture({ table: createHandlerTable() });
  const decided: Array<[string, boolean, string | undefined]> = [];
  Object.assign(f.extras, { remote: { codesShown: () => {}, state: () => STATE, decide: async (id: string, accept: boolean, naming?: { code?: string }) => { decided.push([id, accept, naming?.code]); } } });
  Object.assign(f.services, { security: { current: () => ({ mode: 'trust' }), check: () => 'open', gate: async () => ({ ok: true }) } });
  return { ...f, decided };
}

test('a waiting row and its notice name no code for anybody: the person reads it on the joining device', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const clients = Object.entries({ ...PERSON, ...NOT_PERSON }).map(([who, scope]) => ({ who, client: new TestClient(f.server, scope) }));
  for (const { who, client } of clients) {
    const state = await client.call<RemoteState>('remote.state');
    assert.deepEqual(state.incoming, [ROW], who);
    assert.equal(state.outgoing?.code, '77301945', `${who}: this device's own request shows its code – the joining side's`);
    await client.call('events.subscribe', { topics: ['system'] });
  }
  f.bus.emit('remote.updated', STATE);
  f.bus.emit('notify', connectNotice(ROW));
  await settle();
  for (const { who, client } of clients) {
    assert.deepEqual(client.events('remote.updated').map((e) => (e.data as RemoteState).incoming), [[ROW]], who);
    assert.deepEqual(client.events('notify').map((e) => (e.data as { title: string }).title), ['Notebook asks to join'], who);
  }
});

test('remote.state opens the linking window for whoever shows the codes, not for a read that says it shows none', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  let shown = 0;
  Object.assign(f.extras.remote!, { codesShown: () => { shown++; } });
  const client = new TestClient(f.server, PERSON.window!);
  assert.deepEqual((await client.call<RemoteState>('remote.state', { codes: false })).incoming, [ROW], 'the same answer');
  assert.equal(shown, 0);
  await client.call('remote.state');
  await client.call('remote.state', {});
  assert.equal(shown, 2);
});

test('remote.decide accepts only for the person; a wf declines there and is pointed to devices.decide for Accept', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  for (const [who, scope] of Object.entries(NOT_PERSON)) {
    const refused = await new TestClient(f.server, scope).request('remote.decide', { id: ROW.id, accept: true });
    assert.equal(refused.error?.code, 'forbidden', who);
  }
  const wf = new TestClient(f.server, NOT_PERSON.agentWf!);
  const why = (await wf.request('remote.decide', { id: ROW.id, accept: true, code: '4536 8127' })).error!.message;
  assert.match(why, /Settings › Devices in the window or on their paired phone\. An agent of this company accepts with devices\.decide and the code the joining device shows/);
  assert.doesNotMatch(why, /\bI\b/, 'neutral: a person\'s own wf reads it too, not only an agent');
  assert.deepEqual(f.decided, [], 'nothing accepted');
  assert.deepEqual(await wf.call('remote.decide', { id: ROW.id, accept: false }), { ok: true }, 'a decline needs no code');
  assert.deepEqual(await new TestClient(f.server, OWNER).call('remote.decide', { id: ROW.id, accept: true, code: '4536 8127' }), { ok: true });
  assert.deepEqual(await new TestClient(f.server, PERSON.phone!).call('remote.decide', { id: ROW.id, accept: true, code: '45368127' }), { ok: true });
  assert.deepEqual(f.decided, [[ROW.id, false, undefined], [ROW.id, true, '4536 8127'], [ROW.id, true, '45368127']]);
});

test('only the holder’s window confirms a fresh phone pairing here', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const local: boolean[] = [];
  Object.assign(f.extras.remote!, {
    state: () => ({ ...STATE, incoming: [{ ...ROW, deviceKind: 'phone' }] }),
    decide: (_id: string, _accept: boolean, naming: { byHand?: true; localPhone?: true }) => local.push(!!(naming.byHand && naming.localPhone)),
  });
  for (const [who, scope] of Object.entries(PERSON)) {
    await new TestClient(f.server, scope).call('remote.decide', { id: ROW.id, accept: true, code: '4536 8127' });
    assert.equal(local.pop(), who === 'window', who);
  }
});

test('remote.checkCode: the code of the other device is typed by the person here, never by an agent or a token', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const typed: string[] = [];
  Object.assign(f.extras.remote!, { check: (code: string) => { typed.push(code); return STATE.outgoing; } });
  for (const [who, scope] of Object.entries(NOT_PERSON)) {
    assert.equal((await new TestClient(f.server, scope).request('remote.checkCode', { code: '7730' })).error?.code, 'forbidden', who);
  }
  assert.deepEqual(typed, []);
  for (const scope of Object.values(PERSON)) assert.deepEqual(await new TestClient(f.server, scope).call('remote.checkCode', { code: '7730' }), STATE.outgoing);
  assert.deepEqual(typed, ['7730', '7730', '7730']);
});
