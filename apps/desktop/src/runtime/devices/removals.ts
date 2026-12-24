// A device that left reaches every PC of the company (1.6.1, 22.12.2026). A phone that is paired again ends its earlier rows
// on the PC that accepted it, and until now nobody else heard of it: a member's PC went on listing six phones as waiting and
// counted what it still had to send them. Two halves:
// - telling: a row that ends here gets a new line in the sync, by whoever may say so (company/rules.ts saysRemoved). At
//   every start the rows that ended before are looked at the same way – one whose line says so already stays as it is, so
//   rows removed before this version heal once, by themselves;
// - hearing: a row whose removal came in with the lists is ended here as well – its token, push address and link go.
// A signed removal (company/index.ts remove) stays the stronger word: a person or an agent gives it on any device of the
// company, and it keeps a key out until that phone is paired again (company/rules.ts bringsBack). For a row that only made
// room for a newer one of its device, a CEO's device alone signs. Owns: both halves. Never: who may remove, or which device goes.

import type { Logger, RuntimeServices } from '../contracts.ts';
import { isCeoDevice, saysRemoved } from '../company/rules.ts';
import type { Numbers } from '../numbers/types.ts';
import type { DeviceRecord, DevicesRepo } from './repo.ts';
import type { DeviceSync } from './sync/pull.ts';

/** The number of a removed device this device tells the others about; undefined: not removed, not its word, or its key is in use by a later row. */
function toTell(numbers: Numbers, n: number | undefined): number | undefined {
  const device = n === undefined ? undefined : numbers.device(n);
  if (!device || device.removedAt === undefined) return undefined;
  if (device.key && numbers.deviceByKey(device.key)?.n !== device.n) return undefined; // paired again under the same key: that row speaks for it
  const self = numbers.self();
  return self && saysRemoved(numbers.user(self.user), device) ? device.n : undefined;
}

/**
 * Tells the others of every device that leaves here from now on, and of those that left before; returns the off switch. Whoever
 * hears of a changed row shows that device again (compose/services.ts `told`), which comes back here while it is being said:
 * it is said once. Said again each time, that went round until the stack was full, and the PC could not be found meanwhile (23.12.2026).
 */
export function tellRemovals(s: Pick<RuntimeServices, 'bus'>, numbers: Numbers, core: Pick<DeviceSync, 'touch'>): () => void {
  for (const device of numbers.devices({ withRemoved: true })) {
    const n = toTell(numbers, device.n);
    if (n !== undefined) void core.touch('devices', String(n)); // the same line again changes nothing (sync/feed.ts touch)
  }
  const saying = new Set<number>();
  return s.bus.on('device.upserted', (device) => {
    if (device.self || device.status !== 'revoked') return;
    const n = toTell(numbers, numbers.deviceByRef(device.id)?.n);
    if (n === undefined || saying.has(n)) return;
    saying.add(n);
    try { s.bus.emit('numbers.changed', { list: 'devices', n }); } finally { saying.delete(n); }
  });
}

/** Ends here what the lists say was removed and still counts as a device of this PC. */
export function endRemoved(repo: Pick<DevicesRepo, 'list'>, end: (record: DeviceRecord) => void): void {
  for (const record of repo.list({ includeRevoked: true })) if (record.revokedAt !== undefined && record.status !== 'revoked' && !record.self) end(record);
}

export interface EndDeps {
  company: { selfKey: string; remove(key: string): void };
  repo: Pick<DevicesRepo, 'get'>;
  numbers(): Numbers | undefined;
  end(record: DeviceRecord): void;
  log: Logger;
}

/**
 * Ends these rows for the whole company: a CEO's device signs the removal, a member's device ends the row and says so by
 * the sync. A key another row uses now is never signed away. One that fails leaves the others to end.
 */
export function endEverywhere(ids: readonly string[], deps: EndDeps): void {
  const numbers = deps.numbers();
  for (const id of ids) {
    const record = deps.repo.get(id);
    if (!record || record.self || record.status === 'revoked') continue;
    try {
      const key = record.publicKey;
      if (key && numbers && isCeoDevice(numbers, deps.company.selfKey) && numbers.deviceByKey(key)?.n === record.n) deps.company.remove(key);
      else deps.end(record);
    } catch (error) { deps.log.warn('an earlier row of a device was not removed', { device: id, error: String((error as Error)?.message ?? error) }); }
  }
}
