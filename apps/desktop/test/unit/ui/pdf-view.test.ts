// Issue #1 (fusionx212; fork review A9, 07.12.2026): a PDF is viewable in the app. On the desktop the Media tab shows it
// whole in Chromium's own viewer from wf-file:// (an iframe the app CSP allows), and a PDF chip of a message opens in the
// chat's area like an image or a video – the same rule as on the phone, where the tab draws the pages itself (24.12.2026, file-view/pdf).
// Checked by hand in Electron 45.4.1 (07.12.2026): the viewer renders inside the iframe also with the blob's FILE_CSP sandbox.
// Owns: these assertions only. Never: runs Electron.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_CSP } from '../../../src/main/protocols/rules.ts';
import { subFrameNavigationAllowed } from '../../../src/main/security.ts';
import { streamUrl } from '../../../src/ui/lib/media-stream.ts';
import { prefersViewer, viewFor } from '../../../src/ui/workspace/file-view/view-file.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const read = (file: string) => readFileSync(path.join(root, file), 'utf8');

test('the desktop app CSP lets a stored file into a frame, and nothing else new', () => {
  const frame = APP_CSP.split('; ').find((part) => part.startsWith('frame-src'));
  assert.equal(frame, 'frame-src wf-sandbox: wf-file:');
  assert.match(APP_CSP, /object-src 'none'/, 'no plugins by <object>/<embed>');
  // the blob a frame shows keeps its own sandbox (an HTML blob stays inert)
  assert.match(read('src/main/protocols/handlers.ts'), /const FILE_CSP = "[^"]*; sandbox";/);
});

test('the window lets a sub-frame show one stored file and the PDF viewer inside it – nothing else new', () => {
  const id = 'b'.repeat(64);
  assert.equal(subFrameNavigationAllowed(`wf-file://${id}`), true);
  assert.equal(subFrameNavigationAllowed(`wf-file://${id}/`), true);
  assert.equal(subFrameNavigationAllowed('wf-file://not-a-blob/'), false);
  assert.equal(subFrameNavigationAllowed('chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/6d1c2f0e-1b7a-4c4e-9a37-1f0e3c5d8a90'), true, 'the viewer opens its own frames');
  assert.equal(subFrameNavigationAllowed('chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/index.html'), false, 'no other extension');
  assert.equal(subFrameNavigationAllowed('https://evil.example/'), false);
  assert.equal(subFrameNavigationAllowed('app://app/index.html'), false);
});

test('MediaView: a PDF on the desktop is an iframe of its wf-file:// URL; elsewhere its own view of the pages', () => {
  const source = read('src/ui/workspace/MediaView.tsx');
  assert.match(source, /const pdfFrame = file && kind === 'pdf' && desktop \? streamUrl\(file\.id\) : null;/);
  assert.match(source, /else if \(pdfFrame\) stage = <iframe class="pane-media-pdf" src=\{pdfFrame\} title=\{file\.name\} \/>;/);
  assert.match(source, /const viewed = file !== null && !pdfFrame && /, 'without that frame a PDF goes to its view');
  assert.match(source, /else if \(viewed\) stage = <FileStage file=\{file\} way=\{wayToIt\(file\)\} \/>;/);
  assert.match(source, /const menu = useContextMenu\([\s\S]{0,300}?, \{ touchByButton: true \}\);/, 'a finger marks text in a file; an empty menu of ours would wipe the mark');
  assert.equal(viewFor('application/pdf', 'x'), 'pdf');
  const id = 'a'.repeat(64);
  assert.equal(streamUrl(id, { platform: 'desktop', origin: '', token: '' }), `wf-file://${id}`);
});

test('a PDF chip opens in the chat area on the desktop too (one rule with the phone)', () => {
  const source = read('src/ui/chat/Attachments.tsx');
  assert.match(source, /prefersViewer\(attachment\.mime, attachment\.name\)/);
  assert.equal(prefersViewer('application/pdf', 'attachment'), true);
  assert.equal(prefersViewer('application/octet-stream', 'report.pdf'), true);
  const css = read('src/ui/styles/workspace-tabs.css');
  assert.match(css, /\.pane-media\.kind-pdf-frame \.pane-stage[^{]*\{[^}]*padding: 0;/);
  assert.match(css, /\.pane-media-pdf \{[^}]*width: 100%; height: 100%;/);
});
