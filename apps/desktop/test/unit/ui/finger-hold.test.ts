// The chat list holds still under a finger until the finger is lifted (src/ui/chat/finger-hold.ts, task 2.1.88): the lift
// is seen also when the line under the finger was drawn again and left the list, and a finger elsewhere never holds it.
// Owns: these assertions only. Never: renders (task-thread-scroll-window.test.mjs).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fingerHold } from '../../../src/ui/chat/finger-hold.ts';

type Touch = { identifier: number; target: EventTarget };

/** A touch event as the browser sends it: `touches` are the fingers still down, `changedTouches` the ones it is about. */
const touch = (type: string, touches: Touch[], changed: Touch[]): Event => Object.assign(new Event(type), { touches, changedTouches: changed });

/** One event on its way: the page's capture phase first – only while the node it starts on is in the page –, then the node. */
function send(page: EventTarget, at: EventTarget, inPage: boolean, type: string, touches: Touch[], changed: Touch[]) {
  if (inPage) page.dispatchEvent(touch(type, touches, changed));
  at.dispatchEvent(touch(type, touches, changed));
}

function setup() {
  const page = new EventTarget();
  const list = new EventTarget();
  const line = new EventTarget();
  const composer = new EventTarget();
  const heard: boolean[] = [];
  const hold = fingerHold(list, page, (held) => heard.push(held));
  /** A finger comes down on a line of the list: the page, the line, then the list it bubbles to. */
  const down = (finger: Touch) => {
    page.dispatchEvent(touch('touchstart', [finger], [finger]));
    list.dispatchEvent(touch('touchstart', [finger], [finger]));
  };
  return { page, list, line, composer, heard, hold, down };
}

test('a finger on the list holds it until lifted; a finger on the composer neither holds nor lifts it', () => {
  const { page, line, composer, heard, hold, down } = setup();
  const a = { identifier: 1, target: line };
  const b = { identifier: 2, target: composer };
  down(a);
  assert.deepEqual(heard, [true]);
  send(page, composer, true, 'touchstart', [a, b], [b]);
  send(page, composer, true, 'touchend', [a], [b]);
  assert.deepEqual(heard, [true], 'the list is still held');
  send(page, line, true, 'touchend', [], [a]);
  assert.deepEqual(heard, [true, false]);
  hold.stop();
});

test('the line under the finger was drawn again and left the list: its own touchend still ends the hold', () => {
  const { page, line, heard, hold, down } = setup();
  const a = { identifier: 7, target: line };
  down(a);
  send(page, line, false, 'touchend', [], [a]);
  assert.deepEqual(heard, [true, false]);
  hold.stop();
});

test('no lift was heard at all: the next touch anywhere, which lists the fingers still down, ends the hold', () => {
  const { page, line, composer, heard, hold, down } = setup();
  const a = { identifier: 3, target: line };
  const b = { identifier: 4, target: composer };
  down(a);
  send(page, composer, true, 'touchstart', [b], [b]); // finger 3 is no longer among the fingers down
  assert.deepEqual(heard, [true, false]);
  hold.stop();
});

test('stop takes every listener off: nothing is heard after it', () => {
  const { page, line, heard, hold, down } = setup();
  const a = { identifier: 5, target: line };
  down(a);
  hold.stop();
  send(page, line, true, 'touchend', [], [a]);
  down({ identifier: 6, target: line });
  assert.deepEqual(heard, [true]);
});
