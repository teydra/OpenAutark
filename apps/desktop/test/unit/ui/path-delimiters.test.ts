// Round 67 D+G (src/ui/workspace/path-text.ts): a semicolon right before another drive path splits a list into two
// targets, and a balanced closing parenthesis ends a folder name while a wrapper's one does not.
// Owns: these assertions only. Never: a DOM or a PC.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Marked } from 'marked';
import { pathExtension, pathRenderer, pathTokenizer } from '../../../src/ui/workspace/path-links.ts';

const marked = new Marked({ gfm: true, breaks: false, async: false }, { renderer: pathRenderer, tokenizer: pathTokenizer, extensions: [pathExtension] });
const paths = (text: string): string[] => [...(marked.parse(text) as string).matchAll(/data-path="([^"]*)"/g)].map((match) => match[1]!);

test('D: a semicolon before another drive path splits the list', () => {
  assert.deepEqual(paths('C:/work/draft.txt;D:/work/final.txt'), ['C:/work/draft.txt', 'D:/work/final.txt']);
  assert.deepEqual(paths('C:\\work\\draft.txt;D:\\work\\final.txt'), ['C:\\work\\draft.txt', 'D:\\work\\final.txt']);
  assert.deepEqual(paths('C:/a.txt;D:/b.txt;E:/c.txt'), ['C:/a.txt', 'D:/b.txt', 'E:/c.txt']);
  assert.deepEqual(paths('C:/a.txt; D:/b.txt'), ['C:/a.txt', 'D:/b.txt']);
  assert.deepEqual(paths('C:/work/a;b.txt'), ['C:/work/a;b.txt'], 'a semicolon inside one filename stays');
});

test('G: a folder ending in a balanced parenthesis keeps it; a wrapper or a lone one goes', () => {
  assert.deepEqual(paths('See (/tmp/Output(3)).'), ['/tmp/Output(3)']);
  assert.deepEqual(paths('See (/tmp/a(b(c))).'), ['/tmp/a(b(c))'], 'nested pairs');
  assert.deepEqual(paths('(see /tmp/x.md) here'), ['/tmp/x.md']);
  assert.deepEqual(paths('See /tmp/x.md).'), ['/tmp/x.md']);
  assert.deepEqual(paths('C:\\Program Files (x86)\\App'), ['C:\\Program Files (x86)\\App']);
  assert.deepEqual(paths('C:\\tools\\app(x86)'), ['C:\\tools\\app(x86)']);
});
