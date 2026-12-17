// Same read on every secure owner screen. No payload in the event or over plain LAN.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recordModelRequest } from '../../../src/runtime/context/model-request.ts';
import { agent } from '../chat/harness.ts';
import { OWNER, TestClient, rpcFixture } from './s1-helpers.ts';

test('the secure phone reads the desktop request; only its id is pushed and plain LAN cannot read it', async (t) => {
  const f = rpcFixture(); t.after(f.cleanup);
  const id = 'ag_ava';
  f.org.add(agent(id, 'Ava'));
  Object.assign(f.services, { secrets: { redact: (text: string) => text } });
  const owner = new TestClient(f.server, OWNER);
  const phone = new TestClient(f.server, { kind: 'device', deviceId: 'dev_phone', secure: true });
  const lan = new TestClient(f.server, { kind: 'device', deviceId: 'dev_plain', secure: false });
  await phone.call('events.subscribe', { topics: ['org'] });
  const body = { system: 'the private prompt', stdin: 'hello' };
  recordModelRequest(f.services, { agentId: id, engine: 'claude', model: 'some-model', at: 123, runId: 'run_1', boundary: 'engine', body });
  const desktop = await owner.call<{ parts: { text: string }[] }>('agents.context', { id });
  assert.deepEqual(JSON.parse(desktop.parts[0]!.text), body);
  assert.deepEqual(await phone.call('agents.context', { id }), desktop);
  assert.deepEqual(phone.events('agent.request').map(e => e.data), [{ id }]);
  assert.equal((await lan.request('agents.context', { id })).error?.code, 'forbidden');
});
