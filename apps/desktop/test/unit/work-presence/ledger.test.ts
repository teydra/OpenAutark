// B-055 G (WORK-PRESENCE): the work ledger and its path rules (work-presence/ledger.ts, paths.ts):
//  - one key per file: absolute, resolved against the call's folder, case-folded with backslashes on Windows;
//  - a folder's files – never through another task's `.worktrees` copy; the short display form;
//  - the newest entry per file, agent and kind; the 2 h TTL (a running turn keeps its entries); the file bound;
//  - running turns from turnStarted/turnEnded; overlap notes for exactly the side whose turn the other's change fell in.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveFile } from '../../../src/runtime/work-presence/paths.ts';
import { MAX_FILES, WorkLedger, type WorkEntry } from '../../../src/runtime/work-presence/ledger.ts';

test('resolveFile: one key per file on Windows (case, slashes, relative to the folder, trailing separator); POSIX keeps case', () => {
  const a = resolveFile('C:/Work/Src/App.ts', 'C:\\Elsewhere', 'win32')!;
  const b = resolveFile('c:\\work\\src\\app.ts', 'C:\\Elsewhere', 'win32')!;
  const c = resolveFile('src\\App.ts', 'C:\\Work', 'win32')!;
  const d = resolveFile('./src/./x/../App.ts', 'c:\\WORK\\', 'win32')!;
  assert.equal(a.key, 'c:\\work\\src\\app.ts');
  assert.deepEqual([b.key, c.key, d.key], [a.key, a.key, a.key]);
  assert.equal(a.file, 'C:\\Work\\Src\\App.ts', 'the file keeps its spelling for display');
  assert.equal(resolveFile('C:\\Work\\src\\', 'C:\\', 'win32')!.key, 'c:\\work\\src');
  assert.equal(resolveFile('  ', 'C:\\Work', 'win32'), undefined);
  const posix = resolveFile('src/App.ts', '/work', 'linux')!;
  assert.equal(posix.key, '/work/src/App.ts');
  assert.notEqual(resolveFile('src/app.ts', '/work', 'linux')!.key, posix.key, 'POSIX paths are case-sensitive');
});

function setup() {
  let now = Date.UTC(2026, 9, 29, 12, 0, 0);
  const ledger = new WorkLedger(() => now);
  const entry = (agentId: string, file: string, kind: WorkEntry['kind'], runId: string, at = now): WorkEntry =>
    ({ ...resolveFile(file, '/work', 'linux')!, agentId, agentName: agentId === 'a' ? 'Ada' : 'Bob', runId, kind, at });
  return { ledger, entry, advance: (ms: number) => { now += ms; }, now: () => now };
}

test('ledger: the newest entry per file, agent and kind; an older one is ignored; changes vs reads', () => {
  const { ledger, entry, advance, now } = setup();
  ledger.record(entry('a', 'src/app.ts', 'edit', 'r1'));
  advance(1000);
  ledger.record(entry('a', 'src/app.ts', 'edit', 'r1'));
  ledger.record(entry('a', 'src/app.ts', 'edit', 'r0', now() - 5000)); // older: ignored
  ledger.record(entry('b', 'src/app.ts', 'read', 'r2'));
  assert.equal(ledger.size, 1);
  const changes = ledger.recentChanges();
  assert.equal(changes.length, 1, 'a read is no change');
  assert.equal(changes[0].at, now());
  assert.equal(changes[0].runId, 'r1');
  assert.deepEqual(ledger.recentChanges('a'), [], 'without the asking agent');
  assert.equal(changes[0].agentName, 'Ada');
  assert.deepEqual(ledger.touchedBy('b').map((item) => item.kind), ['read']);
});

test('ledger: at most MAX_FILES files – the least recently touched go first', () => {
  const { ledger, entry } = setup();
  for (let i = 0; i <= MAX_FILES; i++) ledger.record(entry('a', `f${i}.ts`, 'edit', 'r1'));
  assert.equal(ledger.size, MAX_FILES);
  const kept = new Set(ledger.touchedBy('a').map((item) => item.key));
  assert.equal(kept.has(resolveFile('f0.ts', '/work', 'linux')!.key), false, 'the first file went');
  assert.ok(kept.has(resolveFile(`f${MAX_FILES}.ts`, '/work', 'linux')!.key));
});

test('ledger: a finished turn leaves a note when another agent changed one of its files during it – once, for that side only', () => {
  const { ledger, entry, advance, now } = setup();
  ledger.turnStarted({ runId: 'ra', agentId: 'a', startedAt: now() });
  ledger.record(entry('a', 'src/app.ts', 'edit', 'ra'));
  advance(60_000);
  ledger.turnStarted({ runId: 'rb', agentId: 'b', startedAt: now() });
  ledger.record(entry('b', 'src/app.ts', 'write', 'rb'));
  ledger.record(entry('b', 'src/other.ts', 'edit', 'rb'));
  advance(60_000);
  const forBob = ledger.turnEnded('rb');
  assert.deepEqual(forBob, [], "Ada changed src/app.ts before Bob's turn started – Bob saw it");
  const forAda = ledger.turnEnded('ra');
  assert.deepEqual(forAda.map((note) => [note.byName, note.file]), [['Bob', '/work/src/app.ts']], 'only the shared file');
  assert.deepEqual(ledger.takeNotes('a').map((note) => note.byName), ['Bob']);
  assert.deepEqual(ledger.takeNotes('a'), [], 'said once');
  assert.deepEqual(ledger.turnEnded('unknown'), []);
});
