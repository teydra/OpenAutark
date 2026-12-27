// The number of a note is nowhere in an old Word file: the same mark stands at every note, and Word counts. How it counts is said by the
// section the note stands in, up to Word 2000 by the settings of the whole document.
// Owns: the number of each footnote and endnote. Never: a count that begins again on each page, because this reader does not know where
// a page ends; such notes are counted through.

import { CannotShow } from '../view-file.ts';
import { formatNumber, type NumberStyle } from '../word/numbers.ts';
import { part, u16, u32, type Bytes } from './binary.ts';
import { entries, spend, type Far } from './entries.ts';
import { STYLES } from './lists.ts';
import { field, find } from './pieces.ts';

/** `from`: the number the very first note would have; all of the section move with it. `again`: each section counts anew. */
interface Way { style: NumberStyle; from: number; again: boolean }
interface Ways { foot: Way; end: Way }
interface Section { end: number; ways: Ways }

/** How notes are counted where the file says nothing. */
const USUAL: Ways = { foot: { style: 'decimal', from: 1, again: false }, end: { style: 'roman', from: 1, again: false } };
/** Word 2000. Later versions have it section by section. */
const WHOLE = 0xd9;

function styleOf(code: number): NumberStyle {
  const style = STYLES[code] ?? 'decimal';
  return style === 'bullet' || style === 'none' ? 'decimal' : style; // a note without a number would not be found
}

/** How all notes of the document are counted, where the file is so old that it has this in one place. */
function wholeOf(main: Bytes, table: Bytes): Ways | undefined {
  const newer = 154 + 8 * u16(main, 152); // a later version writes itself here and leaves the old number at the start
  if (u16(main, u16(main, newer) ? newer + 2 : 2) > WHOLE) return undefined;
  const says = field(main, table, 31);
  const way = (style: number, count: number): Way => {
    const bits = u16(says, count);
    return { style: styleOf(u16(says, style)), from: Math.max(1, bits >> 2), again: (bits & 3) === 1 };
  };
  return { foot: way(492, 2), end: way(494, 52) };
}

function sectionsOf(main: Bytes, table: Bytes): Section[] {
  const whole = wholeOf(main, table);
  const list = field(main, table, 6);
  const count = Math.floor((list.length - 4) / 16);
  const far: Far = { left: 1_000_000 };
  const sections: Section[] = [];
  for (let i = 0; i < count; i++) {
    const at = u32(list, 4 * (count + 1) + 12 * i + 2);
    const { found } = whole || at === 0xffffffff ? { found: [] } : entries(part(main, at + 2, u16(main, at)), far);
    spend(far, 1);
    const way = (usual: Way, style: number, from: number, again: number): Way => {
      const says = { ...usual };
      let anew = 0; // 0: goes on from the section before, 1: in each section, 2: on each page
      for (const [code, value] of found) {
        if (code === style) says.style = styleOf(u16(value, 0));
        else if (code === from) says.from = Math.max(1, u16(value, 0));
        else if (code === again) anew = value[0] ?? 0;
      }
      return { ...says, from: anew ? 1 : says.from, again: anew === 1 }; // a first number holds only where the count goes on
    };
    const ways = whole ?? { foot: way(USUAL.foot, 0x5040, 0x503f, 0x303c), end: way(USUAL.end, 0x5042, 0x5041, 0x303e) };
    sections.push({ end: u32(list, 4 * (i + 1)), ways });
  }
  return sections;
}

/** Numbers the notes one after the other, in the order of the text. `at`: where the note's mark stands. */
export function noteNumbers(main: Bytes, table: Bytes): (kind: 'foot' | 'end', at: number) => string {
  let sections: Section[] = [];
  try {
    sections = sectionsOf(main, table);
  } catch (why) {
    if (!(why instanceof CannotShow)) throw why;
  }
  const last = { foot: { section: 0, count: 0 }, end: { section: 0, count: 0 } };
  return (kind, at) => {
    const section = Math.min(find(sections, at), sections.length - 1);
    const { style, from, again } = (sections[section]?.ways ?? USUAL)[kind];
    const so = last[kind];
    if (again && section !== so.section) so.count = 0;
    so.section = section;
    return formatNumber(++so.count + from - 1, style); // the count itself goes on without the first number of another section
  };
}
