// 08.12.2026: what files.write prints when a .pdf is written as text (main/print-pdf.ts makes the PDF): a whole HTML page
// as it is; anything else is Markdown, set as an A4 document with a letter's margins, every line break kept (an address
// block stays three lines).
// Owns: the "is this text to print" rule and the print page. Never: reads or writes files.

import { Marked } from 'marked';

const marked = new Marked({ gfm: true, breaks: true, async: false });

const STYLE = `@page { size: A4; margin: 20mm 20mm 20mm 25mm; }
body { margin: 0; color: #000; font: 11pt/1.45 Arial, "Liberation Sans", Helvetica, sans-serif; overflow-wrap: break-word; }
h1 { font-size: 15pt; } h2 { font-size: 12.5pt; } h3 { font-size: 11pt; }
table { width: 100%; border-collapse: collapse; } th, td { padding: 4px 8px; border: 1px solid #999; text-align: left; vertical-align: top; }
img { max-width: 100%; } pre { white-space: pre-wrap; }`;

const escape = (text: string) => text.replace(/[&<>]/g, (ch) => (ch === '&' ? '&amp;' : ch === '<' ? '&lt;' : '&gt;'));

/** Text written to a .pdf path that is not itself PDF source: it is printed. */
export const printsAsPdf = (file: string, content: string, base64?: boolean): boolean =>
  !base64 && /\.pdf$/i.test(file) && !content.startsWith('%PDF-');

/** A whole page starts with its doctype or <html>; comments may stand before it. */
const WHOLE_PAGE = /^\s*(<!--[\s\S]*?-->\s*)*(<!doctype html|<html)[\s>]/i;

/** HTML to print (an .html file, by its type): a whole page as it is, a fragment set in the A4 page. `title` (the file's
 *  name) is the PDF's title where the page names none. */
export function htmlPage(content: string, title: string): string {
  const head = `<title>${escape(title)}</title>`;
  if (WHOLE_PAGE.test(content)) {
    return /<title[\s>]/i.test(content) ? content : content.replace(/<head(\s[^>]*)?>/i, (open) => `${open}${head}`);
  }
  return `<!doctype html><html><head><meta charset="utf-8">${head}<style>${STYLE}</style></head><body>${content}</body></html>`;
}

/** The page to print for text of no declared type (files.write of a .pdf): a whole HTML page, else Markdown. */
export const printPage = (content: string, title: string): string =>
  htmlPage(WHOLE_PAGE.test(content) ? content : marked.parse(content) as string, title);
