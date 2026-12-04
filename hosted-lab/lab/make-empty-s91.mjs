// Builds an EMPTY schema-91 database from legacy source (v0.3.5) into a NEW scratch dir. No other writes.
import { pathToFileURL } from 'node:url'; import path from 'node:path'; import fs from 'node:fs';
const [src, out] = process.argv.slice(2);
const dbdir = path.join(src, 'apps/desktop/src/runtime/db');
const imp = (f) => import(pathToFileURL(path.join(dbdir, f)).href);
if (fs.existsSync(out)) { console.error('refuse: exists ' + out); process.exit(2); }
fs.mkdirSync(path.dirname(out), { recursive: true });
const { Db } = await imp('database.ts'); const { migrate } = await imp('migrate.ts');
const db = new Db(out); const r = migrate(db, { until: 91 }); db.close(); console.log(JSON.stringify(r));
