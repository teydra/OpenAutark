// Meetings 10.12.2026 (Konrad/Vera: one audio device PER PERSON, send and playback, moved only by an explicit handoff): who of a
// running call's legs has the sound, read from the call row alone – no second ownership state in a page or the Android app.
// A person's legs are the devices of one proven personId (never a display name, a device label or the join order); a leg
// with no personId is its own person. A leg has the sound when it carries the person's newest handoff stamp (CallJoin.audio,
// the holder's CallRecord.audio). The PC that holds the row is the one writer: it stamps the first leg of a person, a take and
// an explicit handoff (call-log.ts), and moves CallRecord.audioSeq – the audio epoch – whenever who has a sound changes.
// Fails closed: a person with several legs and no clear newest stamp (a tie, a stamp the epoch has not reached, none at all
// on a row with an epoch) has no sound until a handoff. One leg alone has it. A row from before the stamps (no epoch)
// reads as 3.1.182: the holder's person has it on the holder, a leg alone has it.
// What this cannot do: tell a device that left or lost its link that it lost the sound. It stops when it hears of the new row
// (the epoch fences stale views, calls.peers carries it); until then it can still send – see docs of the handoff in call-log.ts.
// Owns: the reading, the stamping and the fence, as pure functions of the row. Never: writes a row, sends or plays audio.

import { callHolder, type CallRecord } from './call.ts';

/** The row fields the sound is read from. */
export type AudioRow = Pick<CallRecord, 'participant' | 'joined' | 'holderOut' | 'personId' | 'audio' | 'audioSeq'> & Partial<Pick<CallRecord, 'pc'>>;

interface Leg { id: string; personId?: string; audio?: number; holder: boolean }

/** The legs in the call now, the holder first (not after it left: holderOut), with the stamps the row holds. */
function legs(row: AudioRow): Leg[] {
  const holder: Leg[] = row.holderOut ? [] : [{ id: callHolder(row), holder: true, ...(row.personId ? { personId: row.personId } : {}), ...(row.audio !== undefined ? { audio: row.audio } : {}) }];
  return [...holder, ...(row.joined ?? []).map((leg): Leg => ({ id: callHolder(leg), holder: false, ...(leg.personId ? { personId: leg.personId } : {}), ...(leg.audio !== undefined ? { audio: leg.audio } : {}) }))];
}

const group = (leg: Leg) => (leg.personId ? `person:${leg.personId}` : `leg:${leg.id}`);
const valid = (stamp: number | undefined, row: AudioRow): stamp is number => stamp !== undefined && Number.isInteger(stamp) && stamp >= 1 && stamp <= (row.audioSeq ?? 0);

/** The audio epoch of a row: 0 for a row from before the stamps. */
export const audioEpoch = (row: Pick<CallRecord, 'audioSeq'>): number => row.audioSeq ?? 0;

/** The legs (callHolder form) that have the sound now – at most one per person. */
export function audioLegs(row: AudioRow): Set<string> {
  const legacy = row.audioSeq === undefined; // a row from before the stamps
  const groups = new Map<string, Leg[]>();
  for (const leg of legs(row)) groups.set(group(leg), [...(groups.get(group(leg)) ?? []), leg]);
  const owners = new Set<string>();
  for (const members of groups.values()) {
    if (members.length === 1) { owners.add(members[0].id); continue; } // one leg alone: its person's sound
    if (legacy) { const holder = members.find((leg) => leg.holder); if (holder) owners.add(holder.id); continue; } // 3.1.182 row
    if (members.some((leg) => leg.audio !== undefined && !valid(leg.audio, row))) continue; // a stamp the epoch has not reached: the row is not to be trusted
    const top = Math.max(0, ...members.map((leg) => leg.audio ?? 0));
    const best = members.filter((leg) => (leg.audio ?? 0) === top && top > 0);
    if (best.length === 1) owners.add(best[0].id); // a tie, or none: nobody until a handoff
  }
  return owners;
}

/** Whether the leg `who` (callHolder form) may send and play call audio by this row; no row, or a row it is not in: no. */
export function audioHeldBy(row: AudioRow | undefined, who: string): boolean {
  return row !== undefined && audioLegs(row).has(who);
}

/** Whether the person of `who` has other legs in the call than `who` itself. */
export function personHasOtherLeg(row: AudioRow, who: string): boolean {
  const mine = legs(row).find((leg) => leg.id === who);
  return legs(row).some((leg) => leg.id !== who && (mine?.personId ? leg.personId === mine.personId : false));
}

/**
 * The row with the sound of `who`'s person on `who`: its stamp is the next one, the person's other legs lose theirs, the epoch
 * moves. `who` is the holder or one of `joined`; a leg that is not in the row, or has the sound already, leaves the row as it is.
 */
export function grantAudio<T extends AudioRow>(row: T, who: string): T {
  const mine = legs(row).find((leg) => leg.id === who);
  if (!mine || (audioLegs(row).has(who) && valid(mine.audio, row))) return row;
  const stamp = audioEpoch(row) + 1;
  const sameLeg = (leg: { personId?: string }, id: string) => (mine.personId ? leg.personId === mine.personId : id === who);
  const next: T = { ...row, audioSeq: stamp };
  if (!mine.holder && mine.personId && row.personId === mine.personId) delete next.audio; // the holder's stamp is its person's: a leg of the same person takes it (also with holderOut: no leg, still its stamp)
  if (mine.holder) next.audio = stamp;
  if (row.joined) next.joined = row.joined.map((leg) => {
    const { audio: _old, ...rest } = leg;
    if (callHolder(leg) === who) return { ...rest, audio: stamp };
    return sameLeg(leg, callHolder(leg)) ? rest : leg;
  });
  return next;
}

/** The row with every sound a leg has alone (a person's last leg, a row from before the stamps) written as its stamp, so a second leg of that person cannot take it from it by arriving. */
export function stampSounds<T extends AudioRow>(row: T): T {
  const stamped = (leg: { audio?: number }) => valid(leg.audio, row);
  const bare = [...audioLegs(row)].filter((who) => { const mine = legs(row).find((leg) => leg.id === who); return mine !== undefined && !stamped(mine); });
  return bare.reduce((next, who) => grantAudio(next, who), row);
}

/**
 * A row written: when who has a sound changed without an explicit stamp moving the epoch (a leg left, the holder went), the epoch
 * moves – a device that has seen the epoch ignores any older view. Rows from before the stamps are left as they are.
 */
export function fenceAudio<T extends AudioRow>(before: T, after: T): T {
  if (after === before || before.audioSeq === undefined || audioEpoch(after) > audioEpoch(before)) return after;
  const was = audioLegs(before), is = audioLegs(after);
  if (was.size === is.size && [...is].every((id) => was.has(id))) return after;
  return { ...after, audioSeq: audioEpoch(before) + 1 };
}

/** The leg that holds a row after the holder moved to `leg` (a joined entry of the old row): its stamp comes with it, the old holder's does not. */
export function holderStamp<T extends AudioRow>(next: T, leg: { audio?: number } | undefined): T {
  const out = { ...next };
  if (leg?.audio !== undefined) out.audio = leg.audio; else delete out.audio;
  return out;
}

/** Whether a view of the row at epoch `epoch` may still be acted on by a device that has seen `seen`: an older one is stale. */
export const audioViewFresh = (seen: number | undefined, epoch: number): boolean => epoch >= (seen ?? 0);
