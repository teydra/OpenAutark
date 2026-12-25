// A paragraph of a list only says "list 7, level 2"; its "3.2.1" is counted here, in the order the paragraphs come. Lists that share
// one pattern go on counting together (a contract's § continues after an annex), unless one of them says that a level starts again.
// Owns: the counters. Never: reads a file, or draws a mark.

import { formatNumber, type NumberStyle } from './numbers.ts';

export interface Level {
  start: number;
  style: NumberStyle | 'bullet';
  /** What stands before the paragraph. The letters U+0000 to U+0008 stand for the counters of levels 1 to 9, which no text can hold. */
  text: string;
  /** Counts anew after this many levels; 0: never, undefined: after any level above it. */
  restart?: number;
  /** All counters as plain digits (legal texts: "2.1" also under "Article II"); a zero in front stays ("2.01"). */
  digits: boolean;
}

export interface List<L extends Level> {
  pattern: string;
  levels: (L | undefined)[];
  /** Where a level of this list starts again, although the pattern goes on. */
  starts: (number | undefined)[];
}

/** No list has a mark this long; a file made to be slow has one before each paragraph. */
const LONGEST = 200;

/** The letter o is the usual hollow dot of a list. */
export const hollow = (sign: string): string => (sign.trim() === 'o' ? '○' : sign);

export class Counting {
  private readonly counters = new Map<string, (number | undefined)[]>();
  private readonly begun = new Map<object, Set<number>>();

  /** Counts one more paragraph of that list and returns its mark; undefined when the list has no such level. */
  next(list: List<Level>, depth: number): string | undefined {
    const level = list.levels[depth];
    if (!level) return undefined;
    const counts = this.counters.get(list.pattern) ?? [];
    this.counters.set(list.pattern, counts);
    const begun = this.begun.get(list) ?? new Set();
    this.begun.set(list, begun);
    const again = list.starts[depth];
    if (again !== undefined && !begun.has(depth)) counts[depth] = undefined;
    begun.add(depth);
    const count = counts[depth];
    counts[depth] = count === undefined ? again ?? level.start : count + 1;
    for (let above = 0; above < depth; above++) counts[above] ??= list.levels[above]?.start ?? 1;
    for (let below = depth + 1; below < 9; below++) {
      const restart = list.levels[below]?.restart;
      if (restart === undefined || (restart > 0 && depth < restart)) counts[below] = undefined;
    }
    if (level.style === 'bullet') return level.text.trim();
    let text = '';
    for (const letter of level.text) {
      if (text.length > LONGEST) break;
      const at = letter.charCodeAt(0);
      if (at > 8) { text += letter; continue; }
      const from = list.levels[at];
      const style = from?.style ?? 'decimal';
      if (style !== 'bullet') text += formatNumber(counts[at] ?? from?.start ?? 1, level.digits && style !== 'none' && style !== 'zero' ? 'decimal' : style);
    }
    return text.trim();
  }
}
