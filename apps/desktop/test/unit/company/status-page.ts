// What STATUS.md says of the devices and the sync on one of the test PCs (pcs.ts), put together as root/status.ts does.
// Owns: reading it, and the check that a phone that went is gone there.

import assert from 'node:assert/strict';
import { syncHealth } from '../../../src/runtime/devices/sync/health.ts';
import { deviceFacts } from '../../../src/runtime/root/status-devices.ts';
import { statusLines } from '../../../src/runtime/root/status.ts';
import { phonesOf, row, type Pc } from './pcs.ts';

/** What STATUS.md on this PC says of its devices and the sync (root/status.ts puts the same facts together). */
export function status(on: Pc) {
  const devices = deviceFacts(on.s, on.s.clock.now());
  const sync = syncHealth(on.s);
  const lines = statusLines({ problems: [], devices, sync }).map((line) => `${line.part}: ${line.reason}`);
  return { state: (n: number) => devices.find((fact) => fact.n === n)?.state, counted: sync.map((fact) => fact.n), sync: lines.filter((line) => line.startsWith('Sync')).join('\n'), lines };
}

/** The phone `n` is gone on this PC and `live` is its only phone; STATUS.md counts no changes for the one that went. */
export function gone(on: Pc, n: number, live: number, where: string): void {
  assert.deepEqual(phonesOf(on), [live], `${where}: one live phone`);
  assert.equal(row(on, n)?.status, 'revoked', `${where}: the row ended`);
  const page = status(on);
  assert.equal(page.state(n), 'removed', `${where}: STATUS.md says removed`);
  assert.ok(!page.counted.includes(n), `${where}: no sync changes are counted for it`);
  assert.ok(page.sync && !page.sync.includes(`${n} Pixel`), `${where}: the sync line does not name it: ${page.sync}`);
  assert.ok(!page.lines.some((line) => line.includes(`${n} Pixel`) && line.includes('waiting')), `${where}: it waits nowhere`);
}
