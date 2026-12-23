// Several people's videos as one picture (call.look with more than one name): where each goes, by its format. Every way to
// nest them in rows and columns is tried, all at one scale, and the largest scale wins – so two landscape screens stand on
// top of each other with a portrait one beside them, and nothing is ever stretched. A screen keeps its size, because its
// text has to stay readable; a face needs less.
// Owns: the geometry, formats in and rectangles out. Never: a canvas, a stream or who is chosen.

import type { CallShareKind } from '../../../shared/model/call-share.ts';

export interface SeenTile { width: number; height: number; kind: CallShareKind }
export interface SeenBox { x: number; y: number; width: number; height: number }
/** The whole picture, and for each tile (in the order given) its video and the strip above it that says whose it is. */
export interface SeenLayout { width: number; height: number; tiles: Array<{ picture: SeenBox; label: SeenBox }> }

/** The longest side of the picture: what vision models take without shrinking it. */
export const SEEN_SIDE = 1568;
export const SEEN_GAP = 4;
export const SEEN_LABEL = 24;
/** A face is told apart at this size; more would only take room from a screen. */
const FACE_SIDE = 640;
/** Of the arrangements this close to the largest scale, the smallest picture wins: it costs the least to look at. */
const CLOSE = 0.98;

type Size = { width: number; height: number };
type Nest = number | { across: boolean; parts: Nest[] };

/** The last arrangement: the live voice's picture asks for the same one twice a second, and eight videos take about 0.1 s. */
let last: { key: string; layout: SeenLayout } | undefined;

export function seenLayout(tiles: readonly SeenTile[]): SeenLayout {
  const key = tiles.map(({ width, height, kind }) => `${width}x${height} ${kind}`).join();
  if (last?.key !== key) last = { key, layout: arranged(tiles) };
  return last.layout;
}

function arranged(tiles: readonly SeenTile[]): SeenLayout {
  if (!tiles.length) return { width: 0, height: 0, tiles: [] };
  const rank = (tile: SeenTile) => (tile.kind === 'screen' ? 0 : 2) + (tile.width >= tile.height ? 0 : 1);
  const order = tiles.map((_, index) => index).sort((a, b) => rank(tiles[a]) - rank(tiles[b]) || a - b);
  const full = order.map((index) => within(tiles[index], tiles[index].kind === 'screen' ? SEEN_SIDE : FACE_SIDE));
  const nests = order.length === 1 ? [0] : [...nestings(0, order.length, true), ...nestings(0, order.length, false)];

  let largest = 0;
  const found: Array<{ nest: Nest; scale: number }> = [];
  for (const nest of nests) {
    if (largest && !fits(sizeOf(nest, full, largest * CLOSE))) continue;
    const scale = largestScale(nest, full);
    largest = Math.max(largest, scale);
    found.push({ nest, scale });
  }
  const area = (one: { nest: Nest; scale: number }) => { const size = sizeOf(one.nest, full, one.scale); return size.width * size.height; };
  const best = found.filter((one) => one.scale >= largest * CLOSE).reduce((a, b) => area(b) < area(a) ? b : a);

  const placed: SeenLayout['tiles'] = [];
  place(best.nest, full, best.scale, 0, 0, (at, box) => {
    placed[order[at]] = { label: { ...box, height: SEEN_LABEL }, picture: { ...box, y: box.y + SEEN_LABEL, height: box.height - SEEN_LABEL } };
  });
  return { ...sizeOf(best.nest, full, best.scale), tiles: placed };
}

/** What one H.264 picture may hold at the level ChatGPT's route answers with (42e01f, level 3.1): 1280 × 720 in blocks of 16 × 16. */
const VOICE_BLOCKS = 3_600;

/** The size a picture goes to the live voice in: whole blocks, smaller only where the level asks for it. */
export function voiceSize({ width, height }: Size): Size {
  const scale = Math.min(1, Math.sqrt((VOICE_BLOCKS * 256) / (width * height)));
  const blocks = (side: number) => Math.max(1, Math.floor((side * scale) / 16)) * 16;
  return { width: blocks(width), height: blocks(height) };
}

/** Never larger than it is, its longer side at most `side`. */
function within(size: Size, side: number): Size {
  const scale = Math.min(1, side / Math.max(size.width, size.height, 1));
  return { width: size.width * scale, height: size.height * scale };
}

/** Every way to put the tiles from..to-1 side by side (across) or below each other, each part nested the other way. */
function nestings(from: number, to: number, across: boolean): Nest[] {
  if (to - from === 1) return [from];
  const found: Nest[] = [];
  const next = (at: number, parts: Nest[]): void => {
    if (at === to) { found.push({ across, parts }); return; }
    for (let cut = at + 1; cut <= to; cut++) {
      if (at === from && cut === to) continue; // one part alone is no split
      for (const part of nestings(at, cut, !across)) next(cut, [...parts, part]);
    }
  };
  next(from, []);
  return found;
}

function sizeOf(nest: Nest, full: readonly Size[], scale: number): Size {
  if (typeof nest === 'number') return { width: Math.max(1, Math.round(full[nest].width * scale)), height: Math.max(1, Math.round(full[nest].height * scale)) + SEEN_LABEL };
  const sizes = nest.parts.map((part) => sizeOf(part, full, scale));
  const gaps = SEEN_GAP * (sizes.length - 1);
  const widths = sizes.map((size) => size.width);
  const heights = sizes.map((size) => size.height);
  const sum = (all: number[]) => all.reduce((a, b) => a + b, gaps);
  return nest.across ? { width: sum(widths), height: Math.max(...heights) } : { width: Math.max(...widths), height: sum(heights) };
}

const fits = (size: Size): boolean => size.width <= SEEN_SIDE && size.height <= SEEN_SIDE;

function largestScale(nest: Nest, full: readonly Size[]): number {
  if (fits(sizeOf(nest, full, 1))) return 1;
  let low = 0;
  let high = 1;
  for (let step = 0; step < 12; step++) {
    const middle = (low + high) / 2;
    if (fits(sizeOf(nest, full, middle))) low = middle; else high = middle;
  }
  return low;
}

function place(nest: Nest, full: readonly Size[], scale: number, x: number, y: number, put: (at: number, box: SeenBox) => void): void {
  if (typeof nest === 'number') { put(nest, { x, y, ...sizeOf(nest, full, scale) }); return; }
  for (const part of nest.parts) {
    place(part, full, scale, x, y, put);
    const size = sizeOf(part, full, scale);
    if (nest.across) x += size.width + SEEN_GAP; else y += size.height + SEEN_GAP;
  }
}
