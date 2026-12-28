// What a kind of synced thing tells the sync: how its state is read as it leaves this device, written when a newer one
// arrives, removed and announced. Every synced thing is a kind – users and devices (numbers.ts), the rows of the shared
// tables and the read marks (rows.ts), secrets, settings, side pane, plan readings and logins, the data files' manifest,
// an agent's home projects and browser sign-ins, push subscriptions – so pull.ts has one way to select, send and apply
// them all. A kind's own merge rule lives in its write (Written 'kept').
// Owns: the kind contract and the wire form. Never: versions or access (feed.ts, access.ts).

import type { FirstLook } from '../first-look.ts';
import type { RuntimeServices } from '../../../contracts.ts';
import type { EventName } from '../../../../shared/api/events.ts';
import type { DeviceEntry, UserEntry } from '../../../numbers/types.ts';
import type { Past } from '../buried.ts';

/** A state: a JSON object (a row as it travels, a user entry …). */
export type State = Record<string, unknown>;

/** A thing as it travels: kind, key, the logical time, time and device of its newest change, its state (null: removed). */
export interface Wire {
  k: string;
  id: string;
  l: number;
  at: number;
  by: string;
  s: State | null;
  /** The company device it came from, passed between a member's own devices (access.ts: the origin marks of the member rules). */
  o?: string;
  /** A company PC relaying an agent tracks and withholds copies missing their setup. */
  agentSetup?: true;
  /** A read mark, note or removal can arrive separately from its chat. Not part of the stored row. */
  chatRef?: string;
  chatCreatedAt?: number;
  /** Between a person's PCs: the task behind a room, or the room behind a task. Null: none here. */
  roomTaskAt?: number | null;
  roomRef?: string | null;
  /** Between a person's PCs: the removals of other things that had this number, and the version of its own (buried.ts). */
  past?: Past;
  /** To someone else's PC: another thing that had this number was deleted, then (buried.ts). */
  over?: Pick<Wire, 'l' | 'at' | 'by'>;
  /** Between a member's own devices, about a company's first meeting: true – the person's own company's, false – the employer's (own-room.ts). */
  own?: boolean;
  /** Of a plan's removal: who made it, by their users ref (accounts/only-me.ts removalMark); a withdrawal names nobody. */
  who?: string;
}

/** A linked device as the sync sees it: its mesh id, its number and its user – one company's, whoever they are. */
export interface Peer { id: string; device: DeviceEntry; user: UserEntry }

/**
 * How a newer change is written: `first` – part of the first catch-up's history; `from` – the device it came from; `at` –
 * the arriving change's time; `by` – the device that made it; `local` – the version here it replaces (none: it is new here);
 * `marks` – it is a PC of the same person: their read marks come with that history, so their chats are not counted as read;
 * `older` – it is older than the one here and only joins it (Kind.joins);
 * `overtaken` – whether a newer one was noted here since this one was looked at (an async kind asks right before it writes).
 */
export interface Ctx { s: RuntimeServices; first: boolean; marks?: boolean; from: Peer; at: number; by?: string; local?: { at: number }; older?: boolean; overtaken?: () => boolean }

export interface Kind {
  name: string;
  /** The kind reads and writes asynchronously (keychain, files): its writes run outside a transaction, one look per key at a time. */
  async?: true;
  /** What could not be written or read of it is asked for ever more rarely, not at the link's pace (again-in.ts leftAgainIn). */
  backsOff?: true;
  /** Looked through by reading many files: that comes after the other kinds, and no other PC waits for it (looks.ts). */
  late?: true;
  /** The state as it leaves this device; undefined: not here, or it stays here. */
  read(key: string): State | undefined | Promise<State | undefined>;
  /** What of a state counts as a change (default: all of it). */
  compared?(state: State): unknown;
  /** Whether it is here at all (a row that stays here still is). */
  has(key: string): boolean;
  /** Every key here – the first noting of what is no table row (tables are noted by feed.ts). */
  keys(): string[];
  /** Those of `keys` without a line in the change list, where one query can say so: asked at every start (feed.ts unlisted). */
  unlisted?(): string[];
  /** A large synchronous index not needed by phones: page through it before the PC sync is ready. */
  missingPages?(): Iterable<string[]>;
  /**
   * A kind whose things are versioned by their own decisions only: a change here counts one more than that thing's own line,
   * not than the whole list, and at least 2: more than a decision from before the kind had lines, noted at 1. Says when
   * and where a thing without a line was decided (`heard`: it is new here just now); undefined: no decision is known, any
   * real one wins.
   */
  since?(key: string, heard: boolean): { at: number; by: string } | undefined;
  /**
   * Writes a change that won; true when a reference it names is not here yet (it was left out); 'kept' when the kind's
   * merge rule kept (part of) what was here – that then travels back as this device's own change. Throws: not applied.
   */
  write(key: string, state: State, ctx: Ctx, existed: boolean): Written | Promise<Written>;
  /** Whether a change from that device holds nothing for this one (another person's own settings, a deleted chat's message): the line here stays as it is. */
  skips?(key: string, ctx: Ctx, state: State | null): boolean;
  /**
   * What it says only ever goes on (how far a chat is read): a state that comes joins what is here also under an older version (Ctx.older). Where this device
   * is further `write` says 'kept', and its line stays as it is: the others have it or still get it, and join it the same way.
   */
  joins?: true;
  /**
   * What stands whatever the versions say (a deleted chat stays deleted, a plan removed here stays removed): 'here' – what this device has, and it goes out
   * again; 'came' – what arrives; undefined: the newer one. `gone`: it was removed here; `me`: this PC's person, by their users ref.
   */
  stands?(key: string, state: State | null, gone: boolean, me?: string): 'here' | 'came' | undefined;
  /** A kind read through files: looks at them again (a scan); what changed is a local change. */
  refresh?(changed: Changed): Promise<void>;
  /** Tracks the first scan independently of changes heard from watchers. */
  firstLook?: FirstLook;
  /** A file can be on disk without a manifest entry. Ask before accepting a removal. */
  dropUnseen?: true;
  /** Removes it; 'kept': what is here stays against the removal and goes back as this device's change. */
  drop(key: string, ctx: Ctx): void | 'kept' | 'overtaken' | Promise<void | 'kept' | 'overtaken'>;
  /** The sha256 of the bytes a thing noted here still waits for (sync/lane.ts), and what puts them in place now that they are here. */
  waits?(key: string): string | undefined;
  arrived?(key: string): Promise<void>;
  /** A state that stands for a removal and still says what it removed (a home file's vector): it travels and arrives through `write`. */
  removal?(state: State): boolean;
  /** The service event after a write. */
  emit(key: string, ctx: Ctx, existed: boolean): void;
  /** A line held here came again from the device `from`, with this state: nothing is written. For what counts only by the word of the device that says it. */
  again?(key: string, state: State, from: Peer): void;
  /** A thing that became one that stays here (read says undefined while it is here) is a removal for the other devices. */
  retract?: true;
  /** Local events that name changed keys: [event, whether they say "removed", the field with the key or keys (default id)]. */
  events?: ReadonlyArray<readonly [EventName, boolean, string?]>;
  /** When the local file changed; undefined for a removal nobody saw. Never part of the shared state. */
  savedAt?(key: string): number | undefined;
  /** Other local signals; returns the off switch. A watcher that queues a scan can take its clock at the event. */
  listen?(changed: Changed, atEvent?: () => Changed): () => void;
}

/** A change passed synchronously with a manifest entry. A pull can find an older copy before the scan does. */
export interface ScannedFile { edited: boolean; state?: State; baseline?: boolean; confirm?: true; next?: number }

/** A local change of a thing, as the sync hears it; `quiet`: something else already sends it, only the line here follows. */
export type Changed = (kind: string, key: string, gone?: boolean, quiet?: boolean, file?: ScannedFile) => void;

/**
 * What a write says (Kind.write). `left`: the state exactly as this write left it, for a thing something else writes too
 * (a CLI renews its login file): the line notes that state instead of a later look, so a change right after the write
 * still counts as one of this device. 'overtaken': nothing was written, the newer line here stands (Ctx.overtaken).
 */
export type Written = boolean | void | 'kept' | 'overtaken' | { left: State };

/** A kind's write throws this when the state as it is can never be applied here; the message names no value. */
export class Refused extends Error {}

/**
 * A kind's read throws this when what is stored here can never be read as it is (a secret this PC's keychain cannot decrypt):
 * asking again changes nothing, a new value or the keychain's return does (stuck.ts). The message names no value.
 */
export class Unreadable extends Error {}
