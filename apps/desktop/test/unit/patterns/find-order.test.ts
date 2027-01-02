// Round 68 B + I: agents.templates (patterns.find until 0.3.70) lists an exact name match before partial hits, and a name or tag with the same letters in another Unicode form (é vs e + combining accent) still matches.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { PatternLibrary } from '../../../src/runtime/patterns/library.ts';
import { exampleTeams } from '../../../src/runtime/patterns/tools.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { MemoryLogger } from '../fakes.ts';
import { memoryDb, RESOURCES } from '../store/helpers.ts';

function fixture() {
  const db = memoryDb();
  const s = { db, log: new MemoryLogger() } as unknown as RuntimeServices;
  const library = new PatternLibrary({ services: () => s, dir: path.join(RESOURCES, 'patterns') });
  let n = 0;
  /** Saves a pattern; later saves are newer, and the library lists newer ones first. */
  const store = (name: string, meta = '') => db.run(
    'INSERT INTO team_patterns (id, name, version, source, body, provenance, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [`pt_${++n}`, name, '1', 'saved', `---\nname: ${name}\n${meta}\n---\n## Lead`, '{}', 'human', 100 + n, 100 + n],
  );
  const search = async (query?: string) => exampleTeams(library, query).patterns;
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
