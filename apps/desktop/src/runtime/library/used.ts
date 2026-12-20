// "Used, not rated" (DESIGN 04.12.2026 C2): the app asks for a rating at the moment the answer exists. knowledge.open of a library entry and
// skills.save {from} record that an agent used a public entry; library.rate clears it; when the agent closes a task the answer
// carries one line per entry, once. A kv record per agent and entry (namespace library-used, key <agent>/<entry>).
// 04.12.2026 (DESIGN-2 §4): a new record also sends one signed 'use' row (library/hub.ts sendSignal), fire and forget – the index
// counts each key once per entry, so a second agent's use of the same entry changes nothing there.
// Owns: the record, the one line and when the use row goes. Never: rates for anyone, waits for or retries the use row, or asks
// twice for one entry.

import type { RuntimeServices } from '../contracts.ts';
import { KvRepo } from '../store/kv.ts';
import { sendSignal } from './hub.ts';

type Services = Pick<RuntimeServices, 'db' | 'clock'>;
interface Used { at: number; asked?: boolean }

const NS = 'library-used';
const key = (agentId: string, id: string): string => `${agentId}/${id}`;

/** Records that `agentId` used public entry `id` and, the first time, tells the index (a second use keeps the first day and whether it was asked). Never throws. */
export function markUsed(services: Services & Pick<RuntimeServices, 'paths' | 'host'>, agentId: string, id: string): void {
  try {
    const kv = new KvRepo(services.db);
    if (kv.get<Used>(NS, key(agentId, id))) return;
    kv.set(NS, key(agentId, id), { at: services.clock.now() } satisfies Used, services.clock.now());
    void sendSignal(services, { t: 'use', entry: id }).catch(() => undefined); // a lost use row only counts one use less
  } catch { /* a missing store only means no reminder */ }
}

/** The entries `agentId` used and has not rated – and not been asked about yet – oldest first. */
export function usedUnrated(services: Services, agentId: string): string[] {
  try {
    return new KvRepo(services.db).list<Used>(NS, `${agentId}/`).filter((row) => !row.value.asked).sort((a, b) => a.value.at - b.value.at).map((row) => row.key.slice(agentId.length + 1));
  } catch { return []; }
}

/** library.rate: the entry is rated, the record goes. */
export function markRated(services: Services, agentId: string, id: string): void {
  try { new KvRepo(services.db).delete(NS, key(agentId, id)); } catch { /* nothing to clear */ }
}

/** The line a task's closing answer carries, once per entry (the entry is marked asked), or '' when nothing is open. */
export function rateLine(services: Services, agentId: string): string {
  const ids = usedUnrated(services, agentId);
  if (!ids.length) return '';
  try {
    const kv = new KvRepo(services.db);
    for (const id of ids) kv.set(NS, key(agentId, id), { ...(kv.get<Used>(NS, key(agentId, id)) ?? { at: 0 }), asked: true } satisfies Used, services.clock.now());
  } catch { /* asked again next time */ }
  return ids.map((id) => `I used public skill ${id} on this: library.rate {id, stars, note} – one honest line helps every team.`).join('\n');
}
