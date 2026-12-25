// The sums behind a PDF's pages on the screen (24.12.2026), apart from the page so they can be tested: how many pixels a page is
// drawn with, where the pages stand after a pinch, whether the file is there to its end, and how the packed files pdf.js reads on the
// way are taken apart (scripts/pdf-files.mjs packs them: 180 small files would each be a request of their own to a phone's own server).
// Owns: those sums and the pack's layout. Never: touches the page or pdf.js.

export interface PageSize { width: number; height: number }

/** Only this many page boxes exist at once, even if a small file claims millions of pages. */
export const PAGES_AT_ONCE = 60;

/** The range containing a link's destination (or the opening page), counted from zero, end excluded. */
export function pageWindow(count: number, page: number): { start: number; end: number } {
  const start = Math.floor(page / PAGES_AT_ONCE) * PAGES_AT_ONCE;
  return { start, end: Math.min(count, start + PAGES_AT_ONCE) };
}

export const ZOOM_MAX = 6;
/** One page's most pixels: a phone gives a canvas up only later, and a large one can come out empty without an error. */
export const PAGE_PIXELS = 12_000_000;
const SIDE_MAX = 8192;

/** The worker reads a scan before it can scale it to the page: A4 (35 MP) and A3 (70 MP) at 600 dpi fit. What pdf.js cannot read it
 * leaves out and goes on (its stopAtErrors would give up a whole page for one broken detail); LEFT_OUT then reaches the view. */
export const SCAN_LIMITS = { maxImageSize: 75_000_000, canvasMaxAreaInBytes: 4 * PAGE_PIXELS };

/** The worker's word (scripts/pdf-files.mjs) that a page holds something pdf.js could not draw. */
export const LEFT_OUT = 'left out';

/**
 * Whether a PDF ends too early, as a download that broke off does. Behind its last object every whole file says where its index starts
 * (startxref), also one whose index is wrong; pdf.js shows such a piece without a word, with empty pages or an older version of them.
 */
export function brokenOff(bytes: Uint8Array): boolean {
  for (let at = bytes.length - 1; at >= 0; at -= 1) {
    if (bytes[at] === 0x73 ? bytes[at + 1] !== 0x74 : bytes[at] !== 0x6f || bytes[at + 1] !== 0x62) continue; // "st" or "ob": a scan can be 100 MB
    const [before, here] = [at - 3, at].map((from) => String.fromCharCode(...bytes.subarray(Math.max(from, 0), at + 9))) as [string, string];
    if (here.startsWith('startxref')) return false;
    if (/^(end|.?\d\s)obj/s.test(before)) return true; // "endobj" or "12 0 obj", not a word like "object" somebody put behind the end
  }
  return true;
}

/** The scale a page of `size` (its points) is drawn at so it is sharp `width` CSS pixels wide on a screen of `ratio`, within PAGE_PIXELS. */
export function drawScale(size: PageSize, width: number, ratio: number): number {
  const wanted = (width / size.width) * ratio;
  const pixels = size.width * size.height * wanted * wanted;
  const most = Math.min(1, Math.sqrt(PAGE_PIXELS / pixels), SIDE_MAX / (Math.max(size.width, size.height) * wanted));
  return wanted * most;
}

/** A zoom within its limits; `least` below 1 for a view that also shrinks to an overview. */
export const zoomWithin = (zoom: number, least = 1): number => Math.min(ZOOM_MAX, Math.max(least, zoom));

/** Where to scroll so that what lay `at` pixels from the view's edge lies `to` pixels from it (there still, without `to`) after everything grew by `ratio`. */
export const scrollAfter = (scroll: number, at: number, ratio: number, to = at): number => Math.max(0, (scroll + at) * ratio - to);

/** A pack's files by name: four bytes with the length of the list (little endian), the list as JSON [[name, length], …], the files one after another. */
export function unpack(bytes: Uint8Array<ArrayBuffer>): Map<string, Uint8Array<ArrayBuffer>> {
  const files = new Map<string, Uint8Array<ArrayBuffer>>();
  const listEnd = 4 + new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, true);
  let at = listEnd;
  for (const [name, length] of JSON.parse(new TextDecoder().decode(bytes.subarray(4, listEnd))) as [string, number][]) {
    files.set(name, bytes.subarray(at, at + length));
    at += length;
  }
  if (at !== bytes.length) throw new Error('A pack of the PDF view is damaged');
  return files;
}
