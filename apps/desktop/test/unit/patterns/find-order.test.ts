// Round 68 B + I: patterns.find lists an exact name match before partial hits, and a name or tag with the same letters in another Unicode form (é vs e + combining accent) still matches.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { PatternLibrary } from '../../../src/runtime/patterns/library.ts';
import { patternTools } from '../../../src/runtime/patterns/tools.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ToolContext, ToolOutput } from '../../../src/runtime/tools/types.ts';
import { MemoryLogger } from '../fakes.ts';
import { memoryDb, RESOURCES } from '../store/helpers.ts';

const textOf = (out: ToolOutput) => out.content.map((part) => (part.type === 'text' ? part.text : '')).join('');

function fixture() {
  const db = memoryDb();
  const s = { db, log: new MemoryLogger() } as unknown as RuntimeServices;
  const library = new PatternLibrary({ services: () => s, dir: path.join(RESOURCES, 'patterns') });
  const ctx = { agent: { id: 'ag_manager' }, runId: 'run_1', mode: 'manager', services: s, signal: new AbortController().signal, status: () => {} } as unknown as ToolContext;
  let n = 0;
  /** Saves a pattern; later saves are newer, and the library lists newer ones first. */
  const store = (name: string, meta = '') => db.run(
    'INSERT INTO team_patterns (id, name, version, source, body, provenance, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [`pt_${++n}`, name, '1', 'saved', `---\nname: ${name}\n${meta}\n---\n## Lead`, '{}', 'human', 100 + n, 100 + n],
  );
  const [find] = patternTools(library);
  const search = async (query?: string) => (JSON.parse(textOf(await find.run(query === undefined ? {} : { query }, ctx))) as { patterns: { id: string; name: string }[] }).patterns;
  return { store, search, cleanup: () => db.close() };
}

test('B: the exact team name comes first even behind thirty newer partial matches; same-name teams keep their order', async () => {
  const f = fixture();
  try {
    f.store('Falcon');
    f.store('Falcon');
    for (let i = 0; i < 30; i++) f.store(`Falcon ${i}`);
    const hits = await f.search('Falcon');
    assert.equal(hits.length, 30);
    assert.deepEqual(hits.slice(0, 2).map((p) => p.id), ['pt_2', 'pt_1']);
    assert.equal(hits[2]!.name, 'Falcon 29');
    assert.deepEqual((await f.search('  falcon  ')).slice(0, 2).map((p) => p.id), ['pt_2', 'pt_1']);
    assert.equal((await f.search('Falcon 7'))[0]!.name, 'Falcon 7');
  } finally { f.cleanup(); }
});

test('B: an empty query and a query without an exact name keep the listing order', async () => {
  const f = fixture();
  try {
    f.store('Alpha');
    f.store('Beta');
    const all = (await f.search()).filter((p) => p.id.startsWith('pt_')).map((p) => p.name);
    assert.deepEqual(all, ['Beta', 'Alpha']);
    assert.deepEqual((await f.search('')).filter((p) => p.id.startsWith('pt_')).map((p) => p.name), ['Beta', 'Alpha']);
    f.store('Alpha Two');
    assert.deepEqual((await f.search('alpha')).map((p) => p.name), ['Alpha', 'Alpha Two']);
  } finally { f.cleanup(); }
});

test('I: an accented name matches in either Unicode form, keeps its own spelling, and so does a tag', async () => {
  const f = fixture();
  try {
    const decomposed = 'Cafe\u0301 Nord';
    f.store(decomposed);
    f.store('Plain', 'tags: [Cr\u00e8me]');
    const composed = await f.search('Caf\u00e9 Nord');
    assert.equal(composed.length, 1);
    assert.equal(composed[0]!.name, decomposed);
    f.store('Caf\u00e9 Sud');
    assert.deepEqual((await f.search('Cafe\u0301 Sud')).map((p) => p.name), ['Caf\u00e9 Sud']);
    assert.equal((await f.search('Cre\u0300me')).length, 1);
  } finally { f.cleanup(); }
});
