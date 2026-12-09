// 09.12.2026: the srcdoc of an HTML file's frame (HtmlPage.tsx): the page parsed by DOMPurify – whole document, its <style>
// and style attributes kept, scripts gone (as always), PAGE_STRIP removed (nothing in it can navigate the frame or send a
// hint) – behind the page policy, which comes first (CSPs stack, so it only narrows the app's).
// Owns: that one function. Never: renders, or lets the page leave its frame.

import DOMPurify from 'dompurify';
import { HTML_PAGE_CSP, PAGE_STRIP } from '../../shared/files/html-page.ts';

let purify: ReturnType<typeof DOMPurify> | undefined;

export function pageDoc(html: string): string {
  purify ??= DOMPurify(window); // its own instance: the Markdown hooks sit on the shared one
  const page = purify.sanitize(html, { WHOLE_DOCUMENT: true, FORBID_TAGS: [...PAGE_STRIP.tags], FORBID_ATTR: [...PAGE_STRIP.attrs] });
  return `<!doctype html><meta http-equiv="Content-Security-Policy" content="${HTML_PAGE_CSP}">${page}`;
}
