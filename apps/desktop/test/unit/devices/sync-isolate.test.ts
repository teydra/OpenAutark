// A batch that kills the link shrinks down to the one unit that does it (Einfach-Runde 2 point 8, live 27.11.2026; carried
// into the version-vector sync 02.12.2026, devices/sync/isolate.ts): a device whose link dies on one line – 40 lines go,
// the call that carries it fails, those units come again in calls of their own, half as many each, down to that line
// alone; once it failed alone twice it is held out (named once) and answered as failed – the rest arrives, the link-up goes
// to its end, and the claim stays below its stamp, so the line is never taken as there and goes as soon as it changes.
// Owns: these assertions. Never: a real channel (sync-net.ts passes JSON like it).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import { covers } from '../../../src/runtime/devices/sync/vector.ts';
import { link, makePc, Net, settle, unitsIn } from './sync-net.ts';

test('a line that kills the link is cut down to alone, held out and answered as failed – the other 39 arrive and the line goes once it changed', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const b = makePc(net, 'dev_b');
  for (const pc of [a, b]) pc.h.org.add(agent('ag_mara', 'Mara', { deviceId: 'dev_a' }));
  const named: Array<Record<string, unknown> | undefined> = [];
  a.h.services.log.warn = (message: string, data?: Record<string, unknown>) => { if (message.startsWith('sync unit breaks the link')) named.push(data); };
  link(a, b);
  const chat = a.h.chats.create({ title: 'Lines', agentIds: ['ag_mara'], createdBy: 'human' });
  await settle();
  // b's end dies on the poison line (as a channel that closes): the call carrying it fails, whatever else it carries.
  const units = b.handlers.get('sync.units')!;
  b.handlers.set('sync.units', async (params, from) => {
    if (unitsIn({ params }, 'messages').some((state) => state?.body === 'POISON')) throw new Error('the link died');
    return units(params, from);
  });
  net.part(a, b);
  const sent = Array.from({ length: 40 }, (_, i) => a.h.chats.send({ conversationId: chat.id, authorId: 'human', body: i === 17 ? 'POISON' : `line ${i}` }));
  net.together(a, b);
  net.calls.length = 0;
  let rounds = 0;
  for (; rounds < 30 && !a.sync.engine.steady('dev_b'); rounds++) await a.sync.catchUp('dev_b');
  await settle();
  assert.ok(a.sync.engine.steady('dev_b'), `the link-up went to its end (after ${rounds} link-ups)`);
  const sizes = net.calls.filter((call) => call.to === 'dev_b' && call.method === 'sync.units').map((call) => unitsIn(call, 'messages').length).filter((n) => n > 0);
  assert.ok(sizes.includes(1) && Math.max(...sizes) <= 40, `the calls shrank down to one line (${sizes.join(' ')})`);
  assert.equal(b.h.chats.messages(chat.id).filter((message) => message.body.startsWith('line ')).length, 39, 'the other 39 lines arrived');
  assert.equal(b.h.chats.message(sent[17].id), undefined, 'the poison line did not');
  assert.equal(named.length, 1, 'named once');
  assert.deepEqual([named[0]?.kind, named[0]?.key], ['messages', sent[17].id]);
  const stamp = a.sync.engine.units.get('messages', sent[17].id)!.v;
  assert.equal(covers(b.sync.engine.own(), stamp), false, 'b\'s vector never says it holds it: answered as failed, not dropped');
  assert.ok(rounds <= 12, `a handful of link-ups, not hundreds (${rounds})`);

  a.h.chats.edit(sent[17].id, 'fixed', 'human'); // its next change is no longer held out
  await settle();
  assert.equal(b.h.chats.message(sent[17].id)?.body, 'fixed', 'the line goes once it changed');
});
