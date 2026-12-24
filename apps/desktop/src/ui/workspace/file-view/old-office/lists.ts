// The "4.2" before a paragraph of an old Word file stands nowhere in it: it is counted. What to count stands in three places: the
// patterns with their nine levels, the lists made from them, and the styles, because a heading has its number from its style.
// Owns: reading these three, and the mark and the indent of a paragraph in a list. Never: a mark it is not sure of; if a table is
// damaged there are none, and `torn` says so.

import { CannotShow } from '../view-file.ts';
import { hollow, type Counting, type Level, type List } from '../word/counting.ts';
import type { Look, Paragraph } from '../word/model.ts';
import type { NumberStyle } from '../word/numbers.ts';
import { check, part, u16, u32, wide, type Bytes } from './binary.ts';
import { entries, type Far } from './entries.ts';
import { field, lettersOf, listedOf, type Listed, type Para } from './pieces.ts';
import { typed, type Font } from './signs.ts';

interface ListLevel extends Level { look: Look; says: Listed }
export interface Lists { styles: Listed[]; all: List<ListLevel>[]; torn: boolean }

/** Ways of counting that are not 1, 2, 3; one that is not here counts so. */
const STYLES: Record<number, NumberStyle | 'bullet'> = {
  1: 'ROMAN', 2: 'roman', 3: 'LETTER', 4: 'letter', 18: 'circle', 22: 'zero', 23: 'bullet', 57: 'dash', 58: 'russian', 59: 'RUSSIAN', 255: 'none',
};

export function listsOf(main: Bytes, table: Bytes, fonts: Font[], far: Far): Lists {
  try {
    const all = allOf(main, table, fonts, far);
    return { styles: all.length ? stylesOf(field(main, table, 1), far) : [], all, torn: false };
  } catch (why) {
    if (why instanceof CannotShow) return { styles: [], all: [], torn: true };
    throw why;
  }
}

/** What each style says about lists, with what it has from the styles it is based on. */
function stylesOf(sheet: Bytes, far: Far): Listed[] {
  if (!sheet.length) return [];
  const own: ({ base: number; says: Listed } | undefined)[] = [];
  const count = u16(sheet, 2);
  const head = u16(sheet, 4); // so many bytes of a style stand before its name
  for (let i = 0, p = 2 + u16(sheet, 0); i < count && p + 2 <= sheet.length; i++) {
    const size = u16(sheet, p);
    const style = part(sheet, p + 2, size);
    p += 2 + size + (size & 1);
    if (!size || (style[2] & 15) !== 1) continue; // an empty place, or a style of letters or tables
    const at = head + 4 + 2 * u16(style, head);
    const length = u16(style, at);
    own[i] = { base: u16(style, 2) >> 4, says: length > 2 ? listedOf(entries(part(style, at + 4, length - 2), far).found) : {} };
  }
  return Array.from(own, (_, i) => {
    let says: Listed = {};
    for (let at = i, turns = 0; own[at] && turns < 20; at = own[at]!.base, turns++) says = { ...own[at]!.says, ...says };
    return says;
  });
}

function levelAt(table: Bytes, at: number, fonts: Font[], far: Far): { level: ListLevel; end: number } {
  const head = part(table, at, 28);
  const letters = at + 28 + head[25];
  const words = letters + head[24];
  const end = words + 2 + 2 * u16(table, words);
  const { look, plain, other } = lettersOf(entries(part(table, letters, head[24]), far).found);
  const text = typed(wide(part(table, words + 2, end - words - 2)).slice(0, 200), fonts[plain ?? -1], fonts[other ?? -1]).replace(/[\uf000-\uf0ff]/g, '•');
  const style = STYLES[head[4]] ?? 'decimal';
  const start = u32(head, 0);
  return {
    end,
    level: {
      start: start > 0x7fff ? 1 : start, style, text: style === 'bullet' ? hollow(text) : text, restart: head[5] & 8 ? head[26] : undefined, digits: !!(head[5] & 4),
      look, says: listedOf(entries(part(table, at + 28, head[25]), far).found),
    },
  };
}

function allOf(main: Bytes, table: Bytes, fonts: Font[], far: Far): List<ListLevel>[] {
  const heads = field(main, table, 73);
  const lists = field(main, table, 74);
  if (!heads.length || !lists.length) return [];
  const patterns = new Map<number, ListLevel[]>();
  const count = u16(heads, 0);
  // the levels follow behind the patterns, outside the length the file gives for them
  let p = u32(main, 154 + 8 * 73) + 2 + 28 * count;
  for (let i = 0; i < count; i++) {
    const head = part(heads, 2 + 28 * i, 28);
    const levels: ListLevel[] = [];
    for (let depth = 0; depth < (head[26] & 1 ? 1 : 9); depth++) {
      const { level, end } = levelAt(table, p, fonts, far);
      levels.push(level);
      p = end;
    }
    patterns.set(u32(head, 0), levels);
  }
  const all: List<ListLevel>[] = [];
  const many = u32(lists, 0);
  check(many < 0x7ff);
  p = 4 + 16 * many;
  for (let i = 0; i < many; i++) {
    const head = part(lists, 4 + 16 * i, 16);
    const pattern = u32(head, 0);
    const list: List<ListLevel> = { pattern: String(pattern), levels: [...patterns.get(pattern) ?? []], starts: [] };
    p += 4; // a position nobody needs
    for (let left = head[12]; left > 0; left--) {
      const start = u32(lists, p);
      const says = lists[p + 4];
      const depth = says & 15;
      p += 8;
      let own: ListLevel | undefined;
      if (says & 32) {
        const { level, end } = levelAt(lists, p, fonts, far);
        list.levels[depth] = own = level;
        p = end;
      }
      if (says & 16) list.starts[depth] = own?.start ?? start;
    }
    all.push(list);
  }
  return all;
}

/** Counts a paragraph that stands in a list, and gives it its mark and its indent. `look`: that of the sign which ends it. */
export function count(lists: Lists, counting: Counting, line: Paragraph, para: Para, look: Look): void {
  const own = para.listed;
  const style = lists.styles[para.style] ?? {};
  const { list: at = 0, depth = 0 } = { ...style, ...own };
  const list = lists.all[at - 1];
  const level = list?.levels[depth];
  if (!level) return;
  const text = counting.next(list, depth);
  if (text) line.mark = { text, look: { ...look, underline: undefined, ...level.look } };
  // who names the list says how it stands: a list the paragraph chose goes before its style, one from its style behind it
  const { indent = 0, first = 0 } = own.list === undefined || own.keeps ? { ...level.says, ...style, ...own } : { ...style, ...level.says, ...own };
  if (indent > 0) line.indent = indent;
  if (first) line.first = first;
}
