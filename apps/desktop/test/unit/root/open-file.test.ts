// Einfach-Runde 2 point 10 (30.11.2026): root/open-file.ts – an open file read as a value keeps its last good state while
// an edit breaks it, names the problem once (log, STATUS.md list) and clears it when the file passes again; theme.css and
// an own prompt use it.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { jsonProblem, OpenFile, openFileProblems } from '../../../src/runtime/root/open-file.ts';
import { readTheme, THEME_MAX_BYTES } from '../../../src/runtime/root/theme.ts';
import { PromptTemplates } from '../../../src/runtime/context/templates.ts';
import { MemoryLogger } from '../fakes.ts';
import { tempDir } from '../store/helpers.ts';

const jsonFile = (file: string, log?: MemoryLogger, oneOff?: true) => new OpenFile<{ n: number }>({
  file, label: 'demo.json', limits: { maxBytes: 1024 }, empty: { n: 0 }, ...(log ? { log } : {}), ...(oneOff ? { oneOff } : {}),
  parse: (text) => { try { const value = JSON.parse(text) as { n: number }; return typeof value.n === 'number' ? { value } : { problem: '"n" must be a number' }; } catch (error) { return { problem: jsonProblem(error) }; } },
});

test('a broken edit keeps the last good value, names the problem once and clears it when the file passes again', (t) => {
  const temp = tempDir('wf-open-');
  t.after(temp.cleanup);
  const file = path.join(temp.dir, 'demo.json');
  const log = new MemoryLogger();
  let heard = 0;
  const off = openFileProblems.listen(() => { heard++; });
  t.after(off);
  const open = jsonFile(file, log);
  assert.deepEqual(open.read(), { value: { n: 0 } }, 'missing: the empty value, no problem');
  writeFileSync(file, '{ "n": 2 }');
  assert.deepEqual(open.read(), { value: { n: 2 }, text: '{ "n": 2 }' });
  writeFileSync(file, '{ "n": 3, }');
  const broken = open.read();
  assert.deepEqual(broken.value, { n: 2 }, 'the last good value stays');
  assert.ok(broken.problem && broken.text === undefined);
  open.read();
  assert.equal(heard, 1, 'told once, not per read');
  assert.equal(openFileProblems.list().filter((entry) => entry.label === 'demo.json').length, 1);
  assert.equal(log.entries.filter((entry) => entry.level === 'warn').length, 1);
  writeFileSync(file, '{ "n": 4 }');
  assert.deepEqual(open.read().value, { n: 4 });
  assert.equal(openFileProblems.list().some((entry) => entry.label === 'demo.json'), false);
  rmSync(file);
  assert.deepEqual(open.read().value, { n: 0 }, 'deleting it is a deliberate edit: the empty value');
});

test('a one-off read names nothing; a write guard that throws leaves the file as it is', (t) => {
  const temp = tempDir('wf-open-');
  t.after(temp.cleanup);
  const file = path.join(temp.dir, 'demo.json');
  writeFileSync(file, 'not json');
  const once = jsonFile(file, undefined, true);
  assert.ok(once.read().problem);
  assert.equal(openFileProblems.list().some((entry) => entry.label === 'demo.json'), false);
  writeFileSync(file, '{ "n": 1 }');
  const open = jsonFile(file);
  const read = open.read();
  writeFileSync(file, '{ "n": 9 }'); // an outside edit meanwhile
  assert.throws(() => open.write('{ "n": 2 }\n', () => { if (open.changedSince(read.text)) throw new Error('changed meanwhile'); }), /changed meanwhile/);
  assert.equal(readFileSync(file, 'utf8'), '{ "n": 9 }');
});

test('a JSON problem names the place, never the file content a newer engine quotes', () => {
  let error: unknown;
  try { JSON.parse('{ "token": "abc123secret", }'); } catch (caught) { error = caught; }
  const problem = jsonProblem(error);
  assert.doesNotMatch(problem, /abc123secret/);
  assert.ok(problem.length > 0);
});

test('theme.css: a file too large after a good one keeps the good CSS', (t) => {
  const temp = tempDir('wf-open-theme-');
  t.after(temp.cleanup);
  const file = path.join(temp.dir, 'theme.css');
  writeFileSync(file, 'body { color: red; }');
  assert.equal(readTheme(temp.dir), 'body { color: red; }');
  writeFileSync(file, 'x'.repeat(THEME_MAX_BYTES + 1));
  assert.equal(readTheme(temp.dir), 'body { color: red; }');
  assert.ok(openFileProblems.list().some((entry) => entry.label === 'theme.css'));
  writeFileSync(file, 'body { color: blue; }');
  assert.equal(readTheme(temp.dir), 'body { color: blue; }');
  assert.equal(openFileProblems.list().some((entry) => entry.label === 'theme.css'), false);
});

test('an own prompt that becomes unusable keeps its last good version, not the shipped one', (t) => {
  const temp = tempDir('wf-open-prompt-');
  t.after(temp.cleanup);
  const prompts = path.join(temp.dir, 'prompts');
  mkdirSync(prompts, { recursive: true });
  writeFileSync(path.join(prompts, 'identity.md'), 'My own identity.');
  const templates = new PromptTemplates(() => undefined, () => undefined, { data: () => temp.dir });
  assert.equal(templates.get('identity'), 'My own identity.');
  writeFileSync(path.join(prompts, 'identity.md'), Buffer.from([0x4d, 0x00, 0x79]));
  templates.invalidate('identity.md');
  assert.equal(templates.get('identity'), 'My own identity.');
  assert.ok(openFileProblems.list().some((entry) => entry.label === 'prompts/identity.md'));
});
