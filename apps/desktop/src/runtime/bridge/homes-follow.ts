// bridge 0.3.40 – one-time clearing of the stored homes lists (owner 08.12.2026: an agent never waits for a PC that is off
// while another of the person's is on). Before, a hire got a copy of the PCs linked at that moment (made on a single PC:
// none, which meant "waits for its PC"), so the list went stale beside the device links. Now no list means all of the
// person's own PCs (devices/sync/home.ts homesOf); each stored list goes once, through the org service so the row is
// stamped and travels – a row changed in the database alone would lose to another PC's. Delete it with its call two
// releases after the one it ships in.
// Owns: that clearing and its mark (kv 'bridge'). Never: touches an agent of the company this PC is an employee of, or
// clears a second time (a list named after it is the person's own choice).

import type { RuntimeServices } from '../contracts.ts';
import { KvRepo } from '../store/kv.ts';
import { fromEmployer } from '../devices/sync/employee.ts';

export function clearStoredHomes(s: Pick<RuntimeServices, 'db' | 'org' | 'log' | 'clock'>): void {
  try {
    const kv = new KvRepo(s.db);
    if (kv.has('bridge', 'homes-follow')) return;
    for (const agent of s.org.list({ includeArchived: true })) {
      if (!agent.homes?.length || fromEmployer(s.db, agent.id)) continue;
      try {
        s.org.update(agent.id, { homes: [] }, { by: 'system', reason: 'homes follow my PCs' });
        s.log.info('stored homes cleared', { agentId: agent.id, homes: agent.homes });
      } catch (error) {
        s.log.warn('stored homes not cleared', { agentId: agent.id, error: String(error) });
      }
    }
    kv.set('bridge', 'homes-follow', true, s.clock.now());
  } catch (error) {
    s.log.warn('stored homes not looked at', { error: String(error) });
  }
}
