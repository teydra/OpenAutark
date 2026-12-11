// The devices of this PC in a call (call-log.ts keeps the open calls): one leg per device, and what that device shows
// there – its screen or camera (calls.share). That lives only here, in memory, on the leg: it goes when the leg goes
// (calls.end, its connection closing, a take, the call's end) and is in no row, roster or calls.live.
// Owns: the shapes of a call's legs, releasing them and reading or setting what each shows. Never: decides who is in a
// call, or sees a picture.

import { WorkforceError } from '../../shared/errors.ts';
import type { CallShare, CallShareKind } from '../../shared/model/call-share.ts';
import type { CallDevice } from '../../shared/model/call.ts';
import type { Timers } from '../../shared/flow/timers.ts';

/**
 * 3.1.237: how long a device's closed connection may stay closed before the device leaves its call. A phone's direct link
 * is closed and dialed again within a second whenever its app probes it (a PC busy for two seconds, a network change);
 * the call waits for that, and the device's new connection (CallLog.relinked) or its next request into the call (calls.start,
 * a spoken line) takes it up again – so a call in which nobody speaks holds too.
 */
export const DROP_GRACE_MS = 30_000;

/** A device of this PC in a call; its connection closing makes it leave (`off` stops that; `back` is its new connection). */
export interface Member { device: CallDevice; off: () => void; shows?: CallShareKind; back?: (signal?: AbortSignal) => void; relink?: (signal: AbortSignal) => void }

/** A leg of `device` whose connection (`signal`) closing makes it `leave` – a person's device after DROP_GRACE_MS, unless `back` comes with its new connection first; a leg that is no person (the Audio Port: its socket is the leg) at once. */
export function legOf(device: CallDevice, signal: AbortSignal | undefined, leave: () => void, timers: Timers): Member {
  let bound = signal;
  let timer: unknown;
  let spare: AbortSignal | undefined; // the device's newest other connection: on a network change it comes up before the old one is found dead
  const stop = () => { if (timer !== undefined) { timers.clear(timer); timer = undefined; } };
  const drop = () => {
    stop();
    if (device.personId === undefined) return leave();
    const next = spare; spare = undefined;
    if (next !== undefined && !next.aborted) return back(next);
    timer = timers.set(() => { timer = undefined; leave(); }, DROP_GRACE_MS);
  };
  bound?.addEventListener('abort', drop, { once: true });
  const back = (next?: AbortSignal) => {
    stop();
    if (next === spare) spare = undefined;
    if (next === bound) return;
    bound?.removeEventListener('abort', drop);
    bound = next;
    bound?.addEventListener('abort', drop, { once: true });
    if (bound?.aborted) drop();
  };
  return {
    device,
    off: () => { bound?.removeEventListener('abort', drop); stop(); spare = undefined; },
    back,
    /** A new connection of the device comes up: a leg that waits out its grace goes on with it; a leg whose connection is alive keeps it as its spare. */
    relink: (next) => { if (next.aborted || next === bound) return; if (timer !== undefined) back(next); else spare = next; },
  };
}
/** A call this PC writes: its holder (a device of this PC) and the devices of this PC joined beside it. */
export interface OpenCall { id: string; rowId: string; conversationId: string; seq: number; holder: Member; joined: Member[] }
/** Owner 19.11.2026: a call another PC holds that devices of this PC joined. */
export interface Guest { id: string; rowId: string; conversationId: string; seq: number; members: Member[] }

/** S1 (Vera 10.12.2026): the device `key` of this PC is in the call by its own connection now – a joined leg, the holder unless it left (holderOut), or a member of a call another PC holds. Each PC is the authority for its own legs; the row copy can lag. */
export const liveLeg = (call: OpenCall | undefined, guest: Guest | undefined, holderOut: boolean, key: string): boolean =>
  call ? call.joined.some((m) => m.device.key === key) || (call.holder.device.key === key && !holderOut) : guest?.members.some((m) => m.device.key === key) === true;

/** The legs of device `key` in these calls (the ones this PC writes and the ones it joined). */
export const legsOfKey = (key: string, calls: Iterable<OpenCall | Guest | undefined>): Member[] =>
  [...calls].flatMap((call) => !call ? [] : 'members' in call ? call.members : [call.holder, ...call.joined]).filter((member) => member.device.key === key);

export const release = (members: readonly Member[]) => { for (const member of members) member.off(); };

/** Sets what the device shows among `legs`; showing something without a leg there is refused, stopping never is. */
export function setShare(legs: readonly Member[], deviceKey: string, kind: CallShareKind | null): void {
  const mine = legs.find((member) => member.device.key === deviceKey);
  if (!kind) { delete mine?.shows; return; }
  if (!mine) throw new WorkforceError('forbidden', 'Sharing works on a device that is in a call this PC holds.');
  mine.shows = kind;
}

/** Who shows what; two devices of one label are told apart by a number, so each label names one of them. */
export function sharesOf(legs: readonly Member[]): CallShare[] {
  const seen = new Map<string, number>();
  return legs.flatMap(({ device, shows }) => {
    if (!shows) return [];
    const nth = (seen.get(device.name) ?? 0) + 1;
    seen.set(device.name, nth);
    return [{ device: device.key, name: nth > 1 ? `${device.name} (${nth})` : device.name, kind: shows }];
  });
}
