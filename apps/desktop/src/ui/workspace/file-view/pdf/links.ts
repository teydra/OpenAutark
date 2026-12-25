// The links on a PDF's page (24.12.2026): a web address, a mail or a phone number opens outside, a line of the table of contents
// goes to its page. Everything else a PDF may hang on a click (a script, a program, a file) is not there at all.
// Owns: the elements over a page's links and where a link inside the document leads. Never: opens anything by itself.

import type { PageViewport, PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';

/** A place in the document: the page counted from 0, and how far down on it (0 top, 1 bottom). */
export interface Place { page: number; down: number }

/** Where a link's target lies; null when the document names a place it does not have. */
export async function placeOf(pdf: PDFDocumentProxy, target: unknown): Promise<Place | null> {
  const found: unknown = typeof target === 'string' ? await pdf.getDestination(target) : target;
  if (!Array.isArray(found) || found[0] == null) return null;
  const page = typeof found[0] === 'number' ? found[0] : await pdf.getPageIndex(found[0]);
  if (!Number.isInteger(page) || page < 0 || page >= pdf.numPages) return null;
  // [page, /XYZ, left, top, zoom] and [page, /FitH, top] name a height on the page; the others mean the whole page
  const kind = (found[1] as { name?: string } | undefined)?.name;
  const height: unknown = kind === 'XYZ' ? found[3] : kind === 'FitH' || kind === 'FitBH' ? found[2] : null;
  if (typeof height !== 'number') return { page, down: 0 };
  const own = (await pdf.getPage(page + 1)).getViewport({ scale: 1 });
  const [, y] = own.convertToViewportPoint(0, height) as [number, number];
  return { page, down: Math.min(1, Math.max(0, y / own.height)) };
}

/** Where a rectangle of the document lies on its page as it is shown, turned or not; every number a share of the page. */
export function boxOn(rect: readonly number[], own: PageViewport): { left: number; top: number; width: number; height: number } {
  const [x1, y1] = own.convertToViewportPoint(rect[0]!, rect[1]!) as [number, number];
  const [x2, y2] = own.convertToViewportPoint(rect[2]!, rect[3]!) as [number, number];
  return { left: Math.min(x1, x2) / own.width, top: Math.min(y1, y2) / own.height, width: Math.abs(x2 - x1) / own.width, height: Math.abs(y2 - y1) / own.height };
}

/** An element over each link of `page`, placed in percent of the page; `go` is called with a place in this document. */
export async function pageLinks(pdf: PDFDocumentProxy, page: PDFPageProxy, own: PageViewport, go: (place: Place) => void): Promise<HTMLElement[]> {
  const links: HTMLElement[] = [];
  for (const note of await page.getAnnotations()) {
    if (note.subtype !== 'Link') continue;
    let link: HTMLElement;
    if (typeof note.url === 'string' && /^(https?|mailto|tel):/i.test(note.url)) {
      link = Object.assign(document.createElement('a'), { href: note.url, target: '_blank', rel: 'noreferrer noopener', title: note.url });
    } else if (note.dest) {
      const button = Object.assign(document.createElement('button'), { type: 'button' });
      button.setAttribute('aria-label', 'Go to this place in the document');
      button.addEventListener('click', () => { placeOf(pdf, note.dest).then((place) => { if (place) go(place); }).catch(() => undefined); }); // a broken link leads nowhere
      link = button;
    } else continue;
    link.className = 'pdf-link';
    for (const [side, share] of Object.entries(boxOn(note.rect, own))) link.style.setProperty(side, `${share * 100}%`);
    links.push(link);
  }
  return links;
}
