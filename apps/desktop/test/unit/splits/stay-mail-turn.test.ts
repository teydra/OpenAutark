// Piece B. One turn of a part that stays with a chat, and one of the main part beside it (agents/split-turn.ts, turn-prepare.ts,
// turn-finish.ts, held-chat.ts): which lines each of them gets, what else hangs on that window (pictures, focus, pointers, who
// waits), what each marks as read, and what the split service hears about how far the part read. Real chats, tasks, context,
// run journal, turn executor and stays.ts; an engine, a router and a split service that only record.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addFile, fixture, hex, model } from '../context/fixture.ts';
import { account } from '../models/harness.ts';
import { tick } from '../chat/harness.ts';
import { TurnExecutor } from '../../../src/runtime/agents/turn.ts';
import { WRITTEN_CALL_LINE } from '../../../src/runtime/agents/net-repeat.ts';
import { planTurn } from '../../../src/runtime/agents/turn-prepare.ts';
import { personChat } from '../../../src/runtime/agents/turn-finish.ts';
import type { TurnControl, TurnRequest } from '../../../src/runtime/agents/turn-types.ts';
import type { SplitRunEnd, SplitService } from '../../../src/runtime/contracts/splits.ts';
import type { Engine, EngineTurnInput, EngineTurnResult } from '../../../src/runtime/engines/types.ts';
import { beginStay, dropStay, stayIn } from '../../../src/runtime/splits/stays.ts';
import type { RouteDecision } from '../../../src/shared/model/providers.ts';
import type { SplitTurn } from '../../../src/shared/model/splits.ts';

const PART = 'sp_report';

function setup() {
  const f = fixture();
  const s = f.services;
  const agentId = f.vid.id;
  const chat = f.chats.create({ title: 'The report', agentIds: [agentId], createdBy: 'human' });
  const other = f.chats.create({ title: 'The invoice', agentIds: [agentId], createdBy: 'human' });
  const inputs: EngineTurnInput[] = [];
  const state: { text: string; stop: EngineTurnResult['stop']; noRoute?: boolean; onRun?: (input: EngineTurnInput) => unknown } = { text: 'Seven pages, as you asked.', stop: 'done' };
  const engine = {
    id: 'claude', caps: { sessions: false, dynamicTools: false, mcp: false, images: false, rebase: false, structured: false, ownTools: false },
    async run(input: EngineTurnInput): Promise<EngineTurnResult> {
      inputs.push(input);
      await state.onRun?.(input);
      return { text: state.text, stop: state.stop, usage: { inputTokens: 100, outputTokens: 20, costUsd: 0.12 }, ...(state.stop === 'error' ? { error: { code: 'internal', message: 'boom' } } : {}) } as EngineTurnResult;
    },
  } as unknown as Engine;
  const opus = { ...model('claude:opus', 'frontier', 'Claude Opus'), provider: 'anthropic' as const, engine: 'claude' as const, accounts: ['acc_api'] };
  const route: RouteDecision = { modelId: opus.id, engine: 'claude', accountId: 'acc_api', effort: 'medium', category: 'chat', reason: 'test', by: 'rules', alternatives: [] };
  const acc = account('acc_api', 'anthropic');
  const ends: SplitRunEnd[] = [];
  const hints: string[] = [];
  const checked: string[] = [];
  Object.assign(s, {
    router: { route: async () => { if (state.noRoute) throw new Error('no way to a model'); return route; } },
    engines: { get: () => engine },
    accounts: { get: (id: string) => (id === acc.id ? acc : undefined), markLimited: () => {}, markUnavailable: () => {}, updateLimits: () => {} },
    catalog: { get: (id: string) => (id === opus.id ? opus : undefined), list: () => [opus] },
    tools: { get: (name: string) => (name === 'files.delete' ? { name } : undefined), specsFor: () => [], call: async () => ({ content: [{ type: 'text', text: 'ok' }] }) },
    spend: { record: () => {} },
    splits: { get: () => undefined, pendingResults: () => undefined, markGathered: () => {}, afterParentTurn: () => {}, onSplitRunEnd: (_id: string, end: SplitRunEnd) => { ends.push(end); } } as unknown as SplitService,
  });
  s.knowledge.hint = async (asked: string) => { hints.push(asked); return `Pointers for: ${asked}`; };
  s.ownership.spentCheck = (taskId: string) => { checked.push(taskId); };

  const says = (body: string, more: Partial<Parameters<typeof f.chats.send>[0]> = {}) => f.chats.send({ conversationId: chat.id, body, authorId: 'human', ...more });
  /** The part comes to stay: everything up to now is the main part's, what comes after is its own. */
  const stays = (conversationId = chat.id, taskId?: string) => beginStay(s, { splitId: PART, agentId, conversationId, ...(taskId ? { taskId } : {}), read: newest(conversationId) });
  const newest = (conversationId = chat.id) => f.chats.messages(conversationId, { limit: 1 }).at(-1)?.seq ?? 0;
  const mark = (conversationId = chat.id) => f.chats.members(conversationId).find((member) => member.memberId === agentId)?.readSeq ?? 0;
  const split = (extra: Partial<SplitTurn> = {}): SplitTurn => ({
    splitId: PART, groupId: 'sg_1', idx: 1, of: 1, title: 'The report', parentRunId: 'run_parent', parentThread: 'main',
    parentConversationId: chat.id, context: 'brief', firstTurn: false, ...extra,
  });
  const control = (): TurnControl => ({ lastSeq: 0, steeredSeq: 0 });
  const partTurn = (runId: string, more: Partial<TurnRequest> = {}): TurnRequest => ({
    runId, agentId, conversationId: chat.id, reason: 'split', split: split(), notes: [], signal: new AbortController().signal, control: control(), ...more,
  });
  const mainTurn = (runId: string, more: Partial<TurnRequest> = {}): TurnRequest => ({
    runId, agentId, conversationId: chat.id, reason: 'message', notes: [], signal: new AbortController().signal, control: control(), ...more,
  });
  const executor = new TurnExecutor(() => s);
  const run = async (request: TurnRequest) => { const out = await executor.execute(request); await tick(); await tick(); return out; };
  const read = (index: number) => inputs[index].input.map((item) => (item.type === 'text' ? item.text : '')).join('\n');
  const bubbles = (conversationId = chat.id) => f.chats.messages(conversationId, { limit: 200 }).filter((message) => message.authorId === agentId);
  return { ...f, s, agentId, chat, other, state, inputs, ends, hints, checked, says, stays, newest, mark, split, control, partTurn, mainTurn, run, read, bubbles };
}

test('the part gets what is new in its chat from its own bookmark on, and tells how far it read', async () => {
  const h = setup();
  h.says('Write me the report.');
  h.stays();
  const line = h.says('Seven pages, please.');
  assert.equal((await h.run(h.partTurn('run_part'))).status, 'done');
  assert.match(h.read(0), /Seven pages, please\./);
  assert.doesNotMatch(h.read(0).split('Seven pages, please.')[1] ?? '', /Write me the report\./, 'an older line is not new to it');
  assert.equal(h.s.runs.get('run_part')?.conversationId, h.chat.id, 'its run stands with the chat it answers');
  assert.deepEqual(h.ends, [{ runId: 'run_part', status: 'done', read: line.seq }]);
});

test('its turn leaves the read mark and the chat to others: the mark moves with its bookmark, and a turn posts nothing by itself', async () => {
  const h = setup();
  h.says('Write me the report.');
  h.stays();
  h.says('Seven pages, please.');
  const before = h.mark();
  await h.run(h.partTurn('run_part'));
  assert.equal(h.mark(), before);
  assert.deepEqual(h.bubbles(), []);
});

test('an ordinary part has no chat of its own and tells nothing about one', async () => {
  const h = setup();
  h.says('Write me the report.');
  await h.run(h.partTurn('run_part', { conversationId: undefined, notes: [{ text: 'Your part: the figures.', at: 0 }] }));
  assert.doesNotMatch(h.read(0), /Write me the report\./);
  assert.deepEqual(h.ends, [{ runId: 'run_part', status: 'done' }]);
});

test('a line told while it worked counts as read; one the engine never took does not', async () => {
  const h = setup();
  h.stays();
  const first = h.says('Seven pages, please.');
  const taken = h.partTurn('run_1');
  h.state.onRun = () => { taken.control.steeredSeq = first.seq + 2; };
  await h.run(taken);
  assert.equal(h.ends[0].read, first.seq + 2);
  const offered = h.partTurn('run_2');
  h.state.onRun = () => { offered.control.steeredSeq = first.seq + 3; offered.control.unconfirmed = new Set([{ conversationId: h.chat.id, after: first.seq, upTo: first.seq + 3 }]); };
  await h.run(offered);
  assert.equal(h.ends[1].read, first.seq);
});

test('it got its place while it worked: only what it was told of that chat counts', async () => {
  const h = setup();
  h.says('Write me the report.');
  const bare = { conversationId: undefined, notes: [{ text: 'Your part: the report.', at: 0 }] };
  h.state.onRun = () => { h.stays(); h.says('Seven pages, please.'); };
  await h.run(h.partTurn('run_1', bare));
  assert.equal('read' in h.ends[0], false, 'it never had a line there: they wait for its next turn');
  dropStay(h.db, stayIn(h.db, h.agentId, h.chat.id)!);
  const told = h.partTurn('run_2', bare);
  let seq = 0;
  h.state.onRun = () => { h.stays(); seq = h.says('And a cover.').seq; told.control.others = new Map([[h.chat.id, { seq, told: true }]]); };
  await h.run(told);
  assert.equal(h.ends[1].read, seq);
});

test('its place moved to another chat while it worked: what it read of the old one says nothing about the new one', async () => {
  const h = setup();
  h.stays();
  h.says('Seven pages, please.');
  h.state.onRun = () => { dropStay(h.db, stayIn(h.db, h.agentId, h.chat.id)!); h.stays(h.other.id); h.says('And the invoice?', { conversationId: h.other.id }); };
  await h.run(h.partTurn('run_part'));
  assert.equal(h.ends[0].status, 'done');
  assert.equal('read' in h.ends[0], false);
});

test('its place was gone before the turn was planned: the turn runs without the chat', async () => {
  const h = setup();
  h.says('Seven pages, please.');
  const plan = await planTurn(h.s, h.partTurn('run_part'));
  assert.equal(plan?.conversationId, undefined);
  assert.equal(plan?.memberCursor, 0);
});

test('a stopped turn tells how far it had read too, a failed one nothing', async () => {
  const h = setup();
  h.stays();
  const line = h.says('Seven pages, please.');
  h.state.stop = 'interrupted';
  await h.run(h.partTurn('run_1', { control: { ...h.control(), stopKind: 'human' } }));
  assert.deepEqual(h.ends[0], { runId: 'run_1', status: 'stopped', read: line.seq });
  h.state.stop = 'error';
  await h.run(h.partTurn('run_2'));
  assert.equal(h.ends[1].status, 'failed');
  assert.equal('read' in h.ends[1], false);
});

test('one that stays may end a turn without a word, and a call it only wrote down is no answer', async () => {
  const h = setup();
  h.stays();
  const line = h.says('Thanks, that is all for now.');
  h.state.text = '';
  await h.run(h.partTurn('run_1'));
  assert.deepEqual(h.ends[0], { runId: 'run_1', status: 'done', read: line.seq });
  h.state.text = '[ran Bash: {"command":"ls"}]';
  await h.run(h.partTurn('run_2'));
  assert.deepEqual(h.ends[1], { runId: 'run_2', status: 'failed', retryable: true, error: WRITTEN_CALL_LINE });
  assert.deepEqual(h.bubbles(), [], 'no bubble whose Retry would start the main part');
});

test('a turn that could not start leaves no bubble in the chat either', async () => {
  const h = setup();
  h.stays();
  h.says('Seven pages, please.');
  h.state.noRoute = true;
  assert.equal((await h.run(h.partTurn('run_part'))).status, 'failed');
  assert.deepEqual(h.bubbles(), []);
  assert.equal(h.inputs.length, 0);
});

test('its turns are booked on the task it stays with', async () => {
  const h = setup();
  const task = h.tasks.create({ title: 'The report', createdBy: 'human', assigneeId: h.agentId } as Parameters<typeof h.tasks.create>[0]);
  h.stays(h.chat.id, task.id);
  h.says('Seven pages, please.');
  await h.run(h.partTurn('run_part', { split: h.split({ parentTaskId: task.id }) }));
  assert.deepEqual(h.checked, [task.id]);
});

test('the pictures, the focus and the pointers of a turn hang on the lines it gets, for both sides', async () => {
  const h = setup();
  h.says('Write me the report about the harbour.');
  h.stays();
  addFile(h.db, hex('a'), 'cover.png', 'image/png');
  h.says('Use this picture for the cover.', { attachments: [{ fileId: hex('a'), name: 'cover.png', mime: 'image/png', size: 1234 }] });

  const part = await planTurn(h.s, h.partTurn('run_part'));
  assert.equal(part?.needsVision, true);
  assert.equal(part?.focus, 'Use this picture for the cover.');
  assert.equal(part?.hint, 'Pointers for: Use this picture for the cover.');

  h.hints.length = 0;
  const main = await planTurn(h.s, h.mainTurn('run_main'));
  assert.equal(main?.needsVision, false, 'the picture came after the part had taken over');
  assert.equal(main?.focus, 'Write me the report about the harbour.');
  assert.deepEqual(h.hints, ['Write me the report about the harbour.']);
});

test('a note for the main part in a held chat runs it without the lines there: not shown, not marked, nobody waits on it', async () => {
  const h = setup();
  const before = h.says('Write me the report.');
  h.stays();
  h.says('Seven pages, please.');
  const request = h.mainTurn('run_main', { notes: [{ text: 'The invoice was paid.', at: 0 }] });
  const plan = await planTurn(h.s, request);
  assert.equal(personChat(h.s, plan!, request, h.newest()), h.chat.id, 'the line from before the stay is still its own');
  await h.run(request);
  assert.match(h.read(0), /Write me the report\./);
  assert.doesNotMatch(h.read(0), /Seven pages/);
  assert.equal(h.mark(), before.seq);
  assert.equal(personChat(h.s, { ...plan!, memberCursor: before.seq }, request, h.newest()), undefined, 'the one after it waits on the part');
  assert.equal(h.ends.length, 0);
});

test('lines of a held chat told to a turn of the main part elsewhere are marked no further than the stay', async () => {
  const h = setup();
  const before = h.says('Write me the report.');
  const request = h.mainTurn('run_main', { conversationId: h.other.id });
  h.says('And the invoice?', { conversationId: h.other.id });
  h.state.onRun = () => { h.stays(); const line = h.says('Seven pages, please.'); request.control.others = new Map([[h.chat.id, { seq: line.seq, told: true }]]); };
  await h.run(request);
  assert.equal(h.mark(), before.seq);
  assert.ok(h.mark(h.other.id) > 0, 'its own chat is marked as ever');
});
