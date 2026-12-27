// O: the person's open lines in a real turn while a part stays (agents/live-again.ts, context/fresh-start.ts): real turn path,
// context and chats, Claude Code, Codex and a stateless engine with a scripted far side (agents/once-fixture.ts). What the part
// answered reaches no turn of the main part, also not the block a turn gets again after its engine compacted; the part gets its own
// lines there. The stay moves as the runner moves it (splits/stays.ts); the part's own turn is only its plan.
// Owns: these checks. Never: a real engine, a split's life or a person's words.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rig, type Kind } from '../agents/once-fixture.ts';
import { closeAppNotes, openAppNotes, withAppNotes } from '../../../src/runtime/agents/app-notes.ts';
import { bringLiveAgain, LIVE_AGAIN } from '../../../src/runtime/agents/live-again.ts';
import { attemptContext } from '../../../src/runtime/agents/volatile-delta.ts';
import { HANDOVER_AGAIN } from '../../../src/runtime/context/fresh-start.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import type { RoutedTurn, TurnPlan, TurnRequest } from '../../../src/runtime/agents/turn-types.ts';
import { beginStay, ring, startStay, turnRead } from '../../../src/runtime/splits/stays.ts';
import { endStay, readAlong } from '../../../src/runtime/splits/stay-end.ts';
import { MAIN_THREAD } from '../../../src/shared/model/origin.ts';
import { splitThread } from '../../../src/shared/model/splits.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { ToolOutput } from '../../../src/runtime/tools/types.ts';

const LOGO = 'Never show the old logo.';
const CUT = 'Is the first cut done?';
const SOUND = 'And the sound?';
const PRESS = 'Draft the press note.';
const OPEN = '## The person\'s words to me';
const textOf = (output: ToolOutput) => output.content.map((part) => (part as { text?: string }).text ?? '').join('\n');
const times = (text: string, part: string) => text.split(part).length - 1;

/** The main part has read LOGO in the launch chat; a part stays there from now on. The agent has a second chat. */
async function launch(kind: Kind) {
  const h = rig(kind);
  const press = h.chats.create({ title: 'Press', agentIds: [h.agentId], createdBy: HUMAN_ID });
  h.say(LOGO);
  await h.turn('Noted.');
  beginStay(h.services, { splitId: 'sp_1', agentId: h.agentId, conversationId: h.chat.id });
  /** The part's turn has read the chat up to there, answered, and rests. */
  const partRead = (seq: number, answer: string) => {
    ring(h.services, h.agentId, h.chat.id);
    startStay(h.services, 'sp_1');
    h.chats.send({ conversationId: h.chat.id, authorId: h.agentId, body: answer });
    readAlong(h.services, turnRead(h.services, 'sp_1', seq, 'rests')!);
  };
  /** The block the running plan gets with its next tool result after its engine compacted. */
  const again = (plan: Partial<TurnPlan>, lastSeq: number) => {
    openAppNotes('run_part');
    const agent = h.services.org.get(h.agentId)!;
    const route = { modelId: `${kind}:test`, engine: 'claude', accountId: 'acc_claude_a', effort: 'medium' };
    const its = { agent, mode: { id: 'general' }, memberCursor: 0, needsVision: false, ...plan } as TurnPlan;
    const turn = { route, engine: { id: 'claude' }, prompt: { stable: '', volatile: '' }, lastSeq } as unknown as RoutedTurn;
    bringLiveAgain(h.services, its, turn, { runId: 'run_part', agentId: h.agentId, reason: 'message', notes: [], control: { lastSeq, steeredSeq: 0 } } as unknown as TurnRequest,
      () => undefined, attemptContext(h.services, its, turn));
    const text = textOf(withAppNotes('run_part', { content: [] }));
    closeAppNotes('run_part');
    assert.ok(text.startsWith(LIVE_AGAIN), text);
    return text;
  };
  return { ...h, press, partRead, again };
}

for (const kind of ['claude', 'codex', 'anthropic'] as const) {
  test(`3: ${kind}: the part answered; the main part's turn in another chat holds neither the line nor the answer`, async () => {
    const h = await launch(kind);
    h.partRead(h.say(CUT).seq, 'The cut is done.');
    h.say(PRESS, h.press.id);
    await h.turn('Drafted.', { chatId: h.press.id });
    for (const [line, count] of [[LOGO, 1], [PRESS, 1], [CUT, 0], ['The cut is done.', 0]] as const) assert.equal(h.count(line), count, `${line}\n${h.held().map((turn) => turn.text).join('\n---\n')}`);
    h.lose();
    await h.turn('Nothing new.', { chatId: h.press.id });
    for (const [line, count] of [[LOGO, 1], [PRESS, 1], [CUT, 0], ['The cut is done.', 0]] as const) assert.equal(h.count(line), count, `on a new session: ${line}`);
  });
}

for (const kind of ['claude', 'codex'] as const) {
  test(`3: ${kind}: nor does it after the engine compacted in the middle of a turn, also when the part answered during that turn`, async () => {
    const h = await launch(kind);
    h.partRead(h.say(CUT).seq, 'The cut is done.');
    h.say(PRESS, h.press.id);
    let block = '';
    await h.turn('Drafted.', {
      chatId: h.press.id, compacts: true,
      during: async () => { h.partRead(h.say(SOUND).seq, 'The sound is on.'); },
      told: () => { block = textOf(withAppNotes('run_2', { content: [] })); },
    });
    assert.ok(block.includes(OPEN), block);
    for (const line of [LOGO, PRESS]) assert.equal(times(block, line), 1, `${line}\n${block}`);
    for (const line of [CUT, SOUND]) assert.equal(times(block, line), 0, `${line}\n${block}`);
  });

  test(`4: ${kind}: the stay ended; the main part's next turn there has the unread line once and none of the answered ones`, async () => {
    const h = await launch(kind);
    h.partRead(h.say(CUT).seq, 'The cut is done.');
    h.partRead(h.say(SOUND).seq, 'The sound is on.');
    h.say('Send me the file.');
    endStay(h.services, 'sp_1', 'Launch video');
    await h.turn('Sent.');
    for (const [line, count] of [['Send me the file.', 1], [CUT, 0], [SOUND, 0]] as const) assert.equal(h.count(line), count, `${line}\n${h.held().map((turn) => turn.text).join('\n---\n')}`);
  });
}

test('5: the engine of the part that stays compacted: its block brings what he told it, this turn\'s line too, and nothing from another chat', async () => {
  const h = await launch('claude');
  h.partRead(h.say(CUT).seq, 'The cut is done.');
  h.say(PRESS, h.press.id);
  await h.turn('Drafted.', { chatId: h.press.id });
  const sound = h.say(SOUND);
  const thread = splitThread('sp_1');
  const block = h.again({ thread, conversationId: h.chat.id, split: { splitId: 'sp_1' } as TurnPlan['split'] }, sound.seq);
  assert.ok(block.includes(OPEN), block);
  for (const line of [CUT, SOUND]) assert.equal(times(block, line), 1, `${line}\n${block}`);
  for (const line of [LOGO, PRESS]) assert.ok(!block.includes(line), `${line}\n${block}`);
  const other = h.again({ thread: splitThread('sp_2'), split: { splitId: 'sp_2' } as TurnPlan['split'] }, 0);
  assert.ok(!other.includes(OPEN), `a part without a place has no list, as ever\n${other}`);
});

test('6: after a compaction the part that stays gets its own handover back, the main part its own, and neither gets both', async () => {
  const h = await launch('claude');
  const [mine, its] = ['Next: draft the press note.', 'Next: cut the teaser.'];
  const tell = (thread: string, handover: string) => new KvRepo(h.services.db).set('fold', `${h.agentId}|${thread}`, { at: 1, applied: 1, handover, handoverAt: 1, keep: [], hidden: [], rewritten: {} }, 1);
  const part = { thread: splitThread('sp_1'), conversationId: h.chat.id, split: { splitId: 'sp_1' } as TurnPlan['split'] };
  tell(MAIN_THREAD, mine);
  const none = h.again(part, 0);
  assert.ok(!none.includes(HANDOVER_AGAIN) && !none.includes(mine), `a part without one gets none\n${none}`);
  tell(part.thread, its);
  for (const [plan, own, others] of [[part, its, mine], [{ thread: MAIN_THREAD, conversationId: h.press.id }, mine, its]] as const) {
    const block = h.again(plan, 0);
    assert.deepEqual([times(block, HANDOVER_AGAIN), times(block, own), times(block, others)], [1, 1, 0], block);
  }
});
