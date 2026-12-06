// R10 (the owner: swipe a message sideways to reply, like other messengers): while a reply swipe is under way the message
// follows the finger and a reply arrow fades in; it is "armed" once a release would reply, and slides back on release or
// cancel. Only on a message the reply would take, only once the move is clearly sideways (a vertical start stays a scroll),
// never from the system's Back edge. The swipe's own outcome (src/ui/workspace/phone-swipe.ts swipeTurn) is unchanged.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EDGE_PX, PULL_MAX_PX, SWIPE_PX, pullLock, replyPull, watchChatSwipe } from '../../../src/ui/workspace/phone-swipe.ts';

type Listener = (event: unknown) => void;
const g = globalThis as unknown as { getSelection?: () => { toString(): string }; window?: { innerWidth: number }; document?: { body: unknown } };

test('replyPull: one to one up to the swipe length, then damped and capped; nothing for a move left or mostly vertical', () => {
  const start = { x: 100, y: 100 };
  assert.equal(replyPull(start, { x: 140, y: 100 }), 40);
  assert.equal(replyPull(start, { x: 100 + SWIPE_PX, y: 100 }), SWIPE_PX);
  assert.equal(replyPull(start, { x: 100 + SWIPE_PX + 30, y: 100 }), SWIPE_PX + 10);
  assert.equal(replyPull(start, { x: 400, y: 100 }), PULL_MAX_PX);
  assert.equal(replyPull(start, { x: 60, y: 100 }), 0, 'towards the left opens the area, it never pulls');
  assert.equal(replyPull(start, { x: 140, y: 130 }), 0, 'more vertical than half the sideways move: a scroll');
});

test('pullLock: undecided for the first pixels, then sideways-right or nothing for the whole touch', () => {
  const start = { x: 100, y: 100 };
  assert.equal(pullLock(start, { x: 104, y: 103 }), undefined);
  assert.equal(pullLock(start, { x: 112, y: 102 }), 'x');
  assert.equal(pullLock(start, { x: 101, y: 112 }), 'none');
  assert.equal(pullLock(start, { x: 88, y: 100 }), 'none');
});

/** A fake message element that records the pull's attribute and CSS variables. */
function fakeMessage() {
  const attrs = new Map<string, string>();
  const vars = new Map<string, string>();
  const element = {
    getAttribute: (name: string) => (name === 'data-message-id' ? 'msg_1' : attrs.get(name) ?? null),
    setAttribute: (name: string, value: string) => { attrs.set(name, value); },
    removeAttribute: (name: string) => { attrs.delete(name); },
    style: { setProperty: (name: string, value: string) => { vars.set(name, value); }, removeProperty: (name: string) => { vars.delete(name); } },
  };
  return { element, attrs, vars };
}

function swiper(can: boolean) {
  g.getSelection = () => ({ toString: () => '' });
  g.window = { innerWidth: 400 };
  g.document = { body: {} };
  const message = fakeMessage();
  const listeners = new Map<string, Listener>();
  const turns: Array<[string, string, string | undefined]> = [];
  const asked: string[] = [];
  const target = { closest: () => message.element, parentElement: null, matches: () => false, scrollWidth: 0, clientWidth: 0 };
  const root = { addEventListener: (type: string, fn: Listener) => { listeners.set(type, fn); }, removeEventListener: () => undefined };
  const stop = watchChatSwipe(root as never, () => 'ch_1', (id, to, m) => turns.push([id, to, m]), { can: (chatId, messageId) => { asked.push(`${chatId}/${messageId}`); return can; } });
  const fire = (type: string, x: number, y = 100) => listeners.get(type)!({ target, touches: type === 'touchend' ? [] : [{ clientX: x, clientY: y }], changedTouches: [{ clientX: x, clientY: y }] });
  return { message, turns, asked, fire, stop };
}

test('a reply swipe pulls the message along, arms at the swipe length and lets go on release; the reply still happens', () => {
  const s = swiper(true);
  s.fire('touchstart', 100);
  assert.deepEqual(s.asked, ['ch_1/msg_1'], 'asks whether this message would take a reply');
  s.fire('touchmove', 104);
  assert.equal(s.message.attrs.get('data-reply-pull'), undefined, 'below the lock distance nothing moves');
  s.fire('touchmove', 140);
  assert.equal(s.message.attrs.get('data-reply-pull'), 'on');
  assert.equal(s.message.vars.get('--reply-pull'), '40px');
  assert.equal(s.message.vars.get('--reply-pull-p'), (40 / SWIPE_PX).toFixed(2));
  assert.match(s.message.vars.get('--reply-icon') ?? '', /icons\/arrow-bend-up-left\.svg/);
  s.fire('touchmove', 100 + SWIPE_PX + 6);
  assert.equal(s.message.attrs.get('data-reply-pull'), 'armed', 'a release now replies: the arrow says so');
  assert.equal(s.message.vars.get('--reply-pull-p'), '1.00');
  s.fire('touchend', 100 + SWIPE_PX + 6);
  assert.equal(s.message.attrs.get('data-reply-pull'), undefined, 'slides back on release');
  assert.equal(s.message.vars.size, 0);
  assert.deepEqual(s.turns, [['ch_1', 'messages', 'msg_1']], 'the swipe itself is unchanged: it replies');
});

test('a touch that starts as a scroll never pulls, a cancel lets go, a message the reply would not take stays put', () => {
  const scroll = swiper(true);
  scroll.fire('touchstart', 100, 100);
  scroll.fire('touchmove', 102, 120);
  scroll.fire('touchmove', 200, 125);
  assert.equal(scroll.message.attrs.get('data-reply-pull'), undefined, 'decided as a scroll in its first pixels');

  const cancelled = swiper(true);
  cancelled.fire('touchstart', 100);
  cancelled.fire('touchmove', 150);
  assert.equal(cancelled.message.attrs.get('data-reply-pull'), 'on');
  cancelled.fire('touchcancel', 150);
  assert.equal(cancelled.message.attrs.get('data-reply-pull'), undefined);
  assert.deepEqual(cancelled.turns, []);

  const refused = swiper(false);
  refused.fire('touchstart', 100);
  refused.fire('touchmove', 200);
  assert.equal(refused.message.attrs.get('data-reply-pull'), undefined, 'the area is open or the message cannot be answered');

  const edge = swiper(true);
  edge.fire('touchstart', EDGE_PX - 4);
  edge.fire('touchmove', EDGE_PX + 80);
  assert.equal(edge.message.attrs.get('data-reply-pull'), undefined, "the system's Back edge never pulls");
  assert.deepEqual(edge.asked, []);
});

test('the look: the pulled message moves with the finger, the arrow and its armed colour come from phone-swipe.css', () => {
  const css = readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui/styles/phone-swipe.css'), 'utf8');
  assert.match(css, /\.message\[data-reply-pull\] \{ transform: translateX\(var\(--reply-pull, 0\)\); transition: none; \}/);
  assert.match(css, /\.message\[data-reply-pull\]::after \{[^}]*mask: var\(--reply-icon\)[^}]*opacity: var\(--reply-pull-p, 0\)/);
  assert.match(css, /\.message\[data-reply-pull='armed'\]::after \{ background-color: var\(--update\); \}/);
});
