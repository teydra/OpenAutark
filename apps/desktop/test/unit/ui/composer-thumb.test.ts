// 17.12.2026 (the CEO): a picture attached to a draft shows as a tiny thumbnail in the field, other files as a chip
// with their name; each has an x that removes it from the draft (Attachments.tsx ComposerAttachments, JSX – read as source).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const read = (name: string): string => readFileSync(path.join(ROOT, name), 'utf8');

test('a draft picture is a thumbnail with its own x; other files stay named chips with an x', () => {
  const source = read('src/ui/chat/Attachments.tsx');
  const composer = source.slice(source.indexOf('export function ComposerAttachments'));
  assert.match(composer, /attachment\.mime\.startsWith\('image\/'\) \? <ComposerThumb key=\{attachment\.fileId\} attachment=\{attachment\} conversationId=\{props\.conversationId\} onRemove=\{\(\) => props\.onRemove\(attachment\.fileId\)\} \/>/);
  assert.match(composer, /: <FileChip key=\{attachment\.fileId\} attachment=\{attachment\} conversationId=\{props\.conversationId\} onRemove=\{\(\) => props\.onRemove\(attachment\.fileId\)\} \/>/);
  const thumb = source.slice(source.indexOf('function ComposerThumb'), source.indexOf('export function ComposerAttachments'));
  assert.match(thumb, /useShown\(props\.attachment, 'picture'\)/, 'the picture shows as one in a message does, a large one too (shown-url.ts)');
  assert.match(thumb, /<img src=\{url\}/);
  assert.match(thumb, /<IconButton icon="x" label=\{`Remove \$\{props\.attachment\.name\}`\}[^>]*onClick=\{props\.onRemove\}/);});

test('the x drops exactly that file from the draft', () => {
  const source = read('src/ui/chat/Composer.tsx');
  assert.match(source, /onRemove=\{\(fileId\) => \{\s+if \(!sameAuthor\(\)\) return;\s+for \(const file of draft\.value\.attachments\) if \(file\.fileId === fileId\) forgetChip\(chat\.id, file\);\s+dropRetry\(chat\.id, fileId\);\s+updateDraft\(chat\.id, \{ attachments: draft\.value\.attachments\.filter\(\(entry\) => entry\.fileId !== fileId\) \}\);\s+\}\}/);
});

test('the thumbnail is tiny and its x sits on its corner', () => {
  const css = read('src/ui/styles/composer.css');
  assert.match(css, /\.composer-thumb \{ position: relative;[^}]*width: 44px; height: 44px;/);
  assert.match(css, /\.composer-thumb img \{ width: 100%; height: 100%; object-fit: cover;/);
  assert.match(css, /\.composer-thumb \.icon-button\.small \{ position: absolute; top: 2px; right: 2px;/);
});
