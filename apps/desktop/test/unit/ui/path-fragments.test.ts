// Round 67 E+H (src/ui/workspace/path-text.ts): a file URL's query and fragment are no part of the file name, and a
// complete top folder such as /tmp/ is a path of its own.
// Owns: these assertions only. Never: a DOM or a PC.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Marked } from 'marked';
import { pathExtension, pathRenderer, pathTokenizer } from '../../../src/ui/workspace/path-links.ts';

const marked = new Marked({ gfm: true, breaks: false, async: false }, { renderer: pathRenderer, tokenizer: pathTokenizer, extensions: [pathExtension] });
const paths = (text: string): string[] => [...(marked.parse(text) as string).matchAll(/data-path="([^"]*)"/g)].map((match) => match[1]!);

test('E: a file URL loses its fragment and query before it is decoded', () => {
  assert.deepEqual(paths('[Manual](file:///C:/Order%23A.pdf#page=5)'), ['C:/Order#A.pdf']);
  assert.deepEqual(paths('[Manual](file:///C:/Order.pdf?view=1#page=5)'), ['C:/Order.pdf']);
  assert.deepEqual(paths('Read file:///C:/Order%23A.pdf#page=5 now'), ['C:/Order#A.pdf']);
  assert.deepEqual(paths('[Share](file://nas/share/doc.pdf#page=2)'), ['\\\\nas\\share\\doc.pdf']);
  assert.deepEqual(paths('`C:/a#b.pdf`'), ['C:/a#b.pdf'], 'a literal hash in an ordinary path stays');
});

test('H: a complete top folder is clickable; an unknown route or a half URL is not', () => {
  assert.deepEqual(paths('Folder: /tmp/'), ['/tmp/']);
  assert.deepEqual(paths('Folders: /home/ and /Users/ here'), ['/home/', '/Users/']);
  assert.deepEqual(paths('Open /tmp/report.md'), ['/tmp/report.md']);
  assert.deepEqual(paths('Route /api/ here'), []);
  assert.deepEqual(paths('Prefix file:/ here'), []);
});
