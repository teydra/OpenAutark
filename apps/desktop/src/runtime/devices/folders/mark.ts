// What the mark in a synced folder's root says: "<folder> <member> <random>", two words from before it named the member.
// Owns: whose copy a root is. Never: reads or writes a mark (source.ts), or decides when it changes (engine.ts).

import { SAID } from './said.ts';
import type { Root } from './source.ts';

/** Why a root with this mark is not this member's copy of the folder; undefined: it is. */
export function foreign(mark: string, folder: string, member: string): string | undefined {
  const [its, one, rest] = mark.split(' ');
  return its !== folder ? SAID.other : rest && one !== member ? SAID.sameFolder : undefined;
}

/**
 * Why nothing of the folder can be had from this root, whichever file is asked for. Without a mark but with files there, each
 * is still looked for: one that is gone must not keep the others from those who wait for them.
 */
export function shut(root: Root, folder: string, member: string): string | undefined {
  if ('missing' in root) return root.missing;
  if (root.text === undefined) return root.bare ? SAID.noMark : undefined;
  return foreign(root.text, folder, member) === SAID.other ? SAID.other : undefined;
}
