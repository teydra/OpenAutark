// A PC that was removed from the company hears it (Stanislaus 23.12.2026; on the public relays: gone-words.ts). Two ways, both carry the signed removal the
// company keeps anyway (state.ts): over its link right before that ends here (lastWord), and – it was off or this PC was –
// as the refusal of its next dial, in the welcome's place (shared/link/refusal.ts). It may not know the PC that removed it,
// so each PC that may remove signs what it passes on itself (company/index.ts passedOn), and each of them keeps the removed
// one pinned at the meeting server for KEEP_MS: the two find each other there although the company no longer lists it.
// The refused dial has proved nothing yet and neither has the side that refuses: the text holds the removal, with the earlier
// signatures where it is passed on (state.ts RemovalWord), and what counts is who signed it: a device my list allows that was
// not out itself by then (state.ts takeOwn). An older app would take the text for a broken
// handshake and dial again every half minute, so it gets the plain close.
// On the removed PC: running turns, commands and calls stop, no agent and no call starts, its links end and none is made (devices/removed-here.ts).
// A removed phone hears it from any PC it pins, in one frame at its next link (devices/rendezvous/phone.ts), and is kept pinned as long.
// Not told: a row that ended as another entry of the same device (devices/marks.ts), a goodbye, a PC never known here, one only held (held-links.ts).
// Owns: these texts, the pins and what a believed removal of this device does. Never: deletes anything here, or signs.

import type { RuntimeServices } from '../contracts.ts';
import type { DeviceMesh } from '../devices/mesh.ts';
import { fingerprintOf, fromB64url } from '../devices/keys.ts';
import { clearRemovedHere, REMOVED_REASON, removedHere, setRemovedHere } from '../devices/removed-here.ts';
import { versionOrder } from '../system/update-note.ts';
import type { Removal } from '../../shared/company/index.ts';
import { endedLate, inQuestion } from './heard.ts';
import type { Company } from './index.ts';
import { listedDevice, mayRemove } from './rules.ts';
import { STATE_METHOD, type PassedOn } from './state.ts';
import type { RemovalWord } from './telling.ts';

/** The first app that reads a refusal's text. */
export const READS_REFUSAL = '0.3.76-beta.8';
/** How long a removed PC is waited for at the meeting server; a time further ahead than that is a wrong clock's. */
export const KEEP_MS = 30 * 86_400_000;

export interface RemovedDeps {
  s: Pick<RuntimeServices, 'db' | 'numbers' | 'log' | 'clock' | 'bus'>;
  company: Company;
  mesh: Pick<DeviceMesh, 'unlink' | 'reconnect'>;
  /** Everything that works for this company here ends (agents/work-stop.ts endWork), and every call (calls/end-here.ts). */
  endWork(reason: string): void;
  /** Whether that row went because another entry of the same device took its place (devices/marks.ts). */
  mergedAway?(key: string): boolean;
}

export class Removed {
  private readonly deps: RemovedDeps;
  constructor(deps: RemovedDeps) { this.deps = deps; }

  /** The removals of the PCs a person took out, still in the list as removed (or being removed right now). */
  private kept(): Removal[] {
    const { s: { numbers }, company, mergedAway } = this.deps;
    const pcs = new Set(numbers?.devices({ withRemoved: true }).filter((entry) => entry.kind === 'pc').map((entry) => entry.key));
    return company.state.said().filter((entry) => pcs.has(entry.key) && !mergedAway?.(entry.key));
  }

  private keptOf(key: string): Removal | undefined { return this.kept().find((entry) => entry.key === key); }

  /** What the PC with this key hears about its removal. */
  private about(key: string): PassedOn | undefined {
    const removal = this.keptOf(key);
    return removal && this.deps.company.passedOn(removal);
  }

  /** What goes to a PC over its link right before that ends here, with whose word it is (state.ts RemovalWord): it may know that one to be out. */
  lastWord(key: string): { method: string; params: unknown } | undefined {
    const removal = this.keptOf(key);
    return removal && { method: STATE_METHOD, params: this.wordOf(removal) };
  }
  wordOf(removal: Removal): { removed: [Removal]; vouched?: [Removal]; words: [RemovalWord] } {
    const { removed, vouched } = this.deps.company.passedOn(removal);
    return { removed: [removed], ...(vouched ? { vouched: [vouched] } : {}), words: [this.deps.company.state.wordFor(removal)] };
  }

  /** The removals of the last KEEP_MS, of PCs and phones, for the public relays (gone-words.ts). */
  lately(): Removal[] {
    const { s: { numbers, db, clock }, company, mergedAway } = this.deps;
    if (!numbers || removedHere(db)) return [];
    const now = clock.now();
    return company.state.said().filter((entry) => !mergedAway?.(entry.key) && !listedDevice(numbers, entry.key) && Math.abs(now - company.state.heardAt(entry)) < KEEP_MS);
  }

  /** What a refused dial of the device that claims `key` is told; undefined: nothing (`app`: the version its hello names). */
  refusal(key: string, app: string | undefined): object | undefined {
    const { s } = this.deps;
    if (!s.numbers || !app || (versionOrder(app, READS_REFUSAL) ?? -1) < 0 || removedHere(s.db) || listedDevice(s.numbers, key)) return undefined;
    const [removal, said] = [this.keptOf(key), this.about(key)];
    const word = removal && this.deps.company.state.wordFor(removal);
    return said && { ...said, ...(word?.through ? { words: [word] } : {}) }; // whose word it was first: it may know that one to be out
  }

  /** A phone's removal that is told on by no way, as in index.ts relay(): it is in question here, or its word does not stand. */
  unsaid(key: string): boolean {
    const { db, numbers } = this.deps.s;
    return inQuestion(numbers).has(key) || (numbers !== undefined && endedLate(db, numbers, key));
  }

  /** The PCs and phones removed lately, for the meeting server (rendezvous/service.ts syncPeers), each until its own time. */
  pins(): { fp: string; pub: string; until: number }[] {
    const { s, company } = this.deps;
    const { numbers } = s;
    if (!numbers || removedHere(s.db)) return [];
    const now = s.clock.now();
    const pcs = mayRemove(numbers, company.selfKey) ? [] : this.kept().map((entry) => ({ key: entry.key, at: company.state.heardAt(entry) })); // it can have come long after it was signed
    // a phone's removal is not always signed (rules.ts saysRemoved): its row says it, the latest one of a key
    const phones = new Map(numbers.devices({ withRemoved: true }).flatMap((entry) => (entry.kind === 'phone' && entry.key && entry.removedAt !== undefined && !this.unsaid(entry.key) ? [[entry.key, entry.removedAt] as const] : [])));
    return [...pcs, ...[...phones].filter(([key]) => !this.deps.mergedAway?.(key)).map(([key, at]) => ({ key, at }))]
      .filter((entry) => Math.abs(now - entry.at) < KEEP_MS && !listedDevice(numbers, entry.key))
      .map((entry) => ({ fp: fingerprintOf(fromB64url(entry.key)), pub: entry.key, until: entry.at + KEEP_MS }));
  }

  /**
   * A refusal's text, from a side that has proved nothing: the removal's signature decides – either one. It counts as told by
   * its signer, who answers for the words beside it: when its own word was heard no device says itself (state.ts heardAs). True: believed.
   */
  async hear(said: unknown): Promise<boolean> {
    const { numbers } = this.deps.s;
    const { removed, vouched, words } = (said ?? {}) as { removed?: unknown; vouched?: unknown; words?: unknown };
    const { state } = this.deps.company;
    const own = (value: unknown) => state.takeOwn(numbers!, value, { from: (value as Partial<Removal> | null | undefined)?.by, words });
    return numbers !== undefined && (await own(removed) || await own(vouched));
  }

  /** This device was removed: its work stops and its links end; its data stays until the person deletes it. */
  here(removal: Removal, first = removal.by): void {
    const { s, company, mesh } = this.deps;
    if (removedHere(s.db)) return;
    setRemovedHere(s.db, { key: removal.key, at: removal.at, by: removal.by, first, heard: s.clock.now() }, s.clock.now());
    s.log.info('this device was removed from the company', { at: removal.at });
    this.deps.endWork(REMOVED_REASON);
    mesh.unlink();
    this.moved();
    company.changed();
  }

  /** A person at this device said that it was not removed (asks.ts): its agents may work again and it dials the others. */
  back(): void {
    const { s, company, mesh } = this.deps;
    if (!removedHere(s.db)) return;
    clearRemovedHere(s.db);
    s.log.info('this device stays in the company: a person here said its removal was false');
    this.moved();
    company.changed();
    mesh.reconnect();
  }

  /** The dispatcher and the clients read this device again. */
  private moved(): void {
    const { s } = this.deps;
    const n = s.numbers?.self()?.device;
    if (n !== undefined) s.bus.emit('numbers.changed', { list: 'devices', n });
  }
}
