// 7.1.9: a phone moves from PC A to PC B in a call and hangs up while the notes of the two PCs are still on their way: neither
// PC may go on showing it, whichever note comes first – and a person who hung up on one PC and came back on the other stays in.
// Owns: these assertions only; the two PCs and the phone are two-pcs.ts.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spokenMeta } from '../../../src/shared/voice/conversation-parts.ts';
import { PHONE, settle, world, type Pc } from './two-pcs.ts';

const WINDOW = { key: 'pc', name: 'PC', personId: 'user:1' };
const ON_A = `dev_a/device:${PHONE}`, ON_B = `dev_b/device:${PHONE}`;
type Held = 'window on A' | 'window on B' | 'phone';
const HELD: readonly Held[] = ['window on A', 'window on B', 'phone'];

/** The phone is in a room's call through A, which `held` holds; a window on B is in it too, so the call goes on without the phone. */
async function stage(held: Held, stays: { app?: 'old' } = {}) {
  const w = await world({ room: true });
  let lines = 0;
  /** The page's stay in the call, as ui/chat/call/stay.ts keeps it; an old app has none. */
  let stay: string | undefined, stayIds = 0;
  const mine = () => (stay ? { stay } : {});
  const join = async (callId?: string): Promise<string> => {
    stay = stays.app === 'old' ? undefined : `stay${++stayIds}`;
    const got = await w.phone.call('calls.start', { conversationId: w.chat.id, ...(callId ? { callId } : {}), ...mine() });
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
    say: async () => { await w.phone.call('messages.send', { conversationId: w.chat.id, body: 'Hello?', clientId: `line${++lines}`, speech: { ...spokenMeta(true), call: callId, ...mine() } }); await settle(); },
    hangUp: async () => { await w.phone.call('calls.end', { callId, ...mine() }); await settle(); },
    /** The link to `from` breaks for 5 s and is back: the page is on the other PC. */
    move: async (from: Pc) => { await w.phone.break(from); await w.time.to(w.time.now / 1000 + 5); await w.phone.open(from); assert.notEqual(w.phone.page, from); },
  };
}
type Stage = Awaited<ReturnType<typeof stage>>;
const nowhere = async (p: Stage, what: string) => {
  assert.deepEqual([p.seen(p.a), p.seen(p.b)], [[], []], what);
  assert.deepEqual([p.a, p.b].map((on) => on.log.live(p.chat.id, p.callId, PHONE)), [false, false], `${what}, no PC keeps a leg of it out of sight`);
  await p.time.to(p.time.now / 1000 + 120);
  assert.deepEqual([p.seen(p.a), p.seen(p.b)], [[], []], `${what}, and so it stays`);
};

const ORDERS = [['A', 'B'], ['B', 'A']] as const;
/** What both PCs write stays on its way; `land` lets it arrive in the order named. */
const underway = (p: Stage) => {
  const let1 = { B: p.hold(p.b), A: p.hold(p.a) };
  return async (order: readonly ('A' | 'B')[]) => { for (const one of order) await let1[one](); };
};

for (const held of HELD) for (const order of ORDERS) {
  const how = `the notes of ${order[0]} arrive first`;

  test(`${held}: spoke on through B, hung up on A, ${how}: neither PC shows the phone`, async (t) => {
    const p = await stage(held);
    t.after(p.stop);
    if (held !== 'phone') await p.join();
    await p.move(p.a);
    const land = underway(p);
    await p.say();
    await p.move(p.b);
    await p.hangUp();
    await land(order);
    await nowhere(p, 'after both notes');
  });

  test(`${held}: joined on A, hung up on B before B heard of it, ${how}: neither PC shows the phone`, async (t) => {
    const p = await stage(held);
    t.after(p.stop);
    if (held !== 'phone') { const land = underway(p); await p.join(); await p.move(p.a); await p.hangUp(); await land(order); } else { await p.move(p.a); const land = underway(p); await p.hangUp(); await land(order); }
    await nowhere(p, 'after both notes');
  });

  test(`${held}: hung up on A and came back on B, ${how}: the person stays in`, async (t) => {
    const p = await stage(held);
    t.after(p.stop);
    if (held !== 'phone') await p.join();
    const land = underway(p);
    await p.hangUp();
    await p.move(p.a);
    await p.join();
    await land(order);
    const stays = async (what: string) => { assert.deepEqual([p.seen(p.a), p.seen(p.b)], [[ON_B], [ON_B]], what); assert.equal(p.b.log.live(p.chat.id, p.callId, PHONE), true, what); };
    await stays('after both notes');
    await p.time.to(p.time.now / 1000 + 120);
    await stays('two minutes later');
    await p.say();
    await stays('after a line');
    await p.hangUp();
    await nowhere(p, 'after the second hang-up');
  });
}
