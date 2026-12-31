// B-084 G1: a file chip on the phone opens in the chat's area – since 24.12.2026 every kind of file (workspace/file-view).
// Where a chip saves instead (no chat around it; the Android app: its Downloads over the port; a browser: a download), the first
// tap on a chip whose bytes are not loaded yet waits for them (lib/files.ts fileUrlReady) instead of doing nothing.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fileUrl, fileUrlReady } from '../../../src/ui/lib/files.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { prefersViewer, viewFor } from '../../../src/ui/workspace/file-view/view-file.ts';
import { textKind, viewKind } from '../../../src/ui/workspace/media-facts.ts';
import { APP_CSP } from '../../../src/runtime/http/static.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const read = (name: string): string => readFileSync(path.join(ROOT, name), 'utf8');

function fakeFiles(t: { after(fn: () => void): void }, fail = new Set<string>()) {
  const real = rpc.call;
  const create = URL.createObjectURL;
  const reads: string[] = [];
  let next = 0;
  URL.createObjectURL = (() => `blob:fake/${++next}`) as typeof URL.createObjectURL;
  (rpc as unknown as { call: unknown }).call = async (method: string, params: { id: string }) => {
    assert.equal(method, 'files.read');
    reads.push(params.id);
    if (fail.has(params.id)) { fail.delete(params.id); throw new Error('offline'); }
    return { dataBase64: Buffer.from('bytes').toString('base64'), mime: 'application/zip' };
  };
  t.after(() => { (rpc as unknown as { call: unknown }).call = real; URL.createObjectURL = create; });
  return reads;
}

test('a first tap waits for the bytes: fileUrlReady resolves before any preview loaded, one read shared with fileUrl', async (t) => {
  const reads = fakeFiles(t);
  const id = 'f'.repeat(64);
  const url = await fileUrlReady(id);
  assert.match(url, /^blob:fake\//);
  const preview = fileUrl(id);
  await fileUrlReady(id);
  await Promise.resolve();
  assert.equal(preview.value, url, 'the preview signal gets the same object URL');
  assert.deepEqual(reads, [id], 'one files.read for both');
});

test('a failed load is forgotten: the next tap reads again', async (t) => {
  const id = 'e'.repeat(64);
  const reads = fakeFiles(t, new Set([id]));
  await assert.rejects(fileUrlReady(id), /offline/);
  assert.match(await fileUrlReady(id), /^blob:fake\//);
  assert.deepEqual(reads, [id, id]);
});

test('every phone chip and recognized desktop documents open in the pane; Open there still uses the system app', () => {
  const source = read('src/ui/chat/Attachments.tsx');
  assert.match(source, /export function opensInPane\(attachment: Attachment, desktop = platform === 'desktop'\): boolean \{/);
  assert.match(source, /return !desktop \|\| prefersViewer\(attachment\.mime, attachment\.name\);/);
  assert.match(source, /if \(conversationId && opensInPane\(attachment\)\)/);
  for (const name of ['report.docx', 'plan.xlsx', 'slides.pptx', 'sheet.csv', 'files.zip', 'invoice.pdf', 'letter.html', 'voice.ogg']) {
    assert.equal(prefersViewer('application/octet-stream', name), true, name);
  }
  assert.equal(prefersViewer('application/msword', 'attachment'), true, 'also by MIME alone');
  assert.equal(prefersViewer('audio/mp4', 'attachment'), true);
  assert.equal(prefersViewer('application/octet-stream', 'unknown.bin'), false);
  assert.equal(prefersViewer('text/markdown', 'notes.md'), false);
  assert.equal(prefersViewer('text/plain', 'readme.txt'), false);
  const media = read('src/ui/workspace/MediaView.tsx');
  assert.match(media, /onClick=\{\(\) => open\(false\)\}>Open<\/button>/);
  assert.match(media, /rpc\.call\('files\.open', \{ id: file\.id, reveal \}\)/);
  // the phone path: a phone app saves as the Media tab does (identity-sync P8: over the link, piece by piece), a browser waits for the bytes
  assert.match(source, /if \(isAndroidApp\(\) \|\| onPhoneLink\(\) \|\| attachment\.size > PREVIEW_MAX\) \{ await saveFile\(\{ id: attachment\.fileId,/);
  // 18.12.2026: what the app saved opens on the next tap, and its chip says so
  assert.match(source, /if \(openable\.peek\(\)\.has\(attachment\.fileId\)\) \{ await openSaved\(attachment\.fileId\); return; \}/);
  assert.match(source, /openable\.value\.has\(attachment\.fileId\) && <span class="file-chip-do">Open<\/span>/);
  assert.match(source, /const url = await fileUrlReady\(attachment\.fileId\);/);
  // 17.11.2026 "Could not open file · Failed to fetch": the page's CSP has no connect to blob:, so no fetch() of one here
  assert.doesNotMatch(source, /fetch\(url\)/);
  assert.doesNotMatch(source, /fileUrl\(attachment\.fileId\)\.value;\s*if \(!url\) return;/, 'no silent first tap');
  // the media layer's own kinds (pure viewKind); every other file has its view (workspace/file-view)
  assert.deepEqual(['image/png', 'video/mp4', 'audio/ogg', 'application/pdf', 'application/zip'].map((mime) => viewKind(mime, 'x')), ['image', 'video', 'audio', 'pdf', 'file']);
  assert.equal(viewKind('application/octet-stream', 'clip.mov'), 'video', 'by its name too');
});

test('a recording too large to play inline keeps its chat on the fallback chip, including a failed dictation', () => {
  const source = read('src/ui/chat/Attachments.tsx');
  assert.equal(source.match(/<Recording [^>]*conversationId=\{props\.conversationId\}/g)?.length, 2);
  assert.match(source, /if \(!onPhoneLink\(\)\) return <AudioPlayer \{\.\.\.props\} \/>;/);
  assert.match(source, /<PhoneRecording [^\n]*<FileChip attachment=\{attachment\} conversationId=\{conversationId\} \{\.\.\.more\} \/>\} \/>;/, 'also where the phone keeps the recording itself');
  assert.match(source, /<FileChip attachment=\{props\.attachment\} conversationId=\{props\.conversationId\} why=\{why\}/);
  assert.match(source, /if \(conversationId && viewable\(attachment\)\) \{ openViewer\(attachment, conversationId\); return; \}/, 'a picture or video opens large');
});

test('on the phone a message\'s picture is drawn from what the phone keeps, and so is a text file; a longer one is read in parts', () => {
  const source = read('src/ui/chat/Attachments.tsx');
  assert.match(source, /images\.map\(\(attachment\) => <Picture key=\{attachment\.fileId\} [^>]*alone=\{images\.length === 1\} \/>\)/);
  assert.match(source, /if \(!onPhoneLink\(\)\) return <ImageThumb [^\n]*\n  return <PhonePicture /, 'a PC and a browser keep their own picture');
  const view = read('src/ui/workspace/MediaView.tsx');
  assert.match(view, /const words = onPhoneLink\(\)[^\n]*\n\s*\? readStored\(file\.id, TEXT_VIEW_MAX\)/);
  assert.match(view, /\}, \[file\.id, large, again\]\);/, 'asked again once the phone is connected');
  assert.match(view, /if \(text === null\) return away \|\| failed \? <p class="pane-note">\{away \? ON_PC : failed\}<\/p>/, 'without a connection it says where the file is');
  assert.match(view, /if \(large\) \{\n[^\n]*\n\s*return <StoredPieces key=\{file\.id\} id=\{file\.id\}>\{\(ask\) => \(kind === 'html' \? <LongPage [^\n]* ask=\{ask\} [^\n]* : <LongText ask=\{ask\} /, 'a longer one is read in pieces, a web page as its page');
});

test('17.11.2026: an agent Markdown or text attachment reads in the phone Media tab; the desktop keeps its own app', () => {
  assert.equal(viewFor('text/markdown', 'PROMPT-GROSSE-SITZUNG.md'), 'markdown');
  assert.equal(viewFor('text/plain', 'notes.txt'), 'text');
  assert.equal(viewFor('application/octet-stream', 'data.zip'), 'archive', '24.12.2026: a zip is its list of files');
  assert.equal(textKind('text/markdown', 'x.md'), 'markdown');
  assert.equal(textKind('application/octet-stream', 'README.markdown'), 'markdown', 'by its name too');
  assert.equal(textKind('text/plain; charset=utf-8', 'a'), 'plain');
  assert.equal(textKind('application/json', 'a'), 'plain');
  assert.equal(textKind('application/pdf', 'a.pdf'), null, 'a PDF stays the PDF view');
  assert.equal(textKind('image/png', 'a.md.png'), null);
  assert.equal(textKind('application/zip', 'a.zip'), null);
  const view = read('src/ui/workspace/MediaView.tsx');
  assert.match(view, /view === 'text' \? !desktop/, 'a phone reads plain text through the byte decoder, including UTF-16');
  assert.match(view, /else if \(text\) stage = <TextStage file=\{file\} kind=\{text\} \/>;/);
  assert.match(view, /rpc\.call\('files\.read', \{ id: file\.id, maxBytes: TEXT_VIEW_MAX \}\)/);
});

test('17.11.2026: the app page may read its own blob: URLs (connect-src)', () => {
  assert.match(APP_CSP, /connect-src 'self' ws: wss: blob:( https:\/\/firestore\.googleapis\.com)?(;|$)/); // 18.11.: the phone's own feedback upload
});
