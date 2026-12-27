// A task reading can follow a cancellation. A second request is not permission to post the first.
// Owns: the bubble's decision through isolated Tasks placement; never runs a helper.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { inContext } from '../../../src/runtime/calls/spoken-context.ts';
import { spokenCommand } from '../../../src/runtime/calls/spoken-command.ts';
import { addLine } from '../../../src/runtime/tasks/line.ts';
import type { SpokenAsk } from '../../../src/shared/model/call-spoken.ts';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';
import { agent, harness } from '../chat/harness.ts';

const chats = ['Thomas', 'Clara'].map((name) => ({
  id: name, title: name, displayTitle: name, settings: {}, unread: 0, openTasks: 0,
  members: [{ memberId: 'human', kind: 'human' }, { memberId: 'ag_' + name, kind: 'agent' }],
})) as unknown as ConversationSummary[];

test('a task after a cancelled call never puts the withdrawn order in a helper queue', async () => {
  const h = harness();
  h.org.add(agent('ag_helper', 'Helper', { template: 'manager' }));
  Object.assign(h.services, { settings: { get: () => ({ day: { aiHelps: true }, profile: { timezone: 'UTC' } }) } });
  const back = [{ at: 3, text: 'Call Thomas. ' }, { at: 2, text: 'Never mind. ' }];
  const words = 'Call Thomas. Never mind. Buy milk.';
  let posts = 0;
  async function hear(text: string, final: boolean) {
    const reply = await spokenCommand(h.services, { words: text, places: true, tasksDestination: true, final }, chats, new Set(),
      async () => ({ want: 'task', sure: .98, done: true, back: text === words ? back : undefined }));
    if ((reply.kind === 'note' || reply.kind === 'send' || (reply.kind === 'more' && reply.done)) && !reply.to && !reply.hold) {
      const result = await addLine(h.services, { text: reply.text, clientId: 'proof-' + ++posts, from: 'phone' }, HUMAN_ID);
      for (const task of result.tasks) await h.tasks.placed(task.id);
    }
    return reply;
  }
  const pause = await hear(words, false);
  assert.equal(h.wakeRows().length, 0, JSON.stringify(pause));
  assert.deepEqual(pause, { kind: 'more' });
  assert.deepEqual(await hear(words, true), { kind: 'request', text: words });
  for (const text of ['Call Thomas cancel that buy milk', 'Join Thomas cancel the meeting buy milk']) {
    assert.deepEqual(await hear(text, false), { kind: 'more' });
    assert.deepEqual(await hear(text, true), { kind: 'request', text });
  }
  assert.equal(h.wakeRows().length, 0);
  assert.equal(posts, 0);
  assert.equal((await hear('Buy milk.', false)).kind, 'note');
  assert.equal(posts, 1);
  assert.ok(h.wakeRows().some((row) => row.agent_id === 'ag_helper'));
});

test('a different task or note reading cannot auto-send the cancellation either', async () => {
  const { services } = harness();
  const examples = [
    'Ruft Thomas an. Nein, lass es. Milch kaufen.',
    'Call Thomas. Never mind, buy milk.',
    'Call Thomas. Never mind buy milk.',
    'Call Thomas. No. Buy milk.',
    'Call Thomas. No.',
    'Talk to Thomas. Never mind. Buy milk.',
    'Call Thomas. Never mind buy milk. And bread.',
    'Call Thomas. Nevermind buy milk.',
    'Call Thomas never mind. Buy milk.',
    'Call Thomas never mind buy milk',
    'Ruf Thomas an vergiss es Milch kaufen',
    'Join Thomas. Never mind. Buy milk.',
    'Llama a Thomas. Olvídalo. Compra leche.',
    'Call Thomas. Never mind. Buy milk and write the full shopping list for the party this evening with the amount we need of each ingredient and the names of all our guests.',
  ];
  for (const words of examples) for (const locked of [false, true]) for (const want of ['note', 'task'] as const) {
    for (const final of [false, true]) {
      const result = await spokenCommand(services, { words, places: true, tasksDestination: true, locked, final }, chats, new Set(),
        async () => ({ want, sure: .99, done: true, risk: 'none' }));
      assert.deepEqual(result, final ? { kind: 'request', text: words } : { kind: 'more' }, want + ': ' + words);
    }
  }
});

test('the explicit end, send to Tasks, and an addressed quotation still use their chosen destination', async () => {
  const { services } = harness();
  const text = 'Call Thomas. Never mind. Buy milk.';
  const input = { places: true, tasksDestination: true, final: true };
  const task = async () => ({ want: 'task' as const, sure: .98, done: true });
  const end = await spokenCommand(services, { ...input, words: text + ' Mission complete' }, chats, new Set(), task);
  assert.deepEqual(end, { kind: 'send', text: text.slice(0, -1) });
  const tasks = await spokenCommand(services, { ...input, words: text + ' Send to task.' }, chats, new Set(), task,
    async () => ({ order: 'task', words: 'Send to task.', sure: 1 }));
  assert.deepEqual(tasks, { kind: 'note', text, tasks: true, done: true });
  const words = 'Tell Clara exactly: “' + text + '”';
  const address = await spokenCommand(services, { ...input, words }, chats, new Set(),
    async (ask) => ({ want: 'tell', sure: .99, place: ask.places.find((p) => p.id === 'Clara') }));
  assert.ok(address.kind === 'note' && address.to?.id === 'Clara' && address.text === words, JSON.stringify(address));
});

test('a confirmed send at the end can send the cancelled words as dictation', async () => {
  const { services } = harness();
  const text = 'Call Thomas. Never mind. Buy milk.';
  const words = text + ' Send it.';
  for (const closingOnly of [false, true]) {
    const reply = await spokenCommand(services, { words, final: true, closingOnly }, chats, new Set(),
      async () => ({ want: 'task', sure: .99, done: true }), async () => ({ order: 'send', words: 'Send it.', sure: 1 }));
    assert.deepEqual(reply, closingOnly ? { kind: 'send', text, closing: true } : { kind: 'note', text, done: true });
  }
});

test('unpunctuated words after cancellation survive a stop, but a cancellation alone still stops', async () => {
  const { services } = harness();
  const stop = (words: string) => spokenCommand(services, { words, places: true, final: true }, chats, new Set(),
    async () => ({ want: 'stop', sure: .99 }));
  for (const text of ['Call Thomas never mind buy milk', 'Call Thomas. No. Buy milk.', 'Ruf Thomas an vergiss es Milch kaufen']) {
    assert.deepEqual(await stop(text), { kind: 'stop', text });
  }
  assert.deepEqual(await stop('Call Thomas. Never mind.'), { kind: 'stop' });
});

test('answering whom to tell does not replace the original quotation with the answer', async () => {
  const { services } = harness();
  const text = 'Tell Clara exactly: “Call Thomas. Never mind. Buy milk.”';
  const reply = await spokenCommand(services, { words: 'Clara', places: true, final: true,
    asked: { action: 'tell', text, among: ['Thomas', 'Clara'] } }, chats, new Set());
  assert.ok(reply.kind === 'send' && reply.to?.id === 'Clara' && reply.text === text, JSON.stringify(reply));
});

test('a cancellation without pauses cannot ring, queue a helper or lose the second request', async () => {
  const { services } = harness();
  for (const words of [
    'Call Thomas cancel that buy milk', 'Call Thomas. Cancel that buy milk.', 'Call Thomas cancel it. Buy milk.',
    'Call Thomas and tell him hello cancel that buy milk', 'Call Thomas cancel buy milk', 'Join Thomas cancel the meeting buy milk', 'Call Thomas stop buy milk',
    'Call Thomas never mind buy milk', 'Call Thomas cancel the call buy milk', 'Join Thomas scratch that buy milk',
    'Ruf Thomas an vergiss es Milch kaufen', 'Llama a Thomas olvídalo compra leche',
  ]) for (const want of ['tell', 'call', 'task', 'note', 'stop'] as const) {
    for (const locked of [false, true]) for (const final of [false, true]) {
      const result = await spokenCommand(services, { words, places: true, tasksDestination: true, locked, final }, chats, new Set(),
        async (ask) => ({ want, sure: .99, done: true, risk: 'none', place: want === 'call' || want === 'tell' ? ask.places.find((p) => p.id === 'Thomas') : undefined }));
      const why = [words, want, locked, final, JSON.stringify(result)].join(' ');
      if (result.kind === 'stop') assert.equal(result.text, words, why);
      else assert.deepEqual(result, final ? { kind: 'request', text: words } : { kind: 'more' }, why);
    }
  }
});

test('only an explicit new call may ring, without the withdrawn order as its topic', async () => {
  const { services } = harness();
  const read = (words: string, id: string, want: 'call' | 'tell' = 'call') =>
    spokenCommand(services, { words, places: true, tasksDestination: true, final: true }, chats, new Set(),
      async (ask) => ({ want, sure: .99, place: ask.places.find((p) => p.id === id) }));
  for (const name of ['Thomas', 'Clara']) for (const gap of [' ', '. ']) {
    const words = ['Call Thomas', 'Cancel that', 'Call ' + name].join(gap);
    assert.deepEqual(await read(words, name), { kind: 'call', conversationId: name, name }, words);
    if (name !== 'Thomas') assert.notEqual((await read(words, 'Thomas')).kind, 'call', words);
  }
  const text = 'Tell Clara exactly: “Call Thomas cancel that buy milk”';
  const reply = await read(text, 'Clara', 'tell');
  assert.ok(reply.kind === 'note' && reply.to?.id === 'Clara' && reply.text === text, JSON.stringify(reply));
  for (const name of ['Thomas', 'Clara']) assert.notEqual((await read(text, name)).kind, 'call');
});

test('a later verb is not necessarily a new call, and a prior draft is not part of this cancellation', async () => {
  const { services } = harness();
  const prior = 'Tell Clara exactly: “Call Thomas cancel that buy milk”';
  const read = (words: string, text?: string) => spokenCommand(services, {
    words, places: true, final: true, asked: text ? { action: 'tell', text, among: [] } : undefined,
  }, chats, new Set(), async (ask) => ({ want: 'call', sure: .99, place: ask.places.find((p) => p.id === 'Clara') }));
  for (const words of ['Call Thomas cancel that join Clara', 'Call Thomas cancel that "Call Clara"',
    'Tell Clara exactly: «Call Thomas cancel that call Clara»', 'Tell Clara exactly call Thomas cancel that call Clara']) {
    assert.notEqual((await read(words)).kind, 'call', words);
  }
  const reply = await read('Call Thomas cancel that call Clara', prior);
  assert.ok(reply.kind === 'call' && reply.conversationId === 'Clara' && reply.text === prior, JSON.stringify(reply));
});

test('confirmation of an ordinary call still works and an addressed quotation stays intact', async () => {
  const { services } = harness();
  const text = 'Tell Clara exactly: “Call Thomas cancel that buy milk”';
  for (const locked of [false, true]) {
    const words = locked ? 'Thomas' : 'Yes';
    const answer = await spokenCommand(services, { words, places: true, locked, final: true,
      asked: { action: 'call', among: ['Thomas'] } }, chats, new Set());
    assert.deepEqual(answer, { kind: 'call', conversationId: 'Thomas', name: 'Thomas' });
    const reply = await spokenCommand(services, { words: 'Clara', places: true, locked, final: true,
      asked: { action: 'tell', text, among: ['Thomas', 'Clara'] } }, chats, new Set());
    assert.ok(reply.kind === 'send' && reply.to?.id === 'Clara' && reply.text === text, JSON.stringify(reply));
  }
});

test('the last call-and-tell fallback must not build a new question for a cancelled call', () => {
  const people = [{ id: 'Thomas', name: 'Thomas', label: 'Thomas' }];
  const words = 'Call Thomas and tell him hello cancel that buy milk';
  for (const locked of [false, true]) for (const final of [false, true]) {
    const check = (text: string) => inContext({ words: text, places: true, locked, final }, people, { kind: 'note', text: 'hello' });
    assert.deepEqual(check(words), final ? { kind: 'request', text: words } : { kind: 'more' });
    const text = 'Call Thomas and tell him hello';
    assert.deepEqual(check(text), { kind: 'ask', action: 'call', among: [{ conversationId: 'Thomas', name: 'Thomas' }], text });
  }
});

const two = [['t1', 'Thomas Maier'], ['t2', 'Thomas Huber']].map(([id, name]) => ({ ...chats[0], id, title: name, displayTitle: name })) as typeof chats;
const calls = (words: string, among = chats, id = 'Thomas') => spokenCommand(harness().services,
  { words, places: true, tasksDestination: true, final: false }, among, new Set(),
  async (ask) => ({ want: 'call', sure: .99, done: true, place: ask.places.find((p) => p.id === id) }));

test('what the other one is to cancel or stop is the topic of the call, not its end', async () => {
  for (const words of [
    'Call Thomas and tell him to cancel the meeting.', 'Call Thomas and tell him to cancel it.', 'Call Thomas to cancel the meeting.',
    'Call Thomas, he should stop the delivery.', 'Call Thomas about the cancel button.', 'Call Thomas at the bus stop.',
    'Call Thomas and ask him to drop it off tomorrow.', 'Call Thomas. Tell him to skip it.', 'Call Thomas and tell him not to stop.',
    'Ruf Thomas an und sag ihm, er soll das Treffen abbrechen.', 'Ruf Thomas an, er soll es lieber nicht kaufen.',
    'Call Thomas and tell him I have to cancel the meeting.', 'Call Thomas and ask him if we can cancel it.', 'Call Thomas and say we should cancel the order.', 'Call Thomas because the machine will not stop.',
    'Ruf Thomas an und sag ihm, ich muss das Treffen abbrechen.', 'Ruf Thomas an und frag, ob er den Auftrag abbrechen kann.', 'Ruf Thomas an und sag ihm, wir kommen doch nicht.',
  ]) {
    const one = await calls(words);
    assert.ok(one.kind === 'call' && one.conversationId === 'Thomas', words + ' ' + JSON.stringify(one));
    const which = await calls(words, two, 't1');
    assert.ok(which.kind === 'ask' && which.among.length === 2, words + ' ' + JSON.stringify(which));
  }
});

test('the same words that give the call itself up neither ring nor ask', async () => {
  for (const words of [
    'Call Thomas. I want to cancel that.', 'Call Thomas I want to cancel that', 'Call Thomas, I told you to cancel that.', 'Call Thomas. He should. Stop.',
    'Call Thomas, tell him to come, cancel that.', 'Call Thomas and tell him to stop it. Cancel the call.', 'Call Thomas and tell him to wait never mind buy milk',
    'Call Thomas to stop', 'Ruf Thomas an, er soll das machen. Lieber nicht. Milch kaufen.', 'Ruf Thomas an, er soll kommen, vergiss es.', 'Ruf Thomas an abbrechen',
    'Call Thomas and tell him hello I want to cancel that buy milk', 'Call Thomas and tell him I have to cancel it. Cancel that.', 'Call Thomas. We should cancel that.', 'Call Thomas at the bus stop cancel that buy milk',
    'Ruf Thomas an, ich will doch nicht.', 'Ruf Thomas an, ich muss das abbrechen.', 'Ruf Thomas an und sag ihm, ich komme, lieber nicht, Milch kaufen.',
  ]) for (const [among, id] of [[chats, 'Thomas'], [two, 't1']] as const) {
    const result = await calls(words, among, id);
    assert.ok((result.kind === 'more' && !result.done) || result.kind === 'stop', words + ' ' + id + ' ' + JSON.stringify(result));
  }
});

/** Nothing goes out: the whole words stay, or the phone goes on listening. */
const kept = (final: boolean, text: string) => (final ? { kind: 'request', text } : { kind: 'more' });
const states = [false, true].flatMap((locked) => [false, true].map((final) => ({ locked, final })));

/** Turns as the phone and the PC run them: only a question back carries a name and a topic into the next one
 * (SpokenTurn.ask, float-hey.ts). The stand-in knows what a model can know: an order and a name in these very words. */
function talking(state: { locked: boolean; final: boolean }, sure = .99) {
  const { services } = harness();
  const hear = (words: string, asked?: SpokenAsk) => spokenCommand(services, { words, places: true, tasksDestination: true, ...state, ...(asked ? { asked } : {}) },
    chats, new Set(), async (ask) => {
      const place = ask.places.filter((p) => words.includes(p.id)).at(asked ? -1 : 0);
      return place && /^(call|ruf)/i.test(words) ? { want: 'call', sure, done: true, place } : { want: 'talk', sure: .99 };
    });
  return async (first: string, answer: string) => {
    const reply = await hear(first);
    const asked = reply.kind === 'ask' ? { action: reply.action, among: reply.among.map((one) => one.conversationId), ...(reply.text ? { text: reply.text } : {}) } : undefined;
    return { reply, next: await hear(answer, asked) };
  };
}

test('a cancellation run into the call or into "he can" is neither rung nor asked about', async () => {
  const { services } = harness();
  for (const text of [
    'Call Thomas cancel that buy milk', 'Ruf Thomas an stop Milch kaufen', 'Call Thomas as soon as he can never mind buy milk', 'Call Thomas when he can stop buy milk',
    'Call Thomas he should, cancel that, buy milk', 'Call Thomas if he can cancel that buy milk', "Call Thomas I can't cancel that buy milk",
    'Call Thomas and tell him to cancel it buy milk', 'Call Thomas about the train stop buy milk', 'Ruf Thomas an sobald er kann lieber nicht Milch kaufen',
    'Ruf Thomas an er soll das machen abbrechen Milch kaufen', "Call Thomas don't call him buy milk", "Call Thomas don't call him Buy milk", "Call Thomas don't call Thomas buy milk",
    'Ruf Thomas an ruf ihn nicht an Milch kaufen', 'Ruf Thomas an hat sich erledigt Milch kaufen',
  ]) for (const { locked, final } of states) {
    const why = [text, locked, final].join(' ');
    const hear = (words: string, sure: number) => spokenCommand(services, { words, places: true, tasksDestination: true, locked, final }, chats, new Set(),
      async (ask) => ({ want: 'call', sure, done: true, place: ask.places.find((p) => p.id === 'Thomas') }));
    for (const sure of [.99, .6, .3]) {
      assert.deepEqual(await hear(text, sure), kept(final, text), sure + ' ' + why);
      // The phone still listens: the answer comes behind the same words, and a stubborn model names him again.
      for (const more of [' Yes', '. Yes.', '. Thomas.']) assert.deepEqual(await hear(text + more, sure), kept(final, text + more), more + ' ' + sure + ' ' + why);
    }
    const asks = inContext({ words: text, places: true, locked, final }, chats.map(({ id }) => ({ id, name: id, label: id })),
      { kind: 'ask', action: 'call', among: [{ conversationId: 'Thomas', name: 'Thomas' }], text });
    assert.deepEqual(asks, kept(final, text), why);
  }
});

test('after a cancelled call a later "yes" or name finds nothing to pick up, and a new call has no old topic', async () => {
  for (const state of states) for (const sure of [.99, .6]) for (const text of ['Call Thomas cancel that buy milk', 'Call Thomas. Never mind. Buy milk.', 'Ruf Thomas an vergiss es Milch kaufen']) {
    const talk = talking(state, sure), why = JSON.stringify([text, state, sure]);
    for (const words of ['Yes', 'Thomas', 'The first one']) {
      const { reply, next } = await talk(text, words);
      assert.deepEqual(reply, kept(state.final, text), why);
      assert.deepEqual(next, kept(state.final, words), words + ' ' + why);
    }
    for (const name of ['Clara', 'Thomas']) assert.deepEqual((await talk(text, 'Call ' + name)).next, { kind: 'call', conversationId: name, name }, why);
  }
});

test('a topic that only speaks of cancelling still rings, or is asked about, and "yes" takes it along', async () => {
  for (const state of states) for (const text of ['Call Thomas and tell him to cancel the meeting', 'Call Thomas and tell him to cancel the meeting.']) {
    const why = JSON.stringify([text, state]);
    const sure = (await talking(state)(text, 'Yes')).reply;
    assert.ok(sure.kind === 'call' && sure.conversationId === 'Thomas', why + JSON.stringify(sure));
    for (const words of ['Yes', 'Thomas']) {
      const { reply, next } = await talking(state, .5)(text, words);
      assert.deepEqual(reply, { kind: 'ask', action: 'call', among: [{ conversationId: 'Thomas', name: 'Thomas' }], text }, why);
      assert.deepEqual(next, { kind: 'call', conversationId: 'Thomas', name: 'Thomas', text }, words + ' ' + why);
    }
  }
});
test('what cannot be stopped, or is his to cancel, still is what the call is about', async () => {
  for (const words of [
    "Call Thomas and tell him I can't stop the car.", 'Call Thomas and ask him if he can cancel it.', 'Call Thomas, he will not cancel the order.',
    'Call Thomas and tell him to cancel that meeting.', "Call Thomas, the machine won't stop.", 'Call Thomas and tell him to skip it and come home.', "Call Thomas, don't call Clara.", "Call Thomas. Don't call him Tom.",
  ]) {
    const one = await calls(words);
    assert.ok(one.kind === 'call' && one.conversationId === 'Thomas', words + ' ' + JSON.stringify(one));
  }
});
