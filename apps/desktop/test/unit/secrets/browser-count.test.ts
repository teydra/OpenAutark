// The login count of the scan list (browser-count.ts): it works on a private copy that is gone afterwards – also when the copy is
// no database, and then the answer is "cannot be counted", never an error. Fixtures are temp folders, no real browser.
// Owns: these assertions only. Never: a real browser or password.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';
import { browserTmpDir } from '../../../src/runtime/secrets/browser-copy.ts';
import { countLogins } from '../../../src/runtime/secrets/browser-count.ts';
import type { FoundSource } from '../../../src/runtime/secrets/browser-scan.ts';

const source = (loginData: string): FoundSource => ({ id: 'chrome:Default', browser: 'chrome', label: 'Chrome', method: 'direct', loginData });

test('the count leaves no copy behind: after a count, and after a Login Data that cannot be opened (the answer is then undefined)', async () => {
  const base = mkdtempSync(path.join(os.tmpdir(), 'autark-test-count-'));
  try {
    const tmp = browserTmpDir(base);
    const good = path.join(base, 'good');
    const db = new DatabaseSync(good);
    db.exec("CREATE TABLE logins (blacklisted_by_user INTEGER, password_value BLOB); INSERT INTO logins VALUES (0, x'01'), (0, x'02'), (1, x'03')");
    db.close();
    assert.equal(await countLogins(source(good), tmp), 2);
    assert.deepEqual(readdirSync(tmp), []);
    const garbage = path.join(base, 'garbage');
    writeFileSync(garbage, 'not a database '.repeat(200));
    assert.equal(await countLogins(source(garbage), tmp), undefined);
    assert.deepEqual(readdirSync(tmp), []);
  } finally { rmSync(base, { recursive: true, force: true }); }
});
