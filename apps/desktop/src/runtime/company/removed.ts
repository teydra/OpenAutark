// A PC that was removed from the company hears it (Stanislaus 23.12.2026). Two ways, both carry the signed removal the
// company keeps anyway (state.ts): over its link right before that ends here (lastWord), and – it was off or this PC was –
// as the refusal of its next dial, in the welcome's place (shared/link/refusal.ts). The PC that signed the removal keeps it
// pinned at the meeting server for KEEP_MS, so the two find each other there although the company no longer lists it.
// The refused dial has proved nothing yet and neither has the side that refuses: the text holds no secret, and what counts
// is the removal's own signature, by a device my list allows (state.ts takeOwn). An older app would take the text for a
// broken handshake and dial again every half minute, so it gets the plain close.
// On the removed PC: running turns stop, no agent starts, its links end and none is made (devices/removed-here.ts).
// Not told: a row that ended as another entry of the same device (devices/marks.ts), a goodbye, a PC never known here.
// Owns: these texts, the pins and what a believed removal of this device does. Never: deletes anything here, or signs.

import type { RuntimeServices } from '../contracts.ts';
import type { DeviceMesh } from '../devices/mesh.ts';
import { fingerprintOf, fromB64url } from '../devices/keys.ts';
import { removedHere, setRemovedHere } from '../devices/removed-here.ts';
import { versionOrder } from '../system/update-note.ts';
import type { Removal, SignedRow } from '../../shared/company/index.ts';
import type { Company } from './index.ts';
import { liveDevice } from './rules.ts';
import { STATE_METHOD } from './state.ts';
import { admitByRow } from './trust.ts';

/** The first app that reads a refusal's text. */
export const READS_REFUSAL = '0.3.76-beta.8';
/** How long the PC that signed a removal waits for the removed one at the meeting server. */
export const KEEP_MS = 30 * 86_400_000;

export interface RemovedDeps {
  s: Pick<RuntimeServices, 'db' | 'numbers' | 'log' | 'clock' | 'bus' | 'dispatcher'>;
  company: Company;
  mesh: Pick<DeviceMesh, 'unlink'>;
  /** Whether that row went because another entry of the same device took its place (devices/marks.ts). */
  mergedAway?(key: string): boolean;
}

export class Removed {
  private readonly deps: RemovedDeps;
  constructor(deps: RemovedDeps) { this.deps = deps; }

  /** The signed removal of the device with this key, when a person took it out. */
  private about(key: string): Removal | undefined {
    return this.deps.mergedAway?.(key) ? undefined : this.deps.company.state.removals().find((entry) => entry.key === key);
  }

  /** What goes to a PC over its link right before that ends here. */
  lastWord(key: string): { method: string; params: unknown } | undefined {
    const removal = this.about(key);
    return removal && { method: STATE_METHOD, params: { removed: [removal] } };
  }

  /** What a refused dial of the device that claims `key` is told; undefined: nothing (`app`: the version its hello names). */
  refusal(key: string, app: string | undefined): object | undefined {
    const { s, company } = this.deps;
    if (!s.numbers || !app || (versionOrder(app, READS_REFUSAL) ?? -1) < 0 || removedHere(s.db) || liveDevice(s.numbers, key)) return undefined;
    const removed = this.about(key);
    if (!removed) return undefined;
    const row = removed.by === company.selfKey ? undefined : company.rowFor(removed.by); // a signer that joined after that PC was last here
    return { removed, ...(row ? { row } : {}) };
  }

  /** The PCs removed from here lately, for the meeting server (rendezvous/service.ts syncPeers). */
  pins(): { fp: string; pub: string }[] {
    const { s, company } = this.deps;
    const numbers = s.numbers;
    if (!numbers || removedHere(s.db)) return [];
    const since = s.clock.now() - KEEP_MS;
    const pcs = new Set(numbers.devices({ withRemoved: true }).filter((entry) => entry.kind === 'pc').map((entry) => entry.key));
    return company.state.removals()
      .filter((entry) => entry.by === company.selfKey && entry.at >= since && pcs.has(entry.key) && !liveDevice(numbers, entry.key) && !this.deps.mergedAway?.(entry.key))
      .map((entry) => ({ fp: fingerprintOf(fromB64url(entry.key)), pub: entry.key }));
  }

  /** A refusal's text, from a side that has proved nothing: the row makes its signer known, then the signature decides. */
  async hear(said: unknown): Promise<void> {
    const { s, company } = this.deps;
    const { removed, row } = (said ?? {}) as { removed?: Partial<Removal>; row?: Partial<SignedRow> };
    if (!s.numbers || !removed || removed.key !== company.selfKey || typeof removed.by !== 'string') return;
    if (!liveDevice(s.numbers, removed.by) && row?.device?.key === removed.by && typeof row.device.ref === 'string') {
      await admitByRow({ db: s.db, numbers: s.numbers, log: s.log }, [row], removed.by, row.device.ref, 'pc');
    }
    await company.state.takeOwn(s.numbers, removed);
  }

  /** This device was removed: its work stops and its links end; its data stays until the person deletes it. */
  here(removal: Removal): void {
    const { s, company, mesh } = this.deps;
    if (removedHere(s.db)) return;
    setRemovedHere(s.db, removal, s.clock.now());
    s.log.info('this device was removed from the company', { at: removal.at });
    s.dispatcher?.haltAll?.('This device was removed from the company.');
    mesh.unlink();
    const n = s.numbers?.self()?.device;
    if (n !== undefined) s.bus.emit('numbers.changed', { list: 'devices', n }); // the dispatcher and the clients read it again
    company.changed();
  }
}
