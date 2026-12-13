// Pause real replacement calls at filesystem boundaries, without production test hooks.
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import { Db } from '../../../src/runtime/db/database.ts';
import { applyPendingRestore } from '../../../src/runtime/portability/restore.ts';
import { BootJournal } from '../../../src/runtime/repair/journal.ts';
import { RepairService } from '../../../src/runtime/repair/service.ts';

const [dir, entry, mode] = process.argv.slice(2);
const live = path.join(dir, 'workforce.db');
const manifest = entry === 'restore' ? 'manifest.json' : 'copy.json';
const seen = new Set();
function pause(stage) {
  if (mode === 'attempt' || seen.has(stage)) return;
  seen.add(stage);
  fs.writeFileSync(path.join(dir, stage + '.ready'), '');
  const end = Date.now() + 15000;
  while (!fs.existsSync(path.join(dir, stage))) {
    if (Date.now() > end) throw new Error('Parent did not resume ' + stage);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
  }
}
const { readFileSync, renameSync } = fs;
fs.readFileSync = (file, ...args) => {
  if (path.basename(String(file)) === manifest) pause('validation');
  return readFileSync(file, ...args);
};
fs.renameSync = (from, to) => {
  renameSync(from, to);
  if (from === live) pause('moved');
};
for (const method of ['copyFileSync', 'cpSync']) {
  const copy = fs[method];
  fs[method] = (from, to, ...args) => {
    copy(from, to, ...args);
    if (to === live) pause('promoted');
  };
}
syncBuiltinESMExports();

try {
  if (mode === 'reader' || mode === 'writer') {
    const db = new Db(live, { readonly: mode === 'reader' });
    pause(mode);
    db.close();
  } else if (entry === 'restore') {
    if (!applyPendingRestore(dir, console)) throw new Error('Restore failed');
  } else {
    await new RepairService({
      dataDir: dir, journal: new BootJournal({ dataDir: dir }), version: 'test',
      problem: { code: 'migration_failed', version: 'test', at: 1 },
      host: { restart: async () => {} },
    }).restore('copy');
  }
  fs.writeFileSync(path.join(dir, 'done'), '');
} catch (error) {
  if (error.code !== 'conflict') throw error;
  process.exitCode = 42;
}
