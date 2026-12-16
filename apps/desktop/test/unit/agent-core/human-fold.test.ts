// Upgrade: a HUMAN.md of an earlier version lands in SYSTEM.md once and is renamed HUMAN.md.migrated (agent-core/service.ts).
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { coreFixture } from './fixture.ts';

test('HUMAN.md moves into SYSTEM.md once; a second start changes nothing', () => {
  const f = coreFixture();
  try {
    f.org.setCoreFiles(f.core);
    const wes = f.org.create({ name: 'Wes', instructions: 'I keep the books.', createdBy: 'human' });
    const human = path.join(f.core.folder(wes.id), 'HUMAN.md');
    writeFileSync(human, 'No calls before 10:00.\r\nPrices in NOK.\r\n');
    const wanted = 'I keep the books.\n\n## From the person (was HUMAN.md)\n\nNo calls before 10:00.\nPrices in NOK.\n';
    f.core.start();
    assert.equal(readFileSync(f.file(wes.id), 'utf8'), wanted);
    assert.equal(existsSync(human), false);
    assert.equal(existsSync(`${human}.migrated`), true);
    f.restart().start();
    assert.equal(readFileSync(f.file(wes.id), 'utf8'), wanted);
    writeFileSync(human, 'Prices in NOK.\n'); // synced again from a PC that had not moved it yet
    f.restart().start();
    assert.equal(readFileSync(f.file(wes.id), 'utf8'), wanted);
    assert.equal(existsSync(human), false);
  } finally { f.cleanup(); }
});
