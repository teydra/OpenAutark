// 25.11.2026 (ORENDA, company-4: 16:31–16:42 the agents Paula, Hildegard, Rocco, Franz, Martin and Lena got the same wake
// again and again, their SYSTEM.md was rewritten, the model quota ran out): a PC compared an agent's prompt with its OWN
// release and handed the wake to the agent's home PC at every link-up until it was confirmed. Now a prompt wake from another
// PC is dropped on arrival. (The 0.3.9 'standard' wake went with the version floor, identity-sync P2: such a PC links only
// for its update.)
// Owns: these assertions only. Never: a real mesh.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import { link, makePc, Net, settle } from './sync-net.ts';

test('a prompt wake from another PC is not stored for an agent at home here; an ordinary wake is', async () => {
  const net = new Net();
  const other = makePc(net, 'dev_other');
  const server = makePc(net, 'dev_server');
  link(other, server);
  for (const pc of [other, server]) pc.h.org.add(agent('ag_paula', 'Paula', { deviceId: 'dev_server' }));

  other.h.wakes.wake({ agentId: 'ag_paula', reason: 'review', coalesceKey: 'x', origin: { source: 'system-prompt:identity', label: 'System prompt update: identity' }, note: 'review' });
  await settle();
  assert.equal(server.h.wakes.pending('ag_paula'), 0, 'nothing wakes the agent for a prompt the other PC compared (B-080)');

  other.h.wakes.wake({ agentId: 'ag_paula', reason: 'review', coalesceKey: 'y', note: 'Please look at this' });
  await settle();
  assert.equal(server.h.wakes.pending('ag_paula'), 1, 'a wake that is real news still arrives');
});
