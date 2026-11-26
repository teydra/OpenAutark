// 25.11.2026 (ORENDA, company-4: 16:31–16:42 the agents Paula, Hildegard, Rocco, Franz, Martin and Lena got the same "New
// standard SYSTEM.md" wake again and again, their SYSTEM.md was rewritten, the model quota ran out). The PC "TB Kassiopeia"
// ran 0.3.9: its standard.ts compares an agent's comment with its OWN release (rev 4625c7cb), writes it back and wakes the
// agent (origin 'standard'), handing the wake to the agent's home PC at every link-up until it is confirmed. 0.3.18 had lost
// the guard in rows.ts wakeHere that dropped such wakes (and it never covered 'standard'). Now: a standard or prompt wake from
// another PC is dropped on arrival. (The older PC's agents row no longer brings its comment at all: an agent's instructions
// are its SYSTEM.md, which no row carries – sync-rows.test.ts.)
// Owns: these assertions only. Never: a real mesh.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import { link, makePc, Net, settle } from './sync-net.ts';

test('a standard wake from an older PC is not stored for an agent at home here; an ordinary wake is', async () => {
  const net = new Net();
  const old = makePc(net, 'dev_old'); // the 0.3.9 PC
  const server = makePc(net, 'dev_server');
  link(old, server);
  for (const pc of [old, server]) pc.h.org.add(agent('ag_paula', 'Paula', { deviceId: 'dev_server' }));

  old.h.wakes.wake({ agentId: 'ag_paula', reason: 'review', coalesceKey: 'standard:ag_paula', origin: { source: 'standard', label: 'New standard SYSTEM.md' }, note: 'The team\'s standard SYSTEM.md changed with this version of the app.' });
  await settle();
  assert.equal(server.h.wakes.pending('ag_paula'), 0, 'nothing wakes the agent for a standard the older PC compared');

  old.h.wakes.wake({ agentId: 'ag_paula', reason: 'review', coalesceKey: 'x', origin: { source: 'system-prompt:identity', label: 'System prompt update: identity' }, note: 'review' });
  await settle();
  assert.equal(server.h.wakes.pending('ag_paula'), 0, 'nor for a prompt it compared (B-080)');

  old.h.wakes.wake({ agentId: 'ag_paula', reason: 'review', coalesceKey: 'y', note: 'Please look at this' });
  await settle();
  assert.equal(server.h.wakes.pending('ag_paula'), 1, 'a wake that is real news still arrives');
});
