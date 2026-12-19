// 18.12.2026: no tap on the bubble waits for ever, and what was dictated or typed is not lost by giving up. The page's own
// script (src/main/float-bar-page.ts) runs here in a vm with a small fake DOM, a clock of its own and a main process that
// answers or stays silent: every action has a limit, a silent one says so and can be tapped again, nothing is sent twice,
// and the page reports a take as long as only it has the recording (float-bar-watch.ts leaves it alone then).
// Owns: these assertions only. Never: a real window, microphone or main process.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { TAKE_MS, floatPage } from '../../../src/main/float-bar-page.ts';

const SCRIPT = /<script>([\s\S]*)<\/script>/.exec(floatPage())![1]!;
const NO_ANSWER = /No answer/;
const UPLOAD = 60_000, HEAR = UPLOAD + 120_000; // float-bar.ts: the longest an upload and a take's words may take in main

type Action = { act: string; text?: string; on?: boolean; wav?: string };

/** The page, started. `silent`: actions main never answers; `mic`: what the microphone does. */
async function page(options: { silent?: string[]; mic?: 'opens' | 'refuses' } = {}) {
  let now = 0, timers: Array<{ id: number; at: number; fn: () => void }> = [], ids = 0;
  const setTimer = (fn: () => void, ms = 0) => { timers.push({ id: ++ids, at: now + ms, fn }); return ids; };
  const settled = async () => { for (let i = 0; i < 5; i++) await new Promise<void>((resolve) => setImmediate(resolve)); };
  const pass = async (ms: number) => {
    const end = now + ms;
    for (;;) {
      await settled();
      const due = timers.filter((timer) => timer.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      now = Math.max(now, due.at);
      timers = timers.filter((timer) => timer !== due);
      due.fn();
    }
    now = end;
    await settled();
  };

  const element = () => {
    const classes = new Set<string>(), heard = new Map<string, Array<(event: unknown) => void>>();
    return {
      hidden: false, value: '', textContent: '', innerHTML: '', title: '', dataset: {}, onclick: null as ((event: unknown) => void) | null,
      classList: { add: (name: string) => classes.add(name), remove: (name: string) => classes.delete(name), contains: (name: string) => classes.has(name), toggle: (name: string, on: boolean) => (on ? classes.add(name) : classes.delete(name)) },
      setAttribute() {}, append() {}, focus() {}, setPointerCapture() {}, closest: () => null,
      addEventListener: (type: string, fn: (event: unknown) => void) => { heard.set(type, [...(heard.get(type) ?? []), fn]); },
      fire: (type: string, event: object = {}) => { for (const fn of heard.get(type) ?? []) fn(event); },
    };
  };
  const elements = new Map<string, ReturnType<typeof element>>();
  const $ = (id: string) => { if (!elements.has(id)) elements.set(id, element()); return elements.get(id)!; };
  const document = Object.assign(element(), { getElementById: $, querySelectorAll: () => [], createElement: element, activeElement: null });

  const silent = new Set(options.silent ?? []);
  const sent: Array<Action & { limit: number | undefined }> = [];
  let text = ''; // main's draft
  const fetch = (_url: string, init: { body: string; signal?: { ms: number; given: Promise<never> } }) => {
    const action = JSON.parse(init.body) as Action;
    sent.push({ ...action, limit: init.signal?.ms });
    const never = new Promise<never>(() => {});
    if (silent.has(action.act)) return init.signal ? init.signal.given : never;
    if (action.act === 'text' || action.act === 'send') text = action.text!;
    if (action.act === 'hear') text = `${text} heard words`.trim();
    const view = { look: 'panel', shots: [], text };
    return Promise.resolve({ ok: true, json: async () => view });
  };
  const AbortSignal = { timeout: (ms: number) => {
    const given = new Promise<never>((_, fail) => { setTimer(() => fail(new Error('timed out')), ms); });
    given.catch(() => undefined);
    return { ms, given };
  } };
  const scope = vm.createContext({
    window: { screenX: 0, screenY: 0 }, document, navigator: {}, btoa, console, fetch, AbortSignal,
    setTimeout: setTimer, clearTimeout: (id: number) => { timers = timers.filter((timer) => timer.id !== id); },
  });
  vm.runInContext(SCRIPT, scope);
  vm.runInContext(options.mic === 'refuses' ? 'record = async () => { throw new Error("refused"); };' : 'record = async () => ({ stop: async () => "AAAA" });', scope);
  document.fire('DOMContentLoaded');
  await settled();
  return {
    $, pass, silent, sent,
    tap: async (id: string) => { $(id).onclick!({ stopPropagation() {} }); await settled(); },
    point: async (id: string, type: string, x = 0, y = 0) => { $(id).fire(type, { button: 0, pointerId: 1, screenX: x, screenY: y, target: $(id) }); await settled(); },
    acts: (act: string) => sent.filter((one) => one.act === act),
    /** Whether main was told last that the page has a take. */
    inHand: () => sent.filter((one) => one.act === 'take').at(-1)?.on ?? false,
  };
}

test('every action goes out through one door, with a limit', async () => {
  assert.equal(SCRIPT.match(/\bfetch\(/g)?.length, 1);
  const p = await page();
  for (const id of ['shot', 'details', 'app', 'end', 'mic', 'mic', 'send', 'close', 'hide']) await p.tap(id);
  p.$('text').fire('input');
  await p.point('dot', 'pointerdown');
  await p.point('dot', 'pointermove', 50, 50);
  await p.point('dot', 'pointerup', 50, 50);
  await p.pass(1000);
  const seen = new Set(p.sent.map((one) => one.act));
  for (const act of ['view', 'shot', 'details', 'app', 'hangup', 'text', 'hear', 'send', 'close', 'hide', 'move', 'moved']) assert.ok(seen.has(act), act);
  for (const one of p.sent) assert.ok(one.limit! > 0, `${one.act} has a limit`);
  assert.equal(p.acts('move')[0]!.limit, 2000, 'a lost move holds the drag up only briefly');
});

test('a tap without an answer says so, and the next one works', async () => {
  const p = await page({ silent: ['shot'] });
  await p.tap('shot');
  await p.pass(60_000);
  assert.match(p.$('note').textContent, NO_ANSWER);
  p.silent.clear();
  await p.tap('shot');
  assert.doesNotMatch(p.$('note').textContent, NO_ANSWER);
});

test('Send without an answer: the words stay, nothing is sent again by itself, and Send works again', async () => {
  const p = await page({ silent: ['send'] });
  p.$('text').value = 'fix the header';
  await p.tap('send');
  const { limit } = p.acts('send')[0]!;
  assert.ok(limit! > 7 * UPLOAD + UPLOAD + 20_000, `main gives up first, with six shots and a recording (${limit} ms)`);
  await p.pass(limit! - 1000);
  await p.tap('send');
  assert.equal(p.acts('send').length, 1, 'a second tap while main still sends does nothing');
  await p.pass(2000);
  assert.match(p.$('note').textContent, NO_ANSWER);
  assert.equal(p.$('text').value, 'fix the header');
  assert.equal(p.acts('send').length, 1, 'not again by itself');
  p.silent.clear();
  await p.tap('send');
  assert.equal(p.acts('send').length, 2);
});

test('a dictation main never answers ends: the typed words stay and Send waits no longer', async () => {
  const p = await page({ silent: ['hear'] });
  p.$('text').value = 'typed';
  await p.tap('mic');
  await p.tap('mic');
  const { limit } = p.acts('hear')[0]!;
  assert.ok(limit! > HEAR, `main gives up first and keeps the recording (${limit} ms)`);
  await p.tap('send');
  await p.tap('send');
  assert.equal(p.acts('send').length, 0, 'Send takes the words along, two taps once');
  await p.pass(limit! + 10);
  assert.equal(p.$('text').value, 'typed');
  assert.deepEqual(p.acts('send').map((one) => one.text), ['typed']);
  assert.equal(p.inHand(), false);
});

test('a dictation that is heard stands in the field', async () => {
  const p = await page();
  p.$('text').value = 'typed';
  await p.tap('mic');
  await p.tap('mic');
  assert.equal(p.$('text').value, 'typed heard words');
});

test('a take ends by itself at the longest one that is heard whole, and its words come', async () => {
  const p = await page();
  await p.tap('mic');
  await p.pass(TAKE_MS - 1000);
  assert.equal(p.acts('hear').length, 0);
  await p.pass(2000);
  assert.equal(p.acts('hear').length, 1);
  assert.equal(p.$('text').value, 'heard words');
  assert.equal(p.inHand(), false);
  await p.tap('mic');
  await p.tap('mic');
  await p.tap('mic'); // a new take soon after: the ended one's limit is not its own
  await p.pass(TAKE_MS - 1000);
  assert.equal(p.acts('hear').length, 2);
  await p.tap('close');
  await p.pass(TAKE_MS);
  assert.equal(p.acts('hear').length, 2, 'a cancelled take is not heard');
});

test('a hold that long is sent once; its release does nothing more', async () => {
  const p = await page();
  await p.point('dot', 'pointerdown');
  await p.pass(TAKE_MS + 1000);
  assert.equal(p.acts('quick').length, 1);
  await p.point('dot', 'pointerup');
  assert.equal(p.acts('quick').length, 1);
  assert.equal(p.acts('open').length, 0);
  assert.equal(p.inHand(), false);
});

test('the page says that it has a take until main has the recording, and no longer', async () => {
  const dictated = await page();
  await dictated.tap('mic');
  assert.equal(dictated.inHand(), true);
  await dictated.tap('mic');
  assert.equal(dictated.inHand(), false, 'heard');

  const cancelled = await page();
  await cancelled.tap('mic');
  await cancelled.tap('close');
  assert.equal(cancelled.inHand(), false, 'thrown away');

  const refused = await page({ mic: 'refuses' });
  await refused.tap('mic');
  assert.equal(refused.inHand(), false, 'no microphone');

  const held = await page();
  await held.point('dot', 'pointerdown');
  await held.pass(400);
  assert.equal(held.inHand(), true, 'a hold');
  await held.point('dot', 'pointerup');
  assert.equal(held.acts('quick').length, 1);
  assert.equal(held.inHand(), false, 'sent');

  const dragged = await page();
  await dragged.point('dot', 'pointerdown');
  await dragged.pass(400);
  await dragged.point('dot', 'pointermove', 50, 50);
  assert.equal(dragged.inHand(), false, 'a hold that became a drag');
});

test('a take begun while the last one is still being heard stays reported when that one ends', async () => {
  const p = await page({ silent: ['hear'] });
  await p.tap('mic');
  await p.tap('mic');
  await p.tap('close'); // its words are not wanted any more
  await p.tap('mic');
  await p.pass(10 * 60_000);
  assert.equal(p.inHand(), true);
});
