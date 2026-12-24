// 7.1.9: a phone moves from PC A to PC B in a call and hangs up while the notes of the two PCs are still on their way: neither
// PC may go on showing it, whichever note comes first – and a person who hung up on one PC and came back on the other stays in.
// Owns: these assertions only; the stage is moved-stage.ts.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PHONE } from './two-pcs.ts';
import { HELD, ON_B, ORDERS, nowhere, stage, underway } from './moved-stage.ts';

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
