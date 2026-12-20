// What arrives while an agent compacts is neither lost nor run twice: during one turn the person writes two lines into its
// chat, the turn folds its context (compact with a handover) and a part of it ends. The next turn starts fresh – handover
// first, then what waited – and there is one of it. Real dispatcher, turn executor, chats, delivery, wakes, context and
// split service; a recording engine. A line that waits stands once: as new, never also among the older lines the fresh
// start searches up. Three engines: one that takes no line mid-turn, one that takes it, and one that is
// offered it and never confirms it. Owns: these checks. Never: a real engine.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture, model } from '../context/fixture.ts';
import { account } from '../models/harness.ts';
import { TurnExecutor } from '../../../src/runtime/agents/turn.ts';
import { DispatcherImpl } from '../../../src/runtime/agents/dispatcher.ts';
import { SplitServiceImpl } from '../../../src/runtime/splits/service.ts';
import { SplitRepo } from '../../../src/runtime/store/splits.ts';
import { compactTools } from '../../../src/runtime/tools/builtin/compact.ts';
import { PROJECTION } from '../../../src/runtime/context/projection.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { MAIN_THREAD } from '../../../src/shared/model/origin.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { Engine, EngineTurnInput, EngineTurnResult } from '../../../src/runtime/engines/types.ts';
import type { RouteDecision } from '../../../src/shared/model/providers.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';

const HANDOVER = `Next: put the captions on the launch video. ${'Check them against the script before the render. '.repeat(5)}`;
const FIRST = 'Use the blue logo in the outro.';
const SECOND = 'And keep it under a minute.';
const RESULT = 'Intro cut to 12 seconds.';

type Lines = 'queued' | 'steered' | 'unconfirmed';

async function until(check: () => boolean, what: string): Promise<void> {
  const end = Date.now() + 10_000;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

const count = (text: string, part: string) => text.split(part).length - 1;

async function run(lines: Lines) {
  const f = fixture();
  const s = f.services;
  const agentId = f.vid.id;
  // The context fixture keeps its org in memory; a split group's row needs the agent's row.
  s.db.run('INSERT INTO agents (id, name, avatar, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)', [agentId, f.vid.name, '{}', 'human', 0, 0]);
  const chat = f.chats.create({ title: 'Launch video', agentIds: [agentId], createdBy: 'human' });
  const say = (body: string) => { f.clock.advance(1_000); f.chats.send({ conversationId: chat.id, authorId: HUMAN_ID, body }); };

  const main: EngineTurnInput[] = [];
  const parts: EngineTurnInput[] = [];
  const offered: string[] = [];
  const waiting: string[] = []; // the reasons of the wakes queued when the compacting turn ends
  let release!: () => void;
  const partMayEnd = new Promise<void>((resolve) => { release = resolve; });

  /** The turn that splits: its part starts when it ends. */
  const splitting = (input: EngineTurnInput) => {
    splits.create({ agentId, runId: input.runId, conversationId: chat.id, thread: MAIN_THREAD }, { goal: 'Cut the launch video', parts: [{ title: 'Intro', brief: 'Cut the intro.' }] });
  };
  /** The turn that compacts while a line arrives before and after its fold, and its part ends. */
  const compacting = async () => {
    const wakesNow = () => s.db.all<{ id: string; reason: string }>('SELECT id, reason FROM wakes');
    const own = new Set(wakesNow().map((row) => row.id)); // this running turn's own
    say(FIRST);
    if (lines !== 'queued') await until(() => offered.join().includes(FIRST), 'the first line offered to the turn');
    f.clock.advance(1_000);
    const compact = compactTools.find((tool) => tool.name === 'compact')!;
    await compact.run({ handover: HANDOVER }, { services: s, agent: { id: agentId } } as unknown as ToolContext);
    say(SECOND);
    if (lines !== 'queued') await until(() => offered.join().includes(SECOND), 'the second line offered to the turn');
    release();
    await until(() => splits.pendingResults(agentId, MAIN_THREAD) !== undefined, 'the part\'s result');
    waiting.push(...wakesNow().filter((row) => !own.has(row.id)).map((row) => row.reason).sort());
  };

  const engine = {
    id: 'claude',
    caps: { sessions: true, dynamicTools: false, mcp: false, images: false, rebase: false, structured: false, ownTools: false },
    async run(input: EngineTurnInput): Promise<EngineTurnResult> {
      const part = s.runs.get(input.runId)?.splitId !== undefined;
      (part ? parts : main).push(input);
      if (part) await partMayEnd;
      else if (main.length === 1) splitting(input);
      else if (main.length === 2) await compacting();
      return {
        text: part ? RESULT : 'Noted.', stop: 'done', usage: { inputTokens: 100, outputTokens: 20, costUsd: 0.01 },
        session: { ref: `sess_${main.length}_${parts.length}`, generation: 1 },
      } as EngineTurnResult;
    },
    ...(lines === 'queued' ? {} : { steer: async (_runId: string, text: string) => { offered.push(text); return true; } }),
    ...(lines === 'unconfirmed' ? { steerConfirms: true } : {}),
  } as unknown as Engine;

  const opus = { ...model('claude:opus', 'frontier', 'Claude Opus'), provider: 'anthropic' as const, engine: 'claude' as const, accounts: ['acc_api'] };
  const route: RouteDecision = { modelId: opus.id, engine: 'claude', accountId: 'acc_api', effort: 'medium', category: 'chat', reason: 'test', by: 'rules', alternatives: [] };
  const acc = account('acc_api', 'anthropic');
  const settings = s.settings.get();
  const permissions = s.permissions;
  Object.assign(s, {
    settings: { get: () => ({ ...settings, routing: { ...settings.routing, allowPaidFallback: true } }) },
    router: { route: async () => route },
    engines: { get: () => engine },
    accounts: { get: (id: string) => (id === acc.id ? acc : undefined), markLimited: () => {}, markUnavailable: () => {}, updateLimits: () => {} },
    catalog: { get: (id: string) => (id === opus.id ? opus : undefined), list: () => [opus] },
    tools: { get: () => undefined, specsFor: () => [], call: async () => ({ content: [] }) },
    spend: { record: () => {} },
    permissions: { ...(permissions as object), budgetLeft: () => ({ warn: false }) },
  });
  const splits = new SplitServiceImpl({
    db: s.db, bus: s.bus, clock: s.clock, log: s.log, repo: new SplitRepo(s.db), runs: s.runs, wakes: s.wakes, org: s.org,
    dispatcher: () => s.dispatcher, services: () => s as RuntimeServices,
    worktrees: { canIsolate: async () => undefined, open: async () => { throw new Error('no worktree'); }, finish: async () => ({}), merge: async () => ({ outcome: 'merged' as const }) },
    carryTaint: () => {},
  } as unknown as ConstructorParameters<typeof SplitServiceImpl>[0]);
  s.splits = splits;
  const executor = new TurnExecutor(() => s);
  const dispatcher = new DispatcherImpl({ services: () => s, executor: { execute: (request) => executor.execute(request) } });
  s.dispatcher = dispatcher;
  dispatcher.onLaneFree(() => splits.pump());
  splits.watch();
  f.scheduler.start();
  dispatcher.start();

  const idle = () => dispatcher.activity().length === 0 && f.dueRows().length === 0;
  try {
    say('Cut the launch video, the intro as a part.');
    await until(() => parts.length === 1, 'the part to start');
    await until(() => s.runs.get(main[0].runId)?.status === 'done', 'the splitting turn to end'); // its part stays at work
    say('Now the captions.');
    await until(() => main.length === 3 && idle(), 'the turn after the compaction to end');
    await new Promise((resolve) => setTimeout(resolve, 100)); // a second dispatch would start here
  } finally {
    release();
    await dispatcher.stop();
  }

  assert.equal(main.length, 3, 'one turn after the compaction, not one per line or per wake');
  assert.equal(parts.length, 1, 'the part ran once');
  assert.ok(idle(), 'nothing left to run');
  assert.equal(splits.pendingResults(agentId, MAIN_THREAD), undefined, 'the result is gathered');

  const [, folded, next] = main;
  assert.ok(folded.session, 'the compacting turn resumed its session');
  assert.equal(next.session, undefined, 'the next turn starts fresh');
  const text = next.input.map((item) => (item.type === 'text' ? item.text : '')).join('\n');
  const [before, since, ...more] = text.split(PROJECTION.fresh);
  assert.equal(more.length, 0);
  assert.ok(before.startsWith(PROJECTION.compacted), `the shipped after-compaction text opens it: ${text}`);
  assert.doesNotMatch(before.split('\n\n')[0], /compact/i, 'CEO 19.12.2026: it says what follows, not that I compacted');
  assert.ok(before.includes(`Where I stand:\n${HANDOVER.trim()}`), 'the handover comes first');
  assert.equal(count(since, RESULT), 1, `the part's result waits after it, once: ${text}`);
  return { text, before, since, volatile: next.system.volatile, offered: offered.join('\n'), waiting };
}

for (const lines of ['queued', 'unconfirmed'] as const) {
  test(`lines ${lines} while a turn compacts reach the next turn as new, both in one, after the handover and the part's result`, async () => {
    const turn = await run(lines);
    assert.deepEqual([count(turn.text, FIRST), count(turn.text, SECOND)], [1, 1], turn.text);
    assert.ok(turn.since.indexOf(RESULT) < turn.since.indexOf(FIRST), turn.since);
    assert.ok(turn.since.indexOf(FIRST) > -1 && turn.since.indexOf(FIRST) < turn.since.indexOf(SECOND), turn.since);
    if (lines === 'queued') assert.deepEqual(turn.waiting, ['child', 'message'], 'one wake for both lines, one for the part');
  });
}

test('lines the compacting turn took stay with the fresh session – the person\'s words, the record – and are not new again', async () => {
  const turn = await run('steered');
  assert.deepEqual([count(turn.offered, FIRST), count(turn.offered, SECOND)], [1, 1], 'each offered to the running turn once');
  for (const line of [FIRST, SECOND]) {
    assert.ok(turn.volatile.includes(line), `kept word for word: ${line}`);
    assert.ok(!turn.since.includes(line), `not asked a second time: ${line}`);
  }
  assert.ok(turn.before.includes(SECOND), 'the line after the fold is in the record too');
});
