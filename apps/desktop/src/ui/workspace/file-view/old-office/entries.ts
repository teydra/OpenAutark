// How a letter, a paragraph or a table row looks is a list of small entries: a code and its value. The high three bits of the code
// give the value's size. A long list, such as the one Word writes for a table row, stands in the Data stream and the page only
// names its place; what follows on the page then repeats it for programs that do not look there.
// Owns: walking such a list. Never: knows what an entry means.

import { large, part, u16, u32, type Bytes } from './binary.ts';

export interface Entries {
  found: [code: number, value: Bytes][];
  /** The list, or one it leads to, is damaged, and what follows did not make up for it. */
  torn: boolean;
}

/** The Data stream, where the file has one, and how much may still be done for all lists of the file: many letters and paragraphs can
 *  name the same long list. An entry counts one, and what it does to the cells of a table row counts on top. */
export interface Far { data?: Bytes; left: number }

export function spend(far: Far, steps: number): void { if ((far.left -= steps) < 0) large(); }

/** A list may lead to a list that leads on. The format only says that this ends. */
const DEEP = 4;

function sizeOf(code: number, list: Bytes, at: number): number {
  if (code === 0xd608) return at + 2 > list.length ? Infinity : Math.max(2, u16(list, at) + 1); // a row's cells: the one length of two bytes
  if (code === 0xc615 && list[at] === 255) { // tab stops, too many for a length of one byte: gone ones, then new ones
    const gone = 4 * (list[at + 1] ?? 0);
    return 3 + gone + 3 * (list[at + 2 + gone] ?? 0);
  }
  return [1, 1, 2, 4, 2, 2, list[at] + 1, 3][code >> 13];
}

export function entries(list: Bytes, far: Far, depth = 0): Entries {
  const found: Entries['found'] = [];
  let torn = false;
  for (let p = 0; p + 2 < list.length;) {
    const code = u16(list, p);
    const first = p === 0;
    p += 2;
    const size = sizeOf(code, list, p);
    if (p + size > list.length) return { found, torn: true };
    spend(far, 1);
    const value = list.subarray(p, p + size);
    p += size;
    if (code === 0x646b || (code === 0x6646 && first)) {
      const more = depth < DEEP ? away(u32(value, 0), far, depth) : null;
      if (more) return { found: [...found, ...more], torn };
      torn = true;
    } else {
      if (code === 0xd608) torn = false; // the row once more, whole
      found.push([code, value]);
    }
  }
  return { found, torn };
}

/** The list at that place of the Data stream, or null when it is not there, empty (some programs blank out that stream) or not whole. */
function away(at: number, far: Far, depth: number): Entries['found'] | null {
  const { data } = far;
  if (!data || at + 2 > data.length) return null;
  const size = u16(data, at);
  if (size < 3 || size > 0x3fa2 || at + 2 + size > data.length) return null;
  const { found, torn } = entries(part(data, at + 2, size), far, depth + 1);
  return torn ? null : found;
}
