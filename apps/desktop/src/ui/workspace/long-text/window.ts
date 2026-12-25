// Which part of a long text is drawn, in numbers. The page holds one run of blocks with a spacer above and below it that
// stand for the rest of the file. Blocks come and go at both ends while what the person reads stays where it is: a block
// that leaves above gives its height to the spacer there, one that comes takes its height from it. The spacers are
// estimates, capped because browsers stop at about 33 million pixels, so the scroll position itself is moved only where an
// estimate has to meet the file's real start (or ran out).
// Owns: the spacers, what to read next and what to take out. Never: the page or the file (scroll.ts joins them).

/** A drawn block: its bytes in the file and its height on the page. */
export interface Span { readonly start: number; readonly end: number; readonly height: number }
export interface Layout { readonly above: number; readonly spans: readonly Span[]; readonly below: number }
/** What the person sees: the scroll position and the height of the view. */
export interface View { readonly top: number; readonly height: number }
/** The text's first byte and the file's size. */
export interface Extent { readonly first: number; readonly size: number }

/** Where a fresh run stands: opened with the view's top this many pixels into it, or at the file's end; or where the person scrolled to: its first line at `top` on the page, or its last at `bottom`. */
export type Place = number | 'end' | { readonly top: number } | { readonly bottom: number };
export type Step = { do: 'after' } | { do: 'before' } | { do: 'jump'; at: number } | { do: 'end' };

/** The whole file is at most about this high, and the spacer above never grows past the second. A browser counts its 33 million in the screen's own pixels: on a phone that draws four for one, 8 million here. */
const FILE_PX = 3_000_000;
const ABOVE_PX = 5_000_000;
/** In heights of the view: drawn ahead, and kept before it goes (more than ahead, so nothing comes and goes in turns). */
const AHEAD = 2;
const KEEP = 6;
/** This far beside the drawn run the person has jumped: reading everything between would take longer than starting there. */
const FAR_PX = 20_000;
const FAR = 5;

const heightOf = (spans: readonly Span[]): number => spans.reduce((sum, span) => sum + span.height, 0);

/** How far the view's top lies below the first of `spans`, seen from the block of `was` nearest to it; undefined when no block stayed. */
function heldPlace(was: Layout, spans: readonly Span[], top: number): number | undefined {
  let best: { index: number; y: number; height: number; gap: number } | undefined;
  let y = was.above;
  for (const span of was.spans) {
    const index = spans.findIndex((now) => now.start === span.start && now.end === span.end);
    const gap = Math.max(y - top, top - y - span.height, 0);
    if (index >= 0 && (!best || gap < best.gap)) best = { index, y, height: span.height, gap };
    y += span.height;
  }
  if (!best) return undefined;
  const now = spans[best.index]!.height;
  const into = top - best.y;
  const inside = into <= 0 ? into : into >= best.height ? now + into - best.height : (into / best.height) * now;
  return heightOf(spans.slice(0, best.index)) + inside;
}

/** The layout once `spans` stand on the page, and the scroll position that keeps what the person reads in its place. `place`: a fresh run. */
export function settle(was: Layout | null, spans: readonly Span[], view: View, file: Extent, place: Place | null): { layout: Layout; top: number } {
  const height = heightOf(spans);
  const start = spans[0]!.start;
  const end = spans.at(-1)!.end;
  const scale = Math.min(height / Math.max(1, end - start), FILE_PX / Math.max(1, file.size - file.first));
  const share = (start - file.first) * scale;
  const below = (file.size - end) * scale;
  if (typeof place === 'number') return { layout: { above: share, spans, below }, top: share + place };
  if (place === 'end') return { layout: { above: share, spans, below }, top: Math.max(0, share + height + below - view.height) };
  const above = !place ? view.top - ((was && heldPlace(was, spans, view.top)) ?? 0) : 'top' in place ? place.top : place.bottom - height;
  const off = start <= file.first ? above !== 0 : above < Math.max(0, share / 8 - 1_000) || above > ABOVE_PX;
  return off ? { layout: { above: share, spans, below }, top: view.top + share - above } : { layout: { above, spans, below }, top: view.top };
}

/** The byte of the file that stands at `y` on the page (in a spacer: by its share). */
export function byteAt(layout: Layout, y: number, file: Extent): number {
  const { above, spans, below } = layout;
  const start = spans[0]!.start;
  if (y < above) return file.first + (Math.max(0, y) / above) * (start - file.first);
  let left = y - above;
  for (const span of spans) {
    if (left < span.height) return span.start + (left / span.height) * (span.end - span.start);
    left -= span.height;
  }
  const end = spans.at(-1)!.end;
  return end + (below > 0 ? Math.min(1, left / below) : 1) * (file.size - end);
}

/** What to read next so that the view and AHEAD on both sides are drawn; null when they are. */
export function nextStep(layout: Layout, view: View, file: Extent): Step | null {
  const { above, spans, below } = layout;
  const bottom = view.top + view.height;
  const end = above + heightOf(spans);
  const more = spans.at(-1)!.end < file.size;
  const earlier = spans[0]!.start > file.first;
  const far = Math.max(FAR_PX, FAR * view.height);
  if (more && view.top - end > far) return bottom >= end + below - 2 ? { do: 'end' } : { do: 'jump', at: byteAt(layout, view.top, file) };
  if (earlier && above - bottom > far) return { do: 'jump', at: byteAt(layout, view.top, file) };
  const wantsMore = more && end < bottom + AHEAD * view.height;
  if (earlier && above > view.top - AHEAD * view.height && (!wantsMore || view.top < above)) return { do: 'before' };
  return wantsMore ? { do: 'after' } : null;
}

/** The blocks near enough to stay, as [from, to) of `spans`; at least the one nearest to the view. */
export function near(layout: Layout, view: View): [number, number] {
  const top = view.top - KEEP * view.height;
  const bottom = view.top + (KEEP + 1) * view.height;
  let y = layout.above;
  let from = 0;
  let to = 0;
  layout.spans.forEach((span, index) => {
    if (y + span.height < top) from = index + 1;
    if (y <= bottom) to = index + 1;
    y += span.height;
  });
  const last = layout.spans.length - 1;
  return from < to ? [from, to] : from > last ? [last, last + 1] : [0, 1];
}
