import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

const quote = (name) => '"' + name.replaceAll('"', '""') + '"';
const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const sort = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const require = (condition) => { if (!condition) throw new Error('synthetic baseline check failed'); };

// Bind the complete schema and every row, not SQLite's page allocation or writer version.
// Read text as UTF-8 bytes (including NUL), integers as BigInt, and REALs as IEEE-754 bytes.
function cell(type, value) {
  switch (type) {
    case 'null': require(value === null); return [type];
    case 'integer': require(typeof value === 'bigint'); return [type, value.toString()];
    case 'real': {
      require(typeof value === 'number');
      const bits = Buffer.alloc(8);
      bits.writeDoubleBE(value);
      return [type, bits.toString('hex')];
    }
    case 'text':
    case 'blob': require(value instanceof Uint8Array); return [type, Buffer.from(value).toString('hex')];
    default: throw new Error('unexpected SQLite type');
  }
}

export function inspectBaseline(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    db.exec('PRAGMA query_only=ON; BEGIN;');
    require(db.prepare('PRAGMA encoding').get().encoding === 'UTF-8');
    const integrity = db.prepare('PRAGMA integrity_check').all();
    require(integrity.length === 1 && integrity[0].integrity_check === 'ok');
    require(db.prepare('PRAGMA foreign_key_check').all().length === 0);
    require(db.prepare("SELECT value FROM meta WHERE key='schema'").get()?.value === '103');
    const schema = db.prepare('SELECT type, name, tbl_name, sql FROM main.sqlite_schema ORDER BY type COLLATE BINARY, name COLLATE BINARY').all()
      .map(({ type, name, tbl_name, sql }) => [type, name, tbl_name, sql]);
    const tables = schema.filter(([type]) => type === 'table').map(([,name]) => {
      const table = 'main.' + quote(name);
      const columns = db.prepare('SELECT * FROM ' + table + ' LIMIT 0').columns().map(({ name }) => name);
      require(columns.length > 0);
      const selectors = columns.flatMap((column, i) => {
        const c = quote(column);
        return ['typeof(' + c + ') AS t' + i,
          "CASE WHEN typeof(" + c + ")='text' THEN CAST(" + c + " AS BLOB) ELSE " + c + ' END AS v' + i];
      });
      const stmt = db.prepare('SELECT ' + selectors.join(', ') + ' FROM ' + table);
      stmt.setReadBigInts(true);
      const rows = stmt.all().map((row) => JSON.stringify(columns.map((_, i) => cell(row['t' + i], row['v' + i])))).sort(sort);
      return [name, columns, rows];
    });
    return { schema: digest(schema), tables: digest(tables) };
  } finally { db.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [file, schema, tables] = process.argv.slice(2);
    require([schema, tables].every((v) => /^[a-f0-9]{64}$/.test(v)));
    const actual = inspectBaseline(file);
    if (actual.schema !== schema) process.exitCode = 3;
    else if (actual.tables !== tables) process.exitCode = 4;
  } catch { process.exitCode = 2; }
}
