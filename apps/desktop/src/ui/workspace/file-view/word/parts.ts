// A document cut into parts the page draws one after the other (24.12.2026): the first at once, the next as the reader comes near
// them. Before that the blocks are tidied for a page that flows: on paper people press Enter until the next page begins, on a
// screen that is a hole.
// Owns: that tidying, the parts, and in which of them a spot or a note's mark stands. Never: drops a word.

import { weightOf } from './looks.ts';
import { isEmpty, paragraphsOf, type Block } from './model.ts';

/** Paragraphs in a part, roughly. */
const PART = 400;
/** Empty paragraphs in a row that stay. */
const EMPTY_KEPT = 2;

const isBlank = (block: Block): boolean => block.kind === 'paragraph' && !block.ground && !block.mark && !block.inlines.some((inline) => inline.kind === 'spot' || inline.kind === 'note') && isEmpty([block]);

export function tidy(blocks: Block[]): Block[] {
  const kept: Block[] = [];
  let blank = 0;
  for (const block of blocks) {
    if (block.kind === 'page') {
      kept.length -= Math.min(blank, EMPTY_KEPT);
      if (kept.length && kept[kept.length - 1].kind !== 'page') kept.push(block);
      blank = 0;
    } else if (isBlank(block)) {
      if (kept.length && blank < EMPTY_KEPT) kept.push(block);
      if (kept.length) blank += 1;
    } else {
      kept.push(block);
      blank = 0;
    }
  }
  while (kept.length && (kept[kept.length - 1].kind === 'page' || isBlank(kept[kept.length - 1]))) kept.pop();
  return kept;
}

export function partsOf(blocks: Block[]): Block[][] {
  const parts: Block[][] = [];
  let weight = PART;
  for (const block of blocks) {
    if (weight >= PART) { parts.push([]); weight = 0; }
    parts[parts.length - 1].push(block);
    weight += weightOf(block);
  }
  return parts;
}

/** Where a tap can lead: a spot of the document, the mark of a note in the text, or the note itself. */
export const spotKey = (name: string): string => `spot ${name}`;
export const markKey = (note: number): string => `mark ${note}`;
export const noteKey = (note: number): string => `note ${note}`;

/** The notes whose marks stand in `blocks`, in the order of the text. */
export function notesIn(blocks: Block[]): number[] {
  const found = new Set<number>();
  for (const { inlines } of paragraphsOf(blocks)) for (const inline of inlines) if (inline.kind === 'note') found.add(inline.note);
  return [...found];
}

/** Which part `key` stands in; -1: none. A note counts where its mark is. */
export function partWith(parts: Block[][], key: string): number {
  return parts.findIndex((blocks) => {
    for (const { inlines } of paragraphsOf(blocks)) for (const inline of inlines) {
      if (inline.kind === 'spot' ? spotKey(inline.name) === key : inline.kind === 'note' && (markKey(inline.note) === key || noteKey(inline.note) === key)) return true;
    }
    return false;
  });
}
