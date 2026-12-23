// A chat counts as read only with the person at the device (ui/lib/at-device.ts, 5.1.2): 22.12.2026 the window on a PC
// nobody sat at marked each new line read within a second, and the person's phone could lose its notice of it.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AtDevice, HAND_MS } from '../../../src/ui/lib/at-device.ts';

/** An open chat as ChatView marks it: `unread` lines, read when the person is here. */
function stage(options: { phone?: boolean } = {}) {
  const win = new EventTarget();
  const doc = Object.assign(new EventTarget(), { visibilityState: 'visible', focused: true, hasFocus() { return this.focused; } });
  let now = 1_000_000;
  let stop = () => {};
  const device = new AtDevice({ win, doc, now: () => now, phone: () => options.phone === true } as never);
  const chat = { unread: 0, marked: 0 };
  const read = () => { if (chat.unread > 0) { chat.unread = 0; chat.marked += 1; } };
  return {
    chat,
    /** A new line: ChatView's effect runs again. */
    line() { chat.unread += 1; stop(); stop = device.whenHere(read); },
    close() { stop(); },
    later(ms: number) { now += ms; },
    input(type: string, x = 0, y = 0) { win.dispatchEvent(Object.assign(new Event(type), { screenX: x, screenY: y })); },
    focus(on: boolean) { doc.focused = on; win.dispatchEvent(new Event(on ? 'focus' : 'blur')); },
    show(on: boolean) { doc.visibilityState = on ? 'visible' : 'hidden'; doc.dispatchEvent(new Event('visibilitychange')); },
  };
}

test('a PC window open and in front with nobody at it: the lines stay unread until a hand is back', () => {
  const s = stage();
  s.input('keydown');
  s.line();
  assert.equal(s.chat.unread, 0, 'the person is there: read at once');
  s.later(HAND_MS);
  s.line();
  s.line();
  assert.equal(s.chat.unread, 2, 'a minute without a hand: unread');
  s.input('pointermove', 10, 10);
  s.input('pointermove', 11, 10);
  assert.equal(s.chat.unread, 0, 'the mouse moves: read');
  assert.equal(s.chat.marked, 2);
});

test('a PC window that opened by itself had no hand on it yet', () => {
  const s = stage();
  s.line();
  assert.equal(s.chat.unread, 1);
  s.input('pointerdown');
  assert.equal(s.chat.unread, 0);
});

test('a PC window without the focus: unread, also with the mouse over it; read once it has the focus again', () => {
  const s = stage();
  s.input('keydown');
  s.focus(false);
  s.line();
  s.input('pointermove', 1, 1);
  s.input('pointermove', 2, 2);
  assert.equal(s.chat.unread, 1);
  s.focus(true);
  assert.equal(s.chat.unread, 0);
});

test('a focus that comes by itself, as another window closes, is nobody', () => {
  const s = stage();
  s.focus(false);
  s.line();
  s.later(HAND_MS);
  s.focus(true);
  assert.equal(s.chat.unread, 1);
  s.input('wheel');
  assert.equal(s.chat.unread, 0);
});

test('a line that shifts the page under a still mouse is no hand', () => {
  const s = stage();
  s.input('pointermove', 500, 400);
  s.line();
  s.input('pointermove', 500, 400);
  s.input('pointermove', 500, 400);
  assert.equal(s.chat.unread, 1);
});

test('a phone with the chat open marks it read without a touch; hidden it does not, back in front it does', () => {
  const s = stage({ phone: true });
  s.line();
  assert.equal(s.chat.unread, 0);
  s.later(10 * HAND_MS);
  s.line();
  assert.equal(s.chat.unread, 0);
  s.show(false);
  s.line();
  assert.equal(s.chat.unread, 1);
  s.show(true);
  assert.equal(s.chat.unread, 0);
});

test('a chat that was closed is not marked any more', () => {
  const s = stage();
  s.line();
  s.close();
  s.input('keydown');
  assert.equal(s.chat.unread, 1);
});
