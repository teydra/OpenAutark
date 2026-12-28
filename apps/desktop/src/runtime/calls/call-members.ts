// The devices of this PC in a call (call-log.ts keeps the open calls): one leg per device, and what that device shows
// there – its screen, camera or both (calls.share). That lives only here, in memory, on the leg: it goes when the leg goes
// (calls.end, its connection closing, a take, the call's end) and is in no row, roster or calls.live.
// Owns: the shapes of a call's legs, releasing them, reading or setting what each shows, and the small lists CallLog keeps (who went out, who listens). Never: decides who is in a
// call, or sees a picture.

import { WorkforceError } from '../../shared/errors.ts';
import { DROP_GRACE_MS, type CallShare, type CallShareKind } from '../../shared/model/call-share.ts';
import type { CallDevice, CallJoin } from '../../shared/model/call.ts';
import type { Timers } from '../../shared/flow/timers.ts';
import type { HeardNotes } from './heard-notes.ts';
import { sameStay } from './stay.ts';

/** A device of this PC in a call; its connection closing makes it leave (`off` stops that; `back` is its new connection). `asks`: the audio epoch in which it asked for its person's sound (call-attach.ts soundOnOther). */
export interface Member { device: CallDevice; off: () => void; shows?: CallShareKind | 'both'; asks?: number; back?: (signal?: AbortSignal) => void; relink?: (signal: AbortSignal) => void }

// A phone changes channels without changing its RPC connection. Keep its process marker in memory only, even when
// the call has not started yet. An older app and other callers have none: their redial works as before (3.1.237).
const phoneRuns = new WeakMap<AbortSignal, string>();
export function relinkLegs(legs: Member[], signal: AbortSignal, run?: string): void {
  if (run) phoneRuns.set(signal, run);
  for (const leg of legs) leg.relink?.(signal);
}

/** A leg of `device` whose connection (`signal`) closing makes it `leave` – a person's device after DROP_GRACE_MS, unless `back` comes with its new connection first; a leg that is no person (the Audio Port: its socket is the leg) at once. A phone's link is redialed whenever its app probes it: the new connection (CallLog.relinked) or the next request into the call takes the leg up again, so a silent call holds too. */
export function legOf(device: CallDevice, signal: AbortSignal | undefined, leave: () => void, timers: Timers): Member {
  let released = false; // holderOut keeps the place, not its connection. Join creates a new leg.
  let bound = signal;
  let run = signal && phoneRuns.get(signal);
  let timer: unknown;
  let spare: AbortSignal | undefined; // the device's newest other connection: on a network change it comes up before the old one is found dead
  const stop = () => { if (timer !== undefined) { timers.clear(timer); timer = undefined; } };
  const drop = () => {
    stop();
    if (device.personId === undefined) return leave();
    const next = spare; spare = undefined;
    if (next && !next.aborted && (!run || phoneRuns.get(next) === run)) return back(next);
    timer = timers.set(() => { timer = undefined; leave(); }, DROP_GRACE_MS);
  };
  bound?.addEventListener('abort', drop, { once: true });
  const back = (next?: AbortSignal) => {
    if (released) return;
    stop();
    run = next && phoneRuns.get(next);
    if (next === spare || (spare && run && phoneRuns.get(spare) !== run)) spare = undefined;
    if (next === bound) return;
    bound?.removeEventListener('abort', drop);
    bound = next;
    bound?.addEventListener('abort', drop, { once: true });
    if (bound?.aborted) drop();
  };
  return {
    device,
    off: () => { released = true; bound?.removeEventListener('abort', drop); stop(); spare = undefined; },
    back,
    /** A new connection of the device comes up: a leg that waits out its grace goes on with it; a leg whose connection is alive keeps it as its spare. */
    relink: (next) => {
      if (released || next.aborted) return;
      const incoming = phoneRuns.get(next);
      if (next === bound) {
        if (!run) run = incoming;
        if (incoming && incoming !== run) {
          // A fresh Android process on an overlapping channel. Its service alone cannot speak for the old page.
          bound.removeEventListener('abort', drop);
          bound = spare = undefined;
          drop();
        }
        return;
      }
      // An attachment precedes its marker: neither that bare attachment nor a different process rescues a
      // tagged leg. A real Join goes through back(), cancels the grace and binds the new stay instead.
      if (run && incoming !== run) {
        if (next === spare) spare = undefined;
        return;
      }
      if (timer !== undefined) back(next);
      else spare = next;
    },
  };
}
/** A call this PC writes: its holder (a device of this PC) and the devices of this PC joined beside it; `notes`: which notes of it counted. */
export interface OpenCall { id: string; rowId: string; conversationId: string; seq: number; holder: Member; joined: Member[]; notes?: HeardNotes; reserved?: true }
/** A call another PC holds that devices of this PC joined. */
export interface Guest { id: string; rowId: string; conversationId: string; seq: number; members: Member[] }
/** A call running on this PC right now – its chat, so the fold and the voice can read the live state. */
export interface RunningCall { callId: string; conversationId: string }

/** The device `key` of this PC is in the call by its own connection now – a joined leg, the holder unless it left (holderOut), or a member of a call another PC holds. Each PC is the authority for its own legs; the row copy can lag. */
export const liveLeg = (call: OpenCall | undefined, guest: Guest | undefined, holderOut: boolean, key: string): boolean =>
  call ? call.joined.some((m) => m.device.key === key) || (call.holder.device.key === key && !holderOut) : guest?.members.some((m) => m.device.key === key) === true;

/** The legs of device `key` in these calls (the ones this PC writes and the ones it joined). */
export const legsOfKey = (key: string, calls: Iterable<OpenCall | Guest | undefined>): Member[] =>
  [...calls].flatMap((call) => !call ? [] : 'members' in call ? call.members : [call.holder, ...call.joined]).filter((member) => member.device.key === key);

/** A device already in this chat is reattached rather than joining again. Prefer a named call. */
export function openFor(calls: Map<string, OpenCall>, guests: Map<string, Guest>, conversationId: string, key: string, callId?: string): OpenCall | Guest | undefined {
  const has = (members: readonly Member[]) => members.some((member) => member.device.key === key);
  const named = <T>(map: Map<string, T>) => [...(callId && map.has(callId) ? [map.get(callId)!] : []), ...map.values()];
  return named(calls).find((call) => call.conversationId === conversationId && has([call.holder, ...call.joined]))
    ?? named(guests).find((guest) => guest.conversationId === conversationId && has(guest.members));
}

export const release = (members: readonly Member[]) => { for (const member of members) member.off(); };
/** These legs without the one of device `key`, which is released; one of another stay than `stay` is not meant (stay.ts). */
export const without = (members: readonly Member[], key: string, stay?: string): Member[] => members.filter((member) => { if (member.device.key !== key || !sameStay(stay, member.device.stay)) return true; member.off(); return false; });
/** These legs without the earlier one of `mine`'s device, which is released: what it shows and when it asked for the sound go on in `mine`. */
export const replaced = (members: readonly Member[], mine: Member): Member[] => members.filter((other) => {
  if (other.device.key !== mine.device.key) return true;
  other.off();
  mine.shows = other.shows;
  mine.asks ??= other.asks;
  return false;
});

/** Devices that went out of a call – taken over, or left with calls.end ('<callId> <key>', newest last, bounded): a late line of theirs is a line of it, never the device again. */
export class Gone {
  protected entries: string[] = [];
  has(callId: string, key: string): boolean { return this.entries.includes(`${callId} ${key}`); }
  add(callId: string, key: string): void { this.drop(callId, key); this.entries = [...this.entries, `${callId} ${key}`].slice(-50); }
  drop(callId: string, key: string): void { this.entries = this.entries.filter((entry) => entry !== `${callId} ${key}`); }
}

/** The devices of this PC whose connection closed for good in a call, and which holders of the call were told so: each of them once (call-leave.ts strays). */
export class Lost extends Gone {
  private readonly others = new Map<string, readonly string[]>();
  /** `others`: the stays a hang-up on it would have ended with its own (quiet-out.ts quietStays). `pc`: the one that holds the call now; the leave note is on its way there. */
  override add(callId: string, key: string, others: readonly string[] = [], pc?: string): void {
    this.others.delete(`${callId} ${key}`);
    this.others.set(`${callId} ${key}`, others);
    if (this.others.size > 50) this.others.delete(this.others.keys().next().value!);
    this.entries = this.entries.filter((entry) => !entry.startsWith(`${callId} ${key} told `));
    super.add(callId, key);
    if (pc) this.tell(callId, key, pc);
  }
  /** What its hang-up says of its person's other devices. */
  along(callId: string, key: string): Pick<CallJoin, 'along'> {
    const others = this.others.get(`${callId} ${key}`) ?? [];
    return others.length ? { along: [...others] } : {};
  }
  /** True once for each holder `pc`. */
  tell(callId: string, key: string, pc: string): boolean {
    if (this.has(callId, `${key} told ${pc}`)) return false;
    super.add(callId, `${key} told ${pc}`);
    return true;
  }
}

/** The stays that are over, as this PC heard it, and by which stay the device of one went on, when its end said so: that device only moved. */
export class OverStays extends Gone {
  private readonly nexts = new Map<string, string>();
  override add(callId: string, stay: string, next?: string): void {
    super.add(callId, stay);
    if (!next) return; // told once more without it: what is known stays
    this.nexts.delete(`${callId} ${stay}`);
    this.nexts.set(`${callId} ${stay}`, next);
    if (this.nexts.size > 50) this.nexts.delete(this.nexts.keys().next().value!);
  }
  /** The stay by which the device of `stay`, which is over, is in the call now, as far as this PC knows; undefined: it hung up. */
  goesOn(callId: string, stay: string): string | undefined {
    const seen = new Set([stay]);
    let next = this.nexts.get(`${callId} ${stay}`);
    while (next !== undefined && this.has(callId, next)) {
      if (seen.has(next)) return undefined; // notes that name each other
      seen.add(next);
      next = this.nexts.get(`${callId} ${next}`);
    }
    return next;
  }
}

/** Who is told of one kind of event; a listener that throws (`failed`) keeps nobody else from hearing it. */
export class Listeners<Told extends unknown[]> {
  private all: Array<(...told: Told) => void> = [];
  add(listener: (...told: Told) => void): () => void { this.all.push(listener); return () => { this.all = this.all.filter((other) => other !== listener); }; }
  tell(failed: (error: unknown) => void, ...told: Told): void { for (const listener of this.all) { try { listener(...told); } catch (error) { failed(error); } } }
  clear(): void { this.all = []; }
}

/** Sets what the device shows among `legs`; showing something without a leg there is refused, stopping never is. */
export function setShare(legs: readonly Member[], deviceKey: string, kind: CallShareKind | 'both' | null): void {
  const mine = legs.find((member) => member.device.key === deviceKey);
  if (!kind) { delete mine?.shows; return; }
  if (!mine) throw new WorkforceError('forbidden', 'Sharing works on a device that is in a call this PC holds.');
  mine.shows = kind;
}

/** Who shows what; two devices of one label are told apart by a number, so each label names one of them. */
export function sharesOf(legs: readonly Member[]): CallShare[] {
  const seen = new Set<string>();
  return legs.flatMap(({ device, shows }) => {
    if (!shows) return [];
    const kinds: CallShareKind[] = shows === 'both' ? ['screen', 'camera'] : [shows];
    const label = (name: string, kind: CallShareKind) => shows === 'both' ? `${name} · ${kind}` : name;
    let name = device.name;
    for (let nth = 2; seen.has(name.toLowerCase()) || kinds.some((kind) => seen.has(label(name, kind).toLowerCase())); nth++) {
      name = `${device.name} (${nth})`;
    }
    seen.add(name.toLowerCase());
    return kinds.map((kind) => {
      const title = label(name, kind);
      seen.add(title.toLowerCase());
      return { device: device.key, name: title, kind };
    });
  });
}
