// "Also remove it from your other companies" (24.12.2026): the person removes a device of theirs in one company, and with
// that box ticked it leaves their other companies on this PC too (rpc/handlers/devices.ts). A device its own person took out
// comes back with one tap as long as another company of theirs still has it (standing.ts), so a lost phone has to leave them
// all, and the question says which ones have it.
// Each company answers and acts for itself, over loopback as for an Add (profile-phone.ts): first it is asked whether it has
// that device, by its key or its mark, as a live one of the same person; then it gets a random one-time ticket, which it
// redeems at the company where the person pressed Remove – a loopback token alone removes nothing. It removes the device its
// own ordinary way, by its own rules and with its own note of whose word it was (company/own-removals.ts).
// Owns: which companies here have the device, the tickets, and this company's part when another one asks it.
// Never: decides for another company, starts one that is closed, acts for an agent or for anybody but this PC's own person
// (the caller asks rpc/own-word.ts first), or takes a device of another person.

import { randomBytes } from 'node:crypto';
import { WorkforceError } from '../../shared/errors.ts';
import { companyNames, type CompanyEntry } from '../../shared/model/companies.ts';
import type { DeviceElsewhere } from '../../shared/model/devices.ts';
import type { Logger } from '../contracts.ts';
import { removeDevice, type RemovalWays } from '../devices/remove.ts';
import { callCompany, companyRuns, listCompanies } from '../root/companies.ts';
import type { Asking } from './company-offers.ts';
import { dirOf, siblings, type Here } from './profile-pc.ts';
import { ownerOf, type SiblingCalls } from './profile-phone.ts';
import type { RemoteDeps } from './service-deps.ts';
import { entriesOf } from './standing.ts';

/** Each call outlasts the ones inside it. */
const HOLDS_MS = 4_000;
const TAKE_MS = 8_000;
const REMOVE_MS = 20_000;

/** What a ticket says: the device to remove, and whose it is. */
export interface RemovalWord { person: string; device: Asking }

export interface ElsewhereDeps extends SiblingCalls, Pick<RemoteDeps, 'mergedAway' | 'isDevice'> {
  here(): Here;
  /** This PC's own key: it is never removed by this way. */
  selfKey: string;
  /** The mark a device here said about itself (devices/marks.ts). */
  mark(key: string): string | undefined;
  /** How this company removes a device as its own person's word. */
  removal: RemovalWays;
  /** The names of companies the person has on their other devices only (company-offers.ts): nobody here can ask them. */
  away(): Promise<string[]>;
  log: Pick<Logger, 'warn'>;
}

const deny = (): never => { throw new WorkforceError('forbidden', 'Remove this device in the company you want it out of.'); };
const isText = (value: unknown, max: number): value is string => typeof value === 'string' && value.length > 0 && value.length <= max;

function readWord(value: unknown): RemovalWord {
  const { person, device } = (value ?? {}) as { person?: unknown; device?: Partial<Record<keyof Asking, unknown>> };
  const { kind, name, key, mark } = device ?? {};
  if (!isText(person, 200) || (kind !== 'pc' && kind !== 'phone') || typeof name !== 'string' || !isText(key, 64)) return deny();
  return { person, device: { kind, name, key, ...(isText(mark, 64) ? { mark } : {}) } };
}

export class RemoveElsewhere {
  private readonly deps: ElsewhereDeps;
  private readonly pending = new Map<string, RemovalWord & { folder: string }>();
  constructor(deps: ElsewhereDeps) { this.deps = deps; }

  /**
   * The person's other companies here that have this device as a live one of theirs, and those that could not say; null: it is
   * not a device of this PC's own person, or it is this PC.
   */
  async of(deviceId: string): Promise<DeviceElsewhere | null> {
    const { app } = this.deps.here();
    const word = this.word(deviceId);
    if (!word) return null;
    const mine = siblings(app);
    const { call = callCompany, runs = companyRuns, away } = this.deps;
    const elsewhere = Promise.race([away().catch(() => []), new Promise<string[]>((done) => { setTimeout(done, HOLDS_MS, []).unref(); })]);
    const asked = await Promise.all((mine?.others ?? []).map(async (entry) => {
      const dir = dirOf(app, entry);
      if (!runs(dir)) return { entry, has: undefined };
      try {
        const answer = await call(dir, 'profiles.holds', { folder: mine!.own.folder, ...word }, { timeoutMs: HOLDS_MS }) as { live?: unknown } | null;
        return { entry, has: answer?.live === true };
      } catch { return { entry, has: undefined }; }
    }));
    const name = this.names();
    return {
      companies: asked.filter(({ has }) => has).map(({ entry }) => ({ folder: entry.folder, name: name(entry) })),
      unasked: [...new Set([...asked.filter(({ has }) => has === undefined).map(({ entry }) => name(entry)), ...await elsewhere])],
    };
  }

  /**
   * Prepares the removal from these companies (their folders) while this company still lists the device; the answer is run once
   * the device is out here, and says the names of the companies that did not remove it.
   */
  plan(deviceId: string, folders: readonly string[]): () => Promise<string[]> {
    const { app } = this.deps.here();
    const word = this.word(deviceId);
    const mine = siblings(app);
    const chosen = mine?.others.filter((entry) => folders.includes(entry.folder)) ?? [];
    if (!word || !mine || chosen.length !== new Set(folders).size) return deny();
    const name = this.names();
    const { call = callCompany, runs = companyRuns, log } = this.deps;
    const from = async (entry: CompanyEntry): Promise<boolean> => {
      const dir = dirOf(app, entry);
      if (!runs(dir)) return false;
      const ticket = randomBytes(32).toString('hex');
      this.pending.set(ticket, { ...word, folder: entry.folder });
      try {
        await call(dir, 'profiles.removeDevice', { folder: mine.own.folder, ticket }, { timeoutMs: REMOVE_MS });
        return true;
      } catch (error) {
        log.warn('another company here did not remove the device', { error: String((error as Error)?.message ?? error) });
        return false;
      } finally { this.pending.delete(ticket); }
    };
    return async () => {
      const gone = await Promise.all(chosen.map(from));
      return chosen.filter((_, at) => !gone[at]).map(name);
    };
  }

  /** profiles.takeRemoval: what the ticket this company handed out says, once and for that company only. */
  take(ticket: string, folder: string): RemovalWord {
    const kept = this.pending.get(ticket);
    if (!kept || kept.folder !== folder) return deny();
    this.pending.delete(ticket);
    return { person: kept.person, device: kept.device };
  }

  /** profiles.holds: whether this company has that device as a live one of its own person. */
  holds(person: string, device: Asking): boolean { return this.live(person, device).length > 0; }

  /** profiles.removeDevice: this company's part, on the word of the company in the folder `issuer`. */
  async removeHere(ticket: string, issuer: string): Promise<void> {
    const { here, call = callCompany, removal } = this.deps;
    const { app } = here();
    const mine = siblings(app);
    const from = mine?.others.find((entry) => entry.folder === issuer);
    if (!mine || !from) return deny();
    const { person, device } = readWord(await call(dirOf(app, from), 'profiles.takeRemoval', { ticket, folder: mine.own.folder }, { timeoutMs: TAKE_MS }));
    for (const key of this.live(person, device)) {
      const listed = removal.list().find((entry) => removal.keyOf(entry.id) === key);
      if (listed) await removeDevice(listed, removal); else removal.everywhere(key);
    }
  }

  /** The keys this device has here now; this PC itself is never one of them. */
  private live(person: string, device: Asking): string[] {
    const { here, selfKey, mergedAway, isDevice } = this.deps;
    const { numbers } = here();
    const known = entriesOf({ numbers: () => numbers, mergedAway, isDevice }, person, device)?.known ?? [];
    return known.filter((row) => row.removedAt === undefined && row.key !== selfKey).map((row) => row.key);
  }

  /** What this company tells the person's others about that device; undefined: it is not another live PC or phone of this PC's person. */
  private word(deviceId: string): RemovalWord | undefined {
    const { numbers } = this.deps.here();
    const key = this.deps.removal.keyOf(deviceId);
    const user = ownerOf(numbers, key);
    const listed = key ? numbers?.deviceByKey(key) : undefined;
    const person = user === undefined ? '' : numbers?.user(user)?.name.trim() ?? '';
    if (!person || !listed || listed.key === this.deps.selfKey || (listed.kind !== 'pc' && listed.kind !== 'phone')) return undefined;
    const mark = this.deps.mark(listed.key);
    return { person, device: { kind: listed.kind, name: listed.name, key: listed.key, ...(mark ? { mark } : {}) } };
  }

  /** The names the person knows the companies here by, two of one name told apart. */
  private names(): (entry: CompanyEntry) => string {
    const all = listCompanies(this.deps.here().app);
    const names = companyNames(all);
    return (entry) => names[all.findIndex((one) => one.folder === entry.folder)] ?? entry.label;
  }
}
