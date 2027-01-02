// The split tools through the real tool registry (fake split service): agents.split hands the service the calling turn's
// facts and tells the agent to end its turn; a refusal says that nothing was split; agents.split_results reads the
// thread's results (a split: its parent's thread); agents.split_tell's stop ends only the agent's own parts. Where the
// tools are offered: tool-facts.test.ts.
// Owns: these assertions only. Never: real engines, timers or sleeps.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import { splitTools, nextText } from '../../../src/runtime/tools/builtin/agents-split.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { agent } from '../chat/harness.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { SplitCreateContext, SplitService } from '../../../src/runtime/contracts/splits.ts';
import type { ModeInfo } from '../../../src/shared/model/knowledge.ts';
import type { SplitGroupView, SplitPartInput, SplitTurn } from '../../../src/shared/model/splits.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';

const MODE = { key: 'general', name: 'General', tools: ['*'] } as unknown as ModeInfo;
const WORKSPACE = 'C:/ws';

function group(id: string, agentId: string, thread: string, titles: string[]): SplitGroupView {
  return {
    id, agentId, parentRunId: 'run_1', thread, goal: 'g', ultra: false, status: 'pending', parts: titles.length, createdAt: 1,
    splits: titles.map((title, index) => ({ id: `spl_${id}_${index + 1}`, groupId: id, agentId, idx: index + 1, of: titles.length, title, brief: 'b', context: 'fork', after: [], worktree: false, status: 'pending', attempts: 0, createdAt: 1, runs: 0 })),
  };
}

function rig(options: { refuse?: string; noService?: boolean; groups?: SplitGroupView[] } = {}) {
  const created: Array<{ ctx: SplitCreateContext; input: { goal: string; parts: SplitPartInput[] } }> = [];
  const asked: Array<{ agentId: string; q: Record<string, unknown> }> = [];
  const stopped: Array<{ q: Record<string, unknown>; by: string }> = [];
  const groups = options.groups ?? [];
  const splits = {
    create(ctx: SplitCreateContext, input: { goal: string; parts: SplitPartInput[] }) {
      if (options.refuse) throw new WorkforceError('bad_request', options.refuse);
      created.push({ ctx, input });
      return group('sgr_1', ctx.agentId, ctx.thread, input.parts.map((part) => part.title));
    },
    results(agentId: string, q: Record<string, unknown>) { asked.push({ agentId, q }); return 'Split results: #1 done.'; },
    list(q: { groupId?: string; agentId?: string; active?: boolean }) {
      return groups.filter((item) => (!q.groupId || item.id === q.groupId) && (!q.agentId || item.agentId === q.agentId));
    },
    stop(q: Record<string, unknown>, by: string) { stopped.push({ q, by }); return q.splitId ? 1 : 2; },
  } as unknown as SplitService;
  const services = {
    modes: { get: () => MODE },
    runs: { item: () => ({ id: 'ri_1' }), updateItem: () => undefined },
    chats: { get: () => undefined },
    db: { get: () => undefined, all: () => [] },
    tasks: { get: () => undefined },
    paths: { workspace: WORKSPACE },
    secrets: { redact: (value: string) => value },
    log: { debug() {}, info() {}, warn() {}, error() {} },
    ...(options.noService ? {} : { splits }),
  } as unknown as RuntimeServices;
  const registry = new Registry({ services: () => services });
  for (const tool of splitTools) registry.register(tool);
  const tom = agent('ag_tom', 'Tom');
  let n = 0;
  const call = async (name: string, args: unknown, extra: Partial<ToolContext> = {}) => {
    const out = await registry.call(name, args, { agent: tom, runId: 'run_1', conversationId: 'conv_1', mode: 'general', signal: new AbortController().signal, status: () => {}, ...extra }, `call_${++n}`);
    const text = out.content.map((part) => ('text' in part ? part.text : '')).join('\n');
    let data: Record<string, any> | undefined;
    try { data = JSON.parse(text); } catch { data = undefined; }
    return { failed: Boolean(out.isError), text, data };
  };
  return { call, created, asked, stopped };
}

const TWO = [{ title: 'Search the docs', brief: 'Find every mention of X.' }, { title: 'Check #1', brief: 'Try to refute part #1.', context: 'brief', model: 'cheap', effort: 'low', after: [1] }];
const SPLIT: SplitTurn = { splitId: 'spl_x', groupId: 'sgr_x', idx: 1, of: 2, title: 't', parentRunId: 'run_p', parentThread: 'conv_parent', parentConversationId: 'conv_parent', context: 'fork', firstTurn: true };

test('create gets the calling turn\'s facts; the result lists the parts and tells the agent to end its turn', async () => {
  const r = rig();
  const origin = { source: 'news', label: 'Task news' };
  const out = await r.call('agents.split', { goal: 'Audit the docs', parts: TWO }, { taskId: 'task_1', origin, mode: 'research' });
  assert.equal(out.failed, false, out.text);
  const [{ ctx, input }] = r.created;
  assert.deepEqual(ctx, { agentId: 'ag_tom', runId: 'run_1', thread: 'main', modeKey: 'research', conversationId: 'conv_1', taskId: 'task_1', origin, cwd: WORKSPACE });
  assert.equal(input.goal, 'Audit the docs');
  assert.deepEqual(input.parts, TWO);
  assert.deepEqual(out.data, {
    ok: true, groupId: 'sgr_1',
    parts: [{ idx: 1, title: 'Search the docs', id: 'spl_sgr_1_1' }, { idx: 2, title: 'Check #1', id: 'spl_sgr_1_2' }],
    next: 'My 2 parts start as soon as this turn ends, so I end it now (a short line to the person fits). Each comes back on its own when it is done: it wakes me, or its result is there at my next step or turn. What a result opens up I hand on at once, while the others still work.',
  });
  assert.match(nextText(1), /^My part starts as soon as this turn ends, so I end it now \(a short line to the person fits\)\. Each comes back on its own when it is done: /);
  assert.equal(nextText(2, true), 'My 2 new parts start now beside me in my group; like mine, their notes and last words go to my origin.');

  // B-083: a part's own call goes to the service with its split (the service adds the parts to its group); the answer lists the new ones.
  const part = await r.call('agents.split', { goal: 'More hands', parts: [TWO[0]] }, { conversationId: undefined, split: SPLIT });
  assert.equal(part.failed, false, part.text);
  assert.deepEqual(r.created[1].ctx.split, SPLIT);
  assert.equal(r.created[1].ctx.thread, 'conv_parent', 'its origin\'s thread');
  assert.match(part.data?.next, /^My new part starts now beside me in my group/);

  await r.call('agents.split', { goal: 'g', parts: TWO }, { conversationId: undefined, taskId: 'task_9' });
  assert.equal(r.created[2].ctx.thread, 'main', 'a chat-free task: the one main thread too');
  assert.ok(!('conversationId' in r.created[2].ctx));
});

test('a refusal of the service says nothing was split; without a split service the agent does the parts itself', async () => {
  const refused = await rig({ refuse: 'You already have 3 active split groups.' }).call('agents.split', { goal: 'g', parts: TWO });
  assert.ok(refused.failed);
  assert.equal(refused.text, 'You already have 3 active split groups. Nothing was split.');
  const missing = await rig({ noService: true }).call('agents.split', { goal: 'g', parts: TWO });
  assert.ok(missing.failed && /not available here/.test(missing.text));
});

test('agents.split_results reads the thread\'s results – a split reads its parent\'s thread', async () => {
  const r = rig();
  const out = await r.call('agents.split_results', { groupId: 'sgr_1', idx: 2 });
  assert.equal(out.text, 'Split results: #1 done.');
  assert.deepEqual(r.asked[0], { agentId: 'ag_tom', q: { groupId: 'sgr_1', idx: 2, thread: 'main', runId: 'run_1' } }, 'FIXES-3 A3: my turn read it, so it is gathered with it');
  await r.call('agents.split_results', {}, { conversationId: undefined, split: SPLIT });
  assert.deepEqual(r.asked[1].q, { thread: 'conv_parent' }, 'a part reading gathers nothing');
  assert.ok((await r.call('agents.split_results', { idx: 0 })).failed, 'idx ≥ 1');
  assert.ok(!(await r.call('agents.split_results', { idx: 101 })).failed, 'a part that stays for days adds helpers past #100');
});

test('agents.split_tell stop ends only the agent\'s own parts: one by number, or every active group of this thread', async () => {
  const mine = group('sgr_a', 'ag_tom', 'main', ['a', 'b']);
  const elsewhere = group('sgr_b', 'ag_tom', 'split:spl_x', ['c']);
  const foreign = group('sgr_c', 'ag_ann', 'main', ['d']);
  const r = rig({ groups: [mine, elsewhere, foreign] });
  const part = await r.call('agents.split_tell', { to: 2, groupId: 'sgr_a', stop: true });
  assert.deepEqual(part.data, { ok: true, groupId: 'sgr_a', told: [{ idx: 2, stopped: true }] });
  assert.deepEqual(r.stopped[0], { q: { splitId: 'spl_sgr_a_2' }, by: 'ag_tom' });
  const theirs = await r.call('agents.split_tell', { to: 1, groupId: 'sgr_c', stop: true });
  assert.ok(theirs.failed && /no split group sgr_c/.test(theirs.text), 'another agent\'s group');
  assert.ok((await r.call('agents.split_tell', { to: 5, groupId: 'sgr_a', stop: true })).failed, 'no such part');
  const before = r.stopped.length;
  assert.deepEqual((await r.call('agents.split_tell', { to: 'all', stop: true })).data, { ok: true, stopped: 2 });
  assert.deepEqual(r.stopped.slice(before).map((entry) => entry.q), [{ groupId: 'sgr_a' }], 'only this thread\'s own groups');
});
