// The core tool set at turn level:
// - over the real chat store, context service and session rows with a Codex-like engine: every turn – resumed or fresh –
//   is offered the same core set, so a session's tools and prompt key never move by use (no learned tools, 14.12.2026);
// - a tools.call counts (progress, the human.ask must-see rule) and shows as the tool it runs (turn-attempt);
// - B-080: effectful leaves out Codex code mode's native exec/wait wrapper (its nested calls count on their own).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture, model } from '../context/fixture.ts';
import { account } from '../models/harness.ts';
import { setup as turnSetup } from './fixture.ts';
import { TurnExecutor } from '../../../src/runtime/agents/turn.ts';
import { SessionStore } from '../../../src/runtime/agents/sessions.ts';
import { promptKey } from '../../../src/runtime/agents/session-key.ts';
import { planTurn } from '../../../src/runtime/agents/turn-prepare.ts';
import { runAttempt } from '../../../src/runtime/agents/turn-attempt.ts';
import { effectful } from '../../../src/runtime/agents/turn-types.ts';
import { GENERAL_MODE } from '../../../src/runtime/modes/service.ts';
import type { Engine, EngineCaps, EngineTurnInput, EngineTurnResult } from '../../../src/runtime/engines/types.ts';
import type { ToolSpec } from '../../../src/runtime/tools/types.ts';
import type { ModelInfo, RouteDecision } from '../../../src/shared/model/providers.ts';

const spec = (name: string): ToolSpec => ({ name, description: name, inputSchema: { type: 'object' } });
const ALL = ['media.image', 'schedules.remind', 'tasks.list', 'tools.call', 'tools.find'];
const CORE = ['tasks.list', 'tools.call', 'tools.find'];

function setup(sessions = true) {
  const f = fixture();
  const s = f.services;
  const vic = f.vid;
  const chat = f.chats.create({ title: 'Desk', agentIds: [vic.id], createdBy: 'human' });
  const calls: EngineTurnInput[] = [];
  const state: { reply?: (input: EngineTurnInput) => Partial<EngineTurnResult> | undefined; sessions: number } = { sessions: 0 };
  const caps: EngineCaps = { sessions, dynamicTools: true, mcp: false, images: false, rebase: true, structured: false, ownTools: true };
  const engine = {
    id: 'codex', caps,
    async run(input: EngineTurnInput): Promise<EngineTurnResult> {
      calls.push(input);
      const session = sessions ? input.session ?? { ref: `codex-s${++state.sessions}`, generation: 1 } : undefined;
      return { text: `answer ${calls.length}`, stop: 'done', ...(session ? { session } : {}), ...state.reply?.(input) };
    },
  } as unknown as Engine;
  const models = new Map<string, ModelInfo>([['codex:sol', model('codex:sol', 'frontier', 'GPT Sol')]]);
  const route: RouteDecision = { modelId: 'codex:sol', engine: 'codex', accountId: 'acc_codex', effort: 'medium', category: 'chat', reason: 'test', by: 'rules', alternatives: [] };
  const acc = account('acc_codex', 'codex', { limits: { windows: [{ name: 'weekly', windowMinutes: 10080, usedPercent: 10 }], readAt: Date.now() } });
  Object.assign(s, {
    modes: { get: (key: string) => { if (key !== GENERAL_MODE.key) throw new Error(`unknown mode ${key}`); return GENERAL_MODE; }, list: () => [GENERAL_MODE] },
    router: { route: async () => route },
    engines: { get: () => engine },
    accounts: { get: (id: string) => (id === acc.id ? acc : undefined), markLimited: () => {}, updateLimits: () => {} },
    catalog: { get: (id: string) => models.get(id), list: () => [...models.values()] },
    tools: {
      get: () => undefined,
      specsFor: () => ALL.map(spec),
      // The registry's rule (registry.ts offerFor): the core set the mode allows, in specsFor order.
      offerFor: () => ALL.filter((name) => CORE.includes(name)).map(spec),
      call: async () => ({ content: [{ type: 'text', text: 'ok' }] }),
    },
  });
  let runs = 0;
  const store = new SessionStore(f.db);
  return {
    ...f, vic, chat, calls, state, store,
    send: (body: string) => f.chats.send({ conversationId: chat.id, body, authorId: 'human' }),
    turn: () => new TurnExecutor(() => s).execute({
      runId: `run_${++runs}`, agentId: vic.id, conversationId: chat.id, reason: 'message', notes: [],
      signal: new AbortController().signal, control: { lastSeq: 0, steeredSeq: 0 },
    }),
    binding: () => store.get(vic.id, 'main', 'codex'),
  };
}

const toolsOf = (input: EngineTurnInput | undefined) => (input?.tools ?? []).map((tool) => tool.name);
const keyOf = (input: EngineTurnInput) => promptKey(input.system);

test('every turn, resumed or fresh, is offered the same core set', async () => {
  const h = setup();
  h.send('Hello');
  assert.equal((await h.turn()).status, 'done');
  assert.deepEqual(toolsOf(h.calls[0]), CORE);
  h.state.reply = () => ({ contextTokens: 170_000 }); // this turn fills the session past the renewal limit
  h.send('Draw a logo');
  await h.turn();
  assert.equal(h.calls[1].session?.ref, 'codex-s1', 'resumed');
  assert.deepEqual(toolsOf(h.calls[1]), CORE);
  assert.equal(keyOf(h.calls[1]), h.binding()?.promptKey, 'the resumed session keeps its prompt key');
  h.state.reply = undefined;
  h.send('Another one');
  await h.turn();
  assert.equal(h.calls[2].session, undefined, 'the context renewal starts a fresh session');
  assert.deepEqual(toolsOf(h.calls[2]), CORE, 'with the same tools');
});
test('an edited SYSTEM.md reaches a Codex agent on its next turn: that turn starts a new session, the one after resumes it', async () => {
  const h = setup();
  h.send('Hello');
  await h.turn();
  h.org.add({ ...h.vic, instructions: 'Prefer long cuts from now on.' });
  h.send('Cut the trailer');
  await h.turn();
  assert.equal(h.calls[1].session, undefined, 'a loaded thread would go on with the prompt it started with');
  assert.ok(h.calls[1].system.stable.includes('Prefer long cuts from now on.'));
  assert.equal(h.binding()?.ref, 'codex-s2');
  h.send('And the teaser');
  await h.turn();
  assert.equal(h.calls[2].session?.ref, 'codex-s2', 'nothing changed since: it goes on');
});

test('a tools.call counts and shows as the tool it runs (progress, asking the person)', async () => {
  const h = turnSetup({ dynamicTools: true });
  const statuses: string[] = [];
  const called: string[] = [];
  Object.assign(h.services, {
    tools: {
      ...h.services.tools,
      get: (name: string) => ({ category: name === 'tools.call' ? 'read' : name === 'human.ask' ? 'think' : 'write_local' }),
      call: async (name: string) => { called.push(name); return { content: [{ type: 'text', text: 'ok' }] }; },
    },
  });
  const request = { ...h.request({ runId: 'run_tc' }), onStatus: (note: string) => statuses.push(note) };
  const plan = (await planTurn(h.services, request))!;
  h.state.script = async (input) => {
    input.onEvent({ type: 'tool_start', callId: 'call_1', name: 'tools.call', args: { name: 'files.write', args: { path: 'notes.md', content: 'x' } }, own: false });
    await input.callTool('tools.call', { name: 'files.write', args: { path: 'notes.md', content: 'x' } }, 'call_1');
    input.onEvent({ type: 'tool_start', callId: 'toolu_2', name: 'tools.call', args: { name: 'human__ask', args: { title: 'Which logo?' } }, own: false });
    input.onEvent({ type: 'tool_end', callId: 'toolu_2', ok: true, summary: 'asked' });
    return { text: 'Asked.', stop: 'done' };
  };
  const attempt = await runAttempt(h.services, plan, h.routed(), request, undefined);
  assert.deepEqual(attempt.tools?.map((use) => [use.name, use.category, use.ok]), [['files.write', 'write_local', true], ['human.ask', 'think', true]]);
  assert.deepEqual(called, ['tools.call'], 'the registry gets the tools.call (it unwraps it)');
  assert.equal(attempt.tools!.some(effectful), true, 'a write through tools.call counts as progress');
  assert.ok(!statuses.some((note) => /tools\.call/.test(note)), `the status names the real step: ${statuses.join(' | ')}`);
});

test('B-080: Codex code mode\'s script wrapper is no work in itself – the calls it makes count', () => {
  assert.equal(effectful({ name: 'exec', native: true, ok: true }), false, 'a script that only read');
  assert.equal(effectful({ name: 'wait', native: true }), false);
  assert.equal(effectful({ name: 'shell', native: true, ok: true }), true, 'its nested shell is journaled as its own call');
  assert.equal(effectful({ name: 'apply_patch', native: true }), true);
  assert.equal(effectful({ name: 'files.read', native: false, category: 'read' }), false);
  assert.equal(effectful({ name: 'files.write', native: false, category: 'write_local' }), true);
  assert.equal(effectful({ name: 'tasks.update', native: false, category: 'think' }), true, 'task work stays work (tasks.*)');
  assert.equal(effectful({ name: 'exec', native: false, category: 'write_local' }), true, 'only the native wrapper name');
});

