// The devices of this PC in a call (call-log.ts keeps the open calls): one leg per device, and what that device shows
// there – its screen or camera (calls.share). That lives only here, in memory, on the leg: it goes when the leg goes
// (calls.end, its connection closing, a take, the call's end) and is in no row, roster or calls.live.
// Owns: the shapes of a call's legs, releasing them and reading or setting what each shows. Never: decides who is in a
// call, or sees a picture.

import { WorkforceError } from '../../shared/errors.ts';
import type { CallShare, CallShareKind } from '../../shared/model/call-share.ts';
import type { CallDevice } from '../../shared/model/call.ts';

/** A device of this PC in a call; its connection closing makes it leave (`off` stops that). */
export interface Member { device: CallDevice; off: () => void; shows?: CallShareKind }
/** A call this PC writes: its holder (a device of this PC) and the devices of this PC joined beside it. */
export interface OpenCall { id: string; rowId: string; conversationId: string; seq: number; holder: Member; joined: Member[] }
/** Owner 19.11.2026: a call another PC holds that devices of this PC joined. */
export interface Guest { id: string; rowId: string; conversationId: string; seq: number; members: Member[] }

/** S1 (Vera 10.12.2026): the device `key` of this PC is in the call by its own connection now – a joined leg, the holder unless it left (holderOut), or a member of a call another PC holds. Each PC is the authority for its own legs; the row copy can lag. */
export const liveLeg = (call: OpenCall | undefined, guest: Guest | undefined, holderOut: boolean, key: string): boolean =>
  call ? call.joined.some((m) => m.device.key === key) || (call.holder.device.key === key && !holderOut) : guest?.members.some((m) => m.device.key === key) === true;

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
