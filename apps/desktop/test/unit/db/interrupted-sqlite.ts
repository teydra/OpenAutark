import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

function committedRows(file: string): number {
  const db = new DatabaseSync(file);
  try {
    assert.equal(db.prepare('PRAGMA integrity_check').get()?.integrity_check, 'ok');
    return Number(db.prepare('SELECT count(*) AS n FROM recovery_probe WHERE value = 1').get()?.n);
  } finally { db.close(); }
}

/** Exit without closing SQLite, with either committed WAL frames or spilled uncommitted pages. */
export function interruptWriter(file: string, mode: 'WAL' | 'DELETE'): () => void {
  const child = spawnSync(process.execPath, ['--input-type=module', '--eval', `
    import { DatabaseSync } from 'node:sqlite';
    const db = new DatabaseSync(process.argv[1]);
    db.exec("PRAGMA journal_mode=DELETE; PRAGMA cache_size=5; PRAGMA synchronous=FULL");
    db.exec("CREATE TABLE recovery_probe(value INTEGER, padding BLOB)");
    db.exec("WITH RECURSIVE seq(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM seq WHERE i<128) INSERT INTO recovery_probe SELECT ${mode === 'WAL' ? 0 : 1}, zeroblob(3000) FROM seq");
    db.exec("${mode === 'WAL'
      ? 'PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; UPDATE recovery_probe SET value=1'
      : 'BEGIN IMMEDIATE; UPDATE recovery_probe SET value=0'}");
    process.exit(78);
  `, file], { encoding: 'utf8', timeout: 15_000 });
  assert.equal(child.status, 78, child.error?.message ?? child.stderr);

  // Prove the main file alone would give the wrong answer without opening the active set.
  const detached = file + '.detached';
  copyFileSync(file, detached);
  try { assert.ok(committedRows(detached) < 128); }
  finally { rmSync(detached); }

  const suffixes = mode === 'WAL' ? ['', '-wal', '-shm'] : ['', '-journal'];
  const before = suffixes.map((suffix) => readFileSync(file + suffix));
  return () => {
    for (const [i, suffix] of suffixes.entries()) assert.deepEqual(readFileSync(file + suffix), before[i], suffix);
    assert.equal(committedRows(file), 128);
    for (const suffix of suffixes.slice(1)) assert.equal(existsSync(file + suffix), false);
  };
}

export function assertReplacement(file: string): void {
  for (const suffix of ['-journal', '-wal', '-shm']) assert.equal(existsSync(file + suffix), false);
  const db = new DatabaseSync(file);
  try {
    assert.equal(db.prepare('PRAGMA integrity_check').get()?.integrity_check, 'ok');
    assert.equal(db.prepare("SELECT 1 FROM sqlite_schema WHERE name='recovery_probe'").get(), undefined);
  } finally { db.close(); }
}
