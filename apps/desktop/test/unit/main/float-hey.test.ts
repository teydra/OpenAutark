// "Hey Autark" on the PC (src/main/float-hey.ts): the listener with the phone's own net and clips – only the words at the
// start of an utterance act, made-up sounds start nothing, a locked PC hears nothing, and only the order to send to
// Tasks sends by voice.
// Owns: these assertions. Never: a microphone, a speech model or a real person.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { doSpoken, heyOnPc, PcEar, type HeyBar } from '../../../src/main/float-hey.ts';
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
  const heard: number[] = [], said: string[] = [], listens: boolean[] = [];
  const ear = new PcEar({
    net, allowed, log: () => {},
    hear: async (wav) => { heard.push(wav.length); return reads(); },
    said: async (words) => { said.push(words); },
    listening: (on) => listens.push(on),
  });
  return { ear, heard, said, listens };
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

function bar(draft = '', sends = true) {
  const acts: string[] = [], sent: string[] = [];
  const view = { text: draft } as FloatView;
  const value: HeyBar = {
    shown: true, inHand: false, view: () => view,
    act: async (action) => {
      acts.push(action.act);
      if (action.act === 'text') view.text = action.text;
      if (action.act === 'send' && sends) { sent.push(action.text); view.text = ''; }
    },
  };
  return { value, acts, sent, view };
}

async function spoken(words: string, command: SpokenCommand, { allowed = true, draft = '', sends = true, asked }: { allowed?: boolean; draft?: string; sends?: boolean; asked?: SpokenAsk } = {}) {
  const rig = bar(draft, sends), called: string[] = [], notes: string[] = [], methods: string[] = [], added: string[] = [], params: Record<string, unknown>[] = [];
  const rpc = { call: async (method: string, input: Record<string, unknown>) => { methods.push(method); params.push(input); return command; } } as unknown as FloatDeps['rpc'];
  const question = await doSpoken(words, { rpc, bar: rig.value, call: (id) => called.push(id), allowed: () => allowed, say: (note) => notes.push(note), log: () => {}, redraw: () => {}, add: (more) => added.push(more), ...(asked ? { asked } : {}) });
  return { called, notes, methods, added, params: params[0]!, question, acts: rig.acts, sent: rig.sent, text: rig.view.text };
}

test('what the words do: a call starts, a message is a draft the person sends', async () => {
  const call = await spoken('call Peter', { kind: 'call', conversationId: 'c1', name: 'Peter' });
  assert.deepEqual([call.called, call.acts], [['c1'], []]);
  assert.deepEqual(call.params, { words: 'call Peter', final: true, places: true, tasksDestination: true, draft: false });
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

test('the order to send to Tasks sends the draft and what was said, and only that order', async () => {
  const both = await spoken('buy milk, send it to my tasks', { kind: 'send', text: 'buy milk', tasks: true }, { draft: 'and bread' });
  assert.deepEqual([both.sent, both.text, both.acts, both.params.draft], [['and bread buy milk'], '', ['text', 'send'], true]);
  const bare = await spoken('send to task', { kind: 'note', text: '', tasks: true, done: true }, { draft: 'buy milk' });
  assert.deepEqual([bare.sent, bare.text], [['buy milk'], '']);
  const failed = await spoken('bread, send to task', { kind: 'send', text: 'bread', tasks: true }, { draft: 'milk', sends: false });
  assert.deepEqual([failed.text, failed.added, failed.acts], ['milk bread', ['bread'], ['text', 'send', 'open']]);
  const held = await spoken('bread, send to task', { kind: 'send', text: 'bread', tasks: true, hold: true });
  assert.deepEqual([held.sent, held.text], [[], 'bread']);
});

test('the answer to "Which one?" goes back with the question, and the waiting words are for that one', async () => {
  const among = [{ conversationId: 'a', name: 'Sam A' }, { conversationId: 'b', name: 'Sam B' }];
  const first = await spoken('tell Sam the offer is ready', { kind: 'ask', action: 'tell', text: 'the offer is ready', among });
  assert.deepEqual(first.question, { action: 'tell', among: ['a', 'b'], text: 'the offer is ready' });
  const to = { kind: 'chat' as const, id: 'b', name: 'Sam B' };
  const second = await spoken('Sam B', { kind: 'send', text: 'the offer is ready', to }, { draft: first.text, asked: first.question });
  assert.deepEqual([second.params.asked, second.text, second.sent, second.question], [first.question, 'the offer is ready @Sam B', [], undefined]);
  const call = await spoken('Sam B', { kind: 'call', conversationId: 'b', name: 'Sam B', text: 'the offer is ready' }, { draft: first.text, asked: first.question });
  assert.deepEqual([call.called, call.text, call.acts], [['b'], 'the offer is ready', []]);
});