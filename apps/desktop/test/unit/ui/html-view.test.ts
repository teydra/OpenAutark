// 08.12.2026: a letter written as .html showed its code when clicked in the chat. An HTML file is its own text kind
// (media-facts.ts textKind) and shows as the page it is – in the Media tab (an attachment) and in the file tab (a path),
// in one sandboxed frame (HtmlPage.tsx). The one rule for which format a document comes in stands in writing-style.
// 09.12.2026 (22.4.6): a page's Print makes its PDF for a stored file and for a file at a path (the buttons: the window test).
// Owns: these assertions only. Never: renders (test/ui/file-tab-window.test.mjs does).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { prefersViewer } from '../../../src/ui/workspace/file-view/view-file.ts';
import { HTML_PAGE_CSP, PAGE_STRIP } from '../../../src/shared/files/html-page.ts';
const root = path.resolve(import.meta.dirname, '../../..');
const read = (file: string) => readFileSync(path.join(root, file), 'utf8');

test('a click on an .html attachment opens the pane on the desktop too; both tabs show the one sandboxed frame', () => {
  assert.match(read('src/ui/chat/Attachments.tsx'), /prefersViewer\(attachment\.mime, attachment\.name\)/);
  assert.equal(prefersViewer('text/html', 'attachment'), true);
  assert.equal(prefersViewer('application/octet-stream', 'letter.html'), true);
  const frame = read('src/ui/workspace/HtmlPage.tsx');
  assert.match(frame, /<iframe class="pane-html" sandbox="" srcdoc=\{pageDoc\(props\.html\)\}/);
  assert.match(frame, /import \{ pageDoc \} from '\.\/page-doc\.ts'/);
  assert.doesNotMatch(frame.replace(/^\/\/.*$/gm, ''), /allow-/, 'no script, no origin');
  const media = read('src/ui/workspace/MediaView.tsx');
  assert.match(media, /if \(kind === 'html'\) return <HtmlPage /);
  assert.match(media, /<StoredPieces [^\n]*\(kind === 'html' \? <LongPage /, 'a large page is not shown as its code either');
  assert.match(read('src/ui/workspace/FileView.tsx'), /html \? <HtmlPage html=\{doc\.text\}/);
  assert.match(read('src/ui/workspace/FileView.tsx'), /<LongFile [^>]*page=\{html\}/, 'nor in the file tab');
});

test('the frame\'s page is parsed, not patched: PAGE_STRIP names every target and hint, the policy is the printer\'s one (window test: file-tab-window)', () => {
  assert.deepEqual([...PAGE_STRIP.tags].sort(), ['base', 'link', 'meta'], 'a base, a resource hint or a refresh would move or feed the frame');
  assert.deepEqual([...PAGE_STRIP.attrs].sort(), ['action', 'formaction', 'href', 'xlink:href'], 'every target a click or a submit could follow');
  const doc = read('src/ui/workspace/page-doc.ts');
  assert.match(doc, /purify\.sanitize\(html, \{ WHOLE_DOCUMENT: true, FORBID_TAGS: \[\.\.\.PAGE_STRIP\.tags\], FORBID_ATTR: \[\.\.\.PAGE_STRIP\.attrs\] \}\)/);
  assert.match(doc, /DOMPurify\(window\)/, 'its own instance: the Markdown hooks sit on the shared one');
  assert.match(doc, /return `<!doctype html><meta http-equiv="Content-Security-Policy" content="\$\{HTML_PAGE_CSP\}">\$\{page\}`/, 'the policy comes first, after the doctype that keeps standards mode');
  assert.doesNotMatch(read('src/shared/files/html-page.ts'), /REFRESH|\.replace\(/, 'no regex on HTML');
  assert.match(HTML_PAGE_CSP, /^default-src 'none'; /, 'no script, nothing fetched');
  assert.match(read('src/main/print-pdf.ts'), /'Content-Security-Policy': HTML_PAGE_CSP/, 'one policy for the frame and the printed page');
});
