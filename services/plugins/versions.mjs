// Which version of a plugin the store offers. A plugin's row holds `pin` (the version offered) and `noted` (the newer
// ones that wait, oldest first), each with `seen`, the day it was first seen at the head of its repository.
//   - A new version waits LIMITS.waitDays days: most bad versions elsewhere were found within a week.
//   - Each version waits for itself. An author who pushes every day still gets versions out, each a week later.
//   - Undone means gone: when the head is a version already noted, or the pin itself, everything noted after it is
//     dropped. So an author who got a stolen account back stops what the thief pushed by putting the folder back.
//   - The first version has no wait; its entry says since when it is listed.
// The order matters: first what the head says (`note`), then what is due (`release`). The other way round a version
// that was undone today could still come out today.
// Owns: these two steps, on plain rows. Never: asks anybody, reads a clock, or judges what is in a version.

import { addDays, LIMITS } from './rules.mjs';

/** Where a version's files lie: the head's word, also when the same files were there before at another place. */
const placed = (version, { commit, repo, repoId, path }) => ({ ...version, commit, repo, repoId, path });

/** Takes in the version at the head today. `row` = {pin?, noted}; returns the row's new {pin, noted}. */
export function note({ pin, noted = [] }, version, today) {
  if (!pin) return { pin: { ...version, seen: today }, noted: [] };
  // the same files under a newer commit: the newer one is the one its author's repository will keep
  if (version.hash === pin.hash) return { pin: placed(pin, version), noted: [] };
  const known = noted.findIndex((one) => one.hash === version.hash);
  if (known !== -1) return { pin, noted: [...noted.slice(0, known), placed(noted[known], version)] };
  return { pin, noted: [...noted, { ...version, seen: today }] };
}

const due = (version) => addDays(version.seen, LIMITS.waitDays);

/** The newest noted version that has waited long enough and that `allowed` lets out becomes the pin; what is older goes. */
export function release({ pin, noted = [] }, today, allowed = () => true) {
  for (let n = noted.length - 1; n >= 0; n--) {
    if (due(noted[n]) <= today && allowed(noted[n])) return { pin: noted[n], noted: noted.slice(n + 1) };
  }
  return { pin, noted };
}

/** The day the next waiting version is due; undefined when none waits, or its day has come and something else holds it. */
export const nextDue = (noted = [], today) => noted.map(due).filter((day) => day > today).sort()[0];
