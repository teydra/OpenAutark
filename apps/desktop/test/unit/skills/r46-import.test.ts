// A library import keeps local work (research round 46, D E G): a companion written while the library's file loads stays,
// a file or folder in the way of one companion does not stop the others, and every distinct source stays in derived-from.
// Owns: these assertions. Never: the network or a model.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { derivedFromFile, SkillLibrary } from '../../../src/runtime/skills/service.ts';
import { keepFiles } from '../../../src/runtime/tools/builtin/skills.ts';
import { ManualClock } from '../fakes.ts';

function temp() {
  const dir = mkdtempSync(path.join(tmpdir(), 'wf-r46-'));
  return { dir, done: () => rmSync(dir, { recursive: true, force: true }) };
}
const read = (dir: string, file: string) => readFileSync(path.join(dir, file), 'utf8');

test('keepFiles: a file written while the library\'s one loads stays mine and is answered as not written', async () => {
  const t = temp();
  try {
    const kept = await keepFiles(['guide.md', 'fill.py'], async (file) => { writeFileSync(path.join(t.dir, file), 'My notes'); return 'Upstream'; }, t.dir, true);
    assert.deepEqual([read(t.dir, 'guide.md'), read(t.dir, 'fill.py')], ['My notes', 'My notes']);
    assert.deepEqual(kept, { carried: [], sha256: {}, leftOut: [{ file: 'guide.md', why: 'not written' }, { file: 'fill.py', why: 'not written' }] });
  } finally { t.done(); }
});

test('keepFiles: a companion that cannot be written is listed and the others still come', async () => {
  const t = temp();
  try {
    writeFileSync(path.join(t.dir, 'docs'), 'My local file'); // in the way of the folder docs/
    const kept = await keepFiles(['before.txt', 'docs/inside.txt', 'sheet.md', 'after.txt'], async (file) => {
      if (file === 'sheet.md') mkdirSync(path.join(t.dir, file)); // a folder where the file would go
      return 'Example';
    }, t.dir, false);
    assert.deepEqual(kept.carried, ['before.txt', 'after.txt']);
    assert.deepEqual(kept.leftOut, [{ file: 'docs/inside.txt', why: 'not written' }, { file: 'sheet.md', why: 'not written' }]);
    assert.deepEqual([read(t.dir, 'docs'), read(t.dir, 'after.txt')], ['My local file', 'Example']);
  } finally { t.done(); }
});

test('derived-from: the twenty-first source stays, and so does the first', () => {
  const t = temp();
  try {
    const skills = new SkillLibrary({ paths: { workspace: path.join(t.dir, 'ws'), resources: path.join(t.dir, 'res') }, clock: new ManualClock(), home: '' });
    const source = (n: number) => `library:source${n}@123456789abc`;
    const all = Array.from({ length: 21 }, (_, i) => source(i + 1));
    const save = (derivedFrom?: string[]) => skills.save({ name: 'layout', description: 'Use', body: 'Steps.', ownerAgentId: 'ag_a', derivedFrom });
    let info = save();
    for (const item of all) info = save([item]);
    assert.deepEqual(derivedFromFile(path.join(info.path, 'SKILL.md')), all);
    // a linked skill's own link stands first and takes no other source's place
    const link = 'https://github.com/acme/skills/tree/main/layout';
    const linked = skills.save({ name: 'layout-linked', description: 'Use', body: 'Linked.', ownerAgentId: 'ag_b', derivedFrom: all, linkedImport: { url: link, documents: [] } });
    const sources = derivedFromFile(path.join(linked.path, 'SKILL.md'));
    assert.deepEqual([sources.length, sources.slice(1)], [22, all]);
  } finally { t.done(); }
});
