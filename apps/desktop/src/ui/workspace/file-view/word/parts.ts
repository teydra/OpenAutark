// A document cut into parts the page draws one after the other (24.12.2026): the first at once, the next as the reader comes near
// them. Before that the blocks are tidied for a page that flows: on paper people press Enter until the next page begins, on a
// screen that is a hole.
// Owns: that tidying, the parts, and in which of them a spot or a note's mark stands. Never: drops a word.

import { weightOf } from './looks.ts';
import { isEmpty, paragraphsOf, type Block, type Inline } from './model.ts';

/** Paragraphs in a part, roughly. */
const PART = 400;
/** A paragraph longer than this, in letters or in inlines, is drawn as several. */
const LETTERS = 100_000;
const INLINES = 2_000;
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

/** Where a text is cut that is longer than `room`: behind a space, or between two letters where there is none for long. */
function cutIn(text: string, from: number, room: number): number {
  const end = from + room;
  if (end >= text.length) return text.length;
  const space = text.slice(from, end).lastIndexOf(' ') + 1; // only in this stretch: a text can hold no space at all
  if (space > room / 2) return from + space;
  return text.charCodeAt(end) >> 10 === 0x37 ? end + 1 : end; // some letters take two places
}

/** A paragraph without end, such as a file of data somebody pasted, as several that stand one below the other. */
function shorter(block: Block): Block[] {
  if (block.kind !== 'paragraph') return [block];
  const all: Inline[][] = [[]];
  let letters = 0;
  const put = (inline: Inline) => {
    if (letters >= LETTERS || all[all.length - 1].length >= INLINES) { all.push([]); letters = 0; }
    all[all.length - 1].push(inline);
    letters += inline.kind === 'text' ? inline.text.length : 0;
  };
  for (const inline of block.inlines) {
    if (inline.kind !== 'text' || inline.text.length <= LETTERS) { put(inline); continue; }
    for (let at = 0; at < inline.text.length;) {
      const end = cutIn(inline.text, at, LETTERS);
      put({ ...inline, text: inline.text.slice(at, end) });
      at = end;
    }
  }
  if (all.length === 1) return [block];
  return all.map((inlines, i) => ({ ...block, inlines, ...(i ? { mark: undefined, first: undefined, before: undefined } : {}), ...(i < all.length - 1 ? { after: undefined } : {}) }));
}

export function partsOf(blocks: Block[]): Block[][] {
  const parts: Block[][] = [];
  let weight = PART;
  for (const block of blocks.flatMap(shorter)) {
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
