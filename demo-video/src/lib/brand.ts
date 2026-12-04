// Brand geometry, mirrored from apps/website/src/icons.mjs and brand.mjs.
// The A is drawn as the mark (Λ + dot); U, T, R, K are Geist Medium outlines.
import glyphData from './glyphs.json';

export const MARK_PATH = 'M12 50 28.5 12h7L52 50h-7.5L32 20.5 19.5 50Z';
/** The dot sits exactly in the middle of the A's opening: as far from each leg as from the line between the feet
 * (the incentre of the inner triangle 32,20.5 – 19.5,50 – 44.5,50). Owner 03.12.2026 – before it sat at 39.5, a little high. */
export const MARK_DOT = {cx: 32, cy: 41.7, r: 4.3};

type Glyph = {d: string; adv: number; x2: number};
const glyphs = glyphData.glyphs as unknown as Record<string, Glyph>;

const CAP = glyphData.cap; // 710 units
const S = CAP / 38; // the mark is 38 units tall (y 12..50)
const LAMBDA_W = 40 * S;
const SIDE = 22;
const TRACK = 70;

export type WordmarkItem =
  | {kind: 'mark'; x: number; index: number}
  | {kind: 'glyph'; x: number; index: number; d: string};

const layout = (() => {
  let x = 0;
  const items: WordmarkItem[] = [];
  ['A', 'U', 'T', 'A', 'R', 'K'].forEach((ch, index) => {
    if (ch === 'A') {
      items.push({kind: 'mark', x, index});
      x += LAMBDA_W + SIDE * 2;
    } else {
      const g = glyphs[ch];
      items.push({kind: 'glyph', x, index, d: g.d});
      x += g.adv;
    }
    x += TRACK;
  });
  const w = Math.round(x - TRACK - glyphs.K.adv + glyphs.K.x2);
  return {items, width: w + 20};
})();

export const WORDMARK = {
  items: layout.items,
  /** viewBox is `0 -760 width 800` */
  width: layout.width,
  viewHeight: 800,
  viewTop: -760,
  /** transform of the Λ at a given x (matches brand.mjs) */
  markScale: S,
  markSide: SIDE,
  /** Centre of the first Λ's dot, in viewBox units. */
  dot: {x: SIDE + (MARK_DOT.cx - 12) * S, y: (MARK_DOT.cy - 50) * S, r: MARK_DOT.r * S},
  /** width / height of the wordmark */
  ratio: layout.width / 800,
};

/** Centre of the first dot, in px, relative to the wordmark's top-left, for a given rendered height. */
export const wordmarkDotOffset = (height: number) => {
  const k = height / WORDMARK.viewHeight;
  return {x: WORDMARK.dot.x * k, y: (WORDMARK.dot.y - WORDMARK.viewTop) * k, r: WORDMARK.dot.r * k};
};
