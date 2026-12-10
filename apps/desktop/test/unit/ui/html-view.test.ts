// 08.12.2026: a letter written as .html showed its code when clicked in the chat. An HTML file is its own text kind
// (media-facts.ts textKind) and shows as the page it is – in the Media tab (an attachment) and in the file tab (a path),
// in one sandboxed frame (HtmlPage.tsx). The one rule for which format a document comes in stands in writing-style.
// 09.12.2026 (22.4.6): the file tab's page has a Print (it printed nothing before) and a finished letter is a PDF by the skill's rule.
// Owns: these assertions only. Never: renders (test/ui/file-tab-window.test.mjs does).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { textKind, viewKind } from '../../../src/ui/workspace/media-facts.ts';
import { HTML_PAGE_CSP, PAGE_STRIP } from '../../../src/shared/files/html-page.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { printPage } from '../../../src/ui/workspace/file-tabs.ts';
import { tabsOf } from '../../../src/ui/workspace/pages.ts';

const root = path.resolve(import.meta.dirname, '../../..');
const read = (file: string) => readFileSync(path.join(root, file), 'utf8');

test('an HTML file is a page by its type or its name, never plain text', () => {
  assert.equal(textKind('text/html', 'letter.html'), 'html');
  assert.equal(textKind('text/html; charset=utf-8', 'x'), 'html');
  assert.equal(textKind('application/octet-stream', 'OLD.HTM'), 'html');
  assert.equal(textKind('', '/home/a/Brief an die Gemeinde.html'), 'html', 'a path in a chat');
  assert.equal(textKind('text/plain', 'a.txt'), 'plain');
  assert.equal(viewKind('text/html', 'letter.html'), 'file', 'the media layer treats it as a text file');
});

test('a click on an .html attachment opens the pane on the desktop too; both tabs show the one sandboxed frame', () => {
  assert.match(read('src/ui/chat/Attachments.tsx'), /if \(desktop\) return .*\|\| textKind\(attachment\.mime, attachment\.name\) === 'html';/);
  const frame = read('src/ui/workspace/HtmlPage.tsx');
  assert.match(frame, /<iframe class="pane-html" sandbox="" srcdoc=\{pageDoc\(props\.html\)\}/);
  assert.match(frame, /import \{ pageDoc \} from '\.\/page-doc\.ts'/);
  assert.doesNotMatch(frame.replace(/^\/\/.*$/gm, ''), /allow-/, 'no script, no origin');
  const media = read('src/ui/workspace/MediaView.tsx');
  assert.match(media, /if \(kind === 'html'\) return <HtmlPage /);
  assert.match(media, /file\.textPreview && kind !== 'html' \? <pre/, 'a large page is not shown as its code either');
  assert.match(read('src/ui/workspace/FileView.tsx'), /html \? <HtmlPage html=\{doc\.text\}/);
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

test('one rule, one home: writing-style says which format a document comes in', () => {
  const skill = read('resources/skills/writing-style/SKILL.md');
  const section = skill.split('## Files the person uses')[1]?.split('\n## ')[0] ?? '';
  assert.match(section, /letter, form, invoice, application\) is a PDF: `files\.write` to a `\.pdf` path/);
  assert.match(section, /will go on editing is a `\.docx`/);
  assert.match(section, /`\.html` is for a web page/);
  assert.match(skill, /^description: .*letters, forms/m, 'a request for a letter finds the skill');
  const shipped = ['skills', 'prompts', 'agents'].flatMap((folder) => readdirSync(path.join(root, 'resources', folder), { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.md')).map((name) => path.join('resources', folder, name)));
  assert.ok(shipped.length > 20, `${shipped.length} shipped texts`);
  const homes = shipped.filter((file) => read(file).includes('## Files the person uses'));
  assert.deepEqual(homes, [path.join('resources', 'skills', 'writing-style', 'SKILL.md')]);
});

test('one Print for both views: a stored page (the Media tab) and a file at a path (the file tab) – files.print makes the PDF, a Media tab shows it', async (t) => {
  const file = read('src/ui/workspace/FileView.tsx');
  const media = read('src/ui/workspace/MediaView.tsx');
  assert.match(file, /\{html && <PrintButton source=\{\{ path, device \}\}/, 'the file tab\'s page shows Print');
  assert.match(media, /text === 'html' && <PrintButton source=\{\{ id: file\.id \}\}/, 'a stored page – a chat attachment – shows Print');
  const button = read('src/ui/workspace/PrintButton.tsx');
  assert.match(button, />Print<\/button>/);
  assert.match(button, /title="Opens the page as a PDF\. Click Print there to print it\."/, 'the title says there is a second click');
  assert.doesNotMatch(read('src/shared/api/methods.ts'), /pdf\?: boolean/, 'no second print path on uploadPath');
  const calls: Array<[string, unknown]> = [];
  const real = rpc.call;
  t.after(() => { Object.assign(rpc, { call: real }); });
  const pdf = { id: 'f'.repeat(64), name: 'Brief.pdf', mime: 'application/pdf', size: 3 };
  Object.assign(rpc, { call: async (method: string, params: unknown) => { calls.push([method, params]); return method === 'files.uploadPath' ? { ...pdf, id: 'a'.repeat(64), name: 'Brief.html' } : pdf; } });
  await printPage({ id: 'b'.repeat(64) }, 'print-space');
  assert.deepEqual(calls, [['files.print', { id: 'b'.repeat(64) }]], 'a stored file is printed by its id');
  calls.length = 0;
  await printPage({ path: '/home/a/Brief.html' }, 'print-space');
  assert.deepEqual(calls, [['files.uploadPath', { path: '/home/a/Brief.html' }], ['files.print', { id: 'a'.repeat(64) }]], 'a path is stored first, then printed by id');
  calls.length = 0;
  await printPage({ path: 'C:\\Brief.html', device: 'dev_other' }, 'print-space');
  assert.deepEqual(calls[0], ['files.uploadPath', { path: 'C:\\Brief.html', device: 'dev_other' }], 'a linked PC stores its own file');
  const tab = tabsOf('print-space').at(-1) as { kind: string; fileId?: string };
  assert.deepEqual([tab.kind, tab.fileId], ['media', 'f'.repeat(64)]);
  assert.doesNotMatch(read('src/ui/workspace/HtmlPage.tsx').replace(/^\/\/.*$/gm, ''), /allow-/, 'the sandbox stays shut');
});

test('writing-style: a finished letter brings its PDF unasked, says only what was asked, and searches files only for a named document', () => {
  const section = read('resources/skills/writing-style/SKILL.md').split('## Files the person uses')[1]?.split('\n## ')[0] ?? '';
  assert.match(section, /brings its PDF chip, also when they never said "print" or "file"/);
  assert.match(section, /A claim they did not ask for – a law paragraph, a rent\s+reduction, damages, a threat – stays out/);
  assert.match(section, /Their\s+files I search only for a document they named\./);
});
