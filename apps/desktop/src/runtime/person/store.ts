// This device in its person's My ID (23.12.2026): one key and one list per local profile and PC, beside `.profiles/<id>.json`
// at the root, for all companies of that person here (record.ts). Any company's process may look; only the one that holds the
// lock (lock.ts) speaks for the key and changes the list, and it does both through the Speaker (speaker.ts).
// Owns: where the record lies, and who may speak. Never: the rule itself (shared/person), any connection.

import path from 'node:path';
import type { AppInfo } from '../../shared/api/host-bridge.ts';
import { WorkforceError } from '../../shared/errors.ts';
import type { Clock } from '../contracts.ts';
import { ownMark } from '../devices/own-mark.ts';
import type { Host } from '../host.ts';
import { holdLock, type Lock } from './lock.ts';
import { lookOf, type Look } from './look.ts';
import { openedKey, verify } from './own.ts';
import { PersonRecord } from './record.ts';
import { sealOf, type Seal } from './seal.ts';
import { Speaker } from './speaker.ts';

export interface PersonDeps {
  /** The folder with all companies of this PC. */
  dir: string;
  /** The local profile. */
  person: string;
  seal: Seal;
  clock: Clock;
  /** What tells this machine from another one; undefined: it gives nothing. */
  mark?: () => Promise<string | undefined>;
}

/** A local profile's id, as root/person.ts writes it; it becomes part of a file name here. */
const PERSON = /^(legacy|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})$/;

const recordBase = (dir: string, person: string) => path.join(dir, '.profiles', `${person}.my-id`);

/** Read only: a device that has received its list has a current key, not just a pending join. */
export function hasLinkedId(dir: string, person: string): boolean {
  if (!PERSON.test(person)) return false;
  const looked = new PersonRecord(recordBase(dir, person), verify).look();
  return looked.is === 'here' && !!looked.snapshot.now;
}

export class PersonStore {
  readonly #deps: PersonDeps;
  readonly #base: string;
  readonly #record: PersonRecord;

  constructor(deps: PersonDeps) {
    if (!PERSON.test(deps.person)) throw new WorkforceError('conflict', 'Unreadable local profile.');
    this.#deps = deps;
    this.#base = recordBase(deps.dir, deps.person);
    this.#record = new PersonRecord(this.#base, verify);
  }

  /** Rows and ties live beside the profile, never inside a company. */
  get companies(): string { return path.join(this.#deps.dir, '.profiles', this.#deps.person + '.companies'); }

  /** What the devices tell each other beside the signed list, and who holds the lock (notes.ts). */
  get notes(): string { return this.#base + '.notes'; }
  /** The folder of the person's friends and what they wrote (friends/store.ts). */
  get friends(): string { return this.#base + '.friends'; }

  /** Taken only after this profile's lock, never waited for. Two older profiles on this PC can be one person's. */
  beginning(): Lock {
    const lock = holdLock(path.join(path.dirname(this.#base), 'begin-my-id.lock'));
    if (!lock) throw new WorkforceError('conflict', 'Another window is setting up My ID on this PC. Try again in a moment.');
    return lock;
  }

  /** What this device is now. Needs neither the lock nor the key. Throws when the record cannot be read at the moment. */
  look(): Look { return lookOf(this.#record.look()); }

  /**
   * Speaks for this device until `release`, or until the process ends. 'busy': another process does; ask again later. 'sealed':
   * the key cannot be opened, now or ever, for example after somebody else reset the Windows password. 'copied': it was made
   * on another machine. With `anew` a key that is sealed or copied does not stand in the way: it stays silent, and this
   * device can begin anew or join with a new key. That is the person's decision, so it is never the default. With `waits` a
   * sealed key for a join under way counts as sealed too: a device may have let it in already, and a new one would leave it in
   * the list for good.
   */
  async speak({ anew = false, waits = false } = {}): Promise<Speaker | 'busy' | 'sealed' | 'copied'> {
    const lock = holdLock(this.#base + '.lock');
    if (!lock) return 'busy';
    try {
      const { seal, clock } = this.#deps;
      const looked = this.#record.look();
      const { now, next } = looked.is === 'here' ? looked.snapshot : {};
      const mark = await this.#deps.mark?.();
      const own = now && await openedKey(now, seal, mark);
      const silent = typeof own === 'string' ? own : undefined;
      if (silent && !anew) { lock.release(); return silent; }
      const other = next && await openedKey(next, seal, mark);
      if (other === 'sealed' && waits) { lock.release(); return other; }
      return new Speaker({ record: this.#record, lock, seal, clock, mark }, {
        now: typeof own === 'string' ? undefined : own,
        next: typeof other === 'string' ? undefined : other, // one that does not open here is as good as none: the next join makes a new one
        silent,
      });
    } catch (error) { lock.release(); throw error; }
  }
}

/**
 * The store for the local profile `person`; undefined without a folder for all companies (a test profile, one company alone).
 * The name of the PC is no part of its mark: people rename their PC, and that makes no copy of it.
 */
export function personStore(app: Pick<AppInfo, 'dataDir' | 'companies'>, host: Pick<Host, 'kind' | 'encrypt' | 'decrypt'>, clock: Clock, person: string): PersonStore | undefined {
  if (!app.companies) return undefined;
  return new PersonStore({ dir: app.companies.dir, person, seal: sealOf(host), clock, mark: () => ownMark(app, { hostname: () => '' }) });
}
