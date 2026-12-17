// files.edit (tools/builtin/files.ts) on real files in a temp folder: one exact replace, a text found twice refused, a
// missing text, all with its count, CRLF kept (also for a multi-line new), old = new refused, the near-match lines of a
// miss, several edits all-or-nothing, a non-UTF-8 read refused, and 'Undo file changes' putting an edit back.
// Owns: these assertions only. Never: touches anything outside its own temp folder.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileTools } from '../../../src/runtime/tools/builtin/files.ts';
import type { ToolContext, ToolOutput } from '../../../src/runtime/tools/types.ts';

function world(t: { after(fn: () => void): void }) {
  const base = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'wf-edit test-')));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const data = path.join(base, 'X Companies', 'company-2');
  const workspace = path.join(data, 'workspace');
  mkdirSync(workspace, { recursive: true });
  const ctx = {
    agent: { id: 'ag_a', name: 'Ada' }, runId: 'r1', mode: 'general', signal: new AbortController().signal, status: () => undefined, taskId: 'task_e1',
    services: { paths: { data, workspace, temp: path.join(data, 'tmp'), accounts: path.join(base, 'logins') }, host: {}, secrets: { redact: (v: string) => v } },
  } as unknown as ToolContext;
  const tools = fileTools();
  const call = async (name: string, args: Record<string, unknown>) => {
    const out = await tools.find((tool) => tool.name === name)!.run(args as never, ctx) as ToolOutput;
    const part = out.content[0];
    return { text: part?.type === 'text' ? part.text : '', error: out.isError === true };
  };
  const file = (name: string, body: string) => { const at = path.join(workspace, name); writeFileSync(at, body); return at; };
  return { call, file, read: (at: string) => readFileSync(at, 'utf8') };
}

test('files.edit: a text found once is replaced; the answer counts it', async (t) => {
  const w = world(t);
  const at = w.file('a.ts', 'const a = 1;\nconst b = 2;\n');
  const out = await w.call('files.edit', { path: 'a.ts', old: 'const b = 2;', new: 'const b = 3;' });
  assert.equal(out.error, false, out.text);
  assert.equal(JSON.parse(out.text).replaced, 1);
  assert.equal(w.read(at), 'const a = 1;\nconst b = 3;\n');
});

test('files.edit: a text found twice is refused with its count, and the file stays as it was', async (t) => {
  const w = world(t);
  const at = w.file('b.txt', 'x = 1\ny = 2\nx = 1\n');
  const out = await w.call('files.edit', { path: at, old: 'x = 1', new: 'x = 9' });
  assert.equal(out.error, true);
  assert.match(out.text, /found 2 times/);
  assert.equal(w.read(at), 'x = 1\ny = 2\nx = 1\n');
});

test('files.edit: a missing text, a missing file and old = new change nothing', async (t) => {
  const w = world(t);
  const at = w.file('c.txt', 'hello\n');
  const miss = await w.call('files.edit', { path: at, old: 'Hello', new: 'Hi' });
  assert.equal(miss.error, true);
  assert.match(miss.text, /not found/);
  assert.equal((await w.call('files.edit', { path: 'nope.txt', old: 'a', new: 'b' })).error, true);
  const same = await w.call('files.edit', { path: at, old: 'hello', new: 'hello' });
  assert.equal(same.error, true);
  assert.match(same.text, /the same/);
  assert.equal(w.read(at), 'hello\n');
});

test('files.edit: all replaces every occurrence and says how many', async (t) => {
  const w = world(t);
  const at = w.file('d.txt', 'cat cat dog cat');
  const out = await w.call('files.edit', { path: at, old: 'cat', new: 'fox', all: true });
  assert.equal(out.error, false, out.text);
  assert.equal(JSON.parse(out.text).replaced, 3);
  assert.equal(w.read(at), 'fox fox dog fox');
});

test('files.edit: a CRLF file keeps CRLF, also when old and new are written with \\n; a BOM stays', async (t) => {
  const w = world(t);
  const at = w.file('e.cs', '﻿line one\r\nline two\r\nline three\r\n');
  const out = await w.call('files.edit', { path: at, old: 'line one\nline two', new: 'line 1\nline 2\nline 2b' });
  assert.equal(out.error, false, out.text);
  assert.equal(readFileSync(at).toString('utf8'), '﻿line 1\r\nline 2\r\nline 2b\r\nline three\r\n');
});

test('files.edit: a one-line old with a multi-line new in a CRLF file writes CRLF, no bare LF', async (t) => {
  const w = world(t);
  const at = w.file('crlf.py', 'a = 1\r\nb = 2\r\n');
  const out = await w.call('files.edit', { path: at, old: 'a = 1', new: 'a = 1\nc = 3' });
  assert.equal(out.error, false, out.text);
  assert.equal(readFileSync(at).toString('utf8'), 'a = 1\r\nc = 3\r\nb = 2\r\n');
});

test('files.edit: an old that starts with a line break takes the whole CRLF, never only its LF; mixed endings still match as written', async (t) => {
  const w = world(t);
  for (const [body, change, expected] of [
    ['alpha\r\nbeta\r\n', { old: '\nbeta', new: '\ngamma' }, 'alpha\r\ngamma\r\n'],
    ['alpha\r\nbeta\r\n', { old: '\n', new: ';', all: true }, 'alpha;beta;'],
    ['one\r\ntwo\nthree\n', { old: 'two\nthree', new: '2\n3' }, 'one\r\n2\r\n3\n'],
  ] as const) {
    const at = w.file('lead.txt', body);
    const out = await w.call('files.edit', { path: at, ...change });
    assert.equal(out.error, false, out.text);
    assert.equal(w.read(at), expected);
  }
});

test('files.edit: in a file with both line endings every match counts and is replaced; unrelated lines stay', async (t) => {
  const w = world(t);
  for (const [body, change, expected] of [
    ['a\nb|a\r\nb', { old: 'a\nb', new: 'done', all: true }, 'done|done'],
    ['keep\r\na\nb\nmid\na\r\nb\r\nend\n', { old: 'a\r\nb', new: 'x$&\ny', all: true }, 'keep\r\nx$&\r\ny\nmid\nx$&\r\ny\r\nend\n'],
    ['q\r\n\r\nq\n\nq', { old: '\nq', new: '\np', all: true }, 'q\r\n\r\np\n\r\np'],
  ] as const) {
    const at = w.file('mixed.txt', body);
    const out = await w.call('files.edit', { path: at, ...change });
    assert.equal(out.error, false, out.text);
    assert.equal(w.read(at), expected);
    assert.equal(JSON.parse(out.text).replaced, 2);
  }
  const at = w.file('two.txt', 'a\nb|a\r\nb');
  assert.match((await w.call('files.edit', { path: at, old: 'a\nb', new: 'done' })).text, /found 2 times/);
  assert.equal(w.read(at), 'a\nb|a\r\nb');
  const long = 'a long line\n'.repeat(20_000); // far past what a RegExp pattern takes
  const big = w.file('big.txt', long.replace(/\n/g, '\r\n'));
  assert.equal((await w.call('files.edit', { path: big, old: long, new: 'short\n' })).error, false);
  assert.equal(w.read(big), 'short\r\n');
});
test('files.edit: old that differs only in spaces is not applied; the error shows the real lines with their numbers', async (t) => {
  const w = world(t);
  const at = w.file('near.ts', 'function f() {\n    if (x) {\n        go();\n    }\n}\n');
  const out = await w.call('files.edit', { path: at, old: 'if (x) {\n  go();', new: 'if (y) {\n  go();' });
  assert.equal(out.error, true);
  assert.match(out.text, /not found/);
  assert.match(out.text, /lines 2-3, which read \(number: line\):\n2: {5}if \(x\) \{\n3: {9}go\(\);$/);
  assert.equal(w.read(at), 'function f() {\n    if (x) {\n        go();\n    }\n}\n');
  assert.doesNotMatch((await w.call('files.edit', { path: at, old: 'nowhere', new: 'x' })).text, /Only spaces differ/);
});

test('files.edit: edits apply in order and are written once; one failing edit writes nothing and is named', async (t) => {
  const w = world(t);
  const at = w.file('multi.txt', 'one\ntwo\nthree\n');
  const ok = await w.call('files.edit', { path: at, edits: [{ old: 'one', new: 'uno' }, { old: 'uno\ntwo', new: 'uno\ndos' }, { old: 'e', new: 'E', all: true }] });
  assert.equal(ok.error, false, ok.text);
  assert.equal(JSON.parse(ok.text).replaced, 4);
  assert.equal(w.read(at), 'uno\ndos\nthrEE\n');
  const bad = await w.call('files.edit', { path: at, edits: [{ old: 'uno', new: '1' }, { old: 'missing', new: 'x' }] });
  assert.equal(bad.error, true);
  assert.match(bad.text, /edit 2 of 2: old was not found/);
  assert.equal(w.read(at), 'uno\ndos\nthrEE\n');
  assert.match((await w.call('files.edit', { path: at })).text, /old and new, or edits/);
});

test('files.read: a file that is not UTF-8 is refused with a hint that keeps its encoding, not garbled', async (t) => {
  const w = world(t);
  const at = path.join(path.dirname(w.file('x', '')), 'latin1.csv');
  writeFileSync(at, Buffer.from('Gr\xfc\xdfe;M\xfcnchen\n', 'latin1'));
  const out = await w.call('files.read', { path: at });
  assert.equal(out.error, true);
  assert.match(out.text, /not UTF-8 text.*shell command that keeps its encoding/);
  const utf8 = w.file('ok.txt', '﻿Grüße\n');
  assert.match((await w.call('files.read', { path: utf8 })).text, /^﻿Grüße/);
});

test('files.edit: a file that is not UTF-8 text is refused untouched', async (t) => {
  const w = world(t);
  const at = path.join(path.dirname(w.file('x', '')), 'f.bin');
  const bytes = Buffer.from([0x61, 0xff, 0x62]);
  writeFileSync(at, bytes);
  const out = await w.call('files.edit', { path: at, old: 'a', new: 'c' });
  assert.equal(out.error, true);
  assert.match(out.text, /not UTF-8/);
  assert.deepEqual(readFileSync(at), bytes);
});

test('files.edit: Undo file changes puts the version before the task back', async (t) => {
  const w = world(t);
  const at = w.file('g.md', '# Title\nold text\n');
  assert.equal((await w.call('files.edit', { path: at, old: 'old text', new: 'new text' })).error, false);
  assert.equal((await w.call('files.edit', { path: at, old: '# Title', new: '# Other' })).error, false);
  assert.equal(w.read(at), '# Other\nnew text\n');
  const undo = await w.call('files.undo', {});
  assert.equal(undo.error, false, undo.text);
  assert.match(undo.text, /RESTORED/);
  assert.equal(w.read(at), '# Title\nold text\n');
});

test('files.edit: an old with two overlapping places is not unique – refused untouched; all replaces as before', async (t) => {
  const w = world(t);
  for (const [body, old] of [['ababa', 'aba'], ['a\n---\n---\n---\nb', '---\n---']] as const) {
    const at = w.file('overlap.md', body);
    const out = await w.call('files.edit', { path: at, old, new: 'X' });
    assert.equal(out.error, true, `${JSON.stringify(body)} was written: ${JSON.stringify(w.read(at))}`);
    assert.match(out.text, /No change: old was found/);
    assert.equal(w.read(at), body);
    const all = await w.call('files.edit', { path: at, old, new: 'X', all: true });
    assert.equal(JSON.parse(all.text).replaced, 1);
    assert.equal(w.read(at), body.replace(old, 'X'));
  }
});
