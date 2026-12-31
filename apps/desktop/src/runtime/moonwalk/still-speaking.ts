// Whether the person is still speaking to the moon of a PC or phone. A command starts the moment its words are complete, so more may
// follow while the job already works: "Send it" ... "no, wait". What nothing takes back is pressed only once they have fallen silent
// and the job has all their words (job.ts); everything else goes on meanwhile.
// Owns: per runtime and place, when the last word fell and whether it is on its way to a job. Never: the words themselves.

import type { RuntimeServices } from '../contracts.ts';

/** So long after the last word they are done. */
const CALM_MS = 700;
/** Words that reached no job after so long were for nobody: a closed moon, a hearing that failed. */
const LOST_MS = 3000;
const EVERY_MS = 50;

interface Said { at: number; open: boolean }
const all = new WeakMap<object, Map<string, Said>>();

const placesOf = (s: RuntimeServices): Map<string, Said> => {
  let places = all.get(s);
  if (!places) all.set(s, places = new Map());
  return places;
};

/** `place`: a phone's id, or PC_PLACE. */
export const PC_PLACE = 'pc';

/** A word fell that no job has yet. */
export function wordFell(s: RuntimeServices, place: string): void { placesOf(s).set(place, { at: performance.now(), open: true }); }

/** What was said went to a job, or counts no more. */
export function wordsTaken(s: RuntimeServices, place: string): void {
  const said = placesOf(s).get(place);
  if (said) said.open = false;
}

/** Resolves once nobody speaks there any more: at once, where nothing was said. */
export async function silence(s: RuntimeServices, place: string): Promise<void> {
  for (;;) {
    const said = placesOf(s).get(place);
    const quiet = said ? performance.now() - said.at : Infinity;
    if (quiet >= (said?.open ? LOST_MS : CALM_MS)) return;
    await new Promise((done) => { setTimeout(done, EVERY_MS); });
  }
}
