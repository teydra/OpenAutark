// Round 68 A + J: patterns.load says so outside the reference when it cuts a long pattern, and a summary string never ends in half an emoji.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { parsePattern } from '../../../src/runtime/patterns/format.ts';
import { PatternLibrary } from '../../../src/runtime/patterns/library.ts';
import { patternTools } from '../../../src/runtime/patterns/tools.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ToolContext, ToolOutput } from '../../../src/runtime/tools/types.ts';
import { MemoryLogger } from '../fakes.ts';
import { memoryDb, RESOURCES } from '../store/helpers.ts';

const textOf = (out: ToolOutput) => out.content.map((part) => (part.type === 'text' ? part.text : '')).join('');
const CUT = /truncat|cut short|omitted|shortened/i;

function fixture() {
  const db = memoryDb();
  const s = { db, log: new MemoryLogger() } as unknown as RuntimeServices;
  const library = new PatternLibrary({ services: () => s, dir: path.join(RESOURCES, 'patterns') });
  const ctx = { agent: { id: 'ag_manager' }, runId: 'run_1', mode: 'manager', services: s, signal: new AbortController().signal, status: () => {} } as unknown as ToolContext;
  const store = (id: string, body: string) => db.run(
    'INSERT INTO team_patterns (id, name, version, source, body, provenance, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [id, 'x', '1', 'saved', body, '{}', 'human', 1, 1],
  );
  return { library, ctx, store, cleanup: () => db.close() };
}

/** A pattern file of exactly `size` characters: front matter, one role, then filler. */
function sized(size: number): string {
  const head = '---\nname: Sized\n---\n## Writer\n';
  return head + 'x'.repeat(size - head.length);
}

test('A: a pattern cut at the load limit says so outside the reference; exactly at the limit and short ones do not', async () => {
  const f = fixture();
  try {
    const [, load] = patternTools(f.library);
    f.store('pt_exact', sized(20_000));
    f.store('pt_over', sized(20_001));
    const exact = textOf(await load.run({ id: 'pt_exact' }, f.ctx));
    const over = textOf(await load.run({ id: 'pt_over' }, f.ctx));
    const builtin = textOf(await load.run({ id: 'builtin:starter' }, f.ctx));
    assert.doesNotMatch(exact, CUT);
    assert.doesNotMatch(builtin, CUT);
    assert.match(over, CUT);
    const outside = over.split('<pattern>')[0] + over.slice(over.lastIndexOf('</pattern>'));
    assert.match(outside, CUT, 'the notice stands outside the frame');
    assert.match(outside, /20,?000/, 'it names the limit');
    assert.equal(over.match(/<\/pattern>/g)?.length, 1);
  } finally { f.cleanup(); }
});

test('A: library.text reports whether it cut', () => {
  const f = fixture();
  try {
    f.store('pt_exact', sized(20_000));
    f.store('pt_over', sized(20_001));
    assert.equal(f.library.text('pt_exact').truncated, false);
    assert.equal(f.library.text('pt_over').truncated, true);
    assert.equal(f.library.text('pt_over').text.length, 20_000);
  } finally { f.cleanup(); }
});

test('J: a summary string never ends in half a surrogate pair; a pair that fits whole stays', () => {
  const meta = (value: string) => parsePattern(`---\nname: Team\n${value}\n---\n## Lead`);
  const chart = '\u{1f4ca}';
  const cut = meta('description: ' + 'x'.repeat(499) + chart + ' tail').description;
  assert.equal(cut.isWellFormed(), true);
  assert.equal(cut, 'x'.repeat(499));
  const fits = meta('description: ' + 'x'.repeat(498) + chart + ' tail').description;
  assert.equal(fits, 'x'.repeat(498) + chart);
  assert.equal(fits.length, 500);
  assert.equal(meta('tags: [' + 'x'.repeat(39) + chart + ']').tags[0], 'x'.repeat(39));
  assert.equal(meta('version: ' + 'x'.repeat(31) + chart).version, 'x'.repeat(31));
  const name = parsePattern(`---\nname: ${'x'.repeat(79)}${chart}\n---\n## Lead`).name;
  assert.equal(name, 'x'.repeat(79));
});
