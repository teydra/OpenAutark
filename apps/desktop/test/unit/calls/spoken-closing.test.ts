// An order to the phone at the end of a dictated text (runtime/calls/spoken-closing.ts, spoken-command.ts): when it is asked for,
// what of the model's answer counts, and what follows: the text goes out, or stays on the phone while it rings.
// Owns: these assertions only. Never: a real model (test/live/spoken-closing-eval.ts measures one), a call or a phone.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';
import type { LeanCall } from '../../../src/runtime/engines/lean-codex.ts';
import { closes, CLOSING_SYSTEM, closingInput, closingModel, closingOf, tailOf, type AskClosing, type ClosingAsk, type ClosingOrder } from '../../../src/runtime/calls/spoken-closing.ts';
import { spokenCommand, type SpokenInput } from '../../../src/runtime/calls/spoken-command.ts';
import type { ReadingAsk, SpokenReading, Want } from '../../../src/runtime/calls/spoken-reading.ts';

const NOW = Date.parse('2026-12-24T17:00:00Z');
const chat = (id: string, title: string, agent: string) => ({
  id, title, displayTitle: title, unread: 0, openTasks: 0, members: [{ memberId: 'human', kind: 'human' }, { memberId: agent, kind: 'agent' }],
}) as unknown as ConversationSummary;
const chats = [chat('c-thomas', 'Thomas', 'thomas'), chat('c-mila', 'Mila', 'mila'), chat('c-meyer', 'Anna Meyer', 'anna-1'), chat('c-maier', 'Anna Maier', 'anna-2')];
const s = { chats: {}, clock: { now: () => NOW }, log: { warn: () => {} } } as never;
const THOMAS = { kind: 'chat', id: 'c-thomas', name: 'Thomas' } as const;
const placeOf = (id: string) => { const one = chats.find((each) => each.id === id); return { kind: 'chat' as const, id, name: one?.title ?? '', label: one?.title ?? '' }; };
const TEXT = 'The button on the start page is cut off on the tablet, please have a look at it before Monday.';
const KEPT = TEXT.slice(0, -1); // the end word cuts the mark off as well

/** What the small model reads the words as; `read` holds what it was asked. */
const read: ReadingAsk[] = [];
const says = (want: Want, extra: Partial<SpokenReading> = {}) => async (ask: ReadingAsk): Promise<SpokenReading> => { read.push(ask); return { want, sure: 0.95, ...extra }; };
/** The stronger one hears this order at the end; `asked` holds what it was asked. */
const asked: ClosingAsk[] = [];
const hears = (order: ClosingOrder, words: string, id?: string): AskClosing => async (ask) => { asked.push(ask); return { order, words, sure: 0.98, ...(id ? { place: placeOf(id) } : {}) }; };
const deaf: AskClosing = async (ask) => { asked.push(ask); return undefined; };
const said = (input: SpokenInput | string, closing: AskClosing, model: Parameters<typeof spokenCommand>[4] = says('note')) => {
  read.length = asked.length = 0;
  return spokenCommand(s, { places: true, tasksDestination: true, ...(typeof input === 'string' ? { words: input } : input) }, chats, new Set(), model, closing);
};

test('a word of sending, of tasks or of calling near the end is the reason to ask, in many languages; none is no reason', () => {
  const orders = ['Send to task.', 'Schick das ab.', 'Leite das weiter.', 'Envíalo a mis tareas.', 'Ajoute ça à mes tâches.', 'Mandalo alle attività.', 'Envia para as tarefas.', 'Stuur dit naar mijn taken.', 'Wyślij to do zadań.',
    'Pošli to do úkolů.', 'Küldd el.', 'Bunu görevlere gönder.', 'Skicka det.', 'Отправь это в задачи.', 'Надішли це.', 'Στείλε το.', 'أرسلها إلى المهام', 'שלח את זה', 'इसे भेजो', 'Gửi đi.', 'ส่งเลย', '发送到任务。', 'タスクに送って。', '작업으로 보내줘',
    'Call Thomas.', 'Ruf Thomas an.', 'Llama a Thomas.', 'Appelle Thomas.', 'Chiama Thomas.', 'Zadzwoń do Thomasa.', 'Позвони Томасу.'];
  for (const order of orders) assert.equal(closes(`${TEXT} ${order}`), true, order);
  for (const words of [TEXT, `${TEXT} Thank you.`, 'Das Fenster in der Küche klemmt, seit es so kalt geworden ist, und die Tür geht auch nicht mehr richtig zu.']) assert.equal(closes(words), false, words);
  for (const words of ['Send it.', 'Okay, please send it', 'Call Thomas.', '']) assert.equal(closes(words), false, `nothing was dictated before it: ${words}`);
  assert.equal(closes(`Send the offer to the customer. ${'It should be ready by the end of the week. '.repeat(3)}`), false, 'far from the end');
});

test("only the last words of the text count as the order, whatever the marks between them; the model's own words cut nothing", () => {
  assert.equal(tailOf('Buy milk. Send it, to my Tasks!', 'send it to my tasks'), 'Send it, to my Tasks!');
  assert.equal(tailOf('Kauf Milch. Schick das ab. ', 'Schick das ab.'), 'Schick das ab.');
  assert.equal(tailOf('Papier kaufen. Envoie-le à mes tâches', 'envoie le a mes taches'), 'Envoie-le à mes tâches');
  assert.equal(tailOf('请检查首页。发送到任务。', '发送到任务'), '发送到任务。');
  assert.equal(tailOf('Please resend it', 'send it'), undefined, 'in the middle of a word');
  assert.equal(tailOf('Send it to Thomas tomorrow', 'Send it to Thomas'), undefined, 'not the end');
  assert.equal(tailOf('Buy milk.', 'Send it.'), undefined, 'made up');
  assert.equal(tailOf('it', 'send it'), undefined, 'longer than the text');
  assert.equal(tailOf('Buy milk.', ''), undefined);
});

test("the model's answer counts when it holds together", () => {
  const ask = { words: `${TEXT} Send it to Thomas.`, chats: [placeOf('c-thomas')] };
  const answer = (extra: object) => closingOf(JSON.stringify({ words: 'Send it to Thomas.', order: 'tell', to: 'c1', sure: 0.9, ...extra }), ask);
  assert.deepEqual(answer({}), { order: 'tell', words: 'Send it to Thomas.', place: placeOf('c-thomas'), sure: 0.9 });
  assert.equal(answer({ order: 'task', to: '' }), undefined);
  assert.equal(answer({ order: 'send' }), undefined);
  assert.equal(answer({ order: 'send', to: '' }), undefined, 'a named recipient is not the selected field');
  const toAnna = 'Send it to Anna.';
  assert.equal(closingOf(JSON.stringify({ order: 'send', words: toAnna, to: '', sure: 0.99 }),
    { words: 'Buy milk. ' + toAnna, chats: [placeOf('c-meyer'), placeOf('c-maier')] }), undefined);
  const words = 'Send to tasks.';
  const task = { ...ask, words: `${TEXT} ${words}` };
  assert.deepEqual(closingOf(JSON.stringify({ order: 'task', words, to: '', sure: 0.9 }), task), { order: 'task', words, sure: 0.9 });
  assert.equal(closingOf(JSON.stringify({ order: 'send', words, to: '', sure: 0.9 }), task), undefined);
  for (const extra of [{ order: 'none' }, { order: 'delete' }, { sure: 0.4 }, { sure: 'very' }, { to: 'c9' }, { to: '' }, { words: '' }, { words: 7 }, { words: TEXT }, { words: ask.words }]) assert.equal(answer(extra), undefined, JSON.stringify(extra));
  for (const broken of ['', 'null', 'Send it.', '[]']) assert.equal(closingOf(broken, ask), undefined, broken);
  assert.match(closingInput({ words: `${'far away '.repeat(400)}${TEXT}`, chats: [] }), /Chats:\n\(none\)\n\nText:\n… /);
});

test('"send it" and "send it to my tasks": the text goes out without the order, at once after a long quiet and as a note at a pause (even the final reading expires if speech resumes)', async () => {
  for (const [order, words] of [['send', 'Send it.'], ['task', 'Schick das an meine Tasks.']] as const) {
    assert.deepEqual(await said({ words: `${TEXT} ${words}`, final: true }, hears(order, words)), { kind: 'note', done: true, text: TEXT, ...(order === 'task' ? { tasks: true } : {}) }, words);
    assert.deepEqual(await said(`${TEXT} ${words}`, hears(order, words)), { kind: 'note', text: TEXT, done: true, ...(order === 'task' ? { tasks: true } : {}) }, `${words} – "… to the customer" may still come`);
  }
  assert.deepEqual(asked.map((ask) => ask.chats.map((one) => one.id)), [chats.map((one) => one.id)], 'asked once, with the chats an order may name');
  const at = NOW + 1e7;
  assert.deepEqual(await said({ words: `${TEXT} Send it.`, final: true }, hears('send', 'Send it.'), says('task', { at })), { kind: 'note', done: true, text: TEXT, at }, 'the time in it goes along');
});

test('a phone without the Tasks destination never sends an explicit Tasks order to its selected chat', async () => {
  const words = TEXT + ' Send to tasks.';
  for (const final of [false, true]) {
    const got = await spokenCommand(s, { words, final, places: true }, chats, new Set(), says('note'), hears('task', 'Send to tasks.'));
    assert.deepEqual(got, final ? { kind: 'request', text: words } : { kind: 'more' });
  }
});

test('a guess by the small model cannot decide where a plain "send it" goes; an order to the tasks goes there all the same', async () => {
  const words = 'Tell Thomas that the tiles come on Monday.', tell = says('tell', { place: placeOf('c-thomas') });
  assert.deepEqual(await said({ words: `${words} Send it.`, final: true }, hears('send', 'Send it.'), tell), { kind: 'note', done: true, text: words });
  assert.deepEqual(await said({ words: `${words} Send it to my tasks.`, final: true }, hears('task', 'Send it to my tasks.'), tell), { kind: 'note', done: true, text: words, tasks: true });
});

test('"send it to Thomas" goes to his chat, "call Thomas" rings him and the text stays', async () => {
  assert.deepEqual(await said({ words: `${TEXT} Send it to Thomas.`, final: true }, hears('tell', 'Send it to Thomas.', 'c-thomas')), { kind: 'note', done: true, text: TEXT, to: THOMAS });
  assert.deepEqual(await said(`${TEXT} Send it to Thomas.`, hears('tell', 'Send it to Thomas.', 'c-thomas')), { kind: 'note', text: TEXT, to: THOMAS, done: true });
  for (const order of ['Call Thomas.', 'Und jetzt ruf bitte Thomas an.']) {
    assert.deepEqual(await said(`${TEXT} ${order}`, hears('call', order, 'c-thomas'), says('task')), { kind: 'call', conversationId: 'c-thomas', name: 'Thomas', text: TEXT }, order);
  }
});

test('a confident closing answer cannot separate an order from a quote, refusal or time', async () => {
  for (const [lead, order, end] of [
    ['She said,', 'call', 'Call Thomas.'],
    ['She said: “', 'call', 'Call Thomas.”'],
    ['She wrote: "', 'send', 'Send it."'],
    ['Auf dem Knopf steht „', 'task', 'Send to task.“'],
    ['The label reads', 'call', 'call Thomas.'],
    ['', 'call', 'Appelle Thomas à neuf heures.'],
    ['He told me', 'call', 'please call Thomas.'],
    ['She wrote:', 'task', 'Send it to tasks.'],
    ["Don't", 'send', 'send it.'],
    ["I don’t want to", 'send', 'send it.'],
    ["I don't ever", 'call', 'call Thomas.'],
    ["The button is labelled '", 'call', "Call Thomas'."],
    ['', 'send', "Don't send it."],
    ['Jetzt', 'call', 'ruf Thomas nicht an.'],
    ['', 'call', 'Call Thomas, at 9:30.'],
  ] as const) {
    for (const closingOnly of [false, true]) {
      const words = [TEXT, lead, end].filter(Boolean).join(' ');
      const got = await said({ words, final: true, closingOnly }, hears(order, end, order === 'call' ? 'c-thomas' : undefined));
      assert.equal(asked.length, 1, words);
      assert.deepEqual(got, { kind: 'request', text: words }, words);
    }
  }
});

test('a weak reading cannot turn a refusal or a label into a call, even without punctuation', async () => {
  for (const words of ["Meeting: 'Call Thomas'.", "'Call Thomas'", 'Please don’t call Thomas', 'The label reads call Thomas', 'She said: “Call Thomas.”',
    'I don’t want to call Thomas.', "The button is labelled 'Call Thomas'.", 'Acheter du lait puis appelle Thomas à neuf heures']) {
    const got = await said({ words, final: true }, deaf, says('call', { place: placeOf('c-thomas') }));
    assert.deepEqual(got, { kind: 'request', text: words }, words);
  }
});

test('the time of a longer call is checked on the actual order, not guessed from its prefix', async () => {
  const end = 'Appelle Thomas à neuf heures.', words = 'Buy milk. ' + end;
  const got = await said({ words, final: true }, hears('call', end, 'c-thomas'), says('task', { at: NOW + 60_000 }));
  assert.deepEqual(got, { kind: 'request', text: words });
});

test('a chat key without its name in the order cannot start a call or take the text', async () => {
  for (const [order, words] of [['call', 'Please call Thomas about this.'], ['tell', 'Send it to Thomas.']] as const) {
    const input = { words: `${TEXT} ${words}`, final: true };
    assert.deepEqual(await said(input, hears(order, words, 'c-mila')), { kind: 'request', text: input.words });
  }
});

test('an order that names one of two who sound alike is asked back, with the text', async () => {
  const got = await said(`${TEXT} Call Anna.`, hears('call', 'Call Anna.', 'c-meyer'), says('task'));
  assert.ok(got.kind === 'ask' && got.action === 'call');
  assert.deepEqual([got.among.map((one) => one.conversationId).sort(), got.text], [['c-maier', 'c-meyer'], TEXT]);
});

test('no order, or none the model hears: the words are read as ever, and the order never cuts a text to nothing', async () => {
  const words = `${TEXT} Then send it to the customer.`;
  assert.deepEqual(await said(words, deaf), { kind: 'note', text: words });
  assert.equal(asked.length, 1);
  assert.deepEqual(await said(TEXT, hears('send', 'Monday.')), { kind: 'note', text: TEXT });
  assert.equal(asked.length, 0, 'no word of an order: nobody is asked');
  assert.deepEqual(await said('Okay, please send it.', hears('send', 'send it.')), { kind: 'note', text: 'Okay, please send it.' });
  assert.deepEqual(await said({ words: `${TEXT} Mission complete.` }, hears('send', 'Mission complete.')), { kind: 'send', text: KEPT }, 'the end word needs nobody');
  assert.equal(asked.length, 0);
});

test('nobody is asked while somebody still speaks, or for the answer to a question back', async () => {
  await said({ words: `${TEXT} Send it.`, amid: true }, hears('send', 'Send it.'));
  assert.equal(asked.length, 0);
  const open = { action: 'call' as const, among: ['c-meyer', 'c-maier'] };
  await said({ words: 'Anna Meyer, and send it', asked: open }, hears('send', 'send it'));
  assert.equal(asked.length, 0);
  // an answer that ends like an order to the tasks is looked at: that order is no answer
  await said({ words: 'Anna Meyer, and send it to her tasks', asked: open }, hears('send', 'send it'));
  assert.equal(asked.length, 1);
});

test('a locked phone holds what an order would send, unless every reading calls it harmless', async () => {
  const input = { words: `${TEXT} Send it.`, final: true, locked: true };
  assert.deepEqual(await said(input, hears('send', 'Send it.'), says('note', { risk: 'none' })), { kind: 'note', done: true, text: TEXT });
  assert.ok(read.length && read.every((ask) => ask.locked));
  for (const risk of ['money', undefined] as const) assert.deepEqual(await said(input, hears('send', 'Send it.'), says('note', { risk })), { kind: 'note', done: true, text: TEXT, hold: true }, String(risk));
});

test('a locked phone keeps a message when the whole dictation including its order was too long for the risk check', async () => {
  const text = 'x'.repeat(5995);
  const input = { words: `${text} Send it to Thomas.`, final: true, locked: true };
  const got = await said(input, hears('tell', 'Send it to Thomas.', 'c-thomas'), says('note', { risk: 'none' }));
  assert.deepEqual(got, { kind: 'note', done: true, text, to: THOMAS, hold: true });
});

test('a smaller model cannot turn a quoted order into a call or a post after a stronger model declined', async () => {
  for (const [want, end] of [['call', 'Call Thomas.'], ['tell', 'Send this to Thomas.']] as const) {
    const words = `The label on the button is wrong. It says: ${end}`;
    const got = await said({ words, final: true }, deaf, says(want, { place: placeOf('c-thomas') }));
    assert.deepEqual(got, { kind: 'request', text: words });
  }
});

test('a garbled "Hey Autark" before the text goes, the order is asked for once', async () => {
  const words = `He owed ${TEXT} Send it.`;
  assert.deepEqual(await said({ words, called: true, final: true }, hears('send', 'Send it.'), says('note', { called: 'He owed' })), { kind: 'note', done: true, text: TEXT });
  assert.equal(asked.length, 1);
});

test('a deliberate tap on the mic: only a confirmed closing order acts, never a guess about a whole dictation', async () => {
  const input = { closingOnly: true, final: true, words: 'Check the bill. Call Thomas.' };
  const keep = { kind: 'request', text: input.words };
  const call = hears('call', 'Call Thomas.', 'c-thomas');
  assert.deepEqual(await said(input, call), { kind: 'call', conversationId: 'c-thomas', name: 'Thomas', text: 'Check the bill.', closing: true });
  assert.equal(read.length, 0);
  assert.deepEqual(await said(input, deaf, says('call', { place: placeOf('c-thomas') })), keep);
  for (const extra of [{ locked: true }, { final: false }, { amid: true }]) assert.deepEqual(await said({ ...input, ...extra }, call), keep);
  for (const words of ['Stop.', 'Call Thomas.', 'Buy milk. Mission complete.', 'He said: send it.']) {
    assert.deepEqual(await said({ ...input, words }, deaf), { kind: 'request', text: words });
  }
  assert.deepEqual(await said({ ...input, words: 'Buy milk. Send to tasks.' }, hears('task', 'Send to tasks.')), { kind: 'send', text: 'Buy milk.', tasks: true, closing: true });
  assert.deepEqual(await said({ ...input, words: 'Call Thomas. Send to tasks.' }, hears('task', 'Send to tasks.'), says('call', { place: placeOf('c-thomas') })), { kind: 'send', text: 'Call Thomas.', tasks: true, closing: true });
});

test('only an unchanged visible draft takes a send command on its own, without reading the draft aloud or sending it for analysis', async () => {
  for (const [order, words] of [['task', 'Send to tasks.'], ['send', 'Schick das ab.']] as const) {
    const input = { closingOnly: true, final: true, words };
    const ask = { words, chats: [] };
    const answer = JSON.stringify({ words, order, sure: 0.99, to: '' });
    assert.equal(closingOf(answer, ask), undefined);
    assert.equal(closingOf(answer, { ...ask, draft: true })?.words, words);
    assert.deepEqual(await said(input, hears(order, words)), { kind: 'request', text: words });
    assert.deepEqual(await said({ ...input, draft: true }, hears(order, words)), { kind: 'send', text: '', closing: true, ...(order === 'task' ? { tasks: true } : {}) });
    assert.equal(asked[0]?.draft, true);
    assert.deepEqual(await said({ ...input, draft: true, locked: true }, hears(order, words)), { kind: 'request', text: words });
    assert.equal(asked.length, 0);
  }
  const input = { words: 'Use the flag -- Send it.', closingOnly: true, final: true };
  assert.deepEqual(await said(input, hears('send', 'Send it.')), { kind: 'send', closing: true, text: 'Use the flag --' });
});

test('an order to the tasks with nothing to send makes no task of its own words', async () => {
  for (const words of ['Send to task.', 'Send it to my tasks', 'Schick das an die Tasks.']) {
    for (const final of [true, false]) {
      assert.deepEqual(await said({ words, final }, deaf, says('task')), final ? { kind: 'request', text: words } : { kind: 'more' }, words);
      assert.equal(read.length, 0, words);
    }
  }
});

test('without a ChatGPT plan the order is read by a strong model, not by the cheapest, whose answer would be thrown away', async (t) => {
  const temp = mkdtempSync(path.join(tmpdir(), 'closing-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const models = [{ id: 'tiny', model: 'tiny', tier: 'small' }, { id: 'mid', model: 'mid', tier: 'mid' }, { id: 'best', model: 'best', tier: 'strong' }];
  const account = { id: 'a', provider: 'anthropic', auth: 'cli', enabled: true, state: 'ok' };
  const ran: string[] = [];
  const s = {
    clock: { now: () => NOW }, log: { warn: () => {} }, decisions: { available: () => true }, paths: { temp },
    accounts: { candidates: () => [], get: () => account, list: () => [account], updateLimits: () => {} },
    catalog: { get: (id: string) => models.find((each) => each.id === id), list: () => models },
    settings: { get: () => ({ routing: { allowPaidFallback: false } }) },
    // as routing/router.ts for this runtime's own questions: the cheapest model that may be asked
    router: { route: async ({ exclude }: { exclude?: string[] }) => ({ accountId: 'a', modelId: models.find((each) => !exclude?.includes(each.id))!.id, engine: 'claude', effort: 'low' }) },
    engines: { get: () => ({ run: async ({ model }: { model: string }) => { ran.push(model); return { stop: 'done', text: JSON.stringify({ words: 'Send it.', order: 'send', to: '', sure: 0.97 }) }; } }) },
  } as never;
  assert.deepEqual(await closingModel(s)({ words: `${TEXT} Send it.`, chats: [], by: NOW + 9_000 }), { order: 'send', words: 'Send it.', sure: 0.97 });
  assert.deepEqual(ran, ['best']);
});

test('the smartest model of the plan is asked; a small model cannot confirm a closing order', async () => {
  const calls: LeanCall[] = [];
  const answer = (sure: number) => JSON.stringify({ words: 'Send it.', order: 'send', to: '', sure });
  const services = (plan: boolean, sure = 0.9) => ({
    clock: { now: () => NOW }, log: { warn: () => {} }, decisions: { available: () => !plan && sure < 0 },
    accounts: { candidates: () => (plan ? [{ id: 'a', provider: 'codex', auth: 'cli', enabled: true, state: 'ok', plan: 'pro', home: 'x', limits: { windows: [{ name: 'weekly', windowMinutes: 10080, usedPercent: 1, resetsAt: NOW + 1e8 }], readAt: NOW } }] : []) },
    catalog: { get: (id: string) => ({ tier: id === 'best' ? 'frontier' : 'small' }), list: () => [{ id: 'best', provider: 'codex', model: 'gpt-6.3-astra', name: 'gpt-6.3-astra', engine: 'codex', efforts: ['low'], caps: {}, tier: 'frontier', strengths: {}, available: true, accounts: [] }] },
    settings: { get: () => ({ routing: { allowPaidFallback: false } }) },
  }) as never;
  const plan = async (_s: unknown, call: LeanCall) => { calls.push(call); return { text: answer(0.97), modelId: 'best' } as never; };
  const ask = { words: `${TEXT} Send it.`, chats: [], by: NOW + 9_000 };
  assert.deepEqual(await closingModel(services(true), plan)(ask), { order: 'send', words: 'Send it.', sure: 0.97 });
  assert.deepEqual([calls[0].system, calls[0].tier, calls[0].effort], [CLOSING_SYSTEM, 'frontier', 'low']);
  assert.ok((calls[0].timeoutMs ?? 0) <= 7_000 && (calls[0].hedgeMs ?? 0) < (calls[0].timeoutMs ?? 0));
  assert.equal(await closingModel(services(true), plan)({ ...ask, by: NOW + 500 }), undefined, 'no time left');
  assert.equal(await closingModel(services(false), plan)(ask), undefined, 'no model at all');
  assert.equal(calls.length, 1);
  assert.equal(await closingModel(services(true), async () => ({ text: answer(1), modelId: 'small' }) as never)(ask), undefined);
  assert.equal(await closingModel(services(true), async () => { throw new Error('gone'); })(ask), undefined);
  const late = { ...ask };
  assert.equal(await closingModel(services(true), async () => {
    late.by = NOW;
    return { text: answer(1), modelId: 'best' } as never;
  })(late), undefined, 'an answer after the deadline');
});
