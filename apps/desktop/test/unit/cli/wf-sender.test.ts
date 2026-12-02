// wf sender (01.12.2026, task_mwk9c2vm): a scheduled script never posts as the person. Without an agent's shell and
// without a terminal (stdin and stdout a TTY) `wf send` and `wf call messages.send` refuse (exit 3, nothing sent) and
// name the way: an automatic sender (`wf sender create` once, then `wf send --sender <file>`), whose token – not the
// owner token – goes into the Hello; its file holds the token and no line ever prints it. A person at a terminal, --as-me
// and an agent's own wf send as before. `wf sender revoke` removes only an automatic sender from its chat.
// Owns: these assertions only (the runtime's side is test/unit/bridges/automatic-sender.test.ts). Never: a real runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { message } from './fixtures.ts';
import { SENDER_TOKEN, fakeRuntime, fault, launch, notes, wf } from './fake-runtime.ts';

const MEMBER = 'ext:api:auto-0a1b2c3d4e:HostUp-alarm';

async function tempDir(t: { after(fn: () => unknown): void }): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'wf-sender-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function senderFile(dir: string, over: Record<string, unknown> = {}): Promise<string> {
  const file = path.join(dir, 'hostup.sender.json');
  await writeFile(file, JSON.stringify({ kind: 'autark-sender', memberId: MEMBER, conversationId: launch.id, token: SENDER_TOKEN, ...over }));
  return file;
}

const sends = (runtime: Awaited<ReturnType<typeof fakeRuntime>>) => runtime.calls.filter((call) => call.method === 'messages.send');

test('a script without a sender never posts as the person: wf send and wf call messages.send refuse, nothing is sent', async (t) => {
  const runtime = await fakeRuntime({ 'messages.send': (params) => message({ id: 'msg_sent', seq: 5, conversationId: launch.id, body: (params as { body: string }).body }) });
  t.after(() => runtime.stop());
  const piped = await wf(['send', launch.id, '--silent', '-'], { runtime, stdin: 'HostUp down', interactive: false });
  assert.equal(piped.code, 3, piped.err);
  assert.match(piped.err, /would post as the person/);
  assert.match(piped.err, /wf sender create/);
  const words = await wf(['send', 'Launch', 'hello'], { runtime, interactive: false });
  assert.equal(words.code, 3);
  const called = await wf(['call', 'messages.send', '-'], { runtime, stdin: `{"conversationId":"${launch.id}","body":"x"}`, interactive: false });
  assert.equal(called.code, 3);
  const created = await wf(['call', 'chats.create', `{"title":"x","firstMessage":"hi"}`], { runtime, interactive: false });
  assert.equal(created.code, 3, 'a first message is a line as the person too');
  assert.deepEqual(sends(runtime), [], 'nothing reached the runtime');
});

test('a person at a terminal, --as-me and an agent\'s own wf send as before', async (t) => {
  const runtime = await fakeRuntime({ 'messages.send': () => message({ id: 'msg_sent', seq: 5, conversationId: launch.id }) });
  t.after(() => runtime.stop());
  assert.equal((await wf(['send', 'Launch', 'typed'], { runtime })).code, 0, 'interactive');
  assert.equal((await wf(['send', 'Launch', '-', '--as-me'], { runtime, stdin: 'piped by me', interactive: false })).code, 0, '--as-me');
  const agentEnv = { AUTARK_AGENT: 'ag_manager0001', AUTARK_DATA: path.resolve(process.cwd(), 'fake-profile'), AUTARK_AGENT_PROOF: 'proof-x' };
  assert.equal((await wf(['send', 'Launch', '-'], { runtime, stdin: 'from my shell', interactive: false, env: agentEnv })).code, 0, "an agent's wf");
  assert.equal(runtime.hellos.at(-1)?.agent, 'ag_manager0001');
  assert.equal(sends(runtime).length, 3);
  assert.equal((await wf(['call', 'chats.list', '--json'], { runtime, interactive: false })).code, 0, 'reading stays open to scripts');
});

test('wf send --sender: the Hello carries the sender token, never the owner token; one messages.send, no chat lookup', async (t) => {
  const dir = await tempDir(t);
  const file = await senderFile(dir);
  const runtime = await fakeRuntime({
    'messages.send': (params) => message({ id: 'msg_auto', seq: 7, conversationId: launch.id, authorId: MEMBER, authorKind: 'external', body: (params as { body: string }).body }),
  });
  t.after(() => runtime.stop());
  const sent = await wf(['send', launch.id, '--sender', file, '--silent', '-'], { runtime, stdin: 'HostUp: 2 of 3 checks failed', interactive: false });
  assert.equal(sent.code, 0, sent.err);
  assert.equal(sent.out, `Sent to ${launch.id} as HostUp-alarm (automatic) (#7, msg_auto).\n`);
  assert.deepEqual(runtime.hellos.at(-1), { protocol: 1, token: SENDER_TOKEN, client: 'cli' }, 'no owner token, no agent');
  assert.deepEqual(runtime.calls.map((call) => [call.method, call.sender]), [['messages.send', true]], 'no chats.list or agents.list');
  const params = runtime.calls[0].params as Record<string, unknown>;
  assert.deepEqual([params.conversationId, params.body, params.silent], [launch.id, 'HostUp: 2 of 3 checks failed', true]);
  assert.match(String(params.clientId), /^wf-[0-9a-f-]{36}$/);
  const json = await wf(['send', launch.id, 'up again', '--sender', file, '--json'], { runtime, interactive: false });
  assert.equal(JSON.parse(json.out).authorKind, 'external');
  const alarm = await wf(['send', launch.id, '@Noah deletion failed', '--sender', file, '--important'], { runtime, interactive: false });
  assert.equal(alarm.code, 0, alarm.err);
  assert.equal((runtime.calls.at(-1)?.params as Record<string, unknown>).priority, 'important', 'the runtime decides by the token whether it may');
});

test('wf send --sender: a new chat\'s stamp id (1.1.9) is an id like an old ch_… id; a name or another shape is not (Mika 8b, 02.12.2026)', async (t) => {
  const dir = await tempDir(t);
  const stampChat = '1.1.9';
  const file = await senderFile(dir, { conversationId: stampChat });
  const runtime = await fakeRuntime({
    'messages.send': (params) => message({ id: 'msg_auto', seq: 3, conversationId: (params as { conversationId: string }).conversationId, authorId: MEMBER, authorKind: 'external' }),
  });
  t.after(() => runtime.stop());
  const stamped = await wf(['send', stampChat, '--sender', file, '--silent', '-'], { runtime, stdin: 'backup done', interactive: false });
  assert.equal(stamped.code, 0, stamped.err);
  assert.equal((runtime.calls.at(-1)?.params as Record<string, unknown>).conversationId, stampChat);
  const old = await wf(['send', launch.id, 'x', '--sender', await senderFile(dir)], { runtime, interactive: false });
  assert.equal(old.code, 0, old.err);
  assert.equal((runtime.calls.at(-1)?.params as Record<string, unknown>).conversationId, launch.id, 'an old ch_… id still goes out');
  for (const bad of ['Launch', '1.1', '01.1.9', '1.1.0', 'ch_x']) {
    const refused = await wf(['send', bad, 'x', '--sender', file], { runtime, interactive: false });
    assert.equal(refused.code, 2, bad);
    assert.match(refused.err, /needs the chat's id \(like 1\.1\.9 or ch_…\)/);
  }
  assert.equal(runtime.calls.length, 2, 'the refused ones never connected');
});

test('wf send --sender: another chat and a revoked sender are refused (3); a broken file or the person\'s options before connecting', async (t) => {
  const dir = await tempDir(t);
  const file = await senderFile(dir);
  const runtime = await fakeRuntime({
    'messages.send': (params) => {
      if ((params as { conversationId: string }).conversationId !== launch.id) throw fault('forbidden', 'External agents can only use their own chat.');
      return message({ id: 'msg_auto', seq: 7, conversationId: launch.id, authorId: MEMBER, authorKind: 'external' });
    },
  });
  t.after(() => runtime.stop());
  const other = await wf(['send', notes.id, 'x', '--sender', file], { runtime, interactive: false });
  assert.deepEqual([other.code, other.err], [3, 'wf: External agents can only use their own chat.\n']);
  runtime.revoked.add(SENDER_TOKEN);
  const revoked = await wf(['send', launch.id, 'x', '--sender', file], { runtime, interactive: false });
  assert.equal(revoked.code, 3);
  assert.match(revoked.err, /This sender was revoked or removed from its chat/);
  const before = runtime.hellos.length;
  for (const extra of [['--file', file], ['--wait'], ['--as-me'], ['--important', '--silent']]) {
    const refused = await wf(['send', launch.id, 'x', '--sender', file, ...extra], { runtime, interactive: false });
    assert.equal(refused.code, 2, extra.join(' '));
  }
  assert.equal((await wf(['send', 'Launch', 'x', '--sender', file], { runtime })).code, 2, 'a chat id, not a name (a sender cannot list chats)');
  const missing = await wf(['send', launch.id, 'x', '--sender', path.join(dir, 'nope.json')], { runtime });
  assert.equal(missing.code, 2);
  assert.match(missing.err, /No sender file at/);
  const broken = await senderFile(dir, { token: 'short' });
  assert.equal((await wf(['send', launch.id, 'x', '--sender', broken], { runtime })).code, 2);
  assert.equal(runtime.hellos.length, before, 'none of these connected');
});

test('wf sender create: a send-only member, its token only in the new file (never printed, never overwritten); revoke removes it', async (t) => {
  const dir = await tempDir(t);
  const out = path.join(dir, 'senders', 'hostup.json');
  const runtime = await fakeRuntime({
    'chats.connectExternal': () => ({ memberId: MEMBER, token: SENDER_TOKEN }),
    'chats.members': () => launch,
  });
  t.after(() => runtime.stop());
  const made = await wf(['sender', 'create', 'Launch', '--name', 'HostUp alarm', '--out', out], { runtime });
  assert.equal(made.code, 0, made.err);
  assert.deepEqual(runtime.calls.find((call) => call.method === 'chats.connectExternal')?.params, { conversationId: launch.id, name: 'HostUp alarm', sendOnly: true });
  const saved = JSON.parse(await readFile(out, 'utf8')) as Record<string, unknown>;
  assert.deepEqual(saved, { kind: 'autark-sender', memberId: MEMBER, conversationId: launch.id, token: SENDER_TOKEN });
  if (process.platform !== 'win32') assert.equal((await stat(out)).mode & 0o077, 0, 'only this user reads it');
  assert.match(made.out, /HostUp-alarm/);
  assert.match(made.out, /wf send --sender/);
  const again = await wf(['sender', 'create', 'Launch', '--name', 'HostUp alarm', '--out', out], { runtime });
  assert.equal(again.code, 2, 'an existing file is never overwritten');
  assert.match(again.err, /already exists/);
  assert.equal(runtime.calls.filter((call) => call.method === 'chats.connectExternal').length, 1, 'checked before a second member is made');
  assert.equal((await wf(['sender', 'revoke', out, '--important'], { runtime })).code, 2);
  assert.equal((await wf(['sender', 'create', 'Launch'], { runtime })).code, 2, '--name is needed');
  const alarm = await wf(['sender', 'create', 'Launch', '--name', 'Deletion alarm', '--important', '--out', path.join(dir, 'alarm.json')], { runtime });
  assert.equal(alarm.code, 0, alarm.err);
  assert.deepEqual(runtime.calls.filter((call) => call.method === 'chats.connectExternal').at(-1)?.params, { conversationId: launch.id, name: 'Deletion alarm', sendOnly: true, trusted: true });

  const revoked = await wf(['sender', 'revoke', out], { runtime });
  assert.equal(revoked.code, 0, revoked.err);
  assert.deepEqual(runtime.calls.find((call) => call.method === 'chats.members')?.params, { id: launch.id, remove: [MEMBER] });
  const byId = await wf(['sender', 'revoke', launch.id, MEMBER], { runtime });
  assert.equal(byId.code, 0, byId.err);
  const notAuto = await wf(['sender', 'revoke', launch.id, 'ext:api:0a1b2c3d4e:Research-Bot'], { runtime });
  assert.equal(notAuto.code, 2, 'only an automatic sender – never an agent or a person');
  assert.equal(runtime.calls.filter((call) => call.method === 'chats.members').length, 2);
});
