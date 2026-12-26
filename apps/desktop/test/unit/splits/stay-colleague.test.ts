// CEO 25.12.2026: a part may choose its place itself, also a chat with another agent. Here the part calls agents.split_tell
// on its own in its first turn, on the app's own split service (stay-mail-rig.ts `real`), and a colleague writes to it.
// Owns: these assertions only. Never: an engine, a network or the windows; a person's lines (stay-mail-real.test.ts).

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { findOrCreateDirect } from '../../../src/runtime/chat/direct.ts';
import { stayOf } from '../../../src/runtime/splits/stays.ts';
import { tellTool } from '../../../src/runtime/tools/builtin/agents-split-tell.ts';
import type { ToolContext, ToolDef } from '../../../src/runtime/tools/types.ts';
import { MAIN_THREAD } from '../../../src/shared/model/origin.ts';
import { agent } from '../chat/harness.ts';
import type { Brain, TurnContext } from '../integration/world.ts';
import { beats, held, mail, TITLE, TOM, type MailWorld } from './stay-mail-rig.ts';

const LEA = 'ag_lea';
const done: Brain = async () => ({ text: 'Done.' });

function world(t: TestContext): MailWorld {
  const w = mail(done, { real: true, agents: [agent(TOM, 'Tom'), agent(LEA, 'Lea')] });
  t.after(() => { w.crash(); w.db.close(); });
  return w;
}

/** agents.split_tell as the part itself calls it in this turn; the text of its answer. */
async function tell(turn: TurnContext, part: string, args: Record<string, unknown>): Promise<string> {
  const { services } = turn;
  const ctx = {
    agent: services.org.get(TOM), runId: turn.runId, mode: 'general', services, signal: new AbortController().signal, status: () => {},
    split: services.splits!.turnFor(part),
  } as unknown as ToolContext;
  const out = await (tellTool as ToolDef).run(args as never, ctx);
  const text = out.content.map((item) => ('text' in item ? item.text : '')).join('\n');
  assert.ok(!out.isError, text);
  return text;
}

/** The person asks for the work in their own chat; the main part splits and names no place, the part takes `chat` itself. */
async function chosen(w: MailWorld, chat: string): Promise<string> {
  const home = w.chats.create({ agentIds: [TOM], createdBy: 'human', title: 'Work' }).id;
  let part = '';
  w.state.brain = async (turn) => {
    if (turn.agentId !== TOM) return { text: 'Done.' };
    if (turn.reason === 'split') await tell(turn, part, { to: 'origin', stay: chat });
    else if (!part) {
      part = turn.services.splits!.create(
        { agentId: TOM, runId: turn.runId, conversationId: home, thread: MAIN_THREAD, modeKey: 'general', cwd: 'workspace' },
        { goal: 'Numbers with Lea', parts: [{ title: TITLE, brief: 'Get the numbers from Lea, over several days.' }] }).splits[0]!.id;
    }
    return { text: 'Done.' };
  };
  w.says(home, 'Get the numbers from Lea, please.');
  await w.settle();
  assert.equal(stayOf(w.db, part)?.conversationId, chat, 'the part took this chat itself');
  assert.equal(stayOf(w.db, part)?.rests, true);
  w.state.brain = done;
  w.turns.length = 0;
  return part;
}

const writes = (w: MailWorld, chat: string, body: string, mentions?: string[]) =>
  w.says(chat, body, { authorId: LEA, authorKind: 'agent', ...(mentions ? { mentions } : {}) });
/** Tom's turns that got these words in their input, by lane. */
const toms = (w: MailWorld, words: string) => w.turns.filter((turn) => turn.agentId === TOM && turn.input.includes(words)).map((turn) => (turn.reason === 'split' ? 'part' : 'main'));

test('a part takes the 1:1 with a colleague by itself: the colleague\'s lines are the part\'s, one answer each, and the answer reaches the colleague', async (t) => {
  const w = world(t);
  const chat = findOrCreateDirect(w.services, TOM, LEA);
  const part = await chosen(w, chat);

  w.state.brain = async (turn) => {
    if (turn.agentId === TOM && turn.input.includes('Monday: 14')) turn.services.chats.send({ conversationId: chat, authorId: TOM, authorKind: 'agent', body: 'Got Monday. And Tuesday?', runId: turn.runId });
    return { text: 'Done.' };
  };
  const line = writes(w, chat, 'Monday: 14 visits.');
  await w.settle();
  assert.deepEqual(toms(w, 'Monday: 14 visits.'), ['part']);
  assert.equal(w.turns.filter((turn) => turn.agentId === TOM).length, 1, 'the main part has no turn for it');
  assert.ok(stayOf(w.db, part)!.seen >= line.seq);
  assert.equal(w.turns.filter((turn) => turn.agentId === LEA && turn.input.includes('Got Monday. And Tuesday?')).length, 1);
  assert.equal(stayOf(w.db, part)?.rests, true, 'it waits for the next line');
});

test('while the main part works elsewhere the colleague\'s line starts the part, and the next one reaches it while it works', async (t) => {
  const w = world(t);
  const chat = findOrCreateDirect(w.services, TOM, LEA);
  const other = w.chats.create({ agentIds: [TOM], createdBy: 'human', title: 'Garden' }).id;
  await chosen(w, chat);
  const work = held();
  w.state.brain = work.brain;
  w.says(other, 'Something long, please.');
  await work.on('main');
  writes(w, chat, 'Monday: 14 visits.');
  await work.on('part');
  writes(w, chat, 'Tuesday: 9 visits.');
  await beats();
  assert.deepEqual(w.got('Monday: 14 visits.').map(({ lane, how }) => `${lane} ${how}`), ['part input']);
  assert.deepEqual(w.got('Tuesday: 9 visits.').map(({ lane, how }) => `${lane} ${how}`), ['part steer']);
  await work.letGo('part');
  await work.letGo('main');
  await w.settle();
  assert.equal(w.turns.filter((turn) => turn.agentId === TOM).length, 2);
});

test('once the part lets go by itself, the colleague\'s next line is the main part\'s, and nothing the part read comes back', async (t) => {
  const w = world(t);
  const chat = findOrCreateDirect(w.services, TOM, LEA);
  const part = await chosen(w, chat);
  w.state.brain = async (turn) => {
    if (turn.agentId === TOM && turn.reason === 'split' && turn.input.includes('That was all.')) await tell(turn, part, { to: 'origin', stay: '' });
    return { text: 'Done.' };
  };
  writes(w, chat, 'That was all.');
  await w.settle();
  assert.equal(stayOf(w.db, part), undefined);
  assert.deepEqual(toms(w, 'That was all.'), ['part']);
  w.state.brain = done;
  w.turns.length = 0;
  writes(w, chat, 'One more thing.');
  await w.settle();
  assert.deepEqual(toms(w, 'One more thing.'), ['main']);
  assert.deepEqual(toms(w, 'That was all.'), []);
});

test('in a group it took, a colleague\'s line that names the agent starts the part; one that names nobody waits for its next turn', async (t) => {
  const w = world(t);
  const group = w.chats.create({ agentIds: [TOM, LEA], createdBy: 'human', title: 'Numbers' }).id;
  await chosen(w, group);
  writes(w, group, 'Lea thinks aloud here.');
  await w.settle();
  assert.deepEqual(w.turns.filter((turn) => turn.agentId === TOM), [], 'as without a part: a line that names nobody wakes nobody');
  writes(w, group, '@Tom Monday: 14 visits.', [TOM]);
  await w.settle();
  assert.deepEqual(toms(w, 'Monday: 14 visits.'), ['part']);
  assert.deepEqual(toms(w, 'Lea thinks aloud here.'), ['part']);
});
