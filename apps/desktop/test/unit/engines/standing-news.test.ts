// What changed of an agent's standing text while its session runs (agents/stable-delta.ts → EngineTurnInput.system.standing),
// as each engine delivers it (owner 20.12.2026: as the system's own message, never as a person's words; the system prompt
// is never swapped). Codex takes it as a developer message appended to the thread (thread/inject_items, codex-cli 0.177.4);
// Claude Code's stream-json input and ACP's session/prompt take no system turn, so there it is its own block marked
// <system-reminder>, before the live block. One path, the delivery per engine.
// Owns: these assertions only. Never: a real CLI, agent or model (scripted over fakes.ts, claude-fixture.ts, acp-fixture.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ACP_SYSTEM_PROMPT } from '../../../src/runtime/engines/acp/providers.ts';
import { CodexEngine } from '../../../src/runtime/engines/codex/engine.ts';
import { EngineRegistry } from '../../../src/runtime/engines/registry.ts';
import { standingText, SYSTEM_TAG } from '../../../src/runtime/engines/shared.ts';
import type { Engine, EngineTurnInput } from '../../../src/runtime/engines/types.ts';
import { engineInput } from '../../../src/shared/text/context-text.ts';
import { claudeAccount, claudeSetup } from './claude-fixture.ts';
import { setup as acpSetup } from './acp-fixture.ts';
import { fakeFinder, fakeSpawn, testSupervisor, turnInput } from './fakes.ts';

const NEWS = 'My standing text changed since this session began.\n\n## How I work\nwas: Short.\nnow: Short and exact.';
const MARKED = `<system-reminder>\n${NEWS}\n</system-reminder>`;
const LIVE = '<live>\nVOLATILE\n</live>';
const SYSTEM = { stable: 'STABLE', volatile: 'VOLATILE', standing: NEWS };
const texts = (content: any[]): string[] => content.map((part) => part.text);

test('the marked block: the tag Claude Code uses for its own system notes; nothing when nothing changed', () => {
  assert.equal(SYSTEM_TAG, 'system-reminder');
  assert.equal(standingText(NEWS), MARKED);
  assert.equal(standingText(''), '');
  assert.equal(standingText('  \n'), '');
  assert.equal(standingText(undefined), '');
});

// ------------------------------------------------------------------ Codex

function codex(inject: 'ok' | 'error' | 'silent' = 'ok') {
  const requests: any[] = [];
  let turns = 0;
  const { spawn } = fakeSpawn(({ child }) => {
    child.onLine = (msg) => {
      if (!msg.method) return;
      requests.push(msg);
      if (msg.id === undefined) return;
      switch (msg.method) {
        case 'initialize': child.send({ id: msg.id, result: { userAgent: 'workforce/0.177.4 (Windows)' } }); break;
        case 'thread/start': child.send({ id: msg.id, result: { thread: { id: 'thr_new' } } }); break;
        case 'thread/resume': child.send({ id: msg.id, result: { thread: { id: msg.params.threadId } } }); break;
        case 'thread/inject_items':
          if (inject === 'ok') child.send({ id: msg.id, result: {} });
          else if (inject === 'error') child.send({ id: msg.id, error: { code: -32601, message: 'unknown method' } });
          else child.exit(1); // the connection is gone: nobody knows whether the item arrived
          break;
        case 'turn/start': {
          const id = `turn_${++turns}`;
          child.send({ id: msg.id, result: { turn: { id, status: 'inProgress' } } });
          child.send({ method: 'item/completed', params: { threadId: msg.params.threadId, turnId: id, item: { id: `m${turns}`, type: 'agentMessage', text: 'ok' } } });
          child.send({ method: 'turn/completed', params: { threadId: msg.params.threadId, turn: { id, status: 'completed' } } });
          break;
        }
        default: child.send({ id: msg.id, error: { code: -32601, message: 'nope' } });
      }
    };
  });
  const engine = new CodexEngine({ supervisor: testSupervisor(spawn), finder: fakeFinder({ codex: '/bin/codex' }), cwd: '/engine-cwd', version: '0.2.0', realpath: async (dir) => dir });
  const order = () => requests.map((request) => request.method);
  return { engine, requests, order, sent: (method: string) => requests.filter((request) => request.method === method).map((request) => request.params) };
}

const DEVELOPER = { type: 'message', role: 'developer', content: [{ type: 'input_text', text: NEWS }] };

/** The thread's first turn, so the next one resumes a session this engine opened itself (managed-session.ts trusts no other). */
async function opened(h: ReturnType<typeof codex>) {
  const first = await h.engine.run(turnInput().input);
  assert.equal(first.stop, 'done');
  assert.equal(h.sent('thread/inject_items').length, 0, 'a new thread: nothing to say');
  return first.session;
}

test('codex: a resumed thread gets the change as a developer message appended to its history, before the turn; the input stays the live block and the line', async (t) => {
  const h = codex();
  t.after(() => h.engine.dispose());
  const session = await opened(h);
  const records: any[] = [];
  const result = await h.engine.run(turnInput({ runId: 'run_2', session, system: SYSTEM, onRequest: (_boundary: string, body: unknown) => records.push(structuredClone(body)) }).input);
  assert.equal(result.stop, 'done');
  assert.deepEqual(h.sent('thread/inject_items'), [{ threadId: 'thr_new', items: [DEVELOPER] }]);
  assert.ok(h.order().lastIndexOf('thread/inject_items') < h.order().lastIndexOf('turn/start'), h.order().join(' '));
  const start = h.sent('turn/start').at(-1);
  assert.deepEqual(texts(start.input), [LIVE, 'hello'], 'not in the user turn');
  assert.ok(!JSON.stringify(start).includes(SYSTEM_TAG));
  assert.deepEqual(h.requests.filter((request) => JSON.stringify(request).includes('Short and exact')).map((request) => request.method), ['thread/inject_items'], 'the instructions are not swapped');
  assert.deepEqual(records[0].developer, DEVELOPER, 'the record shows what joined the thread');
  assert.deepEqual(engineInput(records[0])?.input, [{ role: 'developer', text: NEWS }, LIVE, 'hello'], 'and the context view shows it under its role, first');
});

test('codex: no change, no developer message; once per turn that brings it', async (t) => {
  const h = codex();
  t.after(() => h.engine.dispose());
  const session = await opened(h);
  await h.engine.run(turnInput({ runId: 'run_2', session }).input);
  assert.equal(h.sent('thread/inject_items').length, 0);
  await h.engine.run(turnInput({ runId: 'run_3', session, system: SYSTEM }).input);
  assert.equal(h.sent('thread/inject_items').length, 1);
  await h.engine.run(turnInput({ runId: 'run_4', session }).input);
  assert.equal(h.sent('thread/inject_items').length, 1);
  assert.equal(h.sent('turn/start').length, 4);
});

test('codex: a server that refuses the item gets the change once as the marked block ahead of the live block', async (t) => {
  const h = codex('error');
  t.after(() => h.engine.dispose());
  const session = await opened(h);
  const records: any[] = [];
  const result = await h.engine.run(turnInput({ runId: 'run_2', session, system: SYSTEM, onRequest: (_boundary: string, body: unknown) => records.push(structuredClone(body)) }).input);
  assert.equal(result.stop, 'done');
  assert.deepEqual(texts(h.sent('turn/start').at(-1).input), [MARKED, LIVE, 'hello']);
  assert.equal(records[0].developer, undefined);
  assert.equal(JSON.stringify(records[0]).split('Short and exact').length - 1, 1, 'once');
});

test('codex: when nobody knows whether the item arrived the thread is not used: no turn', async (t) => {
  const h = codex('silent');
  t.after(() => h.engine.dispose());
  const session = await opened(h);
  const result = await h.engine.run(turnInput({ runId: 'run_2', session, system: SYSTEM }).input);
  assert.equal(result.stop, 'error');
  assert.equal(h.sent('turn/start').length, 1, 'only the first turn');
});

// ------------------------------------------------------------------ Claude Code

test('claude: a resumed session gets the change as its own marked block before the live block, never in the system prompt file', async () => {
  const CALL = { type: 'stream_event', event: { type: 'message_start', message: { usage: { input_tokens: 5 } } } };
  const h = claudeSetup({ turn: (_call, session) => [CALL, { type: 'result', subtype: 'success', is_error: false, result: 'Done.', session_id: session }] });
  const first = await h.engine.run(turnInput({ account: claudeAccount() }).input);
  assert.equal(first.stop, 'done');
  await h.engine.run(turnInput({ account: claudeAccount(), runId: 'run_2', session: first.session, system: SYSTEM }).input);
  const turns = h.cli.of('turn').map(({ child }) => (child.lines.find((line: any) => line.type === 'user') as any).message);
  assert.deepEqual(turns.map((message) => message.role), ['user', 'user'], 'stream-json takes no other role (2.1.352: "Expected message role \'user\', got \'system\'")');
  assert.deepEqual(texts(turns[0].content), [LIVE, 'hello']);
  assert.deepEqual(texts(turns[1].content), [MARKED, LIVE, 'hello']);
  assert.ok(![...h.written.values()].some((text) => text.includes('Short and exact')), 'the system prompt stays as the session began');
});

// ------------------------------------------------------------------ ACP

test('acp: a loaded session gets the change as its marked block before the live block; the system prompt says whose block that is', async () => {
  const { engine, requests } = acpSetup({
    handle: (msg, reply) => {
      if (msg.method !== 'session/load') return false;
      reply.result(null);
      return true;
    },
  });
  const result = await engine.run(turnInput({ session: { ref: 'sess_old', generation: 3 }, system: SYSTEM }).input);
  assert.equal(result.stop, 'done');
  const prompt = requests('session/prompt')[0].params.prompt;
  assert.equal(prompt[0].text, `${MARKED}\n\n${LIVE}`);
  assert.ok(!JSON.stringify(requests('session/load')).includes('Short and exact'), 'ACP takes a system prompt only when a session opens');
  assert.ok(ACP_SYSTEM_PROMPT.includes(`<${SYSTEM_TAG}>`));
  await engine.dispose();
});

// ------------------------------------------------------------------ the one path

test('the registry hands the change on to every engine apart from the live block, through the redactor like every text', async () => {
  const VALUE = 'hunter2-Very-Secret';
  const seen: EngineTurnInput[] = [];
  const engine = { id: 'fake', caps: {}, run: async (input: EngineTurnInput) => { seen.push(input); return { text: 'done', stop: 'done' }; } } as unknown as Engine;
  const engines = new EngineRegistry({ fake: () => engine }, () => (text) => text.split(VALUE).join('secret://sec_1'));
  const base = { runId: 'run_1', agentId: 'ag_1', account: { id: 'acc_1' } as never, model: 'm', effort: 'medium' as const, cwd: 'C:/w', tools: [], input: [], callTool: async () => ({ content: [] }), onEvent: () => undefined, signal: new AbortController().signal };
  await engines.get('fake').run({ ...base, system: { stable: 'S', volatile: 'V', standing: `now: ${VALUE}` } });
  await engines.get('fake').run({ ...base, system: { stable: 'S', volatile: 'V' } });
  assert.deepEqual(seen.map((input) => input.system), [{ stable: 'S', volatile: 'V', standing: 'now: secret://sec_1' }, { stable: 'S', volatile: 'V' }]);
});
