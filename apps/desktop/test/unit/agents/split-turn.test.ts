// B-057 turn pipeline for splits (agents/split-turn.ts and its one-line hooks in turn-prepare, turn-attempt, turn-finish,
// turn.ts; context/split-section.ts in the volatile prompt): a split's turn runs on its thread split:<id>, never moves the
// parent's chat cursor or posts, stays internal, books its cost on the parent agent, gets the
// 'split' section; a person's message that suggested Ultra carries its note into the
// agent's own turn (no standing Ultra section, owner 30.10.2026); an agent's own turn gets its
// settled splits' results block, gathered only when it ends done; a split's first turn is seeded once. Real chats, run
// journal, context and turn executor; a recording engine, router and split service. Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fixture, model } from '../context/fixture.ts';
import { account } from '../models/harness.ts';
import { TurnExecutor } from '../../../src/runtime/agents/turn.ts';
import { SessionStore } from '../../../src/runtime/agents/sessions.ts';
import { recordStart, STANDING_CHANGED } from '../../../src/runtime/agents/stable-delta.ts';
import { planTurn } from '../../../src/runtime/agents/turn-prepare.ts';
import { ModeLibrary } from '../../../src/runtime/modes/service.ts';
import { PART_STANDS, ULTRA_NOTE } from '../../../src/runtime/context/split-section.ts';
import { NOTHING_BACK, turnEndedEarly } from '../../../src/runtime/agents/split-turn.ts';
import { applyFold, foldPending, readFold } from '../../../src/runtime/agents/compact.ts';
import { journalAnswer } from '../../../src/runtime/agents/publishing.ts';
import { FROM_HANDOVER } from '../../../src/runtime/splits/ended.ts';
import { DID_LEAD } from '../../../src/runtime/splits/bounded.ts';
import { TOLD_ITEM } from '../../../src/runtime/splits/results.ts';
import { SplitServiceImpl } from '../../../src/runtime/splits/service.ts';
import { SplitRepo } from '../../../src/runtime/store/splits.ts';
import { WakeQueueImpl } from '../../../src/runtime/wakes/queue.ts';
import type { Agent } from '../../../src/shared/model/org.ts';
import type { RouteRequest, RuntimeServices, SplitService } from '../../../src/runtime/contracts.ts';
import type { SplitRunEnd } from '../../../src/runtime/contracts/splits.ts';
import type { Engine, EngineCaps, EngineForkInput, EngineTurnInput, EngineTurnResult } from '../../../src/runtime/engines/types.ts';
import type { RouteDecision } from '../../../src/shared/model/providers.ts';
import type { TurnControl } from '../../../src/runtime/agents/turn-types.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { splitThread, type SplitGroupView, type SplitTurn, type SplitView } from '../../../src/shared/model/splits.ts';

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

function setup(caps: Partial<EngineCaps> = {}) {
  const f = fixture();
  const s = f.services;
  const agentId = f.vid.id;
  const chat = f.chats.create({ title: 'Launch video', agentIds: [agentId], createdBy: 'human' });
  const inputs: EngineTurnInput[] = [];
  const state: { stop: EngineTurnResult['stop']; text?: string; costUsd?: number; sameRef?: boolean; onRun?: (input: EngineTurnInput) => Promise<unknown> } = { stop: 'done' };
  const toolCtxs: ToolContext[] = [];
  const engineCaps: EngineCaps = { sessions: false, dynamicTools: false, mcp: false, images: false, rebase: false, structured: false, ownTools: false, ...caps } as EngineCaps;
  const forks: EngineForkInput[] = [];
  const engine = {
    id: 'claude', caps: engineCaps,
    async fork(input: EngineForkInput) { forks.push(input); return { ref: `fork_${forks.length}`, generation: 1 }; },
    async run(input: EngineTurnInput): Promise<EngineTurnResult> {
      inputs.push(input);
      await state.onRun?.(input);
      return {
        text: state.text ?? 'Part done: three cuts.', stop: state.stop, usage: { inputTokens: 100, outputTokens: 20, costUsd: state.costUsd ?? 0.12 },
        ...(state.stop === 'error' ? { error: { code: 'internal', message: 'boom' } } : {}),
        ...(engineCaps.sessions ? { session: { ref: state.sameRef && input.session ? input.session.ref : `sess_${inputs.length}`, generation: 1 } } : {}),
      } as EngineTurnResult;
    },
  } as unknown as Engine;
  const opus = { ...model('claude:opus', 'frontier', 'Claude Opus'), provider: 'anthropic' as const, engine: 'claude' as const, accounts: ['acc_api'] };
  const route: RouteDecision = { modelId: opus.id, engine: 'claude', accountId: 'acc_api', effort: 'medium', category: 'chat', reason: 'test', by: 'rules', alternatives: [] };
  const acc = account('acc_api', 'anthropic'); // pay-per-use: its charge is spend of the agent
  const routes: RouteRequest[] = [];
  const spends: Array<{ agentId: string; ref?: string }> = [];
  const before = s.settings.get(); // 30.11.2026: the pay-per-use account runs only with paid use allowed
  Object.assign(s, {
    settings: { get: () => ({ ...before, routing: { ...before.routing, allowPaidFallback: true } }) },
    router: { route: async (request: RouteRequest) => { routes.push(request); return route; } },
    engines: { get: () => engine },
    accounts: { get: (id: string) => (id === acc.id ? acc : undefined), markLimited: () => {}, markUnavailable: () => {}, updateLimits: () => {} },
    catalog: { get: (id: string) => (id === opus.id ? opus : undefined), list: () => [opus] },
    tools: { get: () => undefined, specsFor: () => [], call: async (_name: string, _args: unknown, ctx: ToolContext) => { toolCtxs.push(ctx); return { content: [{ type: 'text', text: 'ok' }] }; } },
  });
  Object.assign(s, { spend: { record: (input: { agentId: string; ref?: string }) => { spends.push({ agentId: input.agentId, ref: input.ref }); } } });

  // The parent's run that split (its model and effort are the parts' 'same').
  s.runs.start({ id: 'run_parent', agentId, conversationId: chat.id, trigger: 'message' });
  s.runs.finish('run_parent', { status: 'done', endedAt: f.clock.now(), model: opus.id, effort: 'high', engine: 'claude' });

  const view = (idx: number, title: string): SplitView => ({
    id: `sp_${idx}`, groupId: 'sg_1', agentId, idx, of: 3, title, brief: `Brief ${idx}`, context: 'brief', after: [], worktree: false,
    status: 'running', attempts: 1, createdAt: 0, runs: 0,
  });
  const group: SplitGroupView = {
    id: 'sg_1', agentId, parentRunId: 'run_parent', conversationId: chat.id, thread: chat.id, goal: 'Cut the launch video', ultra: false,
    status: 'running', parts: 3, createdAt: 0, splits: [view(1, 'Intro'), view(2, 'Middle section'), view(3, 'Outro')],
  };
  const calls = {
    ends: [] as Array<{ splitId: string; end: SplitRunEnd }>, gathered: [] as Array<{ runId: string; splitIds: string[] }>,
    after: [] as Array<{ runId: string; status: string }>, asked: [] as string[],
    pending: undefined as { splitIds: string[]; text: string } | undefined, askedRuns: [] as Array<string | undefined>,
  };
  s.splits = {
    get: (id: string) => { const split = group.splits.find((item) => item.id === id); return split ? { split, group } : undefined; },
    pendingResults: (_agentId: string, thread: string, runId?: string) => { calls.asked.push(thread); calls.askedRuns.push(runId); return calls.pending; },
    markGathered: (runId: string, splitIds: string[]) => { calls.gathered.push({ runId, splitIds }); },
    afterParentTurn: (runId: string, status: string) => { calls.after.push({ runId, status }); },
    onSplitRunEnd: (splitId: string, end: SplitRunEnd) => { calls.ends.push({ splitId, end }); },
  } as unknown as SplitService;


  const splitTurn = (extra: Partial<SplitTurn> = {}): SplitTurn => ({
    splitId: 'sp_2', groupId: 'sg_1', idx: 2, of: 3, title: 'Middle section', parentRunId: 'run_parent', parentThread: chat.id,
    parentConversationId: chat.id, context: 'brief', firstTurn: true,
    // B-080: a fork part carries the session its parent's splitting turn ended with (recorded when the group started)
    ...(extra.context === 'fork' ? { parentSession: { engine: 'claude' as const, accountId: 'acc_api', ref: 'parent_sess', contextTokens: 1000 } } : {}),
    ...extra,
  });
  const executor = new TurnExecutor(() => s);
  const runSplit = (runId: string, split = splitTurn(), control: TurnControl = { lastSeq: 0, steeredSeq: 0 }) => executor.execute({
    runId, agentId, reason: 'split', split, notes: [{ text: 'Your part #2: cut the middle section to 40 seconds.', at: 0 }],
    signal: new AbortController().signal, control,
  });
  const runOwn = (runId: string) => {
    f.chats.send({ conversationId: chat.id, body: 'How is the video coming along?', authorId: 'human' });
    return executor.execute({ runId, agentId, conversationId: chat.id, reason: 'message', notes: [], signal: new AbortController().signal, control: { lastSeq: 0, steeredSeq: 0 } });
  };
  const cursor = () => f.chats.members(chat.id).find((member) => member.memberId === agentId)?.readSeq ?? 0;
  return { ...f, s, agentId, chat, inputs, forks, state, toolCtxs, routes, spends, calls, group, splitTurn, runSplit, runOwn, cursor, opus };
}

test('a part whose saved mode was deleted runs in its agent’s current mode; general only when it was split in general', async () => {
  const h = setup();
  const data = mkdtempSync(path.join(os.tmpdir(), 'wf-split-mode-'));
  try {
    const modes = new ModeLibrary({ data, resources: path.resolve('resources'), clock: h.clock });
    h.s.modes = modes;
    modes.save({ key: 'retired', description: 'Client work', instructions: 'Use EUR.' });
    h.s.org.get(h.agentId)!.mode = 'writing';
    const planned = async (modeKey: string) => (await planTurn(h.s, {
      runId: 'run_s2', agentId: h.agentId, reason: 'split', split: h.splitTurn({ modeKey }), notes: [],
      signal: new AbortController().signal, control: { lastSeq: 0, steeredSeq: 0 },
    }))?.mode.key;
    assert.equal(await planned('retired'), 'retired');
    modes.remove('retired');
    assert.equal(await planned('retired'), 'writing');
    assert.equal(await planned('general'), 'general');
  } finally { rmSync(data, { recursive: true, force: true }); }
});

test('a split turn runs on its own thread, internal: no cursor, no post; cost and model stats on its parent agent', async () => {
  const h = setup();
  h.chats.send({ conversationId: h.chat.id, body: 'Please cut the launch video.', authorId: 'human' });
  const cursorBefore = h.cursor();
  const messagesBefore = h.chats.messages(h.chat.id, { limit: 200 }).length;
  const outcome = await h.runSplit('run_s2');
  await tick();
  await tick();
  assert.equal(outcome.status, 'done');
  const run = h.s.runs.get('run_s2');
  assert.equal(run?.splitId, 'sp_2');
  assert.equal(run?.conversationId, undefined);
  assert.equal(run?.trigger, 'split');
  assert.equal(h.cursor(), cursorBefore, 'the parent chat cursor never moves');
  assert.equal(h.chats.messages(h.chat.id, { limit: 200 }).length, messagesBefore, 'nothing posted in the chat');
  const answer = h.s.runs.items('run_s2').find((item) => item.name === 'Answer');
  assert.equal(answer?.data.visibility, 'internal');
  assert.equal(answer?.data.text, 'Part done: three cuts.');
  assert.deepEqual(h.spends, [{ agentId: h.agentId, ref: 'run_s2' }], 'cost booked on the parent agent');
  assert.deepEqual(h.calls.ends, [{ splitId: 'sp_2', end: { runId: 'run_s2', status: 'done' } }]);
  assert.deepEqual(h.calls.after, [], 'a split turn is no parent turn');
  assert.deepEqual(h.calls.asked, [], 'a split never gets split results');
  // Its input: the brief; its route, without a chat: a part that names no model starts on its origin's model and effort.
  assert.match(String(h.inputs[0].input[0].type === 'text' ? h.inputs[0].input[0].text : ''), /cut the middle section to 40 seconds/);
  assert.equal(h.routes[0].conversationId, undefined);
  assert.deepEqual([h.routes[0].model, h.routes[0].on, h.routes[0].effort], [undefined, h.opus.id, 'high'], 'nobody named a model: it stays on its origin\'s');
});

test('the volatile split section is there; the agent\'s own turn has none', async () => {
  const h = setup();
  await h.runSplit('run_s2');
  const volatile = h.inputs[0].system.volatile;
  // B-083: design/principle.md "Ultra PART" with the piece and the whole filled in – no bans.
  assert.match(volatile, /## My part #2 of 3\nThis turn is a part of me that owns .?Middle section.? \(the whole: Cut the launch video\); my origin and my other parts carry the rest\./);
  assert.match(volatile, /I tell them as soon as I see it \(`agents\.split_tell`\)\. My result goes back to my origin the moment I end, also while my other parts still work: finished, with what shows it, or not finished, with what is missing\. My last step is `agents\.split_tell` \{to: "origin", end, text\}: .* What a chat should see now I post there myself\./);
  assert.match(volatile, /My other parts: #1 Intro; #3 Outro\./);
  assert.doesNotMatch(volatile, /I post nothing in chats|main self|Splitting again/);
  assert.match(volatile, /so I keep to the files of my part/);
  assert.doesNotMatch(volatile, /## Ultra/);
  await h.runOwn('run_own');
  assert.doesNotMatch(h.inputs[1].system.volatile, /## My part #/);
});

test('owner 07.12.2026: a part runs on its agent\'s whole system prompt – the same stable text as its own turn, How I work included – and its part section says that holds', async () => {
  const h = setup();
  await h.runSplit('run_s2');
  await h.runOwn('run_own');
  const [part, own] = h.inputs;
  assert.ok(part.system.stable.length > 1000, 'a part has our stable prompt, not an empty one (an empty one would leave the engine on its own default prompt)');
  assert.equal(part.system.stable, own.system.stable, 'byte for byte the stable prompt of the agent\'s own turn');
  for (const section of ['# Autark', '# Me', '# How I work', '## Getting it done', '## What cannot be undone']) assert.ok(part.system.stable.includes(section), section);
  assert.ok(part.system.volatile.includes(PART_STANDS), 'the part section says my standing text holds here whole');
  assert.match(PART_STANDS, /^All of my standing text holds here as in my own turns/);
  assert.ok(!own.system.volatile.includes(PART_STANDS), 'the agent\'s own turn has no part section');
});

test('Ultra suggested on a message: its note reaches the agent\'s own turn with that message only; no standing Ultra section', async () => {
  const h = setup();
  const text = (index: number) => h.inputs[index].input.map((part) => (part.type === 'text' ? part.text : '')).join('\n');
  await h.runOwn('run_plain');
  assert.equal(text(0).includes(ULTRA_NOTE), false, 'a plain message has no note');
  h.chats.send({ conversationId: h.chat.id, body: 'Review all six documents for contradictions.', authorId: 'human', meta: { ultra: true } });
  await h.runOwn('run_ultra');
  assert.ok(text(1).includes(`Review all six documents for contradictions. ${ULTRA_NOTE}`), text(1));
  assert.equal(text(1).split(ULTRA_NOTE).length, 2, 'only on the message that suggested it');
  for (const input of h.inputs) assert.doesNotMatch(input.system.volatile, /## Ultra/);
  await h.runSplit('run_s2');
  assert.equal(text(2).includes(ULTRA_NOTE), false, 'a split gets its brief, not the note');
});

test('settled splits\' results join the agent\'s own turn input; gathered only when that turn ends done', async () => {
  const h = setup();
  h.calls.pending = { splitIds: ['spl_1', 'spl_2'], text: 'Split results – Cut the launch video:\n#1 Intro: done – 12 s.\n#2 Middle section: done – three cuts.' };
  await h.runOwn('run_first');
  h.state.stop = 'error';
  await h.runOwn('run_failed');
  const failedInput = h.inputs[1].input[0];
  assert.match(failedInput.type === 'text' ? failedInput.text : '', /Split results – Cut the launch video/);
  h.state.stop = 'done';
  await h.runOwn('run_done');
  const doneInput = h.inputs[2].input[0];
  assert.match(doneInput.type === 'text' ? doneInput.text : '', /#2 Middle section: done – three cuts\./);
  assert.deepEqual(h.calls.asked, ['main', 'main', 'main'], 'asked for the turn\'s own thread');
  assert.deepEqual(h.calls.gathered, [{ runId: 'run_first', splitIds: ['spl_1', 'spl_2'] }, { runId: 'run_done', splitIds: ['spl_1', 'spl_2'] }], 'never for the failed turn');
  assert.deepEqual(h.calls.after, [
    { runId: 'run_first', status: 'done' }, { runId: 'run_failed', status: 'failed' }, { runId: 'run_done', status: 'done' },
  ]);
});

test('a failed split run is retryable while its effects are known; a split ends nothing for its parent', async () => {
  const h = setup();
  h.state.stop = 'error';
  const outcome = await h.runSplit('run_s2');
  assert.equal(outcome.status, 'failed');
  assert.deepEqual(h.calls.ends, [{ splitId: 'sp_2', end: { runId: 'run_s2', status: 'failed', retryable: true, error: 'boom' } }]);
  assert.deepEqual(h.calls.after, []);
});

test('a split\'s calls carry ToolContext.split without a chat; it works in its group\'s folder unless it has its own', async () => {
  const h = setup();
  h.group.cwd = 'C:/work/video';
  h.state.onRun = (input) => input.callTool('files.read', { path: 'cut.md' }, 'call_1');
  await h.runSplit('run_s2');
  assert.equal(h.toolCtxs.length, 1);
  assert.equal(h.toolCtxs[0].split?.splitId, 'sp_2');
  assert.equal(h.toolCtxs[0].split?.parentConversationId, h.chat.id);
  assert.equal(h.toolCtxs[0].conversationId, undefined, 'a split never acts in the chat itself');
  assert.equal(h.inputs[0].cwd, 'C:/work/video', "the group's folder (the parent's at the split)");
  await h.runSplit('run_s2b', h.splitTurn({ cwd: 'C:/work/wt-2' }));
  assert.equal(h.inputs[1].cwd, 'C:/work/wt-2', 'its own worktree');
  await h.runOwn('run_own');
  assert.equal(h.toolCtxs[2].split, undefined, "the agent's own turn carries no split");
});

test('a split cut by a shutdown runs again (S14); the person\'s Stop ends it stopped', async () => {
  const h = setup();
  h.state.stop = 'interrupted';
  await h.runSplit('run_cut', h.splitTurn(), { lastSeq: 0, steeredSeq: 0, stopKind: 'shutdown' });
  await h.runSplit('run_stop', h.splitTurn(), { lastSeq: 0, steeredSeq: 0, stopKind: 'human' });
  assert.deepEqual(h.calls.ends, [
    { splitId: 'sp_2', end: { runId: 'run_cut', status: 'failed', retryable: true, error: 'The runtime stopped while the split ran.' } },
    { splitId: 'sp_2', end: { runId: 'run_stop', status: 'stopped' } },
  ]);
});

test('a split\'s first turn is seeded once (here: a native fork) and bound under its own thread; the next turn resumes it', async () => {
  const h = setup({ sessions: true, fork: true });
  const store = new SessionStore(h.s.db);
  // The parent's own session in its chat, on the worker's engine and account: the fork source (splits/fork.ts).
  store.save({ agentId: h.agentId, conversationId: h.chat.id, engine: 'claude', accountId: 'acc_api', ref: 'parent_sess', generation: 1, cursorSeq: 0, contextTokens: 1000, updatedAt: 0 });
  await h.runSplit('run_s2', h.splitTurn({ context: 'fork' }));
  assert.deepEqual(h.forks.map((fork) => fork.parentRef), ['parent_sess'], 'seedSplitSession ran once for the first turn');
  assert.equal(h.inputs[0].session?.ref, 'fork_1', 'the turn runs on the bound fork');
  assert.equal(store.get(h.agentId, 'split:sp_2', 'claude')?.ref, 'sess_1', 'kept under split:<id>');
  assert.equal(store.get(h.agentId, h.chat.id, 'claude')?.ref, 'parent_sess', 'the parent\'s binding is untouched');
  await h.runSplit('run_s2b', h.splitTurn({ context: 'fork' })); // firstTurn still set: a binding exists, so no second seed
  assert.equal(h.forks.length, 1);
  assert.equal(h.inputs[1].session?.ref, 'sess_1', 'resumed');
  await h.runSplit('run_s3', h.splitTurn({ splitId: 'sp_3', idx: 3, title: 'Outro', context: 'fork', firstTurn: false }));
  assert.equal(h.forks.length, 1, 'not a first turn: no seed');
  assert.equal(h.inputs[2].session, undefined);
});

test('a fork part that wrote a handover starts from it on an engine without its session, not from its parent again; one that only hid an item still gets its parent', async () => {
  const again = async (change: Parameters<typeof applyFold>[3], items: Parameters<typeof applyFold>[4]) => {
    const h = setup({ sessions: true, fork: true });
    const store = new SessionStore(h.s.db);
    store.save({ agentId: h.agentId, conversationId: h.chat.id, engine: 'claude', accountId: 'acc_api', ref: 'parent_sess', generation: 1, cursorSeq: 0, contextTokens: 1000, updatedAt: 0 });
    h.state.onRun = async () => { applyFold(h.s.db, h.agentId, splitThread('sp_2'), change, items, h.clock.now()); };
    await h.runSplit('run_first', h.splitTurn({ context: 'fork' }));
    assert.equal(h.forks.length, 1);
    h.state.onRun = undefined;
    store.remove(h.agentId, splitThread('sp_2'), 'claude'); // as when its session is on another engine
    await h.runSplit('run_again', h.splitTurn({ context: 'fork' }));
    return { forks: h.forks.length, session: h.inputs[1].session?.ref, input: JSON.stringify(h.inputs[1].input) };
  };
  const own = await again({ handover: 'Cut the middle section. Next: the third cut. '.repeat(8) }, []);
  assert.deepEqual([own.forks, own.session], [1, undefined], 'no second fork: a new session');
  assert.equal(own.input.split('Next: the third cut.').length - 1, 8, `its handover, once\n${own.input}`);
  const hid = await again({ hide: ['item_1'] }, [{ id: 'item_1', at: 0 }]);
  assert.deepEqual([hid.forks, hid.session], [2, 'fork_2']);
});

test('a fork part that hid an item, worked on another engine and comes back has both: its parent\'s context and its own work', async () => {
  const h = setup({ sessions: true, fork: true });
  const store = new SessionStore(h.s.db);
  store.save({ agentId: h.agentId, conversationId: h.chat.id, engine: 'claude', accountId: 'acc_api', ref: 'parent_sess', generation: 1, cursorSeq: 0, contextTokens: 1000, updatedAt: 0 });
  const thread = splitThread('sp_2');
  const engine = h.s.engines.get('claude') as { id: string };
  const pending = () => foldPending(readFold(h.s.db, h.agentId, thread));
  h.state.onRun = async () => { applyFold(h.s.db, h.agentId, thread, { hide: ['item_1'] }, [{ id: 'item_1', at: 0 }], h.clock.now()); };
  await h.runSplit('run_first', h.splitTurn({ context: 'fork' }));
  h.state.onRun = undefined;
  assert.ok(pending());

  engine.id = 'codex';
  h.state.text = 'The middle section runs 38 seconds now.';
  for (let turn = 1; pending() && turn < 4; turn++) await h.runSplit(`run_away_${turn}`, h.splitTurn({ context: 'fork' }));
  assert.ok(!pending(), 'a session there took the compaction up');
  assert.equal(store.get(h.agentId, thread, 'claude'), undefined, 'its session here is from before it');

  engine.id = 'claude';
  const forks = h.forks.length;
  await h.runSplit('run_back', h.splitTurn({ context: 'fork' }));
  const back = h.inputs.at(-1)!;
  assert.deepEqual([h.forks.length - forks, back.session?.ref], [1, `fork_${h.forks.length}`], 'a copy of its parent\'s session');
  assert.match(JSON.stringify(back.input), /The middle section runs 38 seconds now\./, 'with what it did on the other engine');
});

for (const failedFirst of [false, true]) {
  test(`a native fork replaces an inherited catalogue even when empty (failed first read: ${failedFirst})`, async () => {
    const h = setup({ sessions: true, fork: true });
    h.state.sameRef = true;
    const parent = { agentId: h.agentId, conversationId: h.chat.id, engine: 'claude' as const };
    new SessionStore(h.s.db).save({ ...parent, accountId: 'acc_api', ref: 'parent_sess', generation: 1, cursorSeq: 0, contextTokens: 1000, updatedAt: 0 });
    let failed = failedFirst;
    const { context } = h.s;
    const prompt: typeof context.prompt = (input) => ({
      ...context.prompt(input), sections: failed ? [{ name: 'skills', text: '', failed: true }] : [],
    });
    Object.assign(h.s, { context: Object.create(context, { prompt: { value: prompt } }) });
    const once = async () => {
      await h.runSplit('run_fork_' + h.inputs.length, h.splitTurn({ context: 'fork' }));
      const turn = h.inputs.at(-1)!;
      assert.equal(turn.session?.ref, 'fork_1');
      return turn.system.live!.own;
    };
    if (failed) assert.doesNotMatch(await once(), /No skills are available/);
    failed = false;
    assert.match(await once(), /No skills are available/);
    assert.doesNotMatch(await once(), /No skills are available/);
  });
}

test('a native fork hears what changed in the standing text since its parent\'s session began: it replays that prompt', async () => {
  const h = setup({ sessions: true, fork: true });
  const parent = { agentId: h.agentId, conversationId: h.chat.id, engine: 'claude' as const };
  new SessionStore(h.s.db).save({ ...parent, accountId: 'acc_api', ref: 'parent_sess', generation: 1, cursorSeq: 0, contextTokens: 1000, updatedAt: 0 });
  recordStart(h.s.db, parent, 'parent_sess', { identity: '# Autark\nWe write Latin.' }, 0);
  await h.runSplit('run_s2', h.splitTurn({ context: 'fork' }));
  const { standing = '', volatile } = h.inputs[0].system;
  assert.ok(standing.startsWith(STANDING_CHANGED) && standing.includes('was: We write Latin.'));
  assert.ok(!volatile.includes(STANDING_CHANGED), 'apart from the live block: the engine sends it as the system\'s own message');
});

test('FIXES-3 B1: a native fork carries its parent\'s running cost total (Claude Code, measured 18.11.2026) – the part\'s first turn stores only its own cost', async () => {
  const h = setup({ sessions: true, fork: true });
  const store = new SessionStore(h.s.db);
  store.save({ agentId: h.agentId, conversationId: h.chat.id, engine: 'claude', accountId: 'acc_api', ref: 'parent_sess', generation: 1, cursorSeq: 0, contextTokens: 1000, updatedAt: 0 });
  store.setCostTotal(h.agentId, h.chat.id, 'claude', { ref: 'parent_sess', usd: 0.237647 });
  Object.assign(h.state, { sameRef: true, costUsd: 0.249378 }); // the CLI's total for the fork: its parent's 0.237647 and its own request
  await h.runSplit('run_s2', h.splitTurn({ context: 'fork' }));
  assert.equal(h.inputs[0].session?.ref, 'fork_1');
  assert.equal(h.s.runs.get('run_s2')?.costUsd, 0.011731, 'its own share, not the parent\'s session');
  assert.deepEqual(store.get(h.agentId, 'split:sp_2', 'claude')?.costTotal, { ref: 'fork_1', usd: 0.249378 });
  assert.deepEqual(store.get(h.agentId, h.chat.id, 'claude')?.costTotal, { ref: 'parent_sess', usd: 0.237647 }, 'the parent\'s total is untouched');
});

test('a native fork keeps its parent\'s prompt key: standing text that changed since the parent\'s session began starts the part\'s next turn fresh', async () => {
  const h = setup({ sessions: true, fork: true });
  const store = new SessionStore(h.s.db);
  store.save({ agentId: h.agentId, conversationId: h.chat.id, engine: 'claude', accountId: 'acc_api', ref: 'parent_sess', generation: 1, cursorSeq: 0, contextTokens: 1000, promptKey: 'old-key', updatedAt: 0 });
  h.state.sameRef = true; // as the real engines: a fork keeps the ref it was reserved under
  await h.runSplit('run_s2', h.splitTurn({ context: 'fork' }));
  assert.equal(h.inputs[0].session?.ref, 'fork_1');
  assert.equal(store.get(h.agentId, 'split:sp_2', 'claude')?.promptKey, 'old-key', 'the prompt it really replays, also after its turn ended');
  await h.runSplit('run_s2b', h.splitTurn({ context: 'fork', firstTurn: false }));
  assert.equal(h.inputs[1].session, undefined, 'renewed with the new standing text');
});

test('a retry routed to another account than its earlier attempt\'s session starts as the parent again (seeded), never blind', async () => {
  const h = setup({ sessions: true, fork: true });
  const store = new SessionStore(h.s.db);
  store.save({ agentId: h.agentId, conversationId: h.chat.id, engine: 'claude', accountId: 'acc_api', ref: 'parent_sess', generation: 1, cursorSeq: 0, contextTokens: 1000, updatedAt: 0 });
  // Attempt 1 ran on another account (limited now) and left its session there.
  store.save({ agentId: h.agentId, conversationId: 'split:sp_2', engine: 'claude', accountId: 'acc_limited', ref: 'old_attempt', generation: 1, cursorSeq: 0, updatedAt: 0 });
  await h.runSplit('run_retry', h.splitTurn({ context: 'fork' }));
  assert.deepEqual(h.forks.map((fork) => fork.parentRef), ['parent_sess'], 'seeded from the parent on this account');
  assert.equal(h.inputs[0].session?.ref, 'fork_1');
});

test('a seeded first attempt that needs a session renewal (context full, no tool call) goes on fresh with its brief – never forked again', async () => {
  const h = setup({ sessions: true, fork: true });
  new SessionStore(h.s.db).save({ agentId: h.agentId, conversationId: h.chat.id, engine: 'claude', accountId: 'acc_api', ref: 'parent_sess', generation: 1, cursorSeq: 0, contextTokens: 1000, updatedAt: 0 });
  const engine = h.s.engines.get('claude') as Engine;
  const run = engine.run.bind(engine);
  let attempts = 0;
  engine.run = async (input: EngineTurnInput) => {
    const result = await run(input);
    attempts++;
    return attempts > 1 ? result : { ...result, stop: 'error', session: undefined, error: { code: 'internal', message: 'The context window is full.', details: { rebase: true } } };
  };
  const outcome = await h.runSplit('run_s2', h.splitTurn({ context: 'fork' }));
  assert.equal(outcome.status, 'done');
  assert.equal(h.inputs.length, 2, 'renewed once in the same run');
  assert.equal(h.forks.length, 1, 'seeded (forked) for the first attempt only');
  assert.equal(h.inputs[0].session?.ref, 'fork_1');
  assert.equal(h.inputs[1].session, undefined, 'the renewal starts a fresh session');
  const renewed = h.inputs[1].input[0];
  assert.match(renewed.type === 'text' ? renewed.text : '', /cut the middle section to 40 seconds/, 'with its brief');
  assert.deepEqual(h.calls.ends, [{ splitId: 'sp_2', end: { runId: 'run_s2', status: 'done' } }]);
});

test('a split\'s turn that planned no run ends it; a cut one is re-queued', () => {
  const ends: SplitRunEnd[] = [];
  const services = { splits: { onSplitRunEnd: (_id: string, end: SplitRunEnd) => { ends.push(end); } }, log: { warn: () => {} } } as unknown as RuntimeServices;
  const split = { splitId: 'sp_1' } as SplitTurn;
  turnEndedEarly(services, 'run_1', split, 'cut');
  turnEndedEarly(services, 'run_2', split, 'skipped');
  assert.deepEqual(ends, [
    { runId: 'run_1', status: 'failed', retryable: true, requeue: true, error: 'The runtime stopped before the split ran.' },
    { runId: 'run_2', status: 'stopped', error: 'The agent is paused or archived.' },
  ]);
});

test('B-080: a done part counts as done only when it brought something back – last words or a note to its origin', async () => {
  const h = setup();
  await h.runSplit('run_words'); // "Part done: three cuts."
  h.state.text = '';
  await h.runSplit('run_quiet');
  h.state.onRun = async () => {
    h.s.runs.item('run_told', { kind: 'note', name: TOLD_ITEM, effectStatus: 'none', data: { text: 'The cut list is in cuts.md.' } }); // agents.split_tell {to: 'origin'}
  };
  await h.runSplit('run_told'); // Mara's case: its piece went to its origin through agents.split_tell
  assert.deepEqual(h.calls.ends.map((entry) => entry.end), [
    { runId: 'run_words', status: 'done' },
    { runId: 'run_quiet', status: 'failed', retryable: true, error: NOTHING_BACK },
    { runId: 'run_told', status: 'done' },
  ]);
});

test('a part whose words say it did not finish fails with them; one that compacted last goes on from its handover', async () => {
  const h = setup();
  h.state.text = 'Not finished: the cut list is missing.\nTwo of three cuts are done.';
  await h.runSplit('run_open');
  h.state.text = 'I compacted and go on.';
  h.state.onRun = async () => {
    h.s.runs.item('run_compacted', { kind: 'tool_call', name: 'compact', effectStatus: 'none', data: { callId: 'c1' } });
    applyFold(h.s.db, h.agentId, splitThread('sp_2'), { handover: 'Cut the middle section. Next: the third cut. '.repeat(8) }, [], h.clock.now());
  };
  await h.runSplit('run_compacted');
  assert.deepEqual(h.calls.ends.map((entry) => entry.end), [
    { runId: 'run_open', status: 'failed', unfinished: true, error: 'Not finished: the cut list is missing.' },
    { runId: 'run_compacted', status: 'failed', retryable: true, goesOn: true, error: FROM_HANDOVER },
  ]);
});

test('a part that ended itself is done, whatever becomes of its turn after that; only a person\'s Stop stops it', async () => {
  const h = setup();
  const engine = h.s.engines.get('claude') as Engine;
  const run = engine.run.bind(engine);
  engine.run = async (input: EngineTurnInput) => ({ ...await run(input), ...(h.state.stop === 'error' ? { error: { code: 'internal' as const, message: 'The connection broke.' } } : {}) });
  h.state.stop = 'error';
  let runId = '';
  h.state.onRun = async () => { journalAnswer(h.s, runId, 'The middle section is 40 seconds long.', 'internal', undefined, { id: 'call_1', wake: false }); };
  await h.runSplit(runId = 'run_broke');
  h.state.stop = 'interrupted';
  await h.runSplit(runId = 'run_stopped', h.splitTurn(), { lastSeq: 0, steeredSeq: 0, stopKind: 'human' });
  turnEndedEarly(h.s, 'run_broke', h.splitTurn(), 'crashed');
  assert.deepEqual(h.calls.ends.map(({ end }) => [end.runId, end.status, end.retryable]), [
    ['run_broke', 'done', undefined], ['run_stopped', 'stopped', undefined], ['run_broke', 'done', undefined],
  ]);
});

test('what a part did reaches its origin: a step its run made stands under its last words in the "Split results" block', async () => {
  const h = setup();
  h.db.run(`INSERT OR IGNORE INTO agents (id, name, avatar, created_by, created_at, updated_at) VALUES (?, 'Vic', '{}', 'human', 0, 0)`, [h.agentId]);
  const started: string[] = [];
  const dispatcher = {
    startSplit: (input: { splitId: string }) => { started.push(input.splitId); return 'started' as const; },
    splitLanes: () => [], stopSplit: () => false, onLaneFree: () => () => {}, activity: () => [], accountsUsable: () => true,
  } as unknown as RuntimeServices['dispatcher'];
  const splits = new SplitServiceImpl({
    db: h.db, bus: h.bus, clock: h.clock, log: h.s.log, repo: new SplitRepo(h.db), runs: h.s.runs, wakes: new WakeQueueImpl({ db: h.db, clock: h.clock }),
    org: h.s.org, dispatcher: () => dispatcher, services: () => h.s,
    worktrees: { canIsolate: async () => undefined, open: async () => ({ cwd: 'C:/work', branch: 'b' }), finish: async () => ({ stat: 'no changes' }), merge: async () => ({ outcome: 'merged' as const }), sweep: async () => {} },
  });
  h.s.splits = splits;
  h.s.dispatcher = dispatcher;
  h.s.runs.start({ id: 'run_split', agentId: h.agentId, conversationId: h.chat.id, trigger: 'message' });
  splits.create({ agentId: h.agentId, runId: 'run_split', conversationId: h.chat.id, thread: 'main', modeKey: 'general', cwd: 'C:/work' },
    { goal: 'Cut the launch video', parts: [{ title: 'Middle section', brief: 'Cut the middle section.' }] });
  h.s.runs.finish('run_split', { status: 'done', endedAt: h.clock.now() });
  splits.afterParentTurn('run_split', 'done');
  await tick();
  assert.equal(started.length, 1);
  h.state.onRun = async (input) => {
    input.onEvent({ type: 'tool_start', callId: 'c1', name: 'Read', args: { file_path: 'cuts.md' }, own: true });
    input.onEvent({ type: 'tool_end', callId: 'c1', ok: true, summary: '12 lines' });
  };
  await h.runSplit('run_part', splits.turnFor(started[0])!);
  await tick();
  const block = splits.pendingResults(h.agentId, 'main')?.text ?? '';
  const step = h.s.runs.items('run_part').find((item) => item.kind === 'tool_call');
  assert.ok(step, 'the part made a tool call');
  assert.ok(block.includes(`Part done: three cuts.\n${DID_LEAD}\n- Read: ${step.data.summary}`), block);
});

test('B-080: a first session on a model without a catalog window forks by the window its engine reported elsewhere', async () => {
  for (const reported of [50_000, 1_000_000]) {
    const h = setup({ sessions: true, fork: true });
    // claude:opus has no catalog window (caps {}): 60,000 tokens are past a reported 50,000's share, within the hard limit else.
    {
      new SessionStore(h.s.db).save({ agentId: h.agentId, conversationId: 'task:other', engine: 'claude', accountId: 'acc_api', ref: 'other_sess', generation: 1,
        cursorSeq: 0, model: h.opus.id, contextWindow: reported, updatedAt: 0 });
    }
    const parentSession = { engine: 'claude' as const, accountId: 'acc_api', ref: 'parent_sess', contextTokens: 60_000 };
    await h.runSplit('run_s2', h.splitTurn({ context: 'fork', parentSession }));
    assert.equal(h.forks.length, reported > 50_000 ? 1 : 0, reported > 50_000 ? 'native fork' : 'text seed');
  }
});
