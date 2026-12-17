// Round 80 I+J: an escaped quote inside an app title stays in the title (no stray todo flag), and a code sample that
// holds a triple fence comes back from textOutsideBlocks as one closed block. Ordinary fences and todo=true stay as they were.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appTodosOf, parseMessage, textOutsideBlocks } from '../../../src/shared/blocks/parse.ts';

const f = '`'.repeat(3);
const app = (info: string): string => `${f}app ${info}\n<p>Hi</p>\n${f}`;
const codeOf = (body: string) => parseMessage(textOutsideBlocks(body)).filter(p => p.kind === 'code').map(p => ({ text: p.text, closed: p.closed }));

test('I: escaped quotes stay in the title and the word todo inside it is no flag', () => {
  const body = app(String.raw`title="My \"todo\" list"`);
  const part = parseMessage(body)[0];
  assert.equal(part.kind === 'app' && part.attrs.title, 'My "todo" list');
  assert.equal(appTodosOf(body).length, 0);
});

test('I: an explicit todo=true outside the title still counts', () => {
  assert.equal(appTodosOf(app('title="My list" todo=true')).length, 1);
  assert.equal(appTodosOf(app(String.raw`title="My \"todo\" list" todo=true`)).length, 1);
});

test('J: a four-backtick sample with a triple fence inside round-trips as one closed block', () => {
  const sample = `${f}\`md\n${f}js\nx\n${f}\nend\n${f}\``;
  assert.deepEqual(codeOf(sample), [{ text: `${f}js\nx\n${f}\nend`, closed: true }]);
});

test('J: ordinary fenced code stays one closed block', () => {
  assert.deepEqual(codeOf(`${f}js\nx\n${f}`), [{ text: 'x', closed: true }]);
});
