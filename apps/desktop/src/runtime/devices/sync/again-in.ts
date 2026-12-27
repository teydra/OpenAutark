// How long the asking side (pull.ts) waits before it asks another device again.
// Owns: the two waits. Never: the clocks that run on them (pull.ts later) or the paces themselves (shared/flow/again.ts).

import { againIn, jittered, PACE } from '../../../shared/flow/again.ts';
import { WorkforceError } from '../../../shared/errors.ts';

/** The wait before a broken pull goes again: a dropped link the link pace (1 s doubling to 30 s), spread ±20 %; a refusal
 *  of the other device (a 'forbidden' answer – live 17.12.2026: "That device placed this one in the company, but it may
 *  not place this device." 921 times, every 30 s) the work pace, 1 min doubling to 30 min – it does not change by asking. */
export function pullAgainIn(tries: number, error?: unknown, random?: () => number): number {
  const refused = error instanceof WorkforceError && error.code === 'forbidden';
  return jittered(againIn(tries, refused ? PACE.work : PACE.link), random);
}
const LEFT_QUICK = 5; // quick tries for lines left over before they go ever more rarely
/** The wait before lines left over are asked for again: the link pace; `rarely` (every one of a kind that backs off) a few
 *  quick tries, then the work pace. A change there, a new link or this PC's restart asks at once all the same. */
export function leftAgainIn(tries: number, rarely: boolean, random?: () => number): number {
  return jittered(rarely && tries > LEFT_QUICK ? againIn(tries - LEFT_QUICK, PACE.work) : againIn(tries, PACE.link), random);
}
