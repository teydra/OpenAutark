// A chat counts as read only with the person at the device (ui/lib/at-device.ts, 5.1.2): 22.12.2026 the window on a PC
// nobody sat at marked each new line read within a second, and the person's phone could lose its notice of it.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AGENT_PAUSE_MS, ASK_EVERY_MS, AtDevice, HAND_MS } from '../../../src/ui/lib/at-device.ts';

/** An open chat as ChatView marks it: `unread` lines, read when the person is here. */
function stage(options: { phone?: boolean; agentInput?: () => Promise<boolean> } = {}) {
  const win = new EventTarget();
  const doc = Object.assign(new EventTarget(), { visibilityState: 'visible', focused: true, hasFocus() { return this.focused; } });
  let now = 1_000_000;
  let stop = () => {};
  const device = new AtDevice({ win, doc, now: () => now, phone: () => options.phone === true, ...(options.agentInput ? { agentInput: options.agentInput } : {}) } as never);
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

test('a PC window without the focus: unread; read once it has the focus again within the minute', () => {
  const s = stage();
  s.input('keydown');
  s.focus(false);
  s.line();
  assert.equal(s.chat.unread, 1);
  s.focus(true);
  assert.equal(s.chat.unread, 0);
});

test('a mouse that only passes over a window without the focus is no hand on it; a click is', () => {
  const s = stage();
  s.focus(false);
  s.line();
  s.input('pointermove', 1, 1);
  s.input('pointermove', 2, 2);
  s.input('wheel');
  s.focus(true);
  assert.equal(s.chat.unread, 1, 'the focus fell to it as the window in front closed');
  s.focus(false);
  s.input('pointerdown');
  s.focus(true);
  assert.equal(s.chat.unread, 0);
});

const answered = () => new Promise((resolve) => setImmediate(resolve));

test("an agent's mouse and keys on this PC are nobody's hand: the lines wait for the person's", async () => {
  let agent = true;
  let asked = 0;
  const s = stage({ agentInput: async () => { asked += 1; return agent; } });
  s.line();
  for (let x = 0; x < 50; x++) { s.input('pointermove', x, 10); if (x % 10 === 0) await answered(); }
  s.input('keydown');
  await answered();
  assert.equal(s.chat.unread, 1);
  assert.equal(asked, 1, 'a glide asks once, not at each move');
  agent = false;
  s.later(AGENT_PAUSE_MS);
  s.input('pointermove', 60, 10);
  await answered();
  assert.equal(s.chat.unread, 0);
});

test("an agent's mouse does not keep the person at a window they left", async () => {
  let agent = false;
  const s = stage({ agentInput: async () => agent });
  s.input('keydown');
  await answered();
  s.line();
  assert.equal(s.chat.unread, 0, 'they are there');
  agent = true;
  s.later(HAND_MS - 1000);
  s.input('pointerdown');
  await answered();
  s.later(1000);
  s.line();
  assert.equal(s.chat.unread, 1, 'a minute after their own last hand');
});

test('the person keeps their place while they go on, asked about now and then; no answer counts as theirs', async () => {
  let asked = 0;
  const s = stage({ agentInput: async () => { asked += 1; throw new Error('an older runtime'); } });
  for (let i = 0; i < 90; i++) { s.input('keydown'); await answered(); s.later(1000); }
  s.line();
  assert.equal(s.chat.unread, 0);
  assert.equal(asked, 90_000 / ASK_EVERY_MS);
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
