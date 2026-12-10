// 09.12.2026: the one policy for an HTML file's page – set as a CSP header on the page main prints to PDF (main/print-pdf.ts)
// and as a <meta> at the start of the frame that shows it (ui/workspace/page-doc.ts): no script, nothing fetched, only
// inline styles and data: pictures and fonts. PAGE_STRIP is what the preview's parser removes from the page, so nothing in
// it can navigate the frame (a new document brings no policy of ours) or ask the network for a hint: a link keeps its text, not its target.
// Owns: that policy, these three lists and which file is such a page. Never: renders, fetches or reads a file.

/** An HTML file by its type or its name: what the Media tab shows as a page and files.print prints. */
export const isHtmlFile = (mime: string, name: string): boolean => mime.toLowerCase().split(';')[0]!.trim() === 'text/html' || /\.html?$/i.test(name);

export const HTML_PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'";

/** Tags and attributes the preview drops: `<base>`, every `<link>` (a resource hint or a stylesheet the CSP blocks anyway) and `<meta>` (refresh) – and every target (href, action, formaction). */
export const PAGE_STRIP = {
  tags: ['base', 'link', 'meta'],
  attrs: ['href', 'xlink:href', 'action', 'formaction'],
} as const;

/** Tags the print window makes inert (main/print-pdf.ts). 10.12.2026 (22.4.6): they still reach out of the locked window –
 *  a <link rel=dns-prefetch> is looked up although the header says off, and an <iframe srcdoc> can carry one as escaped text. */
export const PRINT_INERT = ['link', 'iframe'] as const;
