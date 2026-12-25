// The lists and styles of an old Word file, for old-word-files.ts: patterns with their levels, the lists made from them, and styles.
// Owns: writing these three tables after MS-DOC (LSTF, LVLF, LFO, STSH). Never: a real document's.

import type { Bytes } from '../../../../src/ui/workspace/file-view/old-office/binary.ts';
import { blank, join, num, wide, word } from './old-office-files.ts';
import { entry } from './old-word-files.ts';

/** One level. In `text` the letters \0 to \x08 stand for the counters. `style`: 0 = 1, 1 = I, 2 = i, 4 = a, 23 = a sign. */
export interface LevelOf { text: string; style?: number; start?: number; legal?: boolean; /** Counts anew only after a level above this one. */ restart?: number; para?: Bytes[]; letters?: Bytes[] }
export interface ListOf { pattern: number; /** What this list changes about its pattern. */ own?: { depth: number; start?: number; level?: LevelOf }[] }
export interface Tables { patterns: Bytes; levels: Bytes; lists: Bytes }

function level({ text, style = 0, start = 1, legal, restart, para = [], letters = [] }: LevelOf): Bytes {
  const says = [join(...letters), join(...para)];
  const flags = (legal ? 4 : 0) | (restart === undefined ? 0 : 8);
  return join(num(start), Uint8Array.of(style, flags), blank(9), Uint8Array.of(0), blank(8), Uint8Array.of(says[0].length, says[1].length, restart ?? 0, 0), says[1], says[0], word(text.length), wide(text));
}

const NOTHING: LevelOf = { text: '', style: 255 };

/** Patterns with one level or with nine (those not named have no number), and the lists made from them. */
export function lists(patterns: LevelOf[][], all: ListOf[]): Tables {
  const id = (i: number) => num(7001 + i);
  const heads = patterns.map((levels, i) => join(id(i), blank(4), blank(18), Uint8Array.of(levels.length === 1 ? 1 : 0, 0)));
  const changes = all.map(({ own = [] }) => join(num(0xffffffff), ...own.map((one) => join(num(one.start ?? 0), Uint8Array.of(one.depth | (one.start === undefined ? 0 : 16) | (one.level ? 32 : 0)), blank(3), one.level ? level(one.level) : blank(0)))));
  return {
    patterns: join(word(patterns.length), ...heads),
    levels: join(...patterns.flatMap((levels) => (levels.length === 1 ? levels : Array.from({ length: 9 }, (_, i) => levels[i] ?? NOTHING)).map(level))),
    lists: join(num(all.length), ...all.map(({ pattern, own = [] }) => join(id(pattern), blank(8), Uint8Array.of(own.length, 0, 0, 0))), ...changes),
  };
}

/** Which list a paragraph or a style stands in, as Word writes it: from 1; 0 none; -1 the first one, with an indent of its own. */
export const inList = (at: number, depth = 0): Bytes[] => [entry(0x260a, depth), entry(0x460b, word(at & 0xffff))];
export const indent = (left: number, first: number): Bytes[] => [entry(0x840f, word(left & 0xffff)), entry(0x8411, word(first & 0xffff))];

/** Styles by their place; an empty place is left out. `base`: the place of the one it is made from. `list`: what it says about its
 *  paragraphs, `letters` about their letters. `forLetters`: a style that letters have of their own (0x4a30 names its place). */
export interface StyleOf { base?: number; list?: Bytes[]; letters?: Bytes[]; forLetters?: boolean }
export function styles(all: (StyleOf | undefined)[]): Bytes {
  const head = join(word(all.length), word(10), blank(14));
  return join(word(head.length), head, ...all.map((one, i) => {
    if (!one) return word(0);
    const even = (part: Bytes) => join(word(part.length), part, blank(part.length & 1));
    const letters = even(join(...one.letters ?? []));
    const says = one.forLetters ? [letters] : [even(join(word(i), ...one.list ?? [])), letters];
    return even(join(word(i), word((one.forLetters ? 2 : 1) | ((one.base ?? 0xfff) << 4)), word(says.length), word(0), word(0), word(1), wide('S'), word(0), ...says));
  }));
}
