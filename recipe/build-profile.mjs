// Builds the synthetic schema-103 profile: <out>/workforce.db (fixture schema-0.3.9.sql + seed-s103.sql) and the memory and
// project files with fixed bytes. Pure node:sqlite + fixture SQL; it does not import any product code.
// Usage: node build-profile.mjs <fixture.sql> <out-dir>
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const [fixturePath, outDir] = process.argv.slice(2);
if (!fixturePath || !outDir) { console.error('usage: node build-profile.mjs <fixture.sql> <out-dir>'); process.exit(2); }
const here = path.dirname(fileURLToPath(import.meta.url));
if (existsSync(outDir) && readdirSync(outDir).length) { console.error(`refusing: ${outDir} is not empty`); process.exit(2); }
mkdirSync(outDir, { recursive: true });

const ASSETS = [
  ['memory/seed.md', Buffer.from('# Garden memory\nMira chose sage.\n')],
  ['memory/company/garten.md', Buffer.from('# Gartenverein\r\nDer Verein heißt Gartenverein Beispiel.\r\nZeile mit Umlauten: äöüß – ☀\r\n', 'utf8')],
  ['memory/agents/ag_ida/profil.md', Buffer.from('---\nname: Ida\n---\nPlant Beete. 🌱 Salbei, Lavendel.\n', 'utf8')],
  ['workspace/garden/plot.txt', Buffer.from('Existing project file.\r\n')],
  ['workspace/garden/notes/übersicht.md', Buffer.from('# Übersicht\n- Beet 3: Salbei\n- Beet 4: Lavendel\n', 'utf8')],
  ['workspace/garden/data/seed.bin', Buffer.from(Array.from({ length: 256 }, (_, i) => i))],
  ['workspace/garden/empty.txt', Buffer.alloc(0)],
];
for (const [rel, bytes] of ASSETS) {
  const file = path.join(outDir, ...rel.split('/'));
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, bytes);
}

const db = new DatabaseSync(path.join(outDir, 'workforce.db'));
db.exec('PRAGMA foreign_keys = ON;');
db.exec(readFileSync(fixturePath, 'utf8'));
const stored = db.prepare("SELECT value FROM meta WHERE key = 'schema'").get().value;
if (stored !== '103') throw new Error(`fixture is schema ${stored}, expected 103`);
db.exec(readFileSync(path.join(here, 'seed-s103.sql'), 'utf8'));
const fk = db.prepare('PRAGMA foreign_key_check').all();
const ic = db.prepare('PRAGMA integrity_check').all();
db.exec('PRAGMA journal_mode = DELETE;');
db.close();
if (fk.length) throw new Error(`seed left ${fk.length} foreign key violations`);

const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const walk = (dir, base = dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? walk(path.join(dir, e.name), base) : [path.relative(base, path.join(dir, e.name)).split(path.sep).join('/')]).sort();
const files = Object.fromEntries(walk(outDir).map((rel) => [rel, { sha256: sha(path.join(outDir, rel)), bytes: statSync(path.join(outDir, rel)).size }]));
writeFileSync(path.join(outDir, '..', `${path.basename(outDir)}.manifest.json`), JSON.stringify({ built: 'synthetic', schema: 103, integrity: ic, files }, null, 2));
console.log(`profile built: ${outDir}`);
console.log(`integrity_check=${JSON.stringify(ic)} foreign_key_check=${fk.length}`);
for (const [rel, f] of Object.entries(files)) console.log(`${f.sha256}  ${String(f.bytes).padStart(6)}  ${rel}`);
