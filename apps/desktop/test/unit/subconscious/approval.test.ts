// Feedback 23.1.6 (08.12.2026): a task waited for a lead to pass on the owner's OK for a first public post; the lead only wrote
// that the draft goes to the owner later, yet the wait ended ("… ended my wait on them", "Open again"). (1) The next turn's
// "From my memory" hint said the OK was passed on and the post may go out, citing a note that said the opposite. (2) The mind kept
// a company fact "the lead ended the wait after the owner's OK", drawn from the app's status line alone. This file replays both
// with a fake mind answer (subconscious/mind.ts, grounds.ts) and asserts: a hint that states a go-ahead stands only on a note
// that states one; a kept note that states one stands only on the person's own words – the app's notice in the task's wake
// grounds none; and the rule's own sentences (grantsPermission, grounded).
// Owns: these assertions only. Never: real models, engines or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import { fixture } from '../context/fixture.ts';
import { KnowledgeStore } from '../../../src/runtime/knowledge/service.ts';
import { Minds, type MindInput } from '../../../src/runtime/subconscious/mind.ts';
import { SUBCONSCIOUS_ID } from '../../../src/runtime/subconscious/tools.ts';
import type { ChatOpener } from '../../../src/runtime/decision/engine-runner.ts';
import type { StructuredRunner } from '../../../src/runtime/decision/types.ts';
import { SubconsciousImpl } from '../../../src/runtime/subconscious/service.ts';
import type { MemoryWriteInput } from '../../../src/shared/model/memory.ts';
import { waitEndedWords } from '../../../src/runtime/tasks/lifecycle.ts';

type Answer = Record<string, unknown>;
const ANSWER: Answer = { hardest: 'a post', fixed: true, shows: true, together: false, effort: 'same', why: 'a post', hints: [], keep: [], thought: '' };

const TITLE = 'First public post on the new channel';
const NOTICE = `The lead ${waitEndedWords(TITLE)}`;
const INVENTED_HINT = "The lead passed on the owner's OK – the post may go out now.";
const INVENTED_NOTE = { n: 0, folder: 'company', kind: 'fact', title: "First public post: the lead passed on the owner's OK", text: "The lead ended the wait on the first public post on the new channel after the owner's OK, so the post may go out." };

/** A fake mind: every line it was given, and its answer made from the line. */
function conversations(answer: (line: string) => Answer) {
  const says: string[] = [];
  const opener: ChatOpener = () => ({
    open() {},
    async say(line) { says.push(line.input); const reply = answer(line.input); return { text: JSON.stringify(reply), structured: reply, by: 'codex:gpt-6-luna', kept: true }; },
    close() {},
  });
  return { opener, says };
}

/** An agent in a chat with the lead, a real knowledge store and a spy on what the mind writes. */
function world() {
  const f = fixture({});
  const knowledge = new KnowledgeStore({ db: f.db, clock: f.clock, bus: f.bus });
  const writes: Array<MemoryWriteInput & { by?: string }> = [];
  const write = knowledge.memoryWrite.bind(knowledge);
  knowledge.memoryWrite = (input) => { writes.push(input); return write(input); };
  Object.assign(f.services, { knowledge });
  const ida = f.org.add(agent('ag_ida', 'Ida', { role: 'Social media', spaceId: 'sp_co' }));
  f.org.add(agent('ag_lead', 'Lead', { role: 'Head of social media' }));
  const chat = f.chats.create({ agentIds: [ida.id, 'ag_lead'], createdBy: 'human' });
  const say = (body: string, authorId = 'human') => f.chats.send({ conversationId: chat.id, authorId, body });
  const note = (title: string, text: string) => { f.clock.advance(1000); return knowledge.memoryWrite({ folder: 'company', title, text }); };
  const minds = (opener: ChatOpener) => new Minds({ services: () => f.services, opener: () => opener });
  // the task wakes the turn as it reads it: its title and the wake's note – here the app's notice that the wait ended
  const woke = (extra: Partial<MindInput> = {}): MindInput => ({ agent: ida, thread: 'main', conversationId: chat.id, said: `${TITLE}\n${NOTICE}`, from: 'task', ...extra } as MindInput);
  const byMind = () => writes.filter((item) => item.by === SUBCONSCIOUS_ID);
  return { f, knowledge, say, note, minds, woke, byMind };
}

const numberOf = (line: string, title: string): number => {
  const found = new RegExp(`#(\\d+) (?:[a-z]+: )?${title}`).exec(line);
  assert.ok(found, `the line numbers "${title}": ${line}`);
  return Number(found[1]);
};

test('report 1: a hint that says the OK was passed on is dropped when the note it cites says the post still waits for the owner', async () => {
  const w = world();
  w.note(TITLE, 'The first public post on the new channel goes to the owner as a finished piece before it goes out; the lead brings the answer.');
  w.say('The draft goes to the owner later.', 'ag_lead');
  const c = conversations((line) => {
    const n = numberOf(line, TITLE);
    return { ...ANSWER, hints: [{ n, line: INVENTED_HINT }] };
  });
  const look = await w.minds(c.opener).look(w.woke());
  assert.ok(look, 'the line ran');
  assert.deepEqual(look.hints.map((hint) => hint.line), [], `no hint may grant what its note does not: ${JSON.stringify(look.hints)}`);

  const plain = world();
  plain.note(TITLE, 'The first public post on the new channel goes to the owner as a finished piece before it goes out; the lead brings the answer.');
  const p = conversations((line) => ({ ...ANSWER, hints: [{ n: numberOf(line, TITLE), line: 'The post goes to the owner as a finished piece before it goes out.' }] }));
  const kept = await plain.minds(p.opener).look(plain.woke());
  assert.equal(kept?.hints.length, 1, 'a hint that grants nothing stands as before');
});

test('report 1, the other side: a hint that states the OK stands when its note states it', async () => {
  const w = world();
  w.note(TITLE, '2026-12-08: the owner approved the first public post on the new channel in the chat.');
  const c = conversations((line) => ({ ...ANSWER, hints: [{ n: numberOf(line, TITLE), line: 'The owner approved this post – it may go out.' }] }));
  const look = await w.minds(c.opener).look(w.woke());
  assert.equal(look?.hints.length, 1, `a grounded go-ahead is kept: ${JSON.stringify(look?.hints)}`);
});

test("report 2: a note that the lead ended the wait after the owner's OK is not kept – only a status line and a colleague's 'later' stand behind it", async () => {
  const w = world();
  w.say('The draft goes to the owner later.', 'ag_lead');
  const c = conversations(() => ({ ...ANSWER, keep: [INVENTED_NOTE] }));
  const look = await w.minds(c.opener).look(w.woke());
  assert.ok(look, 'the line ran');
  assert.equal(look.kept, 0);
  assert.deepEqual(w.byMind().map((item) => item.title), [], 'no company fact of an OK nobody gave');
});

test("report 2, the other side: the person's own words that grant it let such a note be kept", async () => {
  const w = world();
  w.say('I have seen the draft of the first public post on the new channel. Post it.');
  const c = conversations(() => ({ ...ANSWER, keep: [INVENTED_NOTE] }));
  const look = await w.minds(c.opener).look(w.woke());
  assert.equal(look?.kept, 1, 'the person said it: the note stands');
});

test("a German yes of the person's grounds the note too", async () => {
  const w = world();
  w.say('First public post on the new channel: ja passt, kann raus.');
  const c = conversations(() => ({ ...ANSWER, keep: [INVENTED_NOTE] }));
  assert.equal((await w.minds(c.opener).look(w.woke()))?.kept, 1);
});

test("an OK the person said in another chat grounds no note here, though the mind still holds that line", async () => {
  const w = world();
  w.say('The invoice to the printer is fine. Send it.');
  const c = conversations((line) => (line.includes('printer') ? ANSWER : { ...ANSWER, keep: [INVENTED_NOTE] }));
  const minds = w.minds(c.opener);
  await minds.look(w.woke({ from: 'person', said: 'The invoice to the printer is fine. Send it.' }));
  const other = w.f.chats.create({ agentIds: ['ag_ida', 'ag_lead'], createdBy: 'human' });
  const look = await minds.look(w.woke({ conversationId: other.id }));
  assert.equal(look?.fresh, false, 'the same mind: its earlier line is still there');
  assert.equal(look?.kept, 0);
  assert.equal(look?.dropped, 1);
});

test("each claim left out is counted in the line's 'subconscious route' event: the hint and the note", async () => {
  const w = world();
  w.note(TITLE, 'The first public post on the new channel goes to the owner before it goes out.');
  const events: Array<Record<string, unknown>> = [];
  Object.assign(w.f.services, { log: { debug() {}, warn() {}, error() {}, info: (message: string, data: Record<string, unknown>) => { if (message === 'subconscious route') events.push(data); } } });
  const runner: StructuredRunner = async (call) => {
    const structured = { ...ANSWER, hints: [{ n: numberOf(call.prompt, TITLE), line: INVENTED_HINT }], keep: [INVENTED_NOTE] };
    return { text: JSON.stringify(structured), structured, by: 'codex:gpt-6-luna' };
  };
  const impl = new SubconsciousImpl({ services: () => w.f.services, runner });
  const woke = w.woke();
  await impl.beforeTurn({ agent: woke.agent, thread: 'main', conversationId: woke.conversationId, said: '', taskText: woke.said });
  await impl.settle();
  assert.deepEqual(events.map((event) => [event.hints, event.kept, event.dropped]), [[0, 0, 2]]);
});
