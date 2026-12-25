// The words of a web page too large to load in one answer (the owner, 25.12.2026: no more "too large to show here"): a
// report with its pictures inside is easily 10 MB, and a person never reads a page as its code. It is read piece by piece up
// to what one frame can draw: past that its start is a page too, and says how much of the file it is.
// Measured on 25.12.2026 in the app's window, until all of it stood there and with the memory of its frame and the window:
// 32 MB of pictures 7.8 s and 1.1 GB; 200,000 table cells 3.8 s and 1.1 GB; 25 MB of words 6.1 s and 1.4 GB. Past the limits
// 64 MB of pictures took 14.6 s and 2.3 GB, and a page of 120 MB closed the window. A phone was not measured.
// Owns: how much of a page is drawn and where it is cut. Never: fetches (bytes.ts), weighs (page-weight.ts) or draws (LongPage.tsx).

import { decoded, encodingOf, HEAD, lastBorder } from './blocks.ts';
import { PIECE, type FileBytes } from './bytes.ts';
import { AHEAD, PageWeight } from './page-weight.ts';

/** How much of a page is drawn: `bytes`, which the window reads and checks, and `weight`, which the frame lays out and keeps. */
export interface PageLimit { readonly bytes: number; readonly weight: number }
export const PAGE_LIMIT: PageLimit = { bytes: 32 * 1024 * 1024, weight: 200_000 };
/** A phone's page has far less memory and a slower processor. */
export const PAGE_LIMIT_PHONE: PageLimit = { bytes: 16 * 1024 * 1024, weight: 50_000 };

export interface PageText {
  text: string;
  /** How much of the file stands in it; less than `size` when only its start is drawn. */
  shown: number;
  size: number;
  /** There is a word or a picture in it. A page that starts with more data than is drawn has none before the cut. */
  seen: boolean;
  /** There is a script in it. A page without a word that has one draws itself with it, and no script runs in the frame. */
  script: boolean;
}

/** The start of the page in `file`, up to `limit`; null when its first bytes are no text, or `wanted` says the view is gone. `far`: the share read so far. */
export async function pageText(file: FileBytes, limit: PageLimit, far: (share: number) => void, wanted: () => boolean): Promise<PageText | null> {
  const size = await file.size();
  const found = encodingOf(await file.read(0, HEAD));
  if (!found) return null;
  const end = Math.min(size, limit.bytes);
  const bytes = new Uint8Array(end);
  const page = new PageWeight(bytes, found.encoding === 'bytes' ? 1 : 2, found.first);
  for (let read = 0; read < end && page.weight < limit.weight;) {
    if (read + PIECE < end) file.warm(read + PIECE); // the next one is on its way while this one is weighed
    const part = await file.read(read, Math.min(read + PIECE, end));
    if (!wanted()) return null;
    bytes.set(part, read);
    read += part.length;
    page.read(read < end ? read - AHEAD : end, limit.weight);
    far(read / end);
  }
  const shown = page.at >= size ? size : lastBorder(bytes.subarray(0, page.open < 0 ? page.at : page.open), found.encoding); // never inside a tag, a picture or a letter
  return { text: decoded(bytes.subarray(found.first, shown), found.encoding), shown, size, seen: page.seen, script: page.script };
}
