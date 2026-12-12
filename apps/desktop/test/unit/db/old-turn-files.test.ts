import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate, SCHEMA_VERSION } from '../../../src/runtime/db/migrate.ts';
import { openDatabase } from '../../../src/runtime/db/upgrade.ts';
import { MemoryLogger } from '../fakes.ts';
import { tempDir } from '../store/helpers.ts';

test('the update of older data removes last-prompt.md and last-run.md directly in the agent folders, nothing else, through no link', () => {
  const temp = tempDir('wf-old-turn-');
  try {
    const data = path.join(temp.dir, 'data');
    const at = (...parts: string[]) => path.join(data, 'agents', ...parts);
    const outside = path.join(temp.dir, 'outside');
    for (const dir of [at('tom', 'sub'), at('mara'), at('dir', 'last-run.md'), outside]) mkdirSync(dir, { recursive: true });
    const gone = [at('tom', 'last-prompt.md'), at('tom', 'last-run.md'), at('mara', 'last-prompt.md'), at('mara', 'last-run.md')];
    const kept = [at('tom', 'last-prompt.md.bak'), at('tom', 'notes.md'), at('tom', 'sub', 'last-run.md'), at('last-run.md'), path.join(outside, 'last-prompt.md')];
    for (const file of [...gone, ...kept]) writeFileSync(file, 'x');
    symlinkSync(outside, at('linked'), 'junction'); // a junction on Windows, a symlink elsewhere

    const file = path.join(data, 'workforce.db');
    const older = new Db(file);
    migrate(older, { until: SCHEMA_VERSION - 1 });
    older.close();

    const log = new MemoryLogger();
    openDatabase({ file, dataDir: data, version: '9.0.0', log }).close();
    for (const left of gone) assert.equal(existsSync(left), false, left);
    for (const stays of kept) assert.equal(existsSync(stays), true, stays);
    assert.equal(existsSync(at('dir', 'last-run.md')), true, 'a folder of that name stays');

    writeFileSync(gone[0]!, 'x');
    openDatabase({ file, dataDir: data, version: '9.0.0', log }).close(); // the next start: nothing to update
    assert.equal(existsSync(gone[0]!), true);
    assert.equal(log.entries.filter((entry) => entry.level === 'warn').length, 0);
  } finally { temp.cleanup(); }
});
