// 7.1.9: a newer Join that fails must not hide the stay before it: the PC may still have that one, so the hang-up is said for both
// (ui/chat/call/stay.ts). Real call log on two PCs, with a window that stays in (moved-stage.ts).
// Owns: Joins that are refused or lost, and who is in after the hang-up.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { VoiceSessions, type ConversationRpc } from '../../../src/shared/voice/conversation.ts';
import { staying } from '../../../src/ui/chat/call/stay.ts';
import { LOST_TEXT, RpcError } from '../../../src/ui/lib/rpc-error.ts';
import { PHONE, settle } from './two-pcs.ts';
import { nowhere, stage } from './moved-stage.ts';

type Second = 'refused' | 'lost before the PC' | 'lost after the PC took it';
async function talking(t: TestContext, second: Second) {
  const p = await stage('window on A'); t.after(p.stop);
  const first = Promise.withResolvers<void>(), asked = Promise.withResolvers<void>();
  let starts = 0, ids = 0;
  const said: string[] = [];
  const call = staying((async (method: string, params: any) => {
    if (method === 'chats.get') return { title: 'Main' };
    if (method.startsWith('calls.')) said.push(`${method} ${params.stay}`);
    const nth = method === 'calls.start' ? ++starts : 0;
    if (nth === 2 && second === 'refused') throw new RpcError({ code: 'internal', message: 'busy' });
    if (nth === 2 && second === 'lost before the PC') throw new RpcError({ code: 'unavailable', message: LOST_TEXT });
    const answer = await p.phone.call(method, params);
    if (nth === 2) throw new RpcError({ code: 'unavailable', message: LOST_TEXT });
    if (nth === 1) { asked.resolve(); await first.promise; }
    return answer;
  }) as never);
  const rpc = { call, on: p.phone.on, subscribe: async () => () => undefined } as unknown as ConversationRpc;
  const voice = new VoiceSessions({ rpc, publish: () => undefined, speak: () => undefined, silence: () => undefined, newId: () => `id${++ids}`, after: () => () => undefined });
  const start = () => voice.start(p.chat.id, p.callId);
  const cancelled = assert.rejects(start(), /cancelled/);
  await asked.promise; await settle();
  assert.equal(p.a.log.live(p.chat.id, p.callId, PHONE), true, 'the PC took the first start');
  voice.stop();
  return { p, call, voice, start, said, late: async () => { first.resolve(); await cancelled; await settle(); } };
}

for (const second of ['refused', 'lost before the PC', 'lost after the PC took it'] as Second[]) {
  test(`A1 the newer start is ${second}, then the first answer comes: nobody is in`, async (t) => {
    const c = await talking(t, second);
    await c.start().catch(() => undefined); await settle();
    await c.late();
    t.diagnostic(c.said.join(' | '));
    await nowhere(c.p, 'after the late answer');
  });
  test(`A2 the first answer comes, the newer start is ${second}, and the person hangs up by hand`, async (t) => {
    const c = await talking(t, second);
    const again = c.start().catch(() => undefined);
    await c.late(); await again; await settle();
    await (c.call as any)('calls.end', { callId: c.p.callId }); await settle();
    t.diagnostic(c.said.join(' | '));
    await nowhere(c.p, 'after the hang-up');
  });
}
/** Asks as the page; `fail` answers the starts numbered in it. */
async function pressing(t: TestContext, fail: Record<number, 'refused' | 'lost'>) {
  const p = await stage('window on A'); t.after(p.stop);
  let starts = 0;
  const gate = Promise.withResolvers<void>();
  const call = staying((async (method: string, params: any) => {
    const how = method === 'calls.start' ? fail[++starts] : undefined;
    if (how) { await gate.promise; throw new RpcError(how === 'lost' ? { code: 'unavailable', message: LOST_TEXT } : { code: 'internal', message: 'busy' }); }
    return p.phone.call(method, params);
  }) as never) as any;
  const join = () => call('calls.start', { conversationId: p.chat.id, callId: p.callId }).then(() => true, () => false);
  const end = async () => { await call('calls.end', { callId: p.callId }); await settle(); };
  return { p, join, end, gate };
}
for (const how of ['refused', 'lost'] as const) {
  test(`A3 in the call, Join again is ${how}, then the hang-up: nobody is in`, async (t) => {
    const c = await pressing(t, { 2: how }); c.gate.resolve();
    await c.join(); await c.join(); await settle(); await c.end();
    await nowhere(c.p, 'after the hang-up');
  });
  test(`A4 in the call, the hang-up comes while Join again is on its way, which is then ${how}: nobody is in`, async (t) => {
    const c = await pressing(t, { 2: how });
    await c.join(); const again = c.join(); await c.end(); c.gate.resolve(); await again; await settle();
    await nowhere(c.p, 'after the hang-up');
  });
  test(`A5 two more Joins are ${how}, then the hang-up, then a Join that works: in, and the next hang-up is the last`, async (t) => {
    const c = await pressing(t, { 2: how, 3: how }); c.gate.resolve();
    await c.join(); await c.join(); await c.join(); await c.end();
    assert.deepEqual([c.p.seen(c.p.a), c.p.seen(c.p.b)], [[], []]);
    assert.equal(await c.join(), true); await settle();
    assert.equal(c.p.seen(c.p.a).length, 1, 'back in');
    await c.end();
    await nowhere(c.p, 'after the second hang-up');
  });
}
