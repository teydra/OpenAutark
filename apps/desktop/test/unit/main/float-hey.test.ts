// "Hey Autark" on the PC (src/main/float-hey.ts): the listener with the phone's own net and clips – only the words at the
// start of an utterance act, made-up sounds start nothing, a locked PC hears nothing, and only the order to send to
// Tasks sends by voice. A clear "Moonwalk, …" starts a personal browser job.
// Owns: these assertions. Never: a microphone, a speech model or a real person.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { doSpoken, heyOnPc, PcEar, type HeyBar } from '../../../src/main/float-hey.ts';
import { pageCall } from '../../../src/main/float-bar-window.ts';
import { spokenCommand } from '../../../src/runtime/calls/spoken-command.ts';
import type { MoonwalkState } from '../../../src/shared/model/moonwalk.ts';
import { IPC } from '../../../src/shared/api/desktop.ts';
import type { FloatDeps, FloatView } from '../../../src/main/float-bar-types.ts';
import type { SpokenAsk, SpokenCommand } from '../../../src/shared/model/call-spoken.ts';
import { clips, net, pcm } from '../voice/hey-clips.ts';

const RATE = 16_000;
const tick = () => new Promise<void>((done) => { setImmediate(done); });

/** Feeds a sound as the page does (200 ms pieces), then quiet. */
async function play(ear: PcEar, sound: Int16Array, after = 2): Promise<void> {
  const all = new Int16Array(sound.length + after * RATE);
  all.set(sound);
  for (let at = 0; at < all.length; at += 3200) { ear.feed(all.subarray(at, at + 3200)); await tick(); }
}

function listener(reads: () => string, allowed: () => boolean = () => true) {
  const heard: number[] = [], said: string[] = [], listens: boolean[] = [], clear: boolean[] = [];
  const ear = new PcEar({
    net, allowed, log: () => {},
    hear: async (wav) => { heard.push(wav.length); return reads(); },
    said: async (words, sure) => { said.push(words); clear.push(sure); },
    listening: (on) => listens.push(on),
  });
  return { ear, heard, said, listens, clear };
}

test('the phone\'s clips: only "Hey Autark" at the start acts', async (t) => {
  let said = '';
  const rig = listener(() => said);
  for (const clip of clips) {
    said = clip.said;
    const before = { heard: rig.heard.length, said: rig.said.length };
    rig.ear.reset();
    await play(rig.ear, pcm(clip.file));
    const fired = rig.heard.length - before.heard, acted = rig.said.length - before.said;
    t.diagnostic(`${clip.file}: ${fired ? 'ear' : '-'} ${acted ? 'acted' : '-'}`);
    if (clip.end === '-') assert.deepEqual([fired, acted], [0, 0], clip.file);
    else if (clip.end === '~') assert.equal(acted, 0, clip.file);
    else assert.deepEqual([fired, acted], [1, 1], clip.file);
  }
  assert.ok(rig.said.some((words) => /^call peter/i.test(words)), rig.said.join(' | '));
  t.diagnostic(`${rig.said.length} acted of ${clips.length} clips`);
});

test('the name alone and "Hey Alter" never open the PC microphone for a follow-up', async () => {
  const sound = pcm('vctk-3.wav');
  for (const text of ['Autark.', '„AUTARK!“', 'Hey Alter!', 'hey,   ALTER…']) {
    const rig = listener(() => text);
    await play(rig.ear, sound);
    assert.deepEqual([rig.heard.length, rig.listens, rig.said], [1, [], []], text);
  }
  const rig = listener(() => 'Autark, call Peter');
  await play(rig.ear, sound);
  assert.deepEqual([rig.listens, rig.said], [[], ['Call Peter']]);
});

test('a job needs the greeting at the very start, including Canary’s “K. Otark”', async () => {
  for (const [prefix, clear] of [['K. Otark', true], ['Hey Autark', true], ['Autark', false], ['She said Hey Autark', false]] as const) {
    const rig = listener(() => prefix + ', Moonwalk, open the prices.');
    await play(rig.ear, pcm('vctk-3.wav'));
    assert.deepEqual(rig.clear, [clear], prefix);
  }
});

test('a bare "Hey Autark" waits for the request', async () => {
  let said = 'Hey Autark.';
  const rig = listener(() => said);
  const clip = clips.find((one) => one.file === 'vctk-3.wav')!;
  await play(rig.ear, pcm(clip.file));
  assert.deepEqual([rig.said, rig.listens], [[], [true]]);
  said = 'call Peter';
  await play(rig.ear, pcm(clip.file));
  assert.deepEqual([rig.said, rig.listens], [['call Peter'], [true, false]]);
});

/** Noise, breathing, knocks, a buzz like a voice and a hiss: one minute each, seeded, so every run hears the same. */
function madeUp(): Record<string, Int16Array> {
  let seed = 7;
  const random = () => { seed = (seed * 48_271) % 2_147_483_647; return seed / 2_147_483_647 * 2 - 1; };
  const make = (value: (i: number, seconds: number) => number) => Int16Array.from({ length: 60 * RATE }, (_, i) => Math.max(-32_000, Math.min(32_000, value(i, i / RATE))));
  let low = 0, phase = 0;
  return {
    noise: make(() => random() * 3000),
    breath: make((_, s) => { low += (random() - low) * 0.15; return low * 12_000 * Math.max(0, Math.sin(s * 1.6)) ** 2; }),
    knocks: make((i) => (i % 7000 < 400 ? random() * 20_000 * (1 - (i % 7000) / 400) : random() * 30)),
    buzz: make((_, s) => { phase += 2 * Math.PI * (130 + 50 * Math.sin(s * 3.1)) / RATE; return [1, 2, 3, 5, 8].reduce((sum, h) => sum + Math.sin(phase * h) / h, 0) * 4000 * Math.max(0, Math.sin(s * 9)); }),
    hum: make((i) => 9000 * Math.sin(i * 0.08)),
  };
}

test('made-up sounds do not wake the ear; a real hiss that does is dropped by the text check', async (t) => {
  const rig = listener(() => 'sss');
  for (const [name, sound] of Object.entries({ ...madeUp(), hiss: pcm('hiss.wav') })) {
    const before = rig.heard.length;
    rig.ear.reset();
    await play(rig.ear, sound);
    const fired = rig.heard.length - before;
    t.diagnostic(`${name}: ${(sound.length / RATE).toFixed(0)} s, the ear fired ${fired} times`);
    if (name !== 'hiss') assert.equal(fired, 0, name);
  }
  assert.deepEqual(rig.said, []);
});

test('not allowed (switched off, locked, hidden): the microphone is closed and nothing is read', async () => {
  const rig = listener(() => 'Hey Autark, call Peter', () => false);
  assert.equal(rig.ear.feed(pcm('vctk-3.wav')), false);
  await play(rig.ear, pcm('vctk-3.wav'));
  assert.deepEqual([rig.heard, rig.said], [[], []]);
});

function bar(draft = '', sends = true, shows: Partial<FloatView> = {}, shown = true) {
  const acts: string[] = [], sent: string[] = [], bare: boolean[] = [];
  const view = { text: draft, ...shows } as FloatView;
  const value: HeyBar = {
    shown, inHand: false, view: () => view,
    act: async (action) => {
      acts.push(action.act);
      delete view.done;
      if (action.act === 'open') delete view.note; // as the bar does
      if (action.act === 'text') view.text = action.text;
      if (action.act === 'send') {
        bare.push(action.bare);
        if (sends) { sent.push(action.text); view.text = ''; view.done = true; } else view.note = 'Not sent: away';
      }
      return { ...view };
    },
  };
  return { value, acts, sent, bare, view };
}

async function spoken(words: string, command: SpokenCommand, { allowed = true, draft = '', sends = true, asked, shows, shown, ...more }: { clear?: boolean; allowed?: boolean; draft?: string; sends?: boolean; asked?: SpokenAsk; shows?: Partial<FloatView>; shown?: boolean; off?: () => boolean; free?: () => Promise<void>; seen?: boolean; overtaken?: () => boolean; openMoon?: () => void } = {}) {
  const rig = bar(draft, sends, shows, shown), called: string[] = [], notes: string[] = [], methods: string[] = [], added: string[] = [], params: Record<string, unknown>[] = [];
  const opened: MoonwalkState[] = [];
  const rpc = { call: async (method: string, input: Record<string, unknown>) => { methods.push(method); params.push(input); return method === 'moonwalk.start' ? { at: 1, jobs: [] } : command; } } as unknown as FloatDeps['rpc'];
  const queued: unknown[][] = [];
  const call = pageCall({ load: () => queued.push(['load']) }, { sendWhenLoaded: (...args) => queued.push(args) });
  const question = await doSpoken(words, { clear: true, spokenMoon: (state) => opened.push(state), rpc, bar: rig.value, call: (id, ref) => { called.push(id); call(id, ref); }, allowed: () => allowed, say: (note) => notes.push(note), log: () => {}, redraw: () => {}, add: (text) => added.push(text), ...more, ...(asked ? { asked } : {}) });
  return { opened, called, queued, notes, methods, added, inputs: params, params: params[0]!, question, acts: rig.acts, sent: rig.sent, bare: rig.bare, text: rig.view.text };
}

test('what the words do: a call starts, a message is a draft the person sends', async () => {
  const call = await spoken('call Peter', { kind: 'call', conversationId: 'c1', name: 'Peter' });
  assert.deepEqual([call.called, call.acts], [['c1'], []]);
  assert.deepEqual(call.queued, [['load'], [IPC.navigate, { conversationId: 'c1', call: true }]]);
  assert.deepEqual(call.params, { words: 'call Peter', final: true, places: true, tasksDestination: true, moonwalk: true, draft: false });
  const send = await spoken('tell Peter I am late mission complete', { kind: 'send', text: 'I am late', to: { kind: 'chat', id: 'c1', name: 'Peter' } });
  assert.deepEqual([send.called, send.acts, send.text], [[], ['text', 'open'], 'tell Peter I am late']);
  const note = await spoken('remind me to buy milk', { kind: 'note', text: 'remind me to buy milk' });
  assert.deepEqual([note.acts, note.text, note.methods, note.sent], [['text', 'open'], 'remind me to buy milk', ['calls.said'], []]);
  const ask = await spoken('call Sam', { kind: 'ask', action: 'call', among: [{ conversationId: 'a', name: 'Sam A' }, { conversationId: 'b', name: 'Sam B' }] });
  assert.match(ask.notes[0]!, /Sam A, Sam B/);
  assert.deepEqual(ask.called, []);
  const locked = await spoken('call Peter', { kind: 'call', conversationId: 'c1', name: 'Peter' }, { allowed: false });
  assert.deepEqual([locked.called, locked.acts], [[], []]);
});

test('spoken calls and joins queue the original chat reference while the window loads', async () => {
  const chatRef = 'A_~.:-9'.padEnd(200, 'z');
  for (const kind of ['call', 'join'] as const) {
    for (const conversationId of ['1.2.3', 'ch_legacy']) {
      const rig = await spoken(kind + ' Peter', { kind, conversationId, chatRef, name: 'Peter' });
      assert.deepEqual(rig.queued, [['load'], [IPC.navigate, { conversationId, chatRef, call: true }]]);
      assert.deepEqual(rig.notes, []);
    }
  }
});

test('no spoken call or join by number alone or with a malformed reference; the draft stays', async () => {
  for (const kind of ['call', 'join'] as const) {
    const command = { kind, conversationId: '1.2.3', name: 'Peter' };
    const missing = await spoken('buy milk, ' + kind + ' Peter', { ...command, text: 'buy milk' }, { draft: 'First' });
    assert.deepEqual([missing.queued, missing.sent, missing.text], [[], [], 'First buy milk']);
    assert.match(missing.notes[0]!, /No call started/);
    for (const conversationId of ['1.2.3', 'ch_legacy']) {
      for (const chatRef of ['', ' leading', 'a/b', 'x'.repeat(201), null, 123]) {
        const bad = await spoken(kind + ' Peter', { ...command, conversationId, chatRef } as SpokenCommand, { draft: 'First' });
        assert.deepEqual([bad.queued, bad.sent, bad.text, bad.acts], [[], [], 'First', ['open']]);
        assert.match(bad.notes[0]!, /No call started/);
      }
    }
  }
});

test('the page listens only when the setting is on and the PC is unlocked', () => {
  let on = false, locked = false;
  const rig = bar();
  const hey = heyOnPc({ on: () => on, locked: () => locked, net }, rig.value, { rpc: {} as FloatDeps['rpc'], call: () => {}, log: () => {} }, () => {});
  const piece = Buffer.alloc(6400).toString('base64');
  assert.deepEqual([hey.seen(rig.view).ear, hey.feed(piece)], [undefined, false]);
  on = true;
  assert.deepEqual([hey.seen(rig.view).ear, hey.feed(piece)], [true, true]);
  locked = true;
  assert.deepEqual([hey.seen(rig.view).ear, hey.feed(piece)], [undefined, false]);
});

test('a question back or a stop keeps what was said as the draft', async () => {
  const ask = await spoken('tell Sam the offer is ready', { kind: 'ask', action: 'tell', text: 'the offer is ready', among: [{ conversationId: 'a', name: 'Sam A' }, { conversationId: 'b', name: 'Sam B' }] });
  assert.equal(ask.text, 'the offer is ready');
  const stop = await spoken('buy milk, stop', { kind: 'stop', text: 'buy milk' });
  assert.deepEqual([stop.text, stop.acts.at(-1)], ['buy milk', 'close']);
});

test('a direct order starts one personal browser job, unless overtaken or locked', async () => {
  const words = 'Moonwalk, open the prices', order = { kind: 'moonwalk', text: 'open the prices' } as const;
  const rig = await spoken(words, order);
  assert.deepEqual(rig.methods, ['calls.said', 'moonwalk.start']);
  assert.deepEqual(rig.inputs[1], { job: order.text, pc: true }, 'a spoken job works on the whole device');
  assert.deepEqual(rig.opened, [{ at: 1, jobs: [] }]);
  assert.deepEqual(rig.sent, []);
  for (const options of [{ clear: false }, { allowed: false }, { overtaken: () => true }]) {
    assert.deepEqual((await spoken(words, order, options)).methods, ['calls.said']);
  }
});

test('"Moonwalk" and nothing more opens its panel, which asks by listening', async () => {
  let opened = 0;
  const rig = await spoken('Moonwalk', { kind: 'moonwalk', text: '' }, { openMoon: () => { opened++; } });
  assert.deepEqual([rig.methods, opened, rig.text], [['calls.said'], 1, '']);
});

const PANEL: Partial<FloatView> = { look: 'panel' };

test('legacy explicit Tasks orders never take an older draft along', async () => {
  const words = 'Moonwalk, open the page with the prices', order: SpokenCommand = { kind: 'note', text: words, tasks: true };
  const alone = await spoken(words, order);
  assert.deepEqual([alone.sent, alone.text, alone.called], [[words], '', []]);
  const visible = await spoken(words, order, { shows: PANEL });
  assert.deepEqual(visible.bare, [true], 'an older screenshot or recording stays');
  for (const shows of [PANEL, {}]) { // in sight or not
    const drafted = await spoken(words, order, { draft: 'the offer for Peter', shows });
    assert.deepEqual([drafted.sent, drafted.text, drafted.acts], [[], `the offer for Peter ${words}`, ['text', 'open']]);
    assert.match(drafted.notes[0]!, /draft is still open/);
  }
  const failed = await spoken(words, order, { sends: false });
  assert.deepEqual([failed.text, failed.acts.at(-1)], [words, 'open']); // not lost
  const late = await spoken(words, order, { overtaken: () => true });
  assert.deepEqual([late.sent, late.text], [[], words]);
  const held = await spoken(words, { ...order, hold: true });
  assert.deepEqual([held.sent, held.text], [[], words]);
});

test('the order to send to Tasks sends the draft and what was said, and only that order', async () => {
  const both = await spoken('buy milk, send it to my tasks', { kind: 'send', text: 'buy milk', tasks: true }, { draft: 'and bread', shows: PANEL });
  assert.deepEqual([both.sent, both.text, both.acts, both.params.draft], [['and bread buy milk'], '', ['text', 'send'], true]);
  const bare = await spoken('send to task', { kind: 'note', text: '', tasks: true, done: true }, { draft: 'buy milk', shows: PANEL });
  assert.deepEqual([bare.sent, bare.text], [['buy milk'], '']);
  const failed = await spoken('bread, send to task', { kind: 'send', text: 'bread', tasks: true }, { draft: 'milk', sends: false, shows: PANEL });
  assert.deepEqual([failed.text, failed.added, failed.acts, failed.notes], ['milk bread', ['bread'], ['text', 'send', 'open'], ['Not sent: away']]);
  const held = await spoken('bread, send to task', { kind: 'send', text: 'bread', tasks: true, hold: true });
  assert.deepEqual([held.sent, held.text], [[], 'bread']);
});

test('the answer to "Which one?" goes back with the question, and the waiting words are for that one', async () => {
  const among = [{ conversationId: 'a', name: 'Sam A', chatRef: 'one' }, { conversationId: 'b', name: 'Sam B', chatRef: 'two' }];
  const first = await spoken('tell Sam the offer is ready', { kind: 'ask', action: 'tell', text: 'the offer is ready', among });
  assert.deepEqual(first.question, { action: 'tell', among: ['a', 'b'], chatRefs: ['one', 'two'], names: ['Sam A', 'Sam B'], text: 'the offer is ready' });
  const to = { kind: 'chat' as const, id: 'moved', name: 'Sam B', chatRef: 'two' };
  const second = await spoken('Sam B', { kind: 'send', text: 'the offer is ready', to }, { draft: first.text, asked: first.question });
  assert.deepEqual([second.params.asked, second.text, second.sent, second.question], [first.question, 'the offer is ready @Sam B', [], undefined]);
  const call = await spoken('Sam B', { kind: 'call', conversationId: 'b', name: 'Sam B', text: 'the offer is ready' }, { draft: first.text, asked: first.question });
  assert.deepEqual([call.called, call.text, call.acts], [['b'], 'the offer is ready', []]);
});
const AMONG = [{ conversationId: 'a', name: 'Sam A' }, { conversationId: 'b', name: 'Sam B' }];
const ASKED: SpokenAsk = { action: 'tell', among: ['a', 'b'], text: 'the offer is ready' };
const chat = (id: string, name: string) => ({ kind: 'chat' as const, id, name });

test('a voice send takes a screenshot or a recording along only when the panel shows it', async () => {
  const order: SpokenCommand = { kind: 'send', text: 'buy milk', tasks: true };
  assert.deepEqual((await spoken('buy milk, send to my tasks', order, { shows: { look: 'dot' } })).bare, [true]);
  assert.deepEqual((await spoken('buy milk, send to my tasks', order, { shows: { look: 'panel' } })).bare, [false]);
});

test('while the last one is still being sent, an order waits in the draft', async () => {
  const rig = await spoken('bread, send to task', { kind: 'send', text: 'bread', tasks: true }, { draft: 'milk', shows: { sending: true } });
  assert.deepEqual([rig.sent, rig.text], [[], 'milk bread']);
  assert.match(rig.notes[0]!, /Still sending/);
});

test('an empty order sends nothing, not even a screenshot', async () => {
  const rig = await spoken('send to task', { kind: 'note', text: '', tasks: true, done: true }, { shows: { look: 'panel' } });
  assert.deepEqual([rig.sent, rig.acts], [[], []]);
});

test('a new message while a question is open is not the answer: its words are kept', async () => {
  const told = await spoken('Tell Clara I am late', { kind: 'send', text: 'the offer is ready', to: chat('c', 'Clara') }, { draft: ASKED.text, asked: ASKED });
  assert.equal(told.text, 'the offer is ready Tell Clara I am late');
  const asked = await spoken('Tell Clara I am late', { kind: 'ask', action: 'tell', text: 'the offer is ready', among: [{ conversationId: 'c', name: 'Clara M' }, { conversationId: 'd', name: 'Clara N' }] }, { draft: ASKED.text, asked: ASKED });
  assert.equal(asked.text, 'the offer is ready Tell Clara I am late');
  const same = await spoken('tell Sam B I am late', { kind: 'send', text: 'the offer is ready', to: chat('b', 'Sam B') }, { draft: ASKED.text, asked: ASKED });
  assert.equal(same.text, 'the offer is ready tell Sam B I am late');
  const corrected = await spoken('Sam C', { kind: 'send', text: 'the offer is ready', to: chat('c', 'Sam C') }, { draft: ASKED.text, asked: ASKED });
  assert.equal(corrected.text, 'the offer is ready @Sam C');
  const second = await spoken('the second one', { kind: 'send', text: 'the offer is ready', to: chat('b', 'Sam B') }, { draft: ASKED.text, asked: ASKED });
  assert.deepEqual([second.text, AMONG.length], ['the offer is ready @Sam B', 2]);
});

test('words said beside a name while a question is open stay in the draft', async () => {
  const again = await spoken('tell Sam I am late', { kind: 'ask', action: 'tell', text: 'the offer is ready', among: AMONG, byModel: true }, { draft: ASKED.text, asked: ASKED });
  assert.equal(again.text, 'the offer is ready tell Sam I am late');
  const called = await spoken('no, call Sam and say I am late', { kind: 'call', conversationId: 'b', name: 'Sam B', text: 'the offer is ready', byModel: true }, { draft: ASKED.text, asked: ASKED });
  assert.equal(called.text, 'the offer is ready no, call Sam and say I am late');
  const short = await spoken('Sam', { kind: 'ask', action: 'tell', text: 'the offer is ready', among: AMONG }, { draft: ASKED.text, asked: ASKED });
  assert.equal(short.text, 'the offer is ready');
  const beside = await spoken('Sam B tomorrow', { kind: 'send', text: 'the offer is ready', to: chat('b', 'Sam B'), byModel: true }, { draft: ASKED.text, asked: ASKED });
  assert.equal(beside.text, 'the offer is ready @Sam B Sam B tomorrow');
  const place = await spoken('the second one', { kind: 'send', text: 'the offer is ready', to: chat('c', 'Clara') }, { draft: ASKED.text, asked: { ...ASKED, among: ['a', 'c'] } });
  assert.equal(place.text, 'the offer is ready @Clara'); // an answer picked without the model holds no message
});

test('a voice send with the details open takes no screenshot along', async () => {
  const order: SpokenCommand = { kind: 'send', text: 'buy milk', tasks: true };
  assert.deepEqual((await spoken('buy milk, send to my tasks', order, { shows: { look: 'panel', quick: [] } })).bare, [true]);
});

test('the order to send to Tasks is obeyed while a question is open', async () => {
  const rig = await spoken('send to task', { kind: 'note', text: ASKED.text!, tasks: true, done: true }, { draft: ASKED.text, asked: ASKED, shows: PANEL });
  assert.deepEqual([rig.sent, rig.text, rig.methods], [['the offer is ready'], '', ['calls.said']]);
  // words the reader keeps are not read a second time without the question: its names would be gone, and "Tasken" would be the tasks
  const kept = await spoken('Send it to Tasken', { kind: 'request', text: 'the offer is ready Send it to Tasken' }, { draft: ASKED.text, asked: ASKED, shows: PANEL });
  assert.deepEqual([kept.sent, kept.methods], [[], ['calls.said']]);
});

test('an old draft nobody has in sight is not sent by voice', async () => {
  const order: SpokenCommand = { kind: 'send', text: 'bread', tasks: true };
  for (const more of [{ shows: { look: 'dot' as const } }, { shows: { look: 'panel' as const, quick: [] } }, { shows: PANEL, seen: false }]) {
    const rig = await spoken('bread, send to task', order, { draft: 'milk', ...more });
    assert.deepEqual([rig.sent, rig.text, rig.acts.at(-1)], [[], 'milk bread', 'open']);
    assert.match(rig.notes[0]!, /not in sight/);
  }
  const bare = await spoken('send to task', { kind: 'note', text: '', tasks: true, done: true }, { draft: 'milk' });
  assert.deepEqual([bare.sent, bare.acts], [[], ['open']]);
});

test('the bubble taken while the words were read: nothing is called or sent, the words wait', async () => {
  const taken = { allowed: false, off: () => false };
  const call = await spoken('call Peter', { kind: 'call', conversationId: 'c1', name: 'Peter' }, taken);
  assert.deepEqual([call.called, call.text], [[], 'call Peter']);
  assert.match(call.notes[0]!, /Nothing was called or sent/);
  let freed = false;
  const order = await spoken('bread, send to task', { kind: 'send', text: 'bread', tasks: true }, { ...taken, draft: 'milk', shows: PANEL, free: async () => { freed = true; } });
  assert.deepEqual([freed, order.sent, order.text], [true, [], 'milk bread']);
  assert.match(order.notes[0]!, /say “send to Tasks” again/i);
  const hidden = await spoken('buy milk', { kind: 'note', text: 'buy milk' }, { ...taken, shown: false });
  assert.deepEqual([hidden.text, hidden.acts], ['buy milk', ['text']]);
});

test('words overtaken by newer ones do not call or send; a stop still keeps and closes', async () => {
  const later = { overtaken: () => true };
  const call = await spoken('call Peter', { kind: 'call', conversationId: 'c1', name: 'Peter' }, later);
  assert.deepEqual([call.called, call.text], [[], 'call Peter']);
  const order = await spoken('bread, send to task', { kind: 'send', text: 'bread', tasks: true }, { ...later, shows: PANEL });
  assert.deepEqual([order.sent, order.text], [[], 'bread']);
  const stop = await spoken('buy milk, stop', { kind: 'stop', text: 'buy milk' }, later);
  assert.deepEqual([stop.text, stop.acts.at(-1)], ['buy milk', 'close']);
});

test('words beside the answer to a call question are kept, also when the question held no message', async () => {
  const asked: SpokenAsk = { action: 'call', among: ['a', 'b'] };
  const rig = await spoken('Sam B and tell him I am late', { kind: 'call', conversationId: 'b', name: 'Sam B', byModel: true }, { asked });
  assert.deepEqual([rig.called, rig.text], [['b'], 'Sam B and tell him I am late']);
});

test('words already said are read although the bubble is in use meanwhile; locked, they are dropped', async () => {
  for (const locked of [false, true]) {
    let allowed = true, read = (_: string): void => {};
    const said: string[] = [];
    const ear = new PcEar({ net, allowed: () => allowed, off: () => locked, log: () => {}, hear: () => new Promise((done) => { read = done; }), said: async (words) => { said.push(words); }, listening: () => {} });
    await play(ear, pcm('vctk-3.wav'));
    allowed = false;
    assert.equal(ear.feed(new Int16Array(3200)), false);
    read('Hey Autark, call Peter');
    await tick();
    assert.deepEqual(said, locked ? [] : ['Call Peter']); // the ear hands over what followed the wake words, as a sentence
  }
});

test('"Send to Task" said over again while "Which one?" is open reaches the tasks exactly once, read by the real reader', async () => {
  const words = 'The offer is for Sam. Send to Task. Send to Task. Schick das in die Task.';
  const quiet = { chats: {}, tasks: { list: () => [], todos: () => [] }, clock: { now: () => 0 }, log: { warn: () => {} } } as never;
  const rig = bar('', true, PANEL), methods: string[] = [];
  const rpc = { call: async (method: string, input: Parameters<typeof spokenCommand>[1]) => {
    methods.push(method);
    return spokenCommand(quiet, input, [], new Set<string>(), async () => undefined, async () => ({ order: 'task' as const, words: 'Schick das in die Task.', sure: 1 }));
  } } as unknown as FloatDeps['rpc'];
  await doSpoken(words, { rpc, bar: rig.value, asked: ASKED, call: () => assert.fail('nobody is rung'), allowed: () => true, say: () => {}, log: (line) => assert.fail(line), redraw: () => {} });
  assert.deepEqual([rig.sent, methods, rig.view.text], [['The offer is for Sam.'], ['calls.said'], '']);
});

test('"Send it to Tasken." with "Which one?" about Taskin open posts nothing, read by the real reader', async () => {
  const chat = (id: string, title: string) => ({ id, title, displayTitle: title, unread: 0, openTasks: 0, members: [{ memberId: 'human', kind: 'human' }, { memberId: id, kind: 'agent' }] });
  const chats = [chat('a', 'Taskin'), chat('b', 'Lister')] as never;
  const quiet = { chats: {}, tasks: { list: () => [], todos: () => [] }, clock: { now: () => 0 }, log: { warn: () => {} } } as never;
  const rig = bar('the offer is ready', true, PANEL);
  const rpc = { call: async (_: string, input: Parameters<typeof spokenCommand>[1]) =>
    spokenCommand(quiet, input, chats, new Set<string>(), async () => undefined, async () => ({ order: 'task' as const, words: 'Send it to Tasken.', sure: 1 })) } as unknown as FloatDeps['rpc'];
  await doSpoken('Send it to Tasken.', { rpc, bar: rig.value, asked: ASKED, call: () => assert.fail('nobody is rung'), allowed: () => true, say: () => {}, log: (line) => assert.fail(line), redraw: () => {} });
  assert.deepEqual(rig.sent, []);
  assert.match(rig.view.text, /^the offer is ready/);
});
