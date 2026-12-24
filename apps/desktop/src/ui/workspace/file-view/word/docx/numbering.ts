// The lists of a docx. A paragraph only says "list 7, level 2"; its "3.2.1" is counted here, in the order the paragraphs come.
// Lists that share one pattern go on counting together (a contract's § continues after an annex), unless one of them says that a
// level starts again.
// Owns: numbering.xml and the counters. Never: draws a mark, or knows where a paragraph stands.

import { formatNumber, type NumberStyle } from '../numbers.ts';
import { plainLetters } from '../symbols.ts';
import { paraProps, runProps, type ParaProps, type RunProps } from './props.ts';
import type { Theme } from './theme.ts';
import { at, elems, isOn, kid, val, type Elem } from './xml-tree.ts';

interface Level {
  start: number;
  style: NumberStyle | 'bullet';
  /** "%1.%2" – the counters of levels 1 and 2. */
  text: string;
  /** Counts anew after this many levels; 0: never, undefined: after any level above it. */
  restart?: number;
  /** All counters as plain digits (legal texts: "2.1" also under "Article II"). */
  digits: boolean;
  para: ParaProps;
  run: RunProps;
}
interface List { pattern: string; levels: (Level | undefined)[]; starts: (number | undefined)[]; begun: Set<number> }

export interface Mark { text: string; run: RunProps; para: ParaProps }

export interface Numbering {
  /** The next mark of list `id` at `depth`; `styleId`: finds the level a heading style belongs to when the paragraph names none. */
  next(id: string, depth: number | undefined, styleId?: string): Mark | undefined;
}

const STYLES: Record<string, NumberStyle | 'bullet'> = {
  decimal: 'decimal', decimalZero: 'zero', lowerRoman: 'roman', upperRoman: 'ROMAN', lowerLetter: 'letter', upperLetter: 'LETTER', bullet: 'bullet', none: 'none',
  decimalEnclosedCircle: 'circle', numberInDash: 'dash', russianLower: 'russian', russianUpper: 'RUSSIAN',
};

/** What the format calls a way of counting; undefined when the file does not say or it is not a number. */
export const numberStyle = (raw: string | undefined): NumberStyle | undefined => { const style = STYLES[raw ?? '']; return style === 'bullet' || style === 'none' ? undefined : style; };

export function readNumbering(root: Elem, theme: Theme): Numbering {
  const readLevel = (lvl: Elem): Level => {
    const look = runProps(kid(lvl, 'w:rPr'), theme);
    const style = STYLES[val(lvl, 'w:numFmt') ?? 'decimal'] ?? 'decimal';
    const bullet = (raw: string): string => { const sign = plainLetters(raw, look.font); return sign.trim() === 'o' ? '○' : sign; }; // the letter o is the usual hollow dot
    const run = style === 'bullet' ? { ...look, font: undefined } : look; // its sign is translated; the symbol font would turn it into another one
    const picture = kid(lvl, 'w:lvlPicBulletId') !== undefined;
    const text = (val(lvl, 'w:lvlText') ?? '').slice(0, 200);
    const restart = Number(val(lvl, 'w:lvlRestart') ?? NaN);
    return {
      start: whole(val(lvl, 'w:start')) ?? 1, style, text: style === 'bullet' ? (picture ? '•' : bullet(text)) : text,
      restart: restart >= 0 ? restart : undefined, digits: kid(lvl, 'w:isLgl') !== undefined && isOn(val(lvl, 'w:isLgl')), para: paraProps(kid(lvl, 'w:pPr'), theme), run,
    };
  };

  const patterns = new Map<string, { levels: (Level | undefined)[]; styles: Map<string, number>; from?: string }>();
  const byStyle = new Map<string, string>(); // a list style → the pattern that holds its levels
  for (const pattern of elems(root, 'w:abstractNum')) {
    const id = at(pattern, 'w:abstractNumId');
    if (id === undefined) continue;
    const levels: (Level | undefined)[] = [];
    const styles = new Map<string, number>();
    for (const lvl of elems(pattern, 'w:lvl')) {
      const depth = Number(at(lvl, 'w:ilvl'));
      if (!(depth >= 0 && depth <= 8)) continue;
      levels[depth] = readLevel(lvl);
      const style = val(lvl, 'w:pStyle');
      if (style) styles.set(style, depth);
    }
    patterns.set(id, { levels, styles, from: val(pattern, 'w:numStyleLink') });
    const link = val(pattern, 'w:styleLink');
    if (link) byStyle.set(link, id);
  }

  const lists = new Map<string, List>();
  for (const num of elems(root, 'w:num')) {
    const id = at(num, 'w:numId');
    let pattern = val(num, 'w:abstractNumId');
    if (id === undefined || pattern === undefined) continue;
    const from = patterns.get(pattern)?.from;
    if (from !== undefined) pattern = byStyle.get(from) ?? pattern;
    const list: List = { pattern, levels: [...(patterns.get(pattern)?.levels ?? [])], starts: [], begun: new Set() };
    for (const over of elems(num, 'w:lvlOverride')) {
      const depth = Number(at(over, 'w:ilvl'));
      if (!(depth >= 0 && depth <= 8)) continue;
      const own = kid(over, 'w:lvl');
      if (own) list.levels[depth] = readLevel(own);
      list.starts[depth] = whole(val(over, 'w:startOverride'));
    }
    lists.set(id, list);
  }

  const counters = new Map<string, (number | undefined)[]>();
  return {
    next(id, named, styleId) {
      const list = lists.get(id);
      if (!list) return undefined;
      const depth = named ?? (styleId === undefined ? undefined : patterns.get(list.pattern)?.styles.get(styleId)) ?? 0;
      const level = list.levels[depth];
      if (!level) return undefined;
      const counts = counters.get(list.pattern) ?? [];
      counters.set(list.pattern, counts);
      const again = list.starts[depth];
      if (again !== undefined && !list.begun.has(depth)) counts[depth] = undefined;
      list.begun.add(depth);
      const count = counts[depth];
      counts[depth] = count === undefined ? again ?? level.start : count + 1;
      for (let above = 0; above < depth; above++) counts[above] ??= list.levels[above]?.start ?? 1;
      for (let below = depth + 1; below < 9; below++) {
        const restart = list.levels[below]?.restart;
        if (restart === undefined || (restart > 0 && depth < restart)) counts[below] = undefined;
      }
      const text = level.style === 'bullet' ? level.text : level.text.replace(/%([1-9])/g, (_all, digit: string) => {
        const from = list.levels[Number(digit) - 1];
        const style = from?.style ?? 'decimal';
        return style === 'bullet' ? '' : formatNumber(counts[Number(digit) - 1] ?? from?.start ?? 1, level.digits && style !== 'none' ? 'decimal' : style);
      });
      return { text: text.trim(), run: level.run, para: level.para };
    },
  };
}

function whole(raw: string | undefined): number | undefined {
  const n = Number(raw ?? NaN);
  return Number.isInteger(n) && Math.abs(n) < 1_000_000 ? n : undefined;
}
