// 09.12.2026: the one policy for an HTML file's page – set as a CSP header on the page main prints to PDF (main/print-pdf.ts)
// and as a <meta> at the start of the frame that shows it (ui/workspace/HtmlPage.tsx): no script, nothing fetched, only
// inline styles and data: pictures and fonts.
// Owns: that policy and the frame's document. Never: renders, fetches or reads a file.

export const HTML_PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'";

const REFRESH = /<meta\b[^>]*\bhttp-equiv\s*=\s*["']?\s*refresh\b[^>]*>/gi;

/** The srcdoc of the page's frame: the policy first (CSPs stack, so it only narrows the app's), a <meta http-equiv=refresh> dropped (it would navigate the frame). */
export const pageDoc = (html: string): string => `<!doctype html><meta http-equiv="Content-Security-Policy" content="${HTML_PAGE_CSP}">${html.replace(REFRESH, '')}`;
