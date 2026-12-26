// A fork part that already worked and starts without its own session (another account, or its session gone): it reads its
// parent's context and its own earlier turns, each once and in that order, and what woke it stands last – with the text seed
// and with the native fork (agents/turn-prepare.ts). On its very first run nothing is added. Real chats, run journal
// and turn executor; a recording engine with two accounts. Owns: these assertions only (26.12.2026, 6.1.55).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture, model } from '../context/fixture.ts';
import { account } from '../models/harness.ts';
import { TurnExecutor } from '../../../src/runtime/agents/turn.ts';
import { SessionStore } from '../../../src/runtime/agents/sessions.ts';
import { applyFold, foldPending, readFold } from '../../../src/runtime/agents/compact.ts';
import { PROJECTION } from '../../../src/runtime/context/projection.ts';
import { contextItems } from '../../../src/runtime/context/items.ts';
import { seedSplitSession, type SeedArgs } from '../../../src/runtime/splits/fork.ts';
import { beginStay, turnRead } from '../../../src/runtime/splits/stays.ts';
import { MAIN_THREAD } from '../../../src/shared/model/origin.ts';
import { splitThread, type SplitTurn } from '../../../src/shared/model/splits.ts';
import type { RouteDecision } from '../../../src/shared/model/providers.ts';
import type { SplitService } from '../../../src/runtime/contracts.ts';
import type { Engine, EngineForkInput, EngineTurnInput, EngineTurnResult } from '../../../src/runtime/engines/types.ts';

const PARENT_LINE = 'Please cut the launch video to two minutes.';
const WAKE = 'My part #2: cut the middle section to 40 seconds.';
const THREAD = splitThread('sp_2');
const count = (text: string, part: string) => text.split(part).length - 1;

/** What one run of the part does: its calls (`open`: no result came), what it says, how it ends. */
interface Does { calls?: Array<{ path: string; output?: string }>; text?: string; cut?: boolean; unbound?: boolean; then?: () => void }

function setup() {
  const f = fixture();
  const s = f.services;
  const agentId = f.vid.id;
  const chat = f.chats.create({ title: 'Launch video', agentIds: [agentId], createdBy: 'human' });
  const line = f.chats.send({ conversationId: chat.id, body: PARENT_LINE, authorId: 'human' });
  f.chats.markRead(chat.id, agentId, line.seq);
  const inputs: EngineTurnInput[] = [];
  const forks: EngineForkInput[] = [];
  let does: Does = {};
  const engine = {
    id: 'claude',
    caps: { sessions: true, fork: true, history: true, dynamicTools: false, mcp: false, images: false, rebase: false, structured: false, ownTools: false },
    async fork(input: EngineForkInput) { forks.push(input); return { ref: `fork_${forks.length}`, generation: 1 }; },
    async run(input: EngineTurnInput): Promise<EngineTurnResult> {
      inputs.push(input);
      for (const [index, call] of (does.calls ?? []).entries()) {
        const callId = `call_${inputs.length}_${index}`;
        s.runs.item(input.runId, { kind: 'tool_call', name: 'files.write', data: { callId, args: JSON.stringify({ path: call.path }) }, effectStatus: 'none' });
        if (call.output !== undefined) s.runs.item(input.runId, { kind: 'tool_result', name: 'files.write', data: { callId, ok: true, output: call.output }, effectStatus: 'none' });
      }
      does.then?.();
      return {
        text: does.text ?? '', stop: does.cut ? 'interrupted' : 'done', usage: { inputTokens: 100, outputTokens: 20, costUsd: 0 },
        ...(does.unbound ? {} : { session: { ref: `sess_${inputs.length}`, generation: 1 } }),
      } as EngineTurnResult;
    },
  } as unknown as Engine;
  const opus = { ...model('claude:opus', 'frontier', 'Claude Opus'), provider: 'anthropic' as const, engine: 'claude' as const, accounts: ['acc_a', 'acc_b'] };
  const route: RouteDecision = { modelId: opus.id, engine: 'claude', accountId: 'acc_a', effort: 'medium', category: 'chat', reason: 'test', by: 'rules', alternatives: [] };
  const accounts = new Map(['acc_a', 'acc_b'].map((id) => [id, account(id, 'anthropic')]));
  const before = s.settings.get();
  Object.assign(s, {
    settings: { get: () => ({ ...before, routing: { ...before.routing, allowPaidFallback: true } }) },
    router: { route: async () => ({ ...route }) },
    engines: { get: () => engine },
    accounts: { get: (id: string) => accounts.get(id), markLimited: () => {}, markUnavailable: () => {}, updateLimits: () => {} },
    catalog: { get: (id: string) => (id === opus.id ? opus : undefined), list: () => [opus] },
    tools: { get: () => undefined, specsFor: () => [], call: async () => ({ content: [] }) },
    spend: { record: () => {} },
    splits: { get: () => undefined, onSplitRunEnd: () => {} } as unknown as SplitService,
  });
  s.runs.start({ id: 'run_parent', agentId, conversationId: chat.id, trigger: 'message' });
  s.runs.finish('run_parent', { status: 'done', endedAt: f.clock.now(), model: opus.id, effort: 'high', engine: 'claude', accountId: 'acc_a' });
  const store = new SessionStore(s.db);
  store.save({ agentId, conversationId: MAIN_THREAD, engine: 'claude', accountId: 'acc_a', ref: 'parent_sess', generation: 1, cursorSeq: 0, contextTokens: 1000, updatedAt: 0 });
  const split: SplitTurn = {
    splitId: 'sp_2', groupId: 'sg_1', idx: 2, of: 3, title: 'Middle section', parentRunId: 'run_parent', parentThread: MAIN_THREAD,
    parentConversationId: chat.id, context: 'fork', firstTurn: true,
    parentSession: { engine: 'claude', accountId: 'acc_a', ref: 'parent_sess', contextTokens: 1000 },
  };
  const executor = new TurnExecutor(() => s);
  /** One run of the part on `accountId`; what its engine got. */
  const run = async (accountId: 'acc_a' | 'acc_b', what: Does) => {
    does = what;
    route.accountId = accountId;
    await executor.execute({
      runId: `run_${inputs.length + 1}`, agentId, conversationId: chat.id, reason: 'split', split: { ...split }, notes: [{ text: WAKE, at: 0 }], signal: new AbortController().signal,
      control: { lastSeq: 0, steeredSeq: 0, ...(what.cut ? { stopKind: 'shutdown' as const } : {}) },
    });
    const input = inputs.at(-1)!;
    return { volatile: input.system.volatile, earlier: input.earlier, text: input.input.map((part) => (part.type === 'text' ? part.text : '')).join('\n'), session: input.session?.ref };
  };
  /** The part puts one of its own calls away, without a handover. */
  const hide = (path: string) => {
    const items = contextItems(s, agentId, THREAD);
    const item = items.find((one) => one.call?.args.includes(path));
    assert.ok(item, `${path} is an item of the part`);
    applyFold(s.db, agentId, THREAD, { hide: [item.id] }, items, f.clock.now());
  };
  /** The parent's context as a text seed gives it. */
  const seedText = async () => (await seedSplitSession(s, {
    plan: { agent: s.org.get(agentId)! }, split, runId: 'run_1', route: { route, engine: { ...engine, caps: { ...engine.caps, fork: false } }, account: accounts.get('acc_b')!, model: 'opus', effort: 'medium' },
  } as unknown as SeedArgs)).inputPrefix;
  const pending = () => foldPending(readFold(s.db, agentId, THREAD));
  const forget = () => store.remove(agentId, THREAD, 'claude');
  const stay = () => beginStay(s, { splitId: split.splitId, agentId, conversationId: chat.id });
  const say = (body: string) => f.chats.send({ conversationId: chat.id, body, authorId: 'human' });
  // A read but still open line belongs in the record even when hidden from ordinary history.
  const readAndHide = (body: string) => {
    const message = say(body);
    assert.equal(turnRead(s, split.splitId, message.seq, 'rests')?.seen, message.seq);
    const items = contextItems(s, agentId, THREAD);
    assert.ok(applyFold(s.db, agentId, THREAD, { hide: [message.id] }, items, f.clock.now()).changed);
  };
  return { run, hide, pending, forget, forks, seedText, stay, say, readAndHide };
}

for (const accountId of ['acc_a', 'acc_b'] as const) {
  test(`a part staying in a chat, seeded again on ${accountId}: no line twice between parent, own work and new lines`, async () => {
    const h = setup();
    await h.run('acc_a', DONE);
    h.stay();
    const open = 'Keep the launch date on screen.';
    h.readAndHide(open);
    const next = 'Please use the shorter ending.';
    h.say(next);
    h.forget();
    const { text, session, volatile, earlier } = await h.run(accountId, {});
    assert.equal(earlier, undefined, 'the record is already in the input');
    for (const line of [open, next]) assert.equal(count(volatile, line), 0, volatile);
    assert.equal(count(text, PROJECTION.fresh), 1, text);
    assert.equal(count(text, open), 1, text);
    assert.ok(text.indexOf(open) < text.indexOf(PROJECTION.fresh), text);
    assert.equal(session, accountId === 'acc_a' ? 'fork_2' : undefined);
    assert.equal(count(text, PARENT_LINE), session ? 0 : 1, text);
    assert.equal(count(text, DONE.text!), 1, text);
    assert.equal(count(text, next), 1, text);
    assert.ok(text.indexOf(next) > text.indexOf(PROJECTION.fresh), text);
  });
}

/** The part's work before: one run that ended with words, one that was cut in the middle of a call. */
const DONE: Does = { calls: [{ path: 'middle-cut.md', output: 'Saved 38 seconds.' }], text: 'The middle section stands at 38 seconds.' };
const CUT: Does = { calls: [{ path: 'outro-export.md' }], cut: true };

/** The part's own earlier turns: each once before the line that ends the record; the cut call named once more after it, as unsure; the wake last. */
function ownWorkOnce(text: string): void {
  const [record, news, ...rest] = text.split(PROJECTION.fresh);
  assert.equal(rest.length, 0, text);
  assert.ok(news !== undefined, `the record of its own work is missing\n${text}`);
  for (const own of ['middle-cut.md', 'Saved 38 seconds.', DONE.text!, 'outro-export.md']) assert.equal(count(record, own), 1, `${own} once\n${text}`);
  assert.equal(count(news, 'outro-export.md'), 1);
  assert.match(news, /outro-export\.md.*verify before repeating/);
  assert.equal(count(news, 'middle-cut.md'), 0, 'a finished run is no attempt to go on from');
  assert.equal(count(text, WAKE), 1);
  assert.ok(text.trimEnd().endsWith(WAKE), `what woke it stands last\n${text}`);
}

test('text seed: a fork part that goes on with another account reads its parent, then its own earlier turns, each once', async () => {
  const h = setup();
  await h.run('acc_a', DONE);
  await h.run('acc_a', CUT);
  const { text, session } = await h.run('acc_b', {});
  assert.equal(session, undefined, 'a new session there');
  assert.equal(h.forks.length, 1, 'only its first run was a native fork');
  assert.equal(count(text, PARENT_LINE), 1, `the parent's line once\n${text}`);
  ownWorkOnce(text);
  assert.ok(text.startsWith(PROJECTION.history));
  assert.ok(text.indexOf(PARENT_LINE) < text.indexOf(DONE.text!) && text.indexOf(PARENT_LINE) < text.indexOf('middle-cut.md'), 'its parent first');
});

test('native fork: a fork part without its session is copied from its parent again and reads its own earlier turns, each once', async () => {
  const h = setup();
  await h.run('acc_a', DONE);
  await h.run('acc_a', CUT);
  h.forget();
  const { text, session } = await h.run('acc_a', {});
  assert.deepEqual([h.forks.length, session], [2, 'fork_2'], 'copied from its parent again');
  assert.equal(count(text, PARENT_LINE), 0, 'the copied session holds the parent\'s context: not a second time as text');
  ownWorkOnce(text);
  const next = await h.run('acc_a', {});
  assert.equal(count(next.text, 'middle-cut.md'), 0, 'its next run goes on in that session: nothing again');
});

test('there and back: on the first account again the part knows what it did on both', async () => {
  const h = setup();
  await h.run('acc_a', DONE);
  await h.run('acc_b', { calls: [{ path: 'music.md', output: 'Saved the track.' }], text: 'The music fits.' });
  const { text, session } = await h.run('acc_a', {});
  assert.equal(session, 'fork_2');
  for (const own of ['middle-cut.md', DONE.text!, 'music.md', 'The music fits.']) assert.equal(count(text, own), 1, `${own} once\n${text}`);
  assert.ok(text.trimEnd().endsWith(WAKE));
});

test('the very first run is as before: a native fork gets no record, a text seed the parent\'s context and nothing else', async () => {
  const native = await setup().run('acc_a', {});
  assert.equal(native.session, 'fork_1');
  assert.ok(!native.text.includes(PROJECTION.history) && !native.text.includes(PROJECTION.fresh), native.text);
  assert.ok(native.text.trimEnd().endsWith(WAKE));

  const h = setup();
  const seeded = await h.run('acc_b', {});
  const parent = await h.seedText();
  assert.ok(parent?.includes(PARENT_LINE));
  const [record, news] = seeded.text.split(PROJECTION.fresh);
  assert.equal(record, `${PROJECTION.history}\n\n${parent}\n\n`);
  assert.equal(`${news.trimStart()}`, native.text, 'what is new reads as in the native fork');
});

test('a compaction without a handover, the other account and back: its own work stays, what it put away stays away', async () => {
  const h = setup();
  await h.run('acc_a', { ...DONE, then: () => h.hide('middle-cut.md') });
  assert.ok(h.pending());
  const away = await h.run('acc_b', { text: 'The music fits.' });
  assert.ok(away.text.startsWith(PROJECTION.history), `there is no handover, so nothing announces one\n${away.text}`);
  assert.equal(count(away.text, PARENT_LINE), 1);
  assert.equal(count(away.text, DONE.text!), 1, `its own words from before\n${away.text}`);
  assert.equal(count(away.text, 'Saved 38 seconds.'), 0, 'put away');
  assert.match(away.text, /\[taken out – restore: /);
  assert.ok(!h.pending(), 'taken up there, where its own work was shown');
  const back = await h.run('acc_a', {});
  assert.equal(back.session, 'fork_2', 'it only put an item away: it keeps its parent\'s context');
  for (const own of [DONE.text!, 'The music fits.']) assert.equal(count(back.text, own), 1, `${own} once\n${back.text}`);
  assert.equal(count(back.text, 'Saved 38 seconds.'), 0);
});

test('cut after its old session was dropped and before a new one was bound: the next run still shows its own work and takes the compaction up', async () => {
  const h = setup();
  await h.run('acc_a', { ...DONE, then: () => h.hide('middle-cut.md') });
  const cut = await h.run('acc_a', { cut: true, unbound: true });
  assert.equal(cut.session, undefined, 'the compaction ended its session');
  assert.ok(h.pending(), 'a cut run takes nothing up');
  const { text, session } = await h.run('acc_a', {});
  assert.equal(session, 'fork_2');
  assert.ok(text.startsWith(PROJECTION.history), `there is no handover, so nothing announces one\n${text}`);
  assert.equal(count(text, DONE.text!), 1, `its own words from before\n${text}`);
  assert.equal(count(text, 'Saved 38 seconds.'), 0, 'put away');
  assert.match(text, /\[taken out – restore: /);
  assert.ok(text.trimEnd().endsWith(WAKE));
  assert.ok(!h.pending(), 'this session took it up');
});
