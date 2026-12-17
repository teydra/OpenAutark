// Round 67 B+C: a task spot needs a real left boundary (a version "v1.2.3" is text) and a link's label keeps its one click
// target (a code-formatted id in a label is no spot).
// Owns: these assertions only. Never: a DOM, a PC or real rendering.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Marked } from 'marked';
import { pathExtension, pathRenderer, pathTokenizer } from '../../../src/ui/workspace/path-links.ts';
import { taskRefExtension, taskRefRenderer } from '../../../src/ui/tasks/task-refs.ts';

const marked = new Marked({ gfm: true, breaks: false, async: false }, { renderer: pathRenderer, tokenizer: pathTokenizer, extensions: [pathExtension] });
marked.use({ renderer: taskRefRenderer, extensions: [taskRefExtension] });
const spots = (text: string): string[] => [...(marked.parse(text) as string).matchAll(/data-task="([^"]*)"/g)].map((match) => match[1]!);

test('B: a release number stays text, a real id after punctuation or at a line start is a spot', () => {
  assert.deepEqual(spots('v1.2.3 is current'), []);
  assert.deepEqual(spots('**v1.2.3** is current'), []);
  assert.deepEqual(spots('see xtask_ab12cd34 and 1.2.3.4'), []);
  assert.deepEqual(spots('1.2.3 is a task'), ['1.2.3']);
  assert.deepEqual(spots('(1.2.3), "task_ab12cd34" and **1.2.4**'), ['1.2.3', 'task_ab12cd34', '1.2.4']);
});

test('C: a code-formatted id in a link label is no spot; one right after the link is', () => {
  assert.deepEqual(spots('[See `1.2.3`](https://example.test/)'), []);
  assert.deepEqual(spots('[See `task_ab12cd34`](C:/Plan.pdf)'), []);
  assert.deepEqual(spots('[site](https://example.test/) `1.2.3`'), ['1.2.3']);
});
