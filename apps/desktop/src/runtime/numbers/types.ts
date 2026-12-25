// identity-sync §3.1 (owner 29.11.2026): two plain number lists – users (CEO = 1; employees and AI agents are users too)
// and devices – each entry takes the next free number at its creation or pairing, forever. This file is the contract
// between the numbers island (P4: runtime/numbers – the lists, the counter per user and device, the one-time converter)
// and its users (P6 sync, the prompt legend, tools): what the door offers, nothing about how it is kept.
// Owns: the types of the door. Never: storage or behaviour.

import type { PcSecurity } from '../../shared/model/security-settings.ts';
import type { Stamp } from '../../shared/stamp.ts';

/** A user: a human (the CEO, an employee) or an AI agent – one list, one org tree. */
export interface UserEntry {
  n: number;
  kind: 'human' | 'ai';
  name: string;
  /** 'ceo': may change roles and managers of existing users and remove devices (§3.2 Authority). */
  role: 'ceo' | 'member';
  /** The user this one reports to (a human or an AI), none at the top. */
  manager?: number;
  /** The record this user is in the person/agent tables (their id there, an old id or a stamp). */
  ref: string;
  status: 'active' | 'archived' | 'removed';
  /** P4: the person's title or the agent's role as their record says it ("CEO", "DevOps") – for the legend. */
  title?: string;
  /** P4: when this user got its number (merge.ts: of two users with one number the earlier keeps it). Absent: 0. */
  addedAt?: number;
}

/** A device: every device of a person is technically the same – a PC, a phone or a browser (web). */
export interface DeviceEntry {
  n: number;
  /** The user this device belongs to. */
  user: number;
  kind: 'pc' | 'phone' | 'web';
  name: string;
  /** The device's Ed25519 public key (base64url) – link trust is "this key is in my list and not removed" (§3.2). */
  key: string;
  /** Agents off: its switch "Agents may work on this device" is off – nothing runs there for an agent (devices/comm-only.ts). */
  commOnly: boolean;
  /** The device that accepted it (its number), none for the first device of a company. */
  addedBy?: number;
  addedAt: number;
  removedAt?: number;
  /**
   * P4: the device's row id on the link today (`dev_…`) – the mesh, homes and runs still name a device by it. Never shown
   * to the AI. Absent in an entry from elsewhere: matched by key.
   */
  ref?: string;
  /**
   * 2.1.83: a PC's security as the list carries it – a member's PC its whole section (a CEO's word, applied there), a CEO's
   * PC its mode (runtime/security/pc-security.ts). Absent: not said yet; an entry without it never clears it.
   */
  security?: PcSecurity;
  /** When a CEO set it on a member's PC (ms, 3.1.25 follow-up) – only a CEO's PC knows it. Absent: that PC's own first word, or set before migration 152. */
  securityAt?: number;
}

/** P4: what `take` / `join` changed here – numbers of users and devices that moved (from → to) and the values re-stamped. */
export interface Renumbered {
  users: Array<[from: number, to: number]>;
  devices: Array<[from: number, to: number]>;
  /** Users and devices of the other side this device did not know (now in its lists). */
  added: { users: number; devices: number };
  /** Values rewritten by the re-stamp (stamps whose user or device number moved). */
  restamped: number;
  /** The row ids that moved with it (old stamp → new stamp); an agent's folders moved with its id. */
  ids: Array<[from: string, to: string]>;
}

/** The numbers island's door (RuntimeServices.numbers). */
export interface Numbers {
  /** This device's user and device number; undefined only before the first start or pairing gave them. */
  self(): { user: number; device: number } | undefined;
  /**
   * The next stamp of `user` (default: this device's user) on this device: its counter goes up by one, durably, before the
   * stamp is handed out – a crash never hands the same stamp out twice. Throws while `self()` is undefined.
   */
  next(user?: number): Stamp;
  /** The highest counter this device has handed out for `user` on itself (0: none yet). */
  counter(user?: number): number;
  users(): UserEntry[];
  user(n: number): UserEntry | undefined;
  /** The user whose record id is `ref` (a person's or an agent's id). */
  userOf(ref: string): UserEntry | undefined;
  /** Without `withRemoved` neither the removed ones nor those held here (hold). */
  devices(options?: { withRemoved?: boolean }): DeviceEntry[];
  device(n: number): DeviceEntry | undefined;
  /** The device with this public key (removed ones too – the caller decides). */
  deviceByKey(key: string): DeviceEntry | undefined;

  // ---- P4 extensions (30.11.2026); the members above keep their meaning.
  /** The device whose row id on the link is `ref` (`dev_…`, DeviceEntry.ref), removed ones too. */
  deviceByRef(ref: string): DeviceEntry | undefined;
  /**
   * 2.1.163: the entry that stands now for the device with this key or row id – its own, or the one it was merged into
   * (merged.ts). For what is shown of something older, a message's device; never for whether a key may come in (deviceByKey).
   */
  deviceNow(id: string): DeviceEntry | undefined;
  /**
   * A stamp of mine seen elsewhere (another device's vector or a unit): when its source is this device, its user's counter
   * here rises to at least its counter – a counter never goes back below what any device holds (a power cut that lost the
   * last write, a restored copy).
   */
  atLeast(stamp: Stamp): void;
  /**
   * Another device's lists, taken at link-up before any other unit (P6 calls it first in its kind order): one merge rule on
   * both sides (merge.ts – the same entry keeps one number; two entries with one number: the earlier `addedAt` keeps it, the
   * other takes the next free number above both lists), then every local stamp whose user or device number moved is
   * rewritten (restamp.ts), all in one transaction. Both sides reach the same lists without a second round. Only between
   * devices of one company. `kept`: what is stored of a device that is new here; the numbers go by what the list says, or the
   * two sides would not reach the same ones.
   */
  take(theirs: { users: UserEntry[]; devices: DeviceEntry[] }, kept?: (entry: DeviceEntry) => DeviceEntry): Renumbered;
  /**
   * P5: this device joined a company through the pairing flow (runtime/remote) – the accepting device's lists come in and
   * this device is device `me.device` of user `me.user` there: its own person record (the profile) names that user from now
   * on (entries.ts), and every stamp it made before is re-stamped onto it. Then as `take`, in the same transaction.
   */
  join(theirs: { users: UserEntry[]; devices: DeviceEntry[] }, me: { user: number; device: number }): Renumbered;
  /** Agents off (true) or on for device `n` – its switch "Agents may work on this device" (runtime/company setCommOnly). */
  setCommOnly(n: number, on: boolean): void;
  /** 2.1.83: device `n`'s security as the list carries it (runtime/security/pc-security.ts); `at`: when a CEO set it (devices.setSecurity). */
  setSecurity(n: number, security: PcSecurity, at?: number): void;
  /**
   * P6 (the sync's side): stores a user or device entry that arrived from another device and won there by the version order
   * (the sync keeps its version in its own unit index) – the island keeps its next free number above it and announces it
   * like its own change. A local change of either list is announced on the bus as 'numbers.changed' (the sync stamps it).
   * P4 (lists.ts): a local entry that held the number moves to the next free one, an entry known here under another number
   * takes the arriving one, and the stamps of a moved user or PC are rewritten – one transaction.
   */
  put(entry: { list: 'users'; entry: UserEntry } | { list: 'devices'; entry: DeviceEntry }): void;
  /**
   * The devices this PC holds for now, by key (company/heard.ts restoreHolds), all of them each time: they keep their row and
   * number and are not removed, but have no say, no link and no place in `devices()` until they are let go. Each one whose
   * hold changed, or anything said of it, is announced. `ref`: the pairing of a phone that is held; a later one is not. A fake may have neither.
   */
  hold?(devices: ReadonlyMap<string, { ref?: string }>): void;
  held?(device: Pick<DeviceEntry, 'key' | 'kind' | 'ref'>): boolean;
}

declare module '../../shared/api/events.ts' {
  interface EventMap {
    /** identity-sync P4/P6: a user or device entry changed on this device (made, renamed, removed …) or arrived by sync. Topic: system. */
    'numbers.changed': { list: 'users' | 'devices'; n: number };
  }
}
