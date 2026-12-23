// Owns: the RPC of the security texts (runtime/rpc/handlers/security-mode.ts): security.topics for every session that
// reads settings, security.saveTopic for the person (owner marked `person`, their secure phone; FX1: never runtime.json's token) – an agent's wf
// hears in its own words that the texts are the person's – and the person's save is logged with their name; 22.12.2026
// (task 2.1.91): over the real server a changed text is told to the window and every phone, and a save on an older text is refused.
// Never: the files themselves (topics.test.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { HandlerTable, scopeDenial, type HandlerContext } from '../../../src/runtime/rpc/table.ts';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { register, SAVE_TOPIC_PERSON_ONLY } from '../../../src/runtime/rpc/handlers/security-mode.ts';
import { phoneScope } from '../../../src/runtime/devices/phones/scope.ts';
import { securityTopics } from '../../../src/runtime/security/topics.ts';
import { SECURITY_MODES } from '../../../src/shared/model/security-settings.ts';
import type { TopicText } from '../../../src/shared/api/methods-security-mode.ts';
import { isPersonScope } from '../../../src/runtime/security/rpc-guard.ts';
import { readSecurityChanges } from '../../../src/runtime/settings/security-log.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { mayReceive } from '../../../src/runtime/rpc/scopes.ts';
import { topicOf } from '../../../src/shared/api/events.ts';
import { harness } from '../chat/harness.ts';
import { OWNER, TestClient, rpcFixture, settle } from '../rpc/s1-helpers.ts';
import { tempDir } from '../store/helpers.ts';

const RESOURCES = path.resolve(import.meta.dirname, '../../../resources');
const PHONE: ClientScope = { kind: 'device', deviceId: 'd1', secure: true };

function rig() {
  const temp = tempDir('wf-sec-rpc-');
  const h = harness();
  Object.assign(h.services, { paths: { data: temp.dir, resources: RESOURCES, workspace: temp.dir, temp: temp.dir }, settings: { get: () => ({ profile: { name: 'Ada' } }) } });
  const table = new HandlerTable();
  register(table);
  const call = async (method: string, params: unknown, scope: ClientScope): Promise<unknown> => {
    const entry = table.get(method as never)!;
    const denied = scopeDenial(entry.rule, scope);
    if (denied) throw new Error(`scope: ${denied}`);
    return await entry.handler(params as never, { services: h.services as RuntimeServices, scope, topics: new Set() } as unknown as HandlerContext);
  };
  return { h, table, call, done: temp.cleanup };
}

test('who saves: the person\'s marked owner sessions (not runtime.json\'s token) and the person\'s phone; agents and everyone else are refused', () => {
  assert.equal(isPersonScope({ kind: 'owner', person: true }), true);
  assert.equal(isPersonScope({ kind: 'owner', main: true, person: true }), true);
  assert.equal(isPersonScope({ kind: 'owner' }), false, 'FX1: the launch token in runtime.json names nobody');
  assert.equal(isPersonScope({ kind: 'owner', person: true, agentId: 'ag_1' }), false, 'an agent\'s wf');
  assert.equal(isPersonScope(PHONE), true);
  assert.equal(isPersonScope({ kind: 'agent', agentId: 'ag_1', runId: 'r' }), false);
  assert.equal(isPersonScope({ kind: 'peer', deviceId: 'pc2' }), false);
});

test('security.topics reads for the window and the phone; saveTopic writes for the person and refuses an agent\'s wf in its own words', async () => {
  const r = rig();
  try {
    const listed = await r.call('security.topics', { mode: 'trust' }, PHONE) as Array<{ topic: string; text: string; isDefault: boolean }>;
    assert.equal(listed.find((entry) => entry.topic === 'money')?.isDefault, true);
    await assert.rejects(() => r.call('security.topics', { mode: 'other' }, { kind: 'owner', person: true }), /mode/);
    await assert.rejects(() => r.call('security.topics', { mode: 'trust' }, { kind: 'person', personId: 'per_2', deviceId: 'd2', tokenId: 't2', secure: true }), /scope/);
    const saved = await r.call('security.saveTopic', { mode: 'trust', topic: 'money', text: 'Up to 50 EUR.' }, { kind: 'owner', person: true });
    assert.deepEqual(saved, { topic: 'money', text: 'Up to 50 EUR.', isDefault: false, hasDefault: true });
    assert.deepEqual(readSecurityChanges(new KvRepo(r.h.db))[0]?.by, { kind: 'person', name: 'Ada' });
    await assert.rejects(() => r.call('security.saveTopic', { mode: 'trust', topic: 'money', text: 'All of it.' }, { kind: 'owner', agentId: 'ag_1' }), (error: Error) => (error.message === SAVE_TOPIC_PERSON_ONLY || /security texts/.test(error.message)) && /Trust AI mode/.test(error.message), 'in its own words (rpc-guard.ts or this handler)');
    await assert.rejects(() => r.call('security.saveTopic', { mode: 'trust', topic: 'money', text: 'x' }, { kind: 'device', deviceId: 'd1', secure: false }), /scope: insecure/);
    const back = await r.call('security.saveTopic', { mode: 'trust', topic: 'money', text: null }, PHONE) as { isDefault: boolean };
    assert.equal(back.isDefault, true);
    await assert.rejects(() => r.call('security.saveTopic', { mode: 'trust', topic: 'nonsense', text: 'x' }, PHONE), /topic/);
    await assert.rejects(() => r.call('security.saveTopic', { mode: 'trust', topic: 'money', text: 'x', extra: 1 }, PHONE), /extra|params/);
  } finally { r.done(); }
});

// 2.1.91 (21.12.2026, the S23 showed every text empty): the person's own phone – its numbers entry the same user as this PC's,
// as the S23's (user_n 1 on both) – gets the device scope, reads every text in full and saves one the agents then get.
test('the person\'s own phone reads every security text in full, the same as the window, and its save reaches the agents', async () => {
  const r = rig();
  try {
    r.h.db.run(`INSERT INTO devices (id, name, kind, role, fingerprint, public_key, status, self, allow) VALUES ('dev_s23', 'Galaxy S23', 'phone', 'client', 'fp_s23', 'key_s23', 'online', 0, '{}')`);
    const ada = { n: 1, kind: 'human', status: 'active', ref: 'human' };
    const sameUser = { deviceByKey: () => ({ user: 1 }), self: () => ({ user: 1 }), user: () => ada, users: () => [ada] };
    const scope = phoneScope({ db: r.h.db, numbers: () => sameUser as never }, 'dev_s23');
    assert.deepEqual(scope, { kind: 'device', deviceId: 'dev_s23', secure: true }, 'the PC user\'s own phone');
    for (const mode of SECURITY_MODES) {
      const phone = await r.call('security.topics', { mode }, scope!) as TopicText[];
      const window = await r.call('security.topics', { mode }, { kind: 'owner', person: true }) as TopicText[];
      assert.deepEqual(phone, window, `${mode}: the phone sees what the window sees`);
      const shipped = readdirSync(path.join(RESOURCES, 'security', mode)).filter((name) => /^[a-z]+\.md$/.test(name));
      assert.ok(shipped.length >= 6, `${mode}: the defaults ship`);
      for (const name of shipped) {
        const topic = name.slice(0, -3);
        const expected = readFileSync(path.join(RESOURCES, 'security', mode, name), 'utf8').trim().replaceAll('{{name}}', 'Ada');
        assert.equal(phone.find((entry) => entry.topic === topic)?.text, expected, `${mode}/${topic}: the full default`);
      }
    }
    await r.call('security.saveTopic', { mode: 'trust', topic: 'publish', text: 'Ask Ada before every post.' }, scope!);
    const topics = securityTopics(r.h.services as RuntimeServices);
    assert.equal(topics.text('trust', 'publish'), 'Ask Ada before every post.', 'what agents read');
    assert.ok(topics.text('trust', 'money').startsWith('Money spent is gone'), 'an unsaved topic: the agents get the default the page shows');
  } finally { r.done(); }
});

// 22.12.2026 (task 2.1.91): a text saved on the phone stayed old on the PC's open page, whose next save wrote over it.
test('a text saved on one device is told to the window and every phone at once; a save there on the older text is refused with the new one', async (t) => {
  const f = rpcFixture({ table: createHandlerTable() });
  t.after(f.cleanup);
  Object.assign(f.services, { paths: { ...f.paths, resources: RESOURCES } });
  const window = new TestClient(f.server, OWNER);
  const phone = new TestClient(f.server, PHONE);
  const plain = new TestClient(f.server, { kind: 'device', deviceId: 'd2', secure: false }); // reads, does not save
  const all = [window, phone, plain];
  for (const client of all) await client.call('events.subscribe', { topics: ['system'] });
  const money = async (client: TestClient) => (await client.call<TopicText[]>('security.topics', { mode: 'trust' })).find((entry) => entry.topic === 'money')!;

  const before = (await money(window)).text;
  await phone.call('security.saveTopic', { mode: 'trust', topic: 'money', text: 'Saved on the phone.', base: before });
  await settle();
  for (const client of all) assert.deepEqual(client.events('securityTexts.changed').map((frame) => frame.data), [{ mode: 'trust' }], 'the mode only, no text');
  assert.equal((await money(window)).text, 'Saved on the phone.', 'what the window reads then');

  const stale = await window.request('security.saveTopic', { mode: 'trust', topic: 'money', text: 'Typed in the window.', base: before });
  assert.equal(stale.error?.code, 'conflict');
  assert.deepEqual(stale.error?.details, { now: { topic: 'money', text: 'Saved on the phone.', isDefault: false, hasDefault: true } });
  assert.equal((await money(phone)).text, 'Saved on the phone.', 'nothing written');
  assert.equal((await window.request('security.saveTopic', { mode: 'trust', topic: 'money', text: 'x', base: 7 })).error?.code, 'bad_request');

  // a linked PC's copy is told once it lies in its place: whoever reads on the event reads the new text
  let read = '';
  const topics = securityTopics(f.services);
  f.bus.on('securityTexts.changed', ({ mode }) => { read = topics.text(mode, 'publish'); });
  topics.acceptSynced('security/trust/publish.md', 'From my other PC.');
  mkdirSync(path.join(f.paths.data, 'security', 'trust'), { recursive: true });
  writeFileSync(path.join(f.paths.data, 'security', 'trust', 'publish.md'), 'From my other PC.\n');
  await settle();
  assert.equal(read, 'From my other PC.');
});

test('securityTexts.changed travels on system; a linked PC, an agent and an employee\'s device do not hear it', () => {
  assert.equal(topicOf('securityTexts.changed', { mode: 'trust' }), 'system');
  for (const scope of [
    { kind: 'peer', deviceId: 'pc2' }, { kind: 'agent', agentId: 'ag_1', runId: 'r' }, { kind: 'person', personId: 'per_2', deviceId: 'd2', tokenId: 't2', secure: true },
  ] as ClientScope[]) assert.ok(!mayReceive(scope, 'system', 'securityTexts.changed'), scope.kind);
});
