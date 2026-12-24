// 7.1.9: the stage of moved-hangup.test.ts and moved-return.test.ts: a room's call, a phone in it whose page moves between the PCs
// of two-pcs.ts, and the notes of both PCs kept on their way until they land in the order asked for. The phone asks as the page
// does (ui/chat/call/stay.ts), or as an app that knows no stay.
// Owns: that stage and how "nobody shows the phone" is read. Never: the PCs or the phone (two-pcs.ts).

import assert from 'node:assert/strict';
import { spokenMeta } from '../../../src/shared/voice/conversation-parts.ts';
import { PHONE, settle, world, type Pc } from './two-pcs.ts';

export const WINDOW = { key: 'pc', name: 'PC', personId: 'user:1' };
export const ON_A = `dev_a/device:${PHONE}`, ON_B = `dev_b/device:${PHONE}`;
export type Held = 'window on A' | 'window on B' | 'phone';
export const HELD: readonly Held[] = ['window on A', 'window on B', 'phone'];

/** A room's call, held by a window of one PC or by the phone itself (then a window on B is in it too), so it goes on without the phone. */
export async function stage(held: Held, app: 'new' | 'old' = 'new') {
  const w = await world({ room: true });
  let lines = 0;
  const ask = app === 'old' ? w.phone.call : w.phone.asPage; // an old app says no stay
  const join = async (callId?: string): Promise<string> => {
    const got = await ask('calls.start', { conversationId: w.chat.id, ...(callId ? { callId } : {}) });
    await settle();
    return got.callId;
  };
  const window = held === 'window on A' ? w.a : w.b;
  let callId: string;
  if (held === 'phone') { callId = await join(); w.b.log.joinDevice(w.chat.id, callId, WINDOW); }
  else { callId = window.log.start(w.chat.id, WINDOW); await settle(); }
  await settle();
  return {
    ...w, callId, join: () => join(callId),
    seen: (on: Pc) => w.devices(on, callId).filter((leg) => leg.endsWith(PHONE)),
    say: async () => { await ask('messages.send', { conversationId: w.chat.id, body: 'Hello?', clientId: `line${++lines}`, speech: { ...spokenMeta(true), call: callId } }); await settle(); },
    hangUp: async () => { await ask('calls.end', { callId }); await settle(); },
    /** The link to `from` breaks for 5 s and is back: the page is on the other PC. */
    move: async (from: Pc) => { await w.phone.break(from); await w.time.to(w.time.now / 1000 + 5); await w.phone.open(from); assert.notEqual(w.phone.page, from); },
  };
}
export type Stage = Awaited<ReturnType<typeof stage>>;
export const nowhere = async (p: Stage, what: string) => {
  assert.deepEqual([p.seen(p.a), p.seen(p.b)], [[], []], what);
  assert.deepEqual([p.a, p.b].map((on) => on.log.live(p.chat.id, p.callId, PHONE)), [false, false], `${what}, no PC keeps a leg of it out of sight`);
  await p.time.to(p.time.now / 1000 + 120);
  assert.deepEqual([p.seen(p.a), p.seen(p.b)], [[], []], `${what}, and so it stays`);
};

export const ORDERS = [['A', 'B'], ['B', 'A']] as const;
/** What both PCs write stays on its way; `land` lets it arrive in the order named. */
export const underway = (p: Stage) => {
  const let1 = { B: p.hold(p.b), A: p.hold(p.a) };
  return async (order: readonly ('A' | 'B')[]) => { for (const one of order) await let1[one](); };
};
