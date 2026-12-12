import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate, SCHEMA_VERSION } from '../../../src/runtime/db/migrate.ts';
import { openDatabase, storedSchema } from '../../../src/runtime/db/upgrade.ts';
import { MemoryLogger } from '../fakes.ts';
import { tempDir } from '../store/helpers.ts';

function seedAgents(file: string, ids: string[]): void {
  const db = new Db(file);
  try {
    migrate(db);
    for (const id of ids) {
      db.run('INSERT INTO agents (id, name, avatar, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
        [id, id, '', 'human', 0, 0]);
    }
  } finally { db.close(); }
}

test('a startup with an already-current schema removes last-prompt.md and last-run.md directly in the agent folders, nothing else, through no link', () => {
  const temp = tempDir('wf-old-turn-');
  try {
    const data = path.join(temp.dir, 'data');
    const at = (...parts: string[]) => path.join(data, 'agents', ...parts);
    const outside = path.join(temp.dir, 'outside');
    for (const dir of [at('tom', 'sub'), at('mara'), at('dir', 'last-run.md'), at('unrelated'), outside]) mkdirSync(dir, { recursive: true });
    const gone = [at('tom', 'last-prompt.md'), at('tom', 'last-run.md'), at('mara', 'last-prompt.md'), at('mara', 'last-run.md')];
    const kept = [at('tom', 'last-prompt.md.bak'), at('tom', 'notes.md'), at('tom', 'sub', 'last-run.md'), at('last-run.md'), at('unrelated', 'last-prompt.md'), at('unrelated', 'last-run.md'), path.join(outside, 'last-prompt.md')];
    for (const file of [...gone, ...kept]) writeFileSync(file, 'x');
    symlinkSync(outside, at('linked'), 'junction'); // a junction on Windows, a symlink elsewhere

    const file = path.join(data, 'workforce.db');
    seedAgents(file, ['tom', 'mara', 'dir', 'linked']);

    const log = new MemoryLogger();
    const opened = openDatabase({ file, dataDir: data, version: '9.0.0', log });
    try { assert.equal(storedSchema(opened), SCHEMA_VERSION); } finally { opened.close(); }
    for (const left of gone) assert.equal(existsSync(left), false, left);
    for (const stays of kept) assert.equal(existsSync(stays), true, stays);
    assert.equal(existsSync(at('dir', 'last-run.md')), true, 'a folder of that name stays');

    const listing = () => ['tom', 'mara', 'dir'].map((name) => readdirSync(at(name)).sort());
    const afterCleanup = listing();
    openDatabase({ file, dataDir: data, version: '9.0.0', log }).close();
    assert.deepEqual(listing(), afterCleanup, 'the second start has no files left to remove');
    assert.equal(existsSync(path.join(data, 'backups')), false, 'no pre-upgrade backup for an unchanged schema');
    assert.equal(log.entries.filter((entry) => entry.level === 'warn').length, 0);
  } finally { temp.cleanup(); }
});

test('startup leaves a linked agents root alone and accepts a missing agents root', () => {
  const temp = tempDir('wf-old-turn-root-');
  try {
    const linked = path.join(temp.dir, 'linked-company');
    const empty = path.join(temp.dir, 'empty-company');
    const outside = path.join(temp.dir, 'other-agents');
    for (const dir of [linked, empty, path.join(outside, 'tom')]) mkdirSync(dir, { recursive: true });
    const stays = path.join(outside, 'tom', 'last-run.md');
    writeFileSync(stays, 'untouched');
    symlinkSync(outside, path.join(linked, 'agents'), 'junction');
    seedAgents(path.join(linked, 'workforce.db'), ['tom']);
    const log = new MemoryLogger();
    for (const dataDir of [linked, empty]) {
      openDatabase({ file: path.join(dataDir, 'workforce.db'), dataDir, version: '9.0.0', log }).close();
    }
    assert.equal(existsSync(stays), true);
    assert.equal(log.entries.filter((entry) => entry.level === 'warn').length, 0);
  } finally { temp.cleanup(); }
});

test('startup skips cleanup when a parent of the company directory is a link', () => {
  const temp = tempDir('wf-old-turn-ancestor-');
  try {
    const actual = path.join(temp.dir, 'actual');
    const company = path.join(actual, 'nested', 'company');
    const agent = path.join(company, 'agents', 'tom');
    mkdirSync(agent, { recursive: true });
    const files = ['last-prompt.md', 'last-run.md'].map((name) => path.join(agent, name));
    for (const file of files) writeFileSync(file, 'untouched');
    seedAgents(path.join(company, 'workforce.db'), ['tom']);
    const alias = path.join(temp.dir, 'alias');
    symlinkSync(actual, alias, 'junction');
    const dataDir = path.join(alias, 'nested', 'company');
    openDatabase({ file: path.join(dataDir, 'workforce.db'), dataDir, version: '9.0.0' }).close();
    for (const file of files) assert.equal(existsSync(file), true, file);
  } finally { temp.cleanup(); }
});
