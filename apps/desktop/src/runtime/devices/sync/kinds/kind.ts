// What a kind of unit tells the version-vector sync (identity-sync §3.5, P6): how its state is read as it leaves this
// device, written when an arriving change wins, removed, announced, and which local events name a changed unit. Every
// synced thing is a kind – users and devices (numbers.ts), the rows of the shared tables (rows.ts), the owner's read marks
// (rows.ts 'reads'), the secrets (secrets.ts, read and written through the keychain), the settings sections
// (settings.ts), the side pane's spaces (tabs.ts), plan readings and logins (plans.ts, logins.ts), the data files' manifest
// (files.ts), an agent's home projects and browser sign-ins (home.ts, browser.ts), push subscriptions and their keys
// (push.ts) – so the engine has one way to stamp, select, send and apply them all. A kind's merge rule lives in its write
// (Written 'kept').
// Owns: the kind contract, the wire form of a unit and how units are cut into calls. Never: versions, vectors or access
// (units.ts, vector.ts, access.ts).

import type { RuntimeServices } from '../../../contracts.ts';
import type { EventName } from '../../../../shared/api/events.ts';
import type { Stamp } from '../../../../shared/stamp.ts';
import type { DeviceEntry, UserEntry } from '../../../numbers/types.ts';

/** A unit's state: a JSON object (a row as it travels, a user entry …). */
export type State = Record<string, unknown>;

/** A unit as it travels: kind, key, the stamp and time of its newest change, its state (null: removed). */
export interface Wire {
  k: string;
  id: string;
  v: Stamp;
  at: number;
  s: State | null;
  /** Part of a device's first link-up history (it counts as read there, wakes nobody). */
  f?: 1;
  /** The company a unit came from, passed between a person's own devices (access.ts, until one company per device). */
  o?: string;
}

/**
 * A linked device as the sync sees it: its mesh id, its number and its user. `foreign`: a device of another company (an
 * employee's link, P5 left it one – its numbers and stamps are of its own company's lists: no lists exchanged, its stamps never
 * mixed with ours, engine.ts); `asMember`: this device is the member's side of that link (the other side is the company).
 */
export interface Peer { id: string; device: DeviceEntry; user: UserEntry; foreign?: true; asMember?: true }

/**
 * How a winning change is written: `first` – part of a first link-up's history; `from` – the device it came from; `at`
 * – the arriving change's time; `local` – the version here it replaces (none: the unit is new here).
 */
export interface Ctx { s: RuntimeServices; first: boolean; from: Peer; at: number; local?: { v: Stamp; at: number } }

export interface Kind {
  name: string;
  /**
   * The kind reads and writes asynchronously (a secret's value through the keychain): `read` and `write` return promises,
   * its writes run outside a transaction and one change of a unit is looked at a time.
   */
  async?: true;
  /** The unit's state as it leaves this device; undefined: not here, or it stays here. */
  read(key: string): State | undefined | Promise<State | undefined>;
  /** What of a state counts as a change (default: all of it). */
  compared?(state: State): unknown;
  /** Whether the unit is here at all (a row that stays here still is). */
  has(key: string): boolean;
  /** Every key here not stamped yet (at least those; local.ts checks) – the first stamping of what was here before the sync. */
  keys(): string[];
  /**
   * A kind with many units (the agents' records): its units never stamped, as slices of their states read in bulk – set up
   * when called (before the kind listens), read as iterated, stamped in the background (local.ts); the kind itself must
   * tell a change made meanwhile from what was there (the record: its look starts where this ends). Default: `keys` and
   * `read` per key, stamped before the kind listens.
   */
  existing?(): Iterable<Existing[]>;
  /**
   * Writes a change that won here; true when a reference it names is not here yet (it was left out); 'kept' when the
   * kind's merge rule kept (part of) what was here – what is here now then travels back as this device's own change, to
   * the sender too (a joiner's own websites, a login newer here, a file saved here while its pull ran). Throws: not applied.
   */
  write(key: string, state: State, ctx: Ctx, existed: boolean): Written | Promise<Written>;
  /** A kind read through files: looks at them again before a link-up selects (a scan); what changed is a local change. */
  refresh?(changed: Changed): Promise<void>;
  /** Removes the unit (a removal that won here); a kind that is `async` may return a promise. */
  drop(key: string, ctx: Ctx): void | Promise<void>;
  /**
   * A state that stands for a removal and still says what it removed (a home file's vector: the 'keep both' rule needs it
   * to tell a removal that saw a change from one that did not). It is indexed as a tombstone but travels with its state,
   * and arrives through `write`, never `drop`; one whose state is gone here travels as a plain removal (null).
   */
  removal?(state: State): boolean;
  /** The tombstone of `key` went (every device passed it, tombstones.ts): what the kind kept of that removal may go. */
  forget?(key: string): void;
  /** The service event after a write. */
  emit(key: string, ctx: Ctx, existed: boolean): void;
  /** A unit that became one that stays here (read says undefined while it is here) is a removal for the other devices. */
  retract?: true;
  /** This device's own fix-up before a local change leaves (a schedule that fires elsewhere). */
  settle?(key: string): void;
  /** Local events that name changed units: [event, whether they say "removed", the field with the key or keys (default id)]. */
  events?: ReadonlyArray<readonly [EventName, boolean, string?]>;
  /** Other local signals that name changed units of this kind (settings naming stored files …); returns the off switch. */
  listen?(changed: Changed): () => void;
  /** Units this state names that go first (a stored file's row before the row that names it). */
  along?(state: State): Array<{ kind: string; key: string }>;
}

/** Characters of one call (the channel takes frames up to 8 MiB). */
const MAX_CALL = 1_000_000;

/** Units split into calls of at most MAX_CALL characters, in their order. */
export function chunks(wires: Wire[]): Wire[][] {
  const out: Wire[][] = [];
  let current: Wire[] = [];
  let size = 0;
  for (const wire of wires) {
    const length = JSON.stringify(wire).length;
    if (current.length && size + length > MAX_CALL) { out.push(current); current = []; size = 0; }
    current.push(wire);
    size += length;
  }
  if (current.length) out.push(current);
  return out;
}

/** A unit from before the sync, for its first stamping. */
export interface Existing { key: string; state: State }

/** A local change of a unit, as the engine hears it. */
export type Changed = (kind: string, key: string, gone?: boolean) => void;

/** What a write says (Kind.write). */
export type Written = boolean | void | 'kept';
