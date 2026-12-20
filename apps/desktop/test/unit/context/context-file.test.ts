// context.md (CEO 15.12.2026): one appended file per agent with its whole context – appended, never rewritten; the system
// prompt again only when it changed; bounded by dropping whole blocks from the front; never creates the folder, never throws.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { tempDir } from '../store/helpers.ts';
import { appendContext, recordRequest, CONTEXT_FILE, CONTEXT_MAX } from '../../../src/runtime/context/context-file.ts';

const at = Date.UTC(2026, 11, 15, 19, 11);

test('two turns append; the system prompt appears once while unchanged and again after it changed', (t) => {
  const dir = tempDir('wf-context-');
  t.after(() => dir.cleanup());
  mkdirSync(path.join(dir.dir, 'agents', 'ag_tom'), { recursive: true });
  const file = path.join(dir.dir, 'agents', 'ag_tom', CONTEXT_FILE);
  const turn = (system: string, input: string, answer: string) => {
    appendContext(dir.dir, 'ag_tom', { kind: 'system prompt', at, zone: 'Europe/Vienna', text: system });
    appendContext(dir.dir, 'ag_tom', { kind: 'input', at, zone: 'Europe/Vienna', facts: ['claude:opus', 'message', 'c_1'], text: input });
    appendContext(dir.dir, 'ag_tom', { kind: 'answer', at, zone: 'Europe/Vienna', text: answer });
  };
  turn('SYSTEM A', 'hello', 'hi');
  const first = readFileSync(file, 'utf8');
  assert.match(first, /^----- system prompt · 2026-12-15 20:11 · [0-9a-f]{12}\nSYSTEM A\n\n----- input · 2026-12-15 20:11 · claude:opus · message · c_1\nhello\n\n----- answer · 2026-12-15 20:11\nhi\n$/);
  turn('SYSTEM A', 'again', 'ok');
  const second = readFileSync(file, 'utf8');
  assert.ok(second.startsWith(first), 'appended, not rewritten');
  assert.equal(second.match(/^----- system prompt/gm)?.length, 1);
  turn('SYSTEM B', 'changed', 'fine');
  const third = readFileSync(file, 'utf8');
  assert.ok(third.startsWith(second));
  assert.equal(third.match(/^----- system prompt/gm)?.length, 2);
  assert.ok(third.includes('\nSYSTEM B\n'));
});

test('turns from before a fresh start stand under their role ahead of the turn; without them an input has no role lines', (t) => {
  const dir = tempDir('wf-context-');
  t.after(() => dir.cleanup());
  mkdirSync(path.join(dir.dir, 'agents', 'ag_tom'), { recursive: true });
  const file = path.join(dir.dir, 'agents', 'ag_tom', CONTEXT_FILE);
  const record = (patch: Partial<Parameters<typeof recordRequest>[2]>) => recordRequest(dir.dir, 'ag_tom', { at, zone: 'Europe/Vienna', facts: ['claude:opus'], system: { stable: 'SYSTEM', volatile: 'NOW' }, input: [{ type: 'text', text: 'hello' }], ...patch }, (text) => text.replaceAll('hunter2', '[masked]'));
  record({ earlier: [{ role: 'user', text: 'the code is hunter2' }, { role: 'assistant', text: 'noted' }] });
  const first = readFileSync(file, 'utf8');
  assert.ok(first.endsWith('--- user ---\nthe code is [masked]\n\n--- assistant ---\nnoted\n\n--- user ---\n\n<live>\nNOW\n</live>\n\nhello\n'), first);
  record({});
  assert.ok(readFileSync(file, 'utf8').slice(first.length).endsWith('claude:opus\n<live>\nNOW\n</live>\n\nhello\n'));
});

test('past the bound whole blocks leave from the front; no folder, no file; never throws', (t) => {
  const dir = tempDir('wf-context-');
  t.after(() => dir.cleanup());
  appendContext(dir.dir, 'ag_gone', { kind: 'input', at, text: 'x' });
  assert.equal(existsSync(path.join(dir.dir, 'agents', 'ag_gone')), false, 'the agent folder is never created');
  appendContext(undefined, 'ag_gone', { kind: 'input', at, text: 'x' });
  appendContext(dir.dir, '../escape', { kind: 'input', at, text: 'x' });
  mkdirSync(path.join(dir.dir, 'agents', 'ag_big'), { recursive: true });
  const big = 'y'.repeat(CONTEXT_MAX / 3);
  for (let i = 0; i < 5; i += 1) appendContext(dir.dir, 'ag_big', { kind: 'input', at, text: `${i}${big}` });
  const text = readFileSync(path.join(dir.dir, 'agents', 'ag_big', CONTEXT_FILE), 'utf8');
  assert.ok(Buffer.byteLength(text) <= CONTEXT_MAX);
  assert.ok(text.startsWith('----- input · '), 'it starts at a whole block');
  assert.deepEqual(text.match(/^----- input · .*\n(\d)/gm)?.map((line) => line.at(-1)), ['3', '4'], 'the newest blocks stay');
});
