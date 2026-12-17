// Round 67 I+J (src/ui/workspace/path-text.ts): a space in the first folder of a POSIX code span is part of the path,
// and a capitalized `FILE:` URL is clickable in prose as it is in code.
// Owns: these assertions only. Never: a DOM or a PC.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Marked } from 'marked';
import { pathExtension, pathRenderer, pathTokenizer } from '../../../src/ui/workspace/path-links.ts';

const marked = new Marked({ gfm: true, breaks: false, async: false }, { renderer: pathRenderer, tokenizer: pathTokenizer, extensions: [pathExtension] });
const paths = (text: string): string[] => [...(marked.parse(text) as string).matchAll(/data-path="([^"]*)"/g)].map((match) => match[1]!);

test('I: a space in the first folder of a code span keeps the path; a slash command stays text', () => {
  assert.deepEqual(paths('`/My Files/a.pdf`'), ['/My Files/a.pdf']);
  assert.deepEqual(paths('`/My Files/Deep Dir/a.pdf`'), ['/My Files/Deep Dir/a.pdf']);
  assert.deepEqual(paths('`/compact`'), []);
  assert.deepEqual(paths('`/compact /tmp/a.txt`'), [], 'a command with a path argument is no path');
  assert.deepEqual(paths('`/open /tmp/a.txt`'), []);
});

test('J: a capitalized file URL is clickable in prose and mixed case works after words', () => {
  assert.deepEqual(paths('Read FILE:///C:/Report.pdf'), ['C:/Report.pdf']);
  assert.deepEqual(paths('FILE:///C:/Report.pdf first'), ['C:/Report.pdf']);
  assert.deepEqual(paths('Then (File:///C:/My%20Report.pdf) here'), ['C:/My Report.pdf']);
  assert.deepEqual(paths('Read file:///C:/Report.pdf'), ['C:/Report.pdf']);
  assert.deepEqual(paths('Folder /TMP/ here'), [], 'the POSIX list stays case-sensitive');
});
