// Meetings 10.12.2026 (Konrad/Vera: one audio device PER PERSON, moved only by an explicit handoff): who of a running call's
// legs has the sound, read from the call row alone – no second ownership state in a page or the Android app.
// A person's legs are the devices of one proven personId (never a name, a label or the join order); a leg with no personId is
// its own person. CallRecord.sound names, per personId, the leg that has the sound; the PC holding the row is its one writer
// (call-row.ts applyNote, call-log.ts take) and moves CallRecord.audioSeq – the epoch a device ignores older views by – whenever
// who has a sound changes. A leg has it when the entry names it; a person with no entry (a row from before this field) has it on
// the one leg it has, else on the holder; several legs and no holder: nobody until a handoff.
// Nothing plays or sends by this yet: the pages and the Android app do not read `audio` (calls.peers) until a later change.
// Owns: the reading and the settling, as pure functions of the row. Never: writes a row, sends or plays audio.

import { callHolder, type CallRecord } from './call.ts';
import { pictureAgent } from './picture-leg.ts';

/** The row fields the sound is read from. */
export type AudioRow = Pick<CallRecord, 'participant' | 'joined' | 'holderOut' | 'personId' | 'sound' | 'audioSeq'> & Partial<Pick<CallRecord, 'pc'>>;

interface Leg { id: string; personId?: string; holder: boolean }

/** The legs in the call now, the holder first (not after it left: holderOut), then the joined ones, oldest first. An agent's picture is none: its sound is nobody's to hand over, so it moves no epoch. */
function legs(row: AudioRow): Leg[] {
  const holder: Leg[] = row.holderOut ? [] : [{ id: callHolder(row), holder: true, ...(row.personId ? { personId: row.personId } : {}) }];
  return [...holder, ...(row.joined ?? []).filter((leg) => pictureAgent(leg) === undefined).map((leg): Leg => ({ id: callHolder(leg), holder: false, ...(leg.personId ? { personId: leg.personId } : {}) }))];
}

/** The audio epoch of a row: 0 until a sound changed. */
export const audioEpoch = (row: Pick<CallRecord, 'audioSeq'>): number => row.audioSeq ?? 0;

/** The legs (callHolder form) that have the sound now – at most one per person. */
export function audioLegs(row: AudioRow): Set<string> {
  const people = new Map<string, Leg[]>();
  for (const leg of legs(row)) people.set(leg.personId ?? `leg:${leg.id}`, [...(people.get(leg.personId ?? `leg:${leg.id}`) ?? []), leg]);
  const owners = new Set<string>();
  for (const [person, members] of people) {
    const named = row.sound?.[person];
    const owner = members.find((leg) => leg.id === named) ?? (members.length === 1 ? members[0] : members.find((leg) => leg.holder));
    if (owner) owners.add(owner.id);
  }
  return owners;
}

/** The leg that has the sound of the person `personId` in this row, else undefined (the person has no leg in it). */
export function soundLeg(row: AudioRow, personId: string): string | undefined {
  const mine = new Set(legs(row).filter((leg) => leg.personId === personId).map((leg) => leg.id));
  return [...audioLegs(row)].find((id) => mine.has(id));
}

/** The row with the sound of `who`'s person on `who` (named, so a leg joining later cannot take it); `who` without a person or not in the row: as it is. */
export function grantAudio<T extends AudioRow>(row: T, who: string): T {
  const person = legs(row).find((leg) => leg.id === who)?.personId;
  return person && soundLeg(row, person) !== who ? { ...row, sound: { ...row.sound, [person]: who } } : row;
}

/** The row with the sound its person has now written down, so a leg of that person arriving cannot take it by the fallback ending. */
export function pinAudio<T extends AudioRow>(row: T, personId: string): T {
  const has = soundLeg(row, personId);
  return has && row.sound?.[personId] !== has ? { ...row, sound: { ...row.sound, [personId]: has } } : row;
}

/**
 * A row written (`before` → `after`): a sound whose leg is gone stays where this write gave it (a phone that went on through another
 * PC took it along, heard-notes.ts), else goes to the person's holder when that leg is still in the call (a
 * leave never splits holder and sound), else to their newest remaining leg, or its entry goes with the last one – in the same
 * write –, and when who has a sound changed, the epoch moves. A leg that gets a sound this way is quiet no more: it may have been
 * the quiet one of its person until now. A holder change touches nothing: the leg is the same leg.
 * Rows from before the field read as they did (call-audio header).
 */
export function settleAudio<T extends AudioRow>(before: T, after: T): T {
  if (after === before) return after;
  const now = legs(after), sound = { ...after.sound }, heirs = new Set<string>();
  for (const owner of audioLegs(before)) {
    const person = legs(before).find((leg) => leg.id === owner)?.personId;
    if (!person || now.some((leg) => leg.id === owner)) continue;
    const rest = now.filter((leg) => leg.personId === person), named = after.sound?.[person];
    const given = named !== before.sound?.[person] ? rest.find((leg) => leg.id === named) : undefined;
    const next = given ?? rest.find((leg) => leg.holder) ?? rest[rest.length - 1];
    if (next) { sound[person] = next.id; heirs.add(next.id); } else delete sound[person];
  }
  for (const person of Object.keys(sound)) if (!now.some((leg) => leg.personId === person)) delete sound[person];
  const same = JSON.stringify(sound) === JSON.stringify(after.sound ?? {});
  const next: T = same ? after : { ...after, sound };
  if (!same && after.joined?.some((leg) => leg.quiet && heirs.has(callHolder(leg)))) next.joined = after.joined.map((leg) => { const { quiet: _quiet, ...plain } = leg; return heirs.has(callHolder(leg)) ? plain : leg; });
  if (!same && !Object.keys(sound).length) delete next.sound;
  const was = audioLegs(before), is = audioLegs(next);
  const moved = was.size !== is.size || [...is].some((id) => !was.has(id));
  return moved && audioEpoch(next) <= audioEpoch(before) ? { ...next, audioSeq: audioEpoch(before) + 1 } : next;
}
