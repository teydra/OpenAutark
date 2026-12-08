// What a call turn of the lead says in a free-voice call (agents/turn-finish.ts, agents/net-repeat.ts). 08.12.2026, test
// call on 0.3.37: the voice had answered a "Hallo", the lead was woken beside it, and its closing note about the caller
// ("<name> called and only said hello. My voice answered …") was posted as the call's answer and read aloud to her.
// With the real chat service, call rows and talker and a scripted voice (voice-fake.ts).
// Owns: these assertions only. Never: real engines or models.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import type { ChatOutbox } from '../../../src/runtime/agents/chat-out.ts';
import { finishTurn } from '../../../src/runtime/agents/turn-finish.ts';
import { planTurn } from '../../../src/runtime/agents/turn-prepare.ts';
import { createCalls, stopCalls } from '../../../src/runtime/calls/wiring.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { setup } from '../agents/fixture.ts';
import { fakeVoice } from './voice-fake.ts';

const CALL = 'call_eight';
const GREETING = 'Hallo Greta, ich bin da. Brauchst du noch etwas für die Suppe?';
const NOTE = 'Greta hat angerufen und nur „Hallo“ gesagt. Meine Stimme hat geantwortet und gefragt, ob sie noch etwas braucht.';

const settled = async () => { for (let round = 0; round < 8; round++) await new Promise<void>((resolve) => setTimeout(resolve, 5)); };

/** A running call with one spoken "Hallo."; `answered`: the free voice takes it, as in the call of 08.12. */
async function inCall(t: TestContext, answered: boolean) {
  const h = setup();
  const voice = fakeVoice((input) => (/just finished a step|wrote this quietly/.test(input) ? '<silent/>' : GREETING));
  const services = h.services as RuntimeServices;
  // the fixture's journal announces nothing: a finished run is heard as the real one's (runs/journal.ts finish)
  Object.assign(services.runs, { finish: (runId: string, patch: object) => services.bus.emit('run.upserted', { id: runId, agentId: h.tom.id, conversationId: h.chat.id, ...patch } as never) });
  const calls = createCalls(services, { voice: voice.opener });
  t.after(() => stopCalls(services));
  h.chats.send({
    conversationId: h.chat.id, body: 'Call', kind: 'status', silent: true, authorId: 'system', authorKind: 'system',
    meta: { status: { type: 'note', text: 'Call' }, call: { id: CALL, participant: 'device:pc', name: 'PC', startedAt: 1, lines: [] } },
  });
  const line = h.chats.send({ conversationId: h.chat.id, authorId: HUMAN_ID, authorKind: 'human', silent: true, body: 'Hallo.', meta: { call: { id: CALL, participant: 'device:pc', name: 'PC' } } });
  if (answered) { calls.talker.heard(line); await settled(); }
  const request = h.request();
  const plan = (await planTurn(h.services, request))!;
  assert.equal(plan.callId, CALL, 'the lead\'s turn is a call turn');
  const mine = () => h.chats.messages(h.chat.id, { limit: 20 }).filter((message) => message.authorId === h.tom.id);
  const finish = async (text: string, out?: ChatOutbox) => {
    const lastSeq = h.chats.messages(h.chat.id, { limit: 1 }).at(-1)!.seq;
    const outcome = finishTurn(h.services, plan, { ...h.routed(), lastSeq }, request, h.attempt({ text, stop: 'done' }), out);
    await settled();
    return outcome;
  };
  return { h, voice, finish, mine };
}

test('the voice answered: the lead\'s closing note is not posted or read – it is the voice\'s input', async (t) => {
  const { voice, finish, mine } = await inCall(t, true);
  assert.deepEqual(mine().map((message) => message.body), [GREETING]);
  const outcome = await finish(NOTE);
  assert.deepEqual(mine().map((message) => message.body), [GREETING], 'nothing of the note in the call or its chat');
  assert.equal(outcome.messageId, undefined);
  const told = voice.inputs.filter((input) => input.includes('just finished a step'));
  assert.equal(told.length, 1);
  assert.ok(told[0].includes(NOTE), 'the voice knows what its work wrote and decides what of it she hears');
});

test('the voice gets a long closing text whole, not its first line', async (t) => {
  const { voice, finish } = await inCall(t, true);
  const list = `Für die Suppe:\n${Array.from({ length: 20 }, (_, i) => `- Zutat Nummer ${i + 1}`).join('\n')}`;
  await finish(list);
  assert.match(voice.inputs.at(-1)!, /Zutat Nummer 20/);
});

test('what the lead addresses to the call\'s chat is said; its note beside the block is not', async (t) => {
  const { h, voice, finish, mine } = await inCall(t, true);
  await finish(`${NOTE}\n<chat to="${h.chat.id}">Der Zettel liegt in unserem Chat.</chat>`);
  const said = mine().at(-1)!;
  assert.equal(said.body, 'Der Zettel liegt in unserem Chat.');
  assert.equal(said.silent, false);
  assert.equal(said.meta.call?.id, CALL);
  assert.equal(voice.inputs.some((input) => input.includes('just finished a step')), false);
});

test('no voice answered the line: the lead\'s closing text is the answer and is said, as before', async (t) => {
  const { finish, mine } = await inCall(t, false);
  await finish('Ja, ich höre dich.');
  const [said] = mine();
  assert.equal(said.body, 'Ja, ich höre dich.');
  assert.equal(said.meta.call?.id, CALL);
});

test('a quiet block to the call\'s chat is for reading: it stands in the chat unsaid, beside what is said (08.12.2026)', async (t) => {
  const { h, voice, finish, mine } = await inCall(t, true);
  await finish(`<chat to="${h.chat.id}" quiet>**Einkaufszettel**\n\n- [ ] 1 Zwiebel</chat>\n<chat to="${h.chat.id}">Der Zettel liegt in unserem Chat.</chat>`);
  assert.deepEqual(mine().slice(1).map((message) => [message.body, message.silent, message.meta.call?.id]), [
    ['**Einkaufszettel**\n\n- [ ] 1 Zwiebel', true, CALL],
    ['Der Zettel liegt in unserem Chat.', false, CALL],
  ]);
  assert.ok(voice.inputs.some((input) => input.includes('wrote this quietly')), 'the voice knows the list is there');
});


test('a quiet-only block counts as addressed: the private closing text is never spoken', async (t) => {
  const { h, finish, mine } = await inCall(t, false);
  await finish(`<chat to="${h.chat.id}" quiet>Die Liste</chat>\n${NOTE}`);
  assert.deepEqual(mine().map((message) => [message.body, message.silent]), [['Die Liste', true]]);
});


test('a quiet block held mid-turn also prevents the closing fallback', async (t) => {
  const { h, finish, mine } = await inCall(t, false);
  const out = { held: [{ to: [h.chat.id], body: 'Die Liste', level: 'quiet' }], notes: [], untold: [] } as unknown as ChatOutbox;
  await finish(NOTE, out);
  assert.deepEqual(mine().map((message) => [message.body, message.silent]), [['Die Liste', true]]);
});
