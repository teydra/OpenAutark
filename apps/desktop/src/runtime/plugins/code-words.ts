// Why a plugin's code does not run, in the words that the person reads in Settings and an agent reads as the answer to its ask.
// Owns: these sentences and the names of the reasons. Never: decides which reason holds (code.ts) or how a change is found (fingerprint.ts).

import { sinceYes, type CodeFiles } from './fingerprint.ts';

export type Hold = 'removed' | 'taken' | 'paused' | 'unable' | 'unsure' | 'waiting' | 'loop';

const REFUSED: Readonly<Record<Hold, string>> = {
  removed: 'is being removed',
  taken: 'is switched off, because the store took it out; Settings, Plugins says more',
  paused: 'is paused',
  unable: 'has code that this version of Autark cannot run',
  unsure: 'has files that cannot be checked, so its code does not run in Secure mode',
  waiting: 'waits for the person\'s yes to its code in Settings, Plugins',
  loop: 'is switched off, because its code changed right after every start; Settings, Plugins says more',
};

/** For whoever asks it for something. */
export const refusal = (id: string, hold: Hold): string => `The plugin "${id}" ${REFUSED[hold]}.`;

/** For its row in Settings; undefined: its status says it all. `allowed`: the files as the yes was to them, `hadYes`: there was one. */
export function holdProblem(hold: Hold, row: { files: CodeFiles; allowed?: CodeFiles; loop?: { problem: string } }, hadYes: boolean): string | undefined {
  if (hold === 'unsure') return `In Secure mode its code cannot run: ${row.files.unsure}`;
  if (hold === 'unable') return 'This version of Autark cannot run a plugin\'s code.';
  if (hold === 'waiting' && hadYes) return sinceYes(row.allowed, row.files);
  return hold === 'loop' ? row.loop?.problem : undefined;
}
