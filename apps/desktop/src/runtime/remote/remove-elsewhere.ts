// "Also remove it from these companies" (24.12.2026): the person removes a device of theirs in one company, and with
// that box ticked it leaves their other companies on this PC too (rpc/handlers/devices.ts). A device its own person took out
// comes back with one tap as long as another company of theirs still has it (standing.ts), so a lost phone has to leave them
// all, and the question says which ones have it.
// Each company answers and acts for itself, over loopback as for an Add (profile-phone.ts): first it is asked whether it has
// that device, by its key or its mark, as a live one of the same person; then it gets a random one-time ticket, which it
// redeems at the company where the person pressed Remove – a loopback token alone removes nothing. It removes the device its
// own ordinary way, by its own rules and with its own note of whose word it was (company/own-removals.ts).
// A mark is known here only from a device that said it to this PC since it started: a phone that linked, never another PC,
// whose key is a different one in each company. So a company that has a device it cannot tell apart from the one asked for says
// that, and the question names it as one to look in; the box is only for those that know it.
// Owns: which companies here have the device, the tickets, and this company's part when another one asks it.
// Never: decides for another company, starts one that is closed, acts for an agent or for anybody but this PC's own person
// (the caller asks rpc/own-word.ts first), or takes a device of another person.

import { randomBytes } from 'node:crypto';
import { WorkforceError } from '../../shared/errors.ts';
import { companyNames, type CompanyEntry } from '../../shared/model/companies.ts';
import type { DeviceElsewhere } from '../../shared/model/devices.ts';
import type { Logger } from '../contracts.ts';
import { removeDevice, type RemovalWays } from '../devices/remove.ts';
import type { DeviceEntry } from '../numbers/types.ts';
import { callCompany, companyRuns } from '../root/companies.ts';
import { companiesOfUser } from '../root/local-users.ts';
import type { Asking } from './company-offers.ts';
import { dirOf, siblings, type Here } from './profile-pc.ts';
import { ownerOf, type SiblingCalls } from './profile-phone.ts';
import type { RemoteDeps } from './service-deps.ts';
import { entriesOf } from './standing.ts';

/** Each call outlasts the ones inside it; the wait for the other devices outlasts the one for a silent PC (company-offers.ts ASK_MS), or it would lose what the others said. */
const HOLDS_MS = 4_000;
const AWAY_MS = 7_000;
const TAKE_MS = 8_000;
const REMOVE_MS = 20_000;

/** What a ticket says: the device to remove, and whose it is. */
export interface RemovalWord { person: string; device: Asking }

export interface ElsewhereDeps extends SiblingCalls, Pick<RemoteDeps, 'mergedAway' | 'isDevice'> {
  here(): Here;
  /** This PC's own key: it is never removed by this way. */
  selfKey: string;
  /** The mark a device here said about itself (devices/marks.ts saidBy). */
  mark(key: string): string | undefined;
  /** Whether this company keeps a mark of the device with this key (devices/marks.ts marked). */
  marked(key: string): boolean;
  /** How this company removes a device as its own person's word. */
  removal: RemovalWays;
  /** The names of companies the person has on their other devices only (company-offers.ts): nobody here can ask them. */
  away(): Promise<string[]>;
  log: Pick<Logger, 'warn'>;
}

const deny = (): never => { throw new WorkforceError('forbidden', 'Remove this device in the company you want it out of.'); };
const isLive = (row: DeviceEntry) => row.removedAt === undefined;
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
   * The person's other companies here that have this device as a live one of theirs, and those that may have it: closed here,
   * only on another device of theirs, or unable to tell; null: it is not a device of this PC's own person, or it is this PC.
   */
  async of(deviceId: string): Promise<DeviceElsewhere | null> {
    const { app } = this.deps.here();
    const word = this.word(deviceId);
    if (!word) return null;
    const mine = siblings(app);
    const { call = callCompany, runs = companyRuns, away } = this.deps;
    const elsewhere = Promise.race([away().catch(() => []), new Promise<string[]>((done) => { setTimeout(done, AWAY_MS, []).unref(); })]);
    const asked = await Promise.all((mine?.others ?? []).map(async (entry) => {
      const dir = dirOf(app, entry);
      if (!runs(dir)) return { entry, has: undefined };
      try {
        const answer = await call(dir, 'profiles.holds', { folder: mine!.own.folder, ...word }, { timeoutMs: HOLDS_MS }) as { live?: unknown } | null;
        return { entry, has: typeof answer?.live === 'boolean' ? answer.live : undefined };
      } catch { return { entry, has: undefined }; }
    }));
    const name = this.names();
    return {
      companies: asked.filter(({ has }) => has).map(({ entry }) => ({ folder: entry.folder, name: name(entry) })),
      maybe: [...new Set([...asked.filter(({ has }) => has === undefined).map(({ entry }) => name(entry)), ...await elsewhere])],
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

  /**
   * profiles.holds: whether this company has that device as a live one of its own person; undefined: a device of theirs here may
   * be it, and nothing but its name could tell, which is no proof (devices/marks.ts).
   */
  holds(person: string, device: Asking): boolean | undefined {
    const { rows, known } = this.entries(person, device);
    if (known.some(isLive)) return true;
    return rows.some((row) => isLive(row) && !(device.mark && this.deps.marked(row.key))) ? undefined : false;
  }

  /** profiles.removeDevice: this company's part, on the word of the company in the folder `issuer`. */
  async removeHere(ticket: string, issuer: string): Promise<void> {
    const { here, call = callCompany, removal } = this.deps;
    const { app } = here();
    const mine = siblings(app);
    const from = mine?.others.find((entry) => entry.folder === issuer);
    if (!mine || !from) return deny();
    const { person, device } = readWord(await call(dirOf(app, from), 'profiles.takeRemoval', { ticket, folder: mine.own.folder }, { timeoutMs: TAKE_MS }));
    const { known } = this.entries(person, device);
    if (!known.length) return deny(); // nothing here is known to be it: the person hears that it may still be in this company
    for (const { key } of known.filter(isLive)) {
      const listed = removal.list().find((entry) => removal.keyOf(entry.id) === key);
      if (listed) await removeDevice(listed, removal); else removal.everywhere(key);
    }
  }

  /** The person's entries here of that kind, removed ones too, and those among them that are this device (standing.ts); this PC itself is never one of them. */
  private entries(person: string, device: Asking): { rows: DeviceEntry[]; known: DeviceEntry[] } {
    const { here, selfKey, mergedAway, isDevice } = this.deps;
    const { numbers } = here();
    const { rows = [], known = [] } = entriesOf({ numbers: () => numbers, mergedAway, isDevice }, person, device) ?? {};
    const other = (row: DeviceEntry) => row.key !== selfKey;
    return { rows: rows.filter(other), known: known.filter(other) };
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
    const all = companiesOfUser(this.deps.here().app); // another user's namesake does not count
    const names = companyNames(all);
    return (entry) => names[all.findIndex((one) => one.folder === entry.folder)] ?? entry.label;
  }
}
