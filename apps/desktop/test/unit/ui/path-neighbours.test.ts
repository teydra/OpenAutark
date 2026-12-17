// Round 67 A+F (src/ui/workspace/path-text.ts, path-links.ts): a bare path stops before a markdown link written right
// after it, and an inline code span of two lines is no path (marked folds its newline into a space).
// Owns: these assertions only. Never: a DOM or a PC.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Marked } from 'marked';
import { pathExtension, pathRenderer, pathTokenizer } from '../../../src/ui/workspace/path-links.ts';

const marked = new Marked({ gfm: true, breaks: false, async: false }, { renderer: pathRenderer, tokenizer: pathTokenizer, extensions: [pathExtension] });
const attrs = (text: string, name: string): string[] => [...(marked.parse(text) as string).matchAll(new RegExp(`${name}="([^"]*)"`, 'g'))].map((match) => match[1]!);

test('A: a bare path stops before a markdown link right after it', () => {
  const text = 'C:/work/file.md[reference](https://example.test/)';
  assert.deepEqual(attrs(text, 'data-path'), ['C:/work/file.md']);
  assert.deepEqual(attrs(text, 'href'), ['https://example.test/']);
  assert.deepEqual(attrs('see /tmp/a.md[x](https://e.test/) now', 'data-path'), ['/tmp/a.md']);
  assert.deepEqual(attrs('C:/work/draft[2].md', 'data-path'), ['C:/work/draft[2].md'], 'a bracket that opens no link stays in the name');
});

test('F: two lines of inline code are no path; one line with spaces still is', () => {
  assert.deepEqual(attrs('`C:/a.txt\nC:/b.txt`', 'data-path'), []);
  assert.deepEqual(attrs('`C:/a.txt\r\nC:/b.txt`', 'data-path'), [], 'CRLF');
  assert.deepEqual(attrs('`/tmp/a.txt\n/tmp/b.txt`', 'data-path'), [], 'POSIX');
  assert.deepEqual(attrs('`C:/Plan A.pdf`', 'data-path'), ['C:/Plan A.pdf']);
});
