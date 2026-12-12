import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { contextPrincipal } from '../../../src/runtime/context/principal.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { attemptWithClaudeTap, startClaudeTap } from '../../../src/runtime/context/claude-tap.ts';
import { capturesOf, evictRemoved, RequestCaptures } from '../../../src/runtime/context/request-capture.ts';
import { Bus } from '../../../src/runtime/bus.ts';
import type { Agent } from '../../../src/shared/model/org.ts';
import { postJson } from '../../../src/runtime/engines/http/common.ts';
import { Redactor } from '../../../src/runtime/secrets/redact.ts';

const id = 'agent-1';
const fakeBearer = 'capture-test-auth-value-never-in-record';
const fixture = () => {
  const store = new RequestCaptures();
  const redactor = new Redactor();
  const capture = (runId = 'r1') => store.capture('company', { agentId: id, runId, engine: 'claude' }, (value) => redactor.redact(value), () => 10);
  const latest = () => store.inspect('company', { id });
  const body = () => store.inspect('company', { id, revision: latest().revision, part: 'body' }).chunk;
  return { store, redactor, capture, latest, body };
};

test('Claude tap keeps request and SSE response bytes, streams, and stores neither auth headers nor device id', { timeout: 5000 }, async (t) => {
  const f = fixture();
  const wire = '{ "metadata": {"user_id":"private-device-42","keep":true}, "messages": ["Länd 🌙"] }';
  const first = Buffer.from('data: {"text":"größ"}\r\n\r\n');
  const second = Buffer.from('data: [DONE]\n\n');
  let received: Buffer | undefined;
  let receivedBearer: string | undefined;
  let path: string | undefined;
  let release = () => {};
  const wait = new Promise<void>((resolve) => { release = resolve; });
  const server = createServer(async (req, res) => {
    path = req.url;
    receivedBearer = req.headers.authorization;
    received = Buffer.concat(await Array.fromAsync(req));
    res.writeHead(200, { 'Content-Type': 'text/event-stream' }).write(first);
    await wait; // deadlocks if the tap buffers the response
    res.end(second);
  }).listen(0, '127.0.0.1');
  t.after(() => { release(); server.closeAllConnections(); server.close(); });
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const tap = await startClaudeTap('http://127.0.0.1:' + address.port + '/custom', f.capture());
  t.after(() => tap.close());
  const response = await fetch(tap.url + '/v1/messages?beta=true', {
    method: 'POST', headers: { authorization: 'Bearer ' + fakeBearer }, body: wire,
  });
  assert.equal(response.headers.get('content-type'), 'text/event-stream');
  const reader = response.body!.getReader();
  const chunk = await reader.read();
  assert.deepEqual(Buffer.from(chunk.value!), first);
  release();
  const rest: Buffer[] = [];
  for (;;) {
    const next = await reader.read();
    if (next.done) break;
    rest.push(Buffer.from(next.value));
  }
  assert.deepEqual(Buffer.concat([Buffer.from(chunk.value!), ...rest]), Buffer.concat([first, second]));
  assert.deepEqual(received, Buffer.from(wire));
  assert.equal(receivedBearer, 'Bearer ' + fakeBearer);
  assert.equal(path, '/custom/v1/messages?beta=true');
  assert.equal(f.latest().record?.label, 'outgoing');
  assert.equal(f.latest().record?.masked, true);
  assert.deepEqual(JSON.parse(f.body()!), { metadata: { keep: true }, messages: ['Länd 🌙'] });
  assert.doesNotMatch(JSON.stringify(f.latest()) + f.body(), /capture-test-auth-value|authorization|private-device-42/);
  assert.equal(await fetch(new URL('/v1/messages', tap.url), { method: 'POST', body: 'forged' }).then((res) => res.status), 404);
});

test('direct API capture matches exactly the fetch body and newest request invalidates earlier chunks', async () => {
  const f = fixture();
  const sent = { system: 'test', messages: [{ role: 'user', content: 'first' }], max_tokens: 32 };
  await postJson(async (_url, init) => {
    assert.equal(f.body(), init?.body); // already captured before the transport starts
    return new Response('ok');
  }, 'https://unused.invalid', { Authorization: 'Bearer ' + fakeBearer }, sent, new AbortController().signal, undefined, undefined, f.capture());
  assert.equal(f.body(), JSON.stringify(sent));
  const old = f.latest().revision;
  f.capture('r2')('outgoing', '{"system":"different"}');
  assert.equal(f.latest().record?.runId, 'r2');
  assert.equal(f.body(), '{"system":"different"}');
  assert.throws(() => f.store.inspect('company', { id, revision: old, part: 'body' }), /newer request/);
  assert.equal(f.store.inspect('company', { id: 'other-agent' }).record, null);
});

test('private values are masked before the body, block and search are made available', () => {
  const f = fixture();
  const secret = 'test-secret-with "quotes"\nand a newline';
  f.redactor.set('a', secret);
  f.capture()('outgoing', JSON.stringify({ system: 'before ' + secret, tools: [], messages: ['unrelated'] }));
  const { record, revision } = f.latest();
  assert.equal(record?.masked, true);
  assert.equal(JSON.parse(f.body()!).system, 'before secret://a');
  assert.equal(f.store.inspect('company', { id, revision, part: 'block', block: 0 }).chunk, '"before secret://a"');
  assert.deepEqual(f.store.inspect('company', { id, revision, part: 'search', query: 'test-secret-with' }).matches, []);
});

test('tap startup failure launches Claude with the original env and reports why exact capture was unavailable', async () => {
  const f = fixture();
  const env = { ANTHROPIC_BASE_URL: 'https://custom.invalid/base' };
  const seen: NodeJS.ProcessEnv[] = [];
  const attempt = await attemptWithClaudeTap(env, f.capture(), new AbortController().signal, async (value) => {
    seen.push(value); return 'done';
  }, () => false, async () => { throw new Error('test listen failure'); });
  assert.equal(attempt.result, 'done');
  assert.deepEqual(seen, [env]);
  assert.equal(attempt.fallback, 'claude-tap');
});

test('one agent can hold separate latest records for two principals without cross-reads', () => {
  const f = fixture();
  f.capture()('outgoing', '{"system":"company"}');
  const captureUser = f.store.capture('user:7', { engine: 'claude', agentId: id, runId: 'private' }, (x) => x, () => 12);
  captureUser('input-sent', '{"system":"private"}', 'claude-tap');
  const company = f.latest();
  const user = f.store.inspect('user:7', { id });
  assert.equal(company.record?.runId, 'r1');
  assert.equal(user.record?.runId, 'private');
  assert.equal(user.record?.reason, 'claude-tap');
  assert.equal(f.store.inspect('user:8', { id }).record, null);
  assert.throws(() => f.store.inspect('company', { id, revision: user.revision, part: 'body' }), /newer request/);
  assert.equal(f.store.inspect('user:7', { id, revision: user.revision, part: 'body' }).chunk, '{"system":"private"}');
});

test('a proven forwarding failure before dispatch allows one retry without the override', async () => {
  const f = fixture();
  // Reserve then close a local port so the actual tap sees ECONNREFUSED.
  const closed = createServer().listen(0, '127.0.0.1');
  await once(closed, 'listening');
  const address = closed.address();
  assert.ok(address && typeof address !== 'string');
  await new Promise<void>((resolve) => closed.close(() => resolve()));
  const env = { ANTHROPIC_BASE_URL: 'http://127.0.0.1:' + address.port };
  let calls = 0;
  const attempt = await attemptWithClaudeTap(env, f.capture(), new AbortController().signal, async (current) => {
    if (++calls === 2) { assert.equal(current, env); return 'untapped'; }
    assert.notEqual(current.ANTHROPIC_BASE_URL, env.ANTHROPIC_BASE_URL);
    await fetch(current.ANTHROPIC_BASE_URL! + '/v1/messages', { method: 'POST', body: '{}' }).catch(() => undefined);
    return 'failed';
  }, (result) => result === 'failed');
  assert.deepEqual(attempt, { result: 'untapped', fallback: 'claude-tap' });
});

test('a Context read is answered for the principal the caller acts for, not for an owner: unknown callers get none', () => {
  const run = (status: 'running' | 'done', principal?: string) => ({ id: 'r', agentId: id, trigger: 'message', status, principal }) as const;
  const of = (caller: ClientScope, live: ReturnType<typeof run>[] = [], target = id) => contextPrincipal({ caller, target, liveRunsOf: () => live });
  assert.equal(of({ kind: 'owner', person: true }), 'company');
  assert.equal(of({ kind: 'device', deviceId: 'd' }), 'company');
  // The agent's own look, only inside its turn and only when that turn's principal is one.
  assert.equal(of({ kind: 'owner', agentId: id }, [run('running')]), 'company');
  assert.equal(of({ kind: 'owner', agentId: id }, [run('running', 'user:7')]), 'user:7');
  assert.equal(of({ kind: 'owner', agentId: id }, []), undefined);
  assert.equal(of({ kind: 'owner', agentId: id }, [run('running', 'user:7'), run('running')]), undefined);
  assert.equal(of({ kind: 'owner', agentId: id }, [run('running')], 'agent-2'), undefined);
  assert.equal(of({ kind: 'owner' }, [run('running')]), undefined);
  assert.equal(of({ kind: 'peer', deviceId: 'd' }, [run('running')]), undefined);
});

test('a capture goes when its agent is archived or its user removed, and a turn still running cannot put it back', () => {
  const db = {};
  const bus = new Bus((error) => { throw error; });
  const numbers = { userOf: (ref: string) => (ref === 'per_a' ? { n: 7 } : undefined) };
  evictRemoved({ db, bus, numbers } as unknown as Parameters<typeof evictRemoved>[0]);
  const store = capturesOf(db);
  const put = (principal: string, agentId: string) => store.capture(principal, { engine: 'claude', agentId, runId: 'r' }, (x) => x, () => 1);
  const has = (principal: string, agentId: string) => store.inspect(principal, { id: agentId }).record !== null;
  const late = put('company', id);
  late('outgoing', '{"system":"a"}');
  put('company', 'agent-2')('outgoing', '{"system":"b"}');
  put('user:7', 'agent-2')('outgoing', '{"system":"c"}');

  bus.emit('agent.removed', { id });
  late('outgoing', '{"system":"a again"}');
  assert.equal(has('company', id), false);
  assert.equal(has('company', 'agent-2'), true);
  assert.equal(has('user:7', 'agent-2'), true);

  bus.emit('person.removed', { id: 'per_a' });
  assert.equal(has('user:7', 'agent-2'), false);
  assert.equal(has('company', 'agent-2'), true);

  bus.emit('agent.upserted', { id } as Agent); // restored
  put('company', id)('outgoing', '{"system":"back"}');
  assert.equal(has('company', id), true);
  bus.emit('agent.upserted', { id, archivedAt: 2 } as Agent); // archived on another PC
  assert.equal(has('company', id), false);
});
