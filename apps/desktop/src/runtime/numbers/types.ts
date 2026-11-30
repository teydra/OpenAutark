// identity-sync §3.1 (owner 29.11.2026): two plain number lists – users (CEO = 1; employees and AI agents are users too)
// and devices – each entry takes the next free number at its creation or pairing, forever. This file is the contract
// between the numbers island (P4: runtime/numbers – the lists, the counter per user and device, the one-time converter)
// and its users (P6 sync, the prompt legend, tools): what the door offers, nothing about how it is kept.
// Owns: the types of the door. Never: storage or behaviour.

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
  /** Communication only: no tools, no computer use, no agent runs there (§3.2). */
  commOnly: boolean;
  /** The device that accepted it (its number), none for the first device of a company. */
  addedBy?: number;
  addedAt: number;
  removedAt?: number;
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
  devices(options?: { withRemoved?: boolean }): DeviceEntry[];
  device(n: number): DeviceEntry | undefined;
  /** The device with this public key (removed ones too – the caller decides). */
  deviceByKey(key: string): DeviceEntry | undefined;
  /**
   * P6 (the sync's side): stores a user or device entry that arrived from another device and won there by the version order
   * (the sync keeps its version in its own unit index) – the island keeps its next free number above it and announces it
   * like its own change. A local change of either list is announced on the bus as 'numbers.changed' (the sync stamps it).
   */
  put(entry: { list: 'users'; entry: UserEntry } | { list: 'devices'; entry: DeviceEntry }): void;
}

declare module '../../shared/api/events.ts' {
  interface EventMap {
    /** identity-sync P4/P6: a user or device entry changed on this device (made, renamed, removed …) or arrived by sync. Topic: system. */
    'numbers.changed': { list: 'users' | 'devices'; n: number };
  }
}
