// The words of a shape with everything they inherit (24.12.2026): what a run does not say itself comes from its paragraph's level
// in the shape's own list, then its placeholder on the layout, on the master, the master's styles for titles or text, the deck.
// A shape's style or a table's (`base`) stands between the own list and the rest.
// Owns: paragraphs, runs, bullets and numbers, and the text's room in its shape. Never: finds placeholders (shapes.ts), draws.

import { fontList, isSymbolFont, plainSigns } from '../fonts.ts';
import type { Bullet, Paint, Paragraph, Room, Run, TextBody } from '../model.ts';
import { numberSign } from '../numbers.ts';
import { flag, get, kid, num, safeLink, wordsOf } from '../tree.ts';
import type { El, Rels } from '../tree.ts';
import { EMU, fillOf, paintOf, themeColor } from './look.ts';
import type { Look } from './look.ts';

export interface TextBase { paint?: Paint; font?: string; bold?: boolean; italic?: boolean }

export interface TextSource {
  look: Look;
  rels: Rels;
  /** a:lstStyle and its like, the nearest first; the first is the shape's own. */
  lists: readonly (El | undefined)[];
  /** a:bodyPr, the nearest first. */
  bodies: readonly (El | undefined)[];
  base?: TextBase;
  /** The slide's number, for the field that shows it. */
  number: number;
  room: Room;
}

/** What letters of one level look like when they say nothing themselves. */
interface Letters extends Paint { size: number; font: string; bold: boolean; italic: boolean; underline: boolean; caps: string; said: (El | undefined)[]; link: string }

const typeface = (name: string | undefined, look: Look): string | undefined =>
  name === undefined || name === '' ? undefined : name.startsWith('+mj') ? look.theme.major : name.startsWith('+mn') ? look.theme.minor : name;

function lettersOf(levels: readonly (El | undefined)[], from: TextSource): Letters {
  const said = levels.map((level) => kid(level, 'defRPr'));
  /** The own list, then the shape's style, then the others. */
  const pick = <T,>(read: (el: El) => T | undefined, base?: T): T | undefined => {
    const own = said[0] && read(said[0]);
    if (own !== undefined) return own;
    if (base !== undefined) return base;
    for (const one of said.slice(1)) { const value = one && read(one); if (value !== undefined) return value; }
    return undefined;
  };
  const paint = pick((el) => letterPaint(el, from), from.base?.paint) ?? { color: themeColor(from.look, 'tx1'), alpha: 1 };
  return {
    ...paint, said, link: themeColor(from.look, 'hlink'),
    size: (pick((el) => num(el, 'sz')) ?? 1_800) / 100,
    font: pick((el) => typeface(get(kid(el, 'latin'), 'typeface'), from.look), from.base?.font) ?? from.look.theme.minor,
    bold: pick((el) => flag(el, 'b'), from.base?.bold) ?? false,
    italic: pick((el) => flag(el, 'i'), from.base?.italic) ?? false,
    underline: (pick((el) => get(el, 'u')) ?? 'none') !== 'none',
    caps: pick((el) => get(el, 'cap')) ?? 'none',
  };
}

function letterPaint(el: El, from: TextSource): Paint | undefined {
  const fill = fillOf(el, from.look, from.rels);
  if (fill === undefined) return undefined;
  if (fill?.kind === 'color') return { color: fill.color, alpha: fill.alpha };
  if (fill?.kind === 'gradient') { const { color, alpha } = fill.stops[fill.stops.length >> 1]!; return { color, alpha }; }
  // Hollow letters are seen by their outline; without one nobody was meant to see them.
  return paintOf(kid(kid(el, 'ln'), 'solidFill'), from.look) ?? { color: '#000000', alpha: 0 };
}

function runOf(text: string, rPr: El | undefined, base: Letters, from: TextSource): Run {
  const symbol = get(kid(rPr, 'sym'), 'typeface');
  const font = typeface(get(kid(rPr, 'latin'), 'typeface'), from.look) ?? base.font;
  const signs = isSymbolFont(font) ? font : symbol && /[\uf000-\uf0ff]/.test(text) ? symbol : undefined;
  const click = kid(rPr, 'hlinkClick');
  const rel = click && from.rels.get(get(click, 'r:id') ?? '');
  const link = rel?.web ? safeLink(rel.target) : undefined;
  const paint = click ? { color: base.link, alpha: 1 } : (rPr && letterPaint(rPr, from)) ?? { color: base.color, alpha: base.alpha };
  const run: Run = { text: plainSigns(text, signs), size: Math.max(1, Math.min(4_000, (num(rPr, 'sz') ?? base.size * 100) / 100)), font: fontList(font), ...paint };
  if (flag(rPr, 'b') ?? base.bold) run.bold = true;
  if (flag(rPr, 'i') ?? base.italic) run.italic = true;
  const under = get(rPr, 'u');
  if (click || (under ? under !== 'none' : base.underline)) run.underline = true;
  if (/Strike$/.test(get(rPr, 'strike') ?? '')) run.strike = true;
  const caps = get(rPr, 'cap') ?? base.caps;
  if (caps === 'all' || caps === 'small') run.caps = caps;
  const raise = num(rPr, 'baseline');
  if (raise) run.raise = Math.max(-1, Math.min(1, raise / 100_000));
  const spacing = num(rPr, 'spc');
  if (spacing) run.spacing = Math.max(-50, Math.min(200, spacing / 100));
  const mark = paintOf(kid(rPr, 'highlight'), from.look);
  if (mark) run.mark = mark;
  if (link) run.link = link;
  return run;
}

/** Counts the numbered paragraphs of one text, level by level. */
class Numbers {
  readonly #at = new Map<number, { type: string; value: number }>();
  next(level: number, type: string, start: number): string {
    for (const deeper of [...this.#at.keys()]) if (deeper > level) this.#at.delete(deeper);
    const last = this.#at.get(level);
    const value = last && last.type === `${type} ${start}` ? last.value + 1 : start;
    this.#at.set(level, { type: `${type} ${start}`, value });
    return numberSign(type, value);
  }
  /** A paragraph without a number ends the counting at its level and deeper. */
  end(level: number): void {
    for (const one of [...this.#at.keys()]) if (one >= level) this.#at.delete(one);
  }
}

function bulletOf(chain: readonly (El | undefined)[], first: Run, level: number, numbers: Numbers, look: Look): Bullet | undefined {
  const said = (...names: string[]): El | undefined => {
    for (const one of chain) for (const el of one?.kids ?? []) if (names.includes(el.name)) return el;
    return undefined;
  };
  const kind = said('buNone', 'buChar', 'buAutoNum', 'buBlip');
  if (!kind || kind.name === 'buNone') { numbers.end(level); return undefined; }
  const font = said('buFont', 'buFontTx');
  const name = font?.name === 'buFont' ? typeface(get(font, 'typeface'), look) : undefined;
  if (kind.name !== 'buAutoNum') numbers.end(level);
  const text = kind.name === 'buAutoNum' ? numbers.next(level, get(kind, 'type') ?? 'arabicPeriod', Math.max(1, num(kind, 'startAt') ?? 1))
    : kind.name === 'buBlip' ? '•' : plainSigns(get(kind, 'char') ?? '•', name, '•');
  const color = said('buClr', 'buClrTx');
  const paint = (color?.name === 'buClr' ? paintOf(color, look) : undefined) ?? { color: first.color, alpha: first.alpha };
  const size = said('buSzPct', 'buSzPts', 'buSzTx');
  const points = size?.name === 'buSzPts' ? (num(size, 'val') ?? 1_800) / 100 : size?.name === 'buSzPct' ? (first.size * (num(size, 'val') ?? 100_000)) / 100_000 : first.size;
  return { text, ...paint, size: Math.max(1, Math.min(1_000, points)), font: name && !isSymbolFont(name) && kind.name !== 'buAutoNum' ? fontList(name) : first.font };
}

const ALIGN: Record<string, Paragraph['align']> = { l: 'left', ctr: 'center', r: 'right', just: 'justify', justLow: 'justify', dist: 'justify', thaiDist: 'justify' };

/** The runs, breaks and fields of a paragraph, as they stand. */
function runsOf(p: El, base: Letters, from: TextSource): Run[] {
  const runs: Run[] = [];
  const add = (text: string, rPr: El | undefined): void => {
    const taken = text.slice(0, Math.max(0, from.room.letters));
    if (taken.length < text.length) from.room.left = true;
    from.room.letters -= taken.length;
    if (taken) runs.push(runOf(taken, rPr, base, from));
  };
  const walk = (el: El, depth: number): void => {
    for (const one of el.kids) {
      if (one.name === 'r') add(wordsOf(kid(one, 't')), kid(one, 'rPr'));
      else if (one.name === 'br') add('\n', kid(one, 'rPr'));
      else if (one.name === 'fld') add(get(one, 'type') === 'slidenum' ? String(from.number) : wordsOf(kid(one, 't')), kid(one, 'rPr'));
      // A formula: its signs in a row, where the file has no simpler form.
      else if (one.name === 'm' || one.name === 'oMath' || one.name === 'oMathPara') add(wordsOf(one).trim(), undefined);
      else if (one.name === 'AlternateContent' && depth < 4) walk(kid(one, 'Fallback') ?? kid(one, 'Choice') ?? one, depth + 1);
    }
  };
  walk(p, 0);
  return runs;
}

function paragraphOf(p: El, from: TextSource, numbers: Numbers, less: number, cache: Map<number, Letters>): Paragraph {
  const pPr = kid(p, 'pPr');
  const level = Math.max(0, Math.min(8, num(pPr, 'lvl') ?? 0));
  const levels = from.lists.map((list) => kid(list, `lvl${level + 1}pPr`) ?? kid(list, 'defPPr'));
  const chain = [pPr, ...levels];
  let base = cache.get(level);
  if (!base) cache.set(level, base = lettersOf(levels, from));
  const said = (name: string): string | undefined => { for (const one of chain) { const value = get(one, name); if (value !== undefined) return value; } return undefined; };
  const amount = (name: string): number => { const value = Number(said(name) ?? 0) / EMU; return Number.isFinite(value) ? Math.max(-2_000, Math.min(2_000, value)) : 0; };
  const inside = (name: string): El | undefined => { for (const one of chain) { const el = kid(one, name); if (el) return el; } return undefined; };

  const runs = runsOf(p, base, from);
  const size = runs.length ? Math.max(...runs.map((run) => run.size)) : Math.max(1, Math.min(4_000, (num(kid(p, 'endParaRPr'), 'sz') ?? base.size * 100) / 100));
  const room = (name: string): number => {
    const el = inside(name);
    const points = num(kid(el, 'spcPts'), 'val');
    return Math.max(0, Math.min(1_500, points !== undefined ? points / 100 : ((num(kid(el, 'spcPct'), 'val') ?? 0) / 100_000) * size * 1.2));
  };
  const lines = inside('lnSpc');
  const points = num(kid(lines, 'spcPts'), 'val');
  const rtl = said('rtl') === '1' || said('rtl') === 'true';
  const out: Paragraph = {
    runs, size, rtl,
    align: ALIGN[said('algn') ?? ''] ?? (rtl ? 'right' : 'left'),
    margin: Math.max(0, amount('marL')), indent: amount('indent'),
    before: room('spcBef'), after: room('spcAft'),
    line: points !== undefined ? { points: Math.max(1, points / 100) } : { share: Math.max(0.2, Math.min(10, (num(kid(lines, 'spcPct'), 'val') ?? 100_000) / 100_000 - less)) },
  };
  if (runs.some((run) => run.text.trim())) {
    const bullet = bulletOf(chain, runs[0]!, level, numbers, from.look);
    if (bullet) out.bullet = bullet;
  }
  return out;
}

/** The text of a p:txBody (a:txBody in a table); undefined when it holds no word. */
export function textOf(body: El | undefined, from: TextSource): TextBody | undefined {
  if (!body) return undefined;
  const said = (name: string): string | undefined => { for (const one of from.bodies) { const value = get(one, name); if (value !== undefined) return value; } return undefined; };
  const fit = ((): El | undefined => {
    for (const one of from.bodies) for (const el of one?.kids ?? []) if (/^(normAutofit|spAutoFit|noAutofit)$/.test(el.name)) return el;
    return undefined;
  })();
  const numbers = new Numbers();
  const cache = new Map<number, Letters>();
  const less = Math.max(0, Math.min(0.8, (num(fit, 'lnSpcReduction') ?? 0) / 100_000));
  const paragraphs: Paragraph[] = [];
  for (const p of body.kids) {
    if (p.name !== 'p') continue;
    if (from.room.letters <= 0) { from.room.left = true; break; }
    from.room.letters--; // an empty line counts too
    paragraphs.push(paragraphOf(p, from, numbers, less, cache));
  }
  if (!paragraphs.some((one) => one.runs.some((run) => run.text.trim()))) return undefined;
  const pad = (name: string, usual: number): number => { const value = Number(said(name) ?? usual) / EMU; return Number.isFinite(value) ? Math.max(-200, Math.min(500, value)) : usual / EMU; };
  const anchor = said('anchor');
  const vert = said('vert') ?? 'horz';
  return {
    paragraphs, pad: [pad('lIns', 91_440), pad('tIns', 45_720), pad('rIns', 91_440), pad('bIns', 45_720)],
    anchor: anchor === 'ctr' ? 'middle' : anchor === 'b' ? 'bottom' : 'top',
    centered: said('anchorCtr') === '1' || said('anchorCtr') === 'true',
    wrap: said('wrap') !== 'none',
    scale: Math.max(0.1, Math.min(1, (num(fit, 'fontScale') ?? 100_000) / 100_000)),
    fits: fit?.name === 'normAutofit' || fit?.name === 'spAutoFit',
    turn: vert === 'vert270' ? 270 : vert === 'horz' || vert.startsWith('wordArt') ? 0 : 90,
    columns: Math.max(1, Math.min(16, Number(said('numCol') ?? 1) || 1)),
  };
}
