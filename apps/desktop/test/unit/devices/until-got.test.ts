// When a word that waits for another device is said again (rendezvous/until-got.ts), on a clock of its own.
// Owns: these assertions. Never: the pieces of a word and their repeats (link tests), or what is due (its owner's test).

import test from 'node:test';
import assert from 'node:assert/strict';
import { UntilGot, type Due } from '../../../src/runtime/devices/rendezvous/until-got.ts';

const SECOND = 1000, MINUTE = 60 * SECOND;

/** A way whose time only goes on when told, and words nobody confirms. */
function stage(docs: string[]) {
  let now = 0;
  const timers: { at: number; run(): void }[] = [], said: string[] = [];
  const way = { now: () => now, onUp: () => {}, later: (run: () => void, ms: number) => {
    const one = { at: now + ms, run };
    timers.push(one);
    return () => { timers.splice(timers.indexOf(one), 1); };
  } };
  const words = { say: (_word: unknown, doc: string) => { said.push(`${doc} ${now / SECOND}`); return new Promise<boolean>(() => {}); } };
  const telling = new UntilGot(way as never, words as never, () => docs.map((doc): Due => ({ doc, word: { w: 'text', msg: {} }, told: () => {} })));
  const advance = (ms: number): void => {
    const end = now + ms;
    for (;;) {
      const next = timers.filter((one) => one.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      timers.splice(timers.indexOf(next), 1);
      now = next.at;
      next.run();
    }
    now = end;
  };
  return { telling, said, docs, advance };
}

test('the other app opens just after the last repeat: the word goes out again when its minute is over, once', () => {
  const { telling, said, advance } = stage(['a']);
  telling.fresh();
  advance(40 * SECOND);
  telling.heard();
  telling.heard();
  assert.deepEqual(said, ['a 0'], 'it may still be on its way');
  advance(20 * MINUTE);
  assert.deepEqual(said, ['a 0', 'a 60']);
});

test('a word confirmed within that minute is not said again', () => {
  const { telling, said, docs, advance } = stage(['a']);
  telling.fresh();
  telling.heard();
  docs.length = 0;
  advance(20 * MINUTE);
  assert.deepEqual(said, ['a 0']);
});

test('two words of different age do not wake each other while the other side is silent', () => {
  const { telling, said, docs, advance } = stage(['a']);
  telling.fresh();
  advance(30 * SECOND);
  docs.push('b');
  telling.fresh();
  telling.heard();
  advance(20 * MINUTE);
  assert.deepEqual(said, ['a 0', 'b 30', 'a 60', 'b 90']);
});
