// Source-only run: opens a COPY of the synthetic schema-103 profile with the product's own upgrade code (openDatabase from
// main 82eb4db5, executed as TypeScript source by node – no build, no installed app, not the exact package) and compares the
// profile before and after: file hashes, table content hashes, explicit expected row changes, archived-only planning data.
//
// Usage: node run-migration.mjs --src <extracted-src-root> --profile <profile-dir> --run <empty-run-dir> [--real-clock]
//          [--case migrate|s91|newer] [--tamper none|file|message|task]
//          (paired runs: --post <dir> --paired-start --start-scope pairing|package)
//   --case s91|newer : negative cases (data below the floor / newer than the app) – the run must refuse and touch nothing.
//   --post <dir>     : compare-only: <dir> is a data folder an app already migrated (copied, not touched); add --expect-schema N.
//   --paired-start   : the data folder came from a paired profile (device identity loaded by the product). --start-scope says what ran:
//                      pairing = migration and identity loading only, no product service (recipe/paired-identity.mjs verify): the strict
//                      table comparison (recipe/start-compare.mjs) allows no start-up effect; package = the packaged runtime started: only
//                      the documented start-up effects are allowed, each exact (owner row, two direct chats, calendar status/error pair).
//                      A new engine_sessions row stays red until an independent turn record names it (not available from a data folder).
//   --stop-latch --stop-rpc-valid N --stop-rpc-invalid M : (only with --paired-start --start-scope package) the profile carried the stored
//                      "agent work stopped" row (recipe/stop-latch.mjs) so the package started WITHOUT a turn. Then ANY new engine_sessions row,
//                      run, run item or claimed wake is red; the one scheduler fire of the overdue agent reminder and its single unclaimed
//                      wake are compared exactly against a source-migrated copy of the same profile (not waived); and N/M, the driver's own
//                      count of valid/invalid answers of the running package's work.state RPC, must be >= 2 / 0.
//   --tamper         : after the migration, damage one thing on purpose; the comparison MUST then report a failure
//                      (proves the comparison can fail). Exit code 0 only if the expected outcome came true.
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { deepStrictEqual } from 'node:assert';
import { compareStart, readState } from './start-compare.mjs';

const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? fallback : (process.argv[i + 1]?.startsWith('--') || process.argv[i + 1] === undefined ? true : process.argv[i + 1]); };
const src = arg('src'), profile = arg('profile'), runDir = arg('run');
const realClock = process.argv.includes('--real-clock');
const mode = arg('case', 'migrate'), tamper = arg('tamper', 'none');
if (!src || !profile || !runDir) { console.error('usage: --src --profile --run [--real-clock] [--case migrate|s91|newer] [--tamper none|file|message|task]'); process.exit(2); }
if (existsSync(runDir) && readdirSync(runDir).length) { console.error(`refusing: ${runDir} is not empty`); process.exit(2); }

// --post <data-dir> (compare-only, for a run done elsewhere, e.g. the installed app started on a copy of the profile): nothing is
// migrated here; the given data folder is COPIED into the run dir and compared against the profile, like the source-only run does.
// Then the seed's "recent inactive schedule" check also depends on the day the app ran (kept 7 days from 2026-12-03).
const external = arg('post');
const paired = process.argv.includes('--paired-start');
if (paired && !external) { console.error('--paired-start requires --post'); process.exit(2); }
const startScope = arg('start-scope');
if (paired ? !['pairing', 'package'].includes(startScope) : startScope !== undefined) { console.error('--start-scope pairing|package is required with --paired-start and allowed only there'); process.exit(2); }
const startupRan = startScope === 'package';
// --stop-latch --stop-rpc-valid N --stop-rpc-invalid M: the package started with the stored "agent work stopped" latch (recipe/stop-latch.mjs,
// injected into the profile before the copy). N / M are the driver's own count of valid / invalid work.state answers of the running package.
const stopLatch = process.argv.includes('--stop-latch');
if (stopLatch && !(paired && startupRan)) { console.error('--stop-latch is allowed only with --paired-start --start-scope package'); process.exit(2); }
const rpcCount = (name) => { const v = arg(name); return typeof v === 'string' && /^\d{1,6}$/.test(v) ? Number(v) : undefined; };
const stopRpc = stopLatch ? { valid: rpcCount('stop-rpc-valid'), invalid: rpcCount('stop-rpc-invalid') } : undefined;
if (stopLatch && (stopRpc.valid === undefined || stopRpc.invalid === undefined)) { console.error('--stop-latch requires --stop-rpc-valid N and --stop-rpc-invalid M (the driver\'s own work.state counts)'); process.exit(2); }
const deviceStartupColumns = new Set(['status', 'last_seen_at', 'caps']);
const keyOutsideView = (rel) => paired && rel === 'runtime.key';
const expectSchema = Number(arg('expect-schema', 0));
const FIXED_NOW = Date.UTC(2026, 11, 4); // 2026-12-04T00:00:00Z – the seeds' "recent inactive schedule" is 1 day before it
const dataDir = path.join(runDir, 'data');
mkdirSync(runDir, { recursive: true });
cpSync(external ?? profile, dataDir, { recursive: true, filter: (file) => !paired || path.resolve(file) !== path.resolve(external, 'runtime.key') });
const file = path.join(dataDir, 'workforce.db');
const mod = (rel) => import(pathToFileURL(path.join(src, 'apps', 'desktop', 'src', 'runtime', rel)).href);

const sha = (buf) => createHash('sha256').update(buf).digest('hex');
const fileSha = (p) => sha(readFileSync(p));
const walk = (dir, base = dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? walk(path.join(dir, e.name), base) : [path.relative(base, path.join(dir, e.name)).split(path.sep).join('/')]).sort();
const q = (name) => `"${name.replace(/"/g, '""')}"`;
const canon = (rows) => JSON.stringify(rows, (_k, v) => (typeof v === 'bigint' ? `${v}n` : v instanceof Uint8Array ? `hex:${Buffer.from(v).toString('hex')}` : v));
const open = (p) => new DatabaseSync(p, { readOnly: true });

let after, filesAfter;
const results = [];
const check = (group, id, pass, detail = '') => { results.push({ group, id, pass: Boolean(pass), detail: String(detail) }); };
const same = (a, b) => { try { deepStrictEqual(a, b); return true; } catch { return false; } };

/** Content hash of a table over the given columns (all rows, ordered by those columns). */
function tableHash(db, table, cols, where = '') {
  const rows = db.prepare(`SELECT ${cols.map(q).join(', ')} FROM ${q(table)} ${where} ORDER BY ${cols.map(q).join(', ')}`).all().map((r) => ({ ...r }));
  return { n: rows.length, sha: sha(canon(rows)) };
}
const columns = (db, table) => db.prepare(`SELECT name FROM pragma_table_info(?)`).all(table).map((r) => r.name);
const tables = (db) => db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND sql NOT LIKE 'CREATE VIRTUAL%' AND name NOT LIKE '%\\_fts\\_%' ESCAPE '\\' ORDER BY name`).all().map((r) => r.name);

function snapshot(db) {
  const out = { schema: Number(db.prepare(`SELECT value FROM meta WHERE key = 'schema'`).get().value), tables: {}, cols: {} };
  for (const t of tables(db)) { out.cols[t] = columns(db, t); out.tables[t] = tableHash(db, t, out.cols[t]); }
  out.fts = {
    messages_fts: tableHash(db, 'messages_fts', ['message_id', 'conversation_id', 'text']),
    knowledge_fts: tableHash(db, 'knowledge_fts', ['knowledge_id', 'title', 'body']),
  };
  out.integrity = db.prepare('PRAGMA integrity_check').all().map((r) => r.integrity_check);
  out.fk = db.prepare('PRAGMA foreign_key_check').all().map((r) => ({ ...r }));
  return out;
}
const all = (db, sql, params = []) => db.prepare(sql).all(...params).map((r) => ({ ...r }));
const get = (db, sql, params = []) => { const r = db.prepare(sql).get(...params); return r ? { ...r } : undefined; };

// ---------------------------------------------------------------------------------------------------------------- before
const assetRels = walk(profile).filter((r) => !keyOutsideView(r) && !r.startsWith('backups/') && !/^workforce\.db(-wal|-shm)?$/.test(r));
const filesBefore = Object.fromEntries(assetRels.map((r) => [r, fileSha(path.join(profile, r))]));
const dbShaBefore = fileSha(path.join(profile, 'workforce.db'));
const pre = open(path.join(profile, 'workforce.db'));
const before = snapshot(pre);
const preTasks = all(pre, 'SELECT * FROM tasks ORDER BY id');
const preTaskCols = columns(pre, 'tasks');
const preState = readState(pre); // typed rows of the strictly compared tables, from the untouched profile
pre.close();
check('setup', 'profile-is-schema-103', before.schema === 103, `schema=${before.schema}`);
check('setup', 'profile-integrity-ok-and-no-fk-violations', same(before.integrity, ['ok']) && before.fk.length === 0, '');
check('setup', 'profile-has-asset-files', assetRels.length >= 7, `${assetRels.length} files`);

const { openDatabase, upgradePending, listUpgradeBackups, upgradeBackupFile, storedSchema } = await mod('db/upgrade.ts');
const { SCHEMA_VERSION, MIN_UPGRADE_SCHEMA, migrate } = await mod('db/migrate.ts');
const { Db } = await mod('db/database.ts');
const options = { file, dataDir, version: 's103-source-only', freeBytes: () => Infinity };
if (!realClock && !external) Date.now = () => FIXED_NOW;

// ---------------------------------------------------------------------------------------------------------- negative cases
if (mode === 's91' || mode === 'newer') {
  const want = mode === 's91' ? 91 : SCHEMA_VERSION + 1;
  const raw = new DatabaseSync(file);
  raw.exec(`UPDATE meta SET value = '${want}' WHERE key = 'schema'`);
  raw.exec('PRAGMA journal_mode = DELETE');
  raw.close();
  const stamped = fileSha(file);
  const stampedSnap = (() => { const d = open(file); const s = snapshot(d); d.close(); return s; })();
  let error;
  try { openDatabase(options).close(); } catch (e) { error = e; }
  check('negative', `${mode}-refused`, error?.name === 'UpgradeError', `${error?.name}/${error?.stage}: ${String(error?.message).slice(0, 160)}`);
  check('negative', `${mode}-stage`, error?.stage === (mode === 's91' ? 'migration_failed' : 'schema_newer'), `stage=${error?.stage}`);
  const afterSnap = (() => { const d = open(file); const s = snapshot(d); d.close(); return s; })();
  const mdb = open(file); const jm = get(mdb, 'PRAGMA journal_mode').journal_mode; mdb.close();
  check('negative', `${mode}-database-content-untouched`, afterSnap.schema === stampedSnap.schema && same(afterSnap.tables, stampedSnap.tables) && same(afterSnap.fts, stampedSnap.fts), `schema stays ${afterSnap.schema}; ${Object.keys(afterSnap.tables).length} tables hash-equal; observation: file sha ${fileSha(file) === stamped ? 'identical' : 'differs (journal_mode now ' + jm + '; rows unchanged, see content hashes)'}`);
  check('negative', `${mode}-no-backup-made`, !existsSync(path.join(dataDir, 'backups')), 'no backups/ folder');
  check('negative', `${mode}-assets-untouched`, same(Object.fromEntries(assetRels.map((r) => [r, fileSha(path.join(dataDir, r))])), filesBefore), '');
  report(mode === 's91' ? 'expect: refuse schema 91 with the backup-first message' : 'expect: refuse newer data');
  process.exit(0);
}

// -------------------------------------------------------------------------------------------------------------- migration
if (external) {
  const stored = (() => { const d = open(file); const s = Number(get(d, "SELECT value FROM meta WHERE key = 'schema'")?.value); d.close(); return s; })();
  check('migrate', 'external run: data folder holds the schema the app migrated to', expectSchema ? stored === expectSchema : stored > 103, `stored schema ${stored}, expected ${expectSchema || '> 103'}`);
} else {
const pendingBefore = upgradePending(file);
let opened; let openError;
try { opened = openDatabase(options); } catch (e) { openError = e; }
check('migrate', 'open-succeeds', !openError, openError ? `${openError.name}/${openError.stage}: ${openError.message}` : `stored schema ${opened ? storedSchema(opened) : '?'}`);
if (openError) { report('migration failed to open'); process.exit(1); }
check('migrate', 'pending-before-and-not-after', pendingBefore === true, `pendingBefore=${pendingBefore}`);
check('migrate', 'schema-after-equals-app-schema', storedSchema(opened) === SCHEMA_VERSION, `${storedSchema(opened)} vs SCHEMA_VERSION ${SCHEMA_VERSION}`);
// the product's own query layer reads the migrated data (not only sqlite_master)
const viaProduct = {
  title: opened.get("SELECT title FROM conversations WHERE id = 'ch_garden'")?.title,
  body: opened.get("SELECT body FROM messages WHERE id = 'msg_g1'")?.body,
  fts: opened.get("SELECT task_id FROM tasks_fts WHERE tasks_fts MATCH 'sage'")?.task_id,
};
let seatResult;
try { const { seat } = await mod('company/index.ts'); seatResult = seat(opened); } catch (e) { seatResult = `error: ${String(e.message).slice(0, 120)}`; }
opened.close();
check('migrate', 'upgrade-pending-false-after', upgradePending(file) === false, '');
check('product-read', 'product-db-layer-reads-title-and-message', viaProduct.title === 'Garden chat' && viaProduct.body === 'Plant the sage.', canon(viaProduct));
check('product-read', 'tasks-fts-finds-sage-via-product-db', viaProduct.fts === 'task_due', `fts hit=${viaProduct.fts}`);
check('firms', 'employer-link-recognised-by-seat()', seatResult === true, `seat()=${seatResult}`);
}

// optional deliberate damage – the comparison below must notice
if (!external && tamper === 'file') writeFileSync(path.join(dataDir, 'memory', 'seed.md'), Buffer.from('# Garden memory\nMira chose sage!\n'));
if (!external && (tamper === 'message' || tamper === 'task')) {
  const w = new DatabaseSync(file);
  if (tamper === 'message') w.exec("UPDATE messages SET body = 'Plant the sage!' WHERE id = 'msg_g1'");
  else w.exec("UPDATE tasks SET at = at + 60000 WHERE id = 'task_due'");
  w.close();
}

// --------------------------------------------------------------------------------------------------------------------- after
const post = open(file);
after = snapshot(post);
const postTasks = all(post, 'SELECT * FROM tasks ORDER BY id');
filesAfter = Object.fromEntries(assetRels.map((r) => [r, existsSync(path.join(dataDir, r)) ? fileSha(path.join(dataDir, r)) : 'MISSING']));
const extraFiles = walk(dataDir).filter((r) => !keyOutsideView(r) && !r.startsWith('backups/') && !/^workforce\.db(-wal|-shm)?$/.test(r) && !(r in filesBefore));
check('integrity', 'post-integrity-ok', same(after.integrity, ['ok']), after.integrity.join(','));
check('integrity', 'post-foreign-key-check-empty', after.fk.length === 0, `${after.fk.length} rows`);
for (const fts of ['messages_fts', 'tasks_fts', 'knowledge_fts']) {
  let ok = true; let why = '';
  try { const r = new DatabaseSync(file); r.exec(`INSERT INTO ${fts}(${fts}) VALUES('integrity-check')`); r.close(); } catch (e) { ok = false; why = String(e.message).slice(0, 100); }
  check('integrity', `${fts}-integrity-check`, ok, why || 'fts5 integrity-check passed');
}

// files: memory and project files byte-identical
for (const rel of assetRels) check('files', `sha256-unchanged:${rel}`, filesBefore[rel] === filesAfter[rel], `${filesBefore[rel].slice(0, 12)} → ${String(filesAfter[rel]).slice(0, 12)}`);
check('files', 'no-extra-files-outside-backups-and-db', extraFiles.length === 0, extraFiles.join(','));

// tables that must not change in the columns they had (new columns may appear; their content is not compared here)
// people, engine_sessions, calendar_sources and conversations are NOT in this list: they are compared field by field further down
// (recipe/start-compare.mjs), where only the explained changes are allowed instead of a whole-table or column exemption.
const keepWhole = ['members', 'spaces', 'knowledge', 'settings', 'files', 'devices', 'tokens', 'agents', 'messages'];
const restrictions = {
  devices: { cols: (c) => c, where: '' },
};
// (the "before" content comes from the pre-upgrade backup copy, which is a VACUUM INTO of the 103 database taken by the product
//  itself, and is cross-checked against the snapshot taken from the profile before the run)
const backups = listUpgradeBackups(dataDir);
check('backup', 'exactly-one-pre-upgrade-copy', backups.length === 1, `${backups.length}`);
const info = backups[0];
check('backup', 'copy-records-schema-103-and-migratedAt', info?.schema === 103 && typeof info?.migratedAt === 'number' && !info?.partial, canon({ schema: info?.schema, migratedAt: typeof info?.migratedAt, partial: info?.partial }));
const backupFile = info ? upgradeBackupFile(dataDir, info.id) : undefined;
const bak = backupFile ? open(backupFile) : undefined;
if (bak) {
  const bsnap = snapshot(bak);
  check('backup', 'copy-is-schema-103', bsnap.schema === 103, `schema=${bsnap.schema}`);
  check('backup', 'copy-integrity-ok', same(bsnap.integrity, ['ok']) && bsnap.fk.length === 0, '');
  const diffTables = Object.keys(before.tables).filter((t) => !bsnap.tables[t] || bsnap.tables[t].sha !== before.tables[t].sha);
  check('backup', 'every-103-table-content-in-copy-equals-profile-before', diffTables.length === 0 && same(Object.keys(before.tables), Object.keys(bsnap.tables)), `${Object.keys(before.tables).length} tables compared; differing: ${diffTables.join(',') || 'none'}`);
  check('backup', 'fts-content-in-copy-equals-profile', bsnap.fts.messages_fts.sha === before.fts.messages_fts.sha && bsnap.fts.knowledge_fts.sha === before.fts.knowledge_fts.sha, '');
}
const backupHeld = (sql, params = []) => (bak ? get(bak, sql, params) : undefined);

for (const table of keepWhole) {
  const cols = (restrictions[table]?.cols ?? ((c) => c))(before.cols[table]).filter((c) => after.cols[table].includes(c));
  if (paired && table === 'devices') {
    // The identity loader refreshes only the self row's live fields. Peers still use the full strict comparison.
    const peerRows = "WHERE id IN ('dev_employer','dev_phone')";
    const selfRow = "WHERE id='dev_laptop' AND self=1";
    const stableCols = cols.filter((name) => !deviceStartupColumns.has(name));
    const peersBefore = bak && tableHash(bak, table, cols, peerRows);
    const peersAfter = tableHash(post, table, cols, peerRows);
    const selfBefore = bak && get(bak, "SELECT * FROM devices " + selfRow);
    const selfAfter = get(post, "SELECT * FROM devices " + selfRow);
    const oldCaps = JSON.parse(selfBefore?.caps ?? '{}');
    const newCaps = JSON.parse(selfAfter?.caps ?? '{}');
    check('unchanged', 'devices: both paired peers preserved', peersBefore?.n === 2 && same(peersBefore, peersAfter), '');
    check('unchanged', 'devices: self durable fields preserved', Boolean(selfBefore && selfAfter && tableHash(bak, table, stableCols, selfRow).sha === tableHash(post, table, stableCols, selfRow).sha), '');
    check('startup', 'devices: self live fields refreshed', selfAfter?.status === 'online' && Number.isSafeInteger(selfAfter?.last_seen_at) &&
      selfAfter.last_seen_at >= (selfBefore?.last_seen_at ?? selfBefore?.paired_at ?? Infinity) && newCaps.os === (oldCaps.os ?? process.platform) &&
      Object.entries(oldCaps).every(([key, value]) => same(value, newCaps[key])), '');
    continue;
  }
  const b = bak ?? post; // content "before" read from the product's own copy; equality with the profile is asserted above
  const rowsBefore = tableHash(b, table, cols);
  const rowsAfter = tableHash(post, table, cols, table === 'devices' ? "WHERE id IN ('dev_laptop','dev_employer','dev_phone')" : '');
  const rowsBeforeScoped = table === 'devices' ? tableHash(b, table, cols, "WHERE id IN ('dev_laptop','dev_employer','dev_phone')") : rowsBefore;
  check('unchanged', `${table}: content hash over ${cols.length} pre-existing columns`, rowsBeforeScoped.sha === rowsAfter.sha && rowsBeforeScoped.n === rowsAfter.n, `${rowsBeforeScoped.n} rows → ${rowsAfter.n}; sha ${rowsAfter.sha.slice(0, 12)}`);
}
// strict field-by-field comparison of the four tables whose start-up effects were explained (before = the untouched profile)
{
  const migratedAt = Number(info?.migratedAt);
  const window = startupRan && Number.isSafeInteger(migratedAt) ? { from: migratedAt, to: Date.now() } : undefined;
  // The stopped scope compares the scheduler's one explained fire against the source-migrated state of the same profile: a COPY of the
  // profile (latch row included) is upgraded by the product's own code in a scratch folder next to the run; nothing there is started.
  let reference;
  if (stopLatch) {
    const refDir = path.join(runDir, 'reference');
    cpSync(profile, refDir, { recursive: true, filter: (f) => path.resolve(f) !== path.resolve(profile, 'runtime.key') });
    const refDb = openDatabase({ file: path.join(refDir, 'workforce.db'), dataDir: refDir, version: 's103-source-only', freeBytes: () => Infinity });
    try { reference = readState(refDb.raw); } finally { refDb.close(); }
  }
  for (const r of compareStart(preState, readState(post), { startup: startupRan, window, stopLatch, reference, stopRpc })) check(r.group, r.id, r.pass, r.detail);
}
check('unchanged', 'messages_fts content equal', before.fts.messages_fts.sha === after.fts.messages_fts.sha, `${after.fts.messages_fts.n} rows`);
check('unchanged', 'knowledge_fts content equal', before.fts.knowledge_fts.sha === after.fts.knowledge_fts.sha, `${after.fts.knowledge_fts.n} rows`);
check('unchanged', 'calendar_events: appointments (kind event) kept byte-equal', tableHash(post, 'calendar_events', before.cols.calendar_events, "WHERE kind = 'event'").sha === tableHash(bak ?? post, 'calendar_events', before.cols.calendar_events, "WHERE kind = 'event'").sha, 'ev_fest');
const unchangedKv = paired ? ["('app','lang')", "('day','note')"] : ["('device','identity')", "('app','lang')", "('day','note')"];
const keptKv = unchangedKv.map((k) => get(post, `SELECT ns, key, value FROM kv WHERE (ns, key) = ${k}`));
const keptKvBefore = unchangedKv.map((k) => backupHeld(`SELECT ns, key, value FROM kv WHERE (ns, key) = ${k}`));
check('unchanged', 'kv: expected rows kept', same(keptKv, keptKvBefore) && keptKv.every(Boolean), '');
const identityRow = "SELECT value FROM kv WHERE ns='device' AND key='identity'";
const selfKeys = "SELECT fingerprint, public_key FROM devices WHERE id='dev_laptop' AND self=1";
if (paired) {
  const prior = JSON.parse(backupHeld(identityRow)?.value ?? 'null');
  const current = JSON.parse(get(post, identityRow)?.value ?? 'null');
  const oldSelf = backupHeld(selfKeys);
  const newSelf = get(post, selfKeys);
  check('unchanged', 'device identity: same key and ciphertext plus Node host marker',
    prior?.deviceId === 'dev_laptop' && typeof prior.publicKey === 'string' && typeof prior.privateCipher === 'string' &&
    prior.keyHost === undefined && current?.keyHost === 'node' && same(current, { ...prior, keyHost: 'node' }) &&
    !get(post, "SELECT 1 FROM kv WHERE ns='device' AND key='identity-before-recovery'"), '');
  check('unchanged', 'device identity: matching self public key and fingerprint',
    Boolean(oldSelf && newSelf && same(oldSelf, newSelf) && prior?.publicKey === newSelf.public_key &&
      sha(Buffer.from(newSelf.public_key, 'base64url')) === newSelf.fingerprint), '');
} else {
  check('users', 'device identity and self fingerprint kept', get(post, selfKeys)?.fingerprint === 'synthetic-fingerprint', '');
}

// context_items: 109 rescales tokens (x3/2)
const ctx = Object.fromEntries(all(post, 'SELECT item_id, tokens FROM context_items').map((r) => [r.item_id, r.tokens]));
check('transformed', 'context_items.tokens rescaled by migration 109 (10→15, 7→11)', ctx.it_1 === 15 && ctx.it_2 === 11, canon(ctx));

// conversations: thread settings (119)
const settings = Object.fromEntries(all(post, "SELECT id, settings FROM conversations WHERE id LIKE 'ch_thread_%' OR id = 'ch_garden'").map((r) => [r.id, JSON.parse(r.settings)]));
check('transformed', 'thread with live parent becomes plain sub-chat (anchorId gone, parentId kept)', same(settings.ch_thread_a, { parentId: 'ch_garden' }), canon(settings.ch_thread_a));
check('transformed', 'thread with missing parent goes on top (anchorId and parentId gone)', same(settings.ch_thread_b, {}), canon(settings.ch_thread_b));

// users / firms (127): a token-only browser becomes a device row
const browser = get(post, "SELECT id, kind, name, allow FROM devices WHERE id = 'dev_browser'");
check('users', 'token-only browser becomes a devices row (127)', browser?.kind === 'browser' || Boolean(browser), canon(browser));
const usersInfo = (() => { try { return { n: get(post, 'SELECT COUNT(*) AS n FROM users').n, rows: all(post, 'SELECT * FROM users ORDER BY n').map((r) => ({ n: r.n, ref: r.ref })) }; } catch (e) { return { error: String(e.message).slice(0, 80) }; } })();
check('users', 'users list exists and is filled by migration 120/121 (observed, not content-compared)', usersInfo.n > 0, canon(usersInfo));

// ------------------------------------------------------------------------------------------ tasks: explicit expectations
const localAt = (y, m, d, hh = 9, mm = 0) => new Date(y, m - 1, d, hh, mm).getTime();
const byId = Object.fromEntries(postTasks.map((r) => [r.id, r]));
const preById = Object.fromEntries(preTasks.map((r) => [r.id, r]));
const J = (v) => (v == null ? null : JSON.parse(v));
const expect = {
  task_q1: { kind: 'quest', parent_id: null, at: null, minutes: null, conversation_id: null, message_id: null, source: 'chat:ch_garden', source_label: 'Chat "Garden chat"', space_id: 'sp_garden', notes: 'Keep the old notes.' },
  task_due: { kind: 'todo', parent_id: 'task_q1', at: 1795003600000, minutes: 15, ledger: { ringedAt: 1795005000000 } },
  task_grand: { kind: 'todo', parent_id: 'task_q1', at: null, minutes: null },
  task_win: { kind: 'todo', parent_id: 'task_q1', at: localAt(2026, 11, 20, 10, 30), minutes: null },
  task_win2: { kind: 'todo', parent_id: 'task_q1', at: localAt(2026, 11, 21), minutes: null },
  task_timer: { kind: 'todo', parent_id: 'task_q1', at: 1795007200000 },
  task_block: { kind: 'todo', parent_id: 'task_q1', at: 1795010800000, minutes: 45 },
  task_snooze: { kind: 'todo', parent_id: 'task_q1', status: 'open', waiting_on: null, at: 1795086400000 },
  task_otherwait: { kind: 'todo', status: 'waiting', waiting_on: { on: 'who', who: 'ag_ida', why: 'Ask Ida' }, at: null },
  task_paused: { kind: 'todo', status: 'waiting', waiting_on: { on: 'paused', who: 'human', why: 'Paused', since: 1795000000000 } },
  task_agent: { kind: 'todo', parent_id: null, at: null, minutes: null, assignee_kind: 'agent' },
  task_prep: { notes: 'Prepared by Ida: Beet vorbereitet\n- [Plan](https://example.invalid/plan)' },
  task_card: { conversation_id: null, message_id: null, source: 'chat:ch_garden', source_label: 'Chat "Garden chat"', space_id: 'sp_garden' },
  task_ask: { conversation_id: 'ch_office', message_id: 'msg_o1', source: null, space_id: 'sp_office' },
  task_ledger: { ledger: { keep: 'yes' } },
  task_done: { status: 'done', result: { summary: 'Salbei gepflanzt' } },
  task_alone: { kind: 'todo', parent_id: null },
};
check('tasks', 'task count unchanged (nothing deleted)', preTasks.length === postTasks.length && Object.keys(expect).length === preTasks.length, `${preTasks.length} → ${postTasks.length}; expectations cover ${Object.keys(expect).length}`);
for (const [id, want] of Object.entries(expect)) {
  const row = byId[id];
  if (!row) { check('tasks', `${id}: row present`, false, 'missing'); continue; }
  const got = { ...row, ledger: J(row.ledger), waiting_on: J(row.waiting_on), result: J(row.result) };
  const bad = Object.entries(want).filter(([k, v]) => !same(got[k] ?? null, v)).map(([k, v]) => `${k}: want ${canon(v)}, got ${canon(got[k] ?? null)}`);
  check('tasks', `${id}: ${Object.keys(want).join(', ')}`, bad.length === 0, bad.join(' | ') || 'as expected');
}
// every other column that no migration step touches stays equal for all tasks
const untouched = ['id', 'title', 'assignee_kind', 'assignee_id', 'created_by', 'priority', 'depends_on', 'done_when', 'widget', 'sort', 'rev', 'client_id', 'created_at', 'updated_at', 'completed_at', 'assigned_by', 'private', 'files'];
const drift = postTasks.flatMap((row) => untouched.filter((c) => !same(row[c], preById[row.id]?.[c])).map((c) => `${row.id}.${c}`));
check('tasks', 'title, owner, priority, created/updated/completed times, files, result etc. equal for all tasks', drift.length === 0, drift.join(',') || `${untouched.length} columns × ${postTasks.length} rows`);
check('tasks', 'tasks_fts rowid stays aligned with tasks rowid for every task', get(post, 'SELECT COUNT(*) AS n FROM tasks t JOIN tasks_fts f ON f.rowid = t.rowid AND f.task_id = t.id').n === postTasks.length, '');
const hit = (w) => all(post, 'SELECT task_id FROM tasks_fts WHERE tasks_fts MATCH ?', [w]).map((r) => r.task_id).sort();
check('tasks', 'search finds the preparation text written into notes ("vorbereitet" → task_prep, task_card has title match)', hit('vorbereitet').includes('task_prep'), canon(hit('vorbereitet')));
check('tasks', 'search finds old title words ("sage" → task_due)', hit('sage').includes('task_due'), canon(hit('sage')));
check('tasks', 'kv tasks/ringsTo removed after stamping ledger.ringedAt (118)', get(post, "SELECT 1 AS x FROM kv WHERE ns='tasks' AND key='ringsTo'") === undefined, '');

// ------------------------------------------------------------------- planning: transformed vs archived-only (in app / backup)
const postCols = columns(post, 'tasks');
const gone = ['due_at', 'estimate_min', 'estimate_source', 'spent_ms', 'timer_started_at', 'window', 'prep', 'next_at', 'goal', 'mode', 'human_reason', 'attempts', 'started_at'];
check('planning', 'archived-only: 13 legacy task columns no longer exist in the live tasks table', gone.every((c) => !postCols.includes(c)), gone.filter((c) => postCols.includes(c)).join(',') || 'all gone');
const tableExists = (t) => get(post, "SELECT 1 AS x FROM sqlite_master WHERE type='table' AND name=?", [t]) !== undefined;
check('planning', 'archived-only: tables task_estimates and day_briefings dropped from the live profile', !tableExists('task_estimates') && !tableExists('day_briefings'), '');
const liveEvents = all(post, 'SELECT id, kind FROM calendar_events ORDER BY id');
check('planning', 'archived-only: calendar block and focus rows deleted, appointment kept', same(liveEvents, [{ id: 'ev_fest', kind: 'event' }]), canon(liveEvents));
const liveKv = all(post, "SELECT ns, key FROM kv WHERE ns IN ('day','sync','tasks') ORDER BY ns, key");
check('planning', 'archived-only: kv day/planned:*, day/stale-asks, sync/* gone; day/note kept', same(liveKv, [{ ns: 'day', key: 'note' }]), canon(liveKv));
const liveSch = Object.fromEntries(all(post, 'SELECT id, kind, payload, active FROM schedules ORDER BY id').map((r) => [r.id, r]));
check('planning', 'archived-only: timer schedule and old inactive routine deleted', !liveSch.sch_timer && !liveSch.sch_old_inactive, canon(Object.keys(liveSch)));
check('planning', 'transformed: agent routine → reminder "Every Monday at 08:00: Beete prüfen – Wasser – Wetter"', liveSch.sch_agent?.kind === 'reminder' && same(JSON.parse(liveSch.sch_agent.payload), { note: 'Every Monday at 08:00: Beete prüfen – Wasser – Wetter' }), liveSch.sch_agent?.payload);
check('planning', 'transformed: person routine → message {"body":"Gießen!"}', liveSch.sch_human?.kind === 'message' && same(JSON.parse(liveSch.sch_human.payload), { body: 'Gießen!' }), liveSch.sch_human?.payload);
check('planning', 'transformed: recent inactive routine kept as reminder "Every weekday at 07:30: Jung – jung"', liveSch.sch_recent_inactive?.kind === 'reminder' && same(JSON.parse(liveSch.sch_recent_inactive.payload), { note: 'Every weekday at 07:30: Jung – jung' }), liveSch.sch_recent_inactive?.payload);
check('planning', 'kv quests/converted written (rows were converted)', get(post, "SELECT value FROM kv WHERE ns='quests' AND key='converted'")?.value === String(preTasks.length), '');

if (bak) {
  // what is archived-only is really readable in the product's own pre-upgrade copy
  const t = (id) => get(bak, 'SELECT due_at, estimate_min, estimate_source, spent_ms, goal, mode, human_reason, attempts, started_at, "window", prep FROM tasks WHERE id = ?', [id]);
  check('archive-readable', 'agent task due date and estimate (due_at 1795000999000, estimate 30) readable in copy', same(t('task_agent'), { due_at: 1795000999000, estimate_min: 30, estimate_source: 'agent', spent_ms: null, goal: null, mode: null, human_reason: null, attempts: 0, started_at: null, window: null, prep: null }), canon(t('task_agent')));
  const due = t('task_due');
  check('archive-readable', 'task_due spent_ms/goal/mode/human_reason/attempts/started_at readable in copy', due?.spent_ms === 120000 && due?.goal === 'Salbei im Beet 3' && due?.mode === 'deep' && due?.human_reason === 'wartet auf Wetter' && due?.attempts === 3 && due?.started_at === 1795000000500, canon(due));
  check('archive-readable', 'calendar blocks, estimates, briefings readable in copy', backupHeld('SELECT COUNT(*) AS n FROM calendar_events').n === 3 && backupHeld('SELECT COUNT(*) AS n FROM task_estimates').n === 2 && backupHeld('SELECT COUNT(*) AS n FROM day_briefings').n === 2, '');
  check('archive-readable', 'timer + old inactive schedule and day/planned kv readable in copy', backupHeld("SELECT COUNT(*) AS n FROM schedules WHERE id IN ('sch_timer','sch_old_inactive')").n === 2 && backupHeld("SELECT COUNT(*) AS n FROM kv WHERE ns IN ('day','sync','tasks')").n === 5, '5 kv rows: day/note, day/planned:2026-11-18, day/stale-asks, tasks/ringsTo, sync/cursor:dev_employer');
}

// ------------------------------------------------------------- shape equals a fresh baseline run to the same schema
const freshDb = new Db(':memory:');
migrate(freshDb);
const strip = (rows) => rows.filter((r) => !/^sqlite_/.test(r.name)).map((r) => ({ type: r.type, name: r.name, tbl: r.tbl_name, sql: r.sql }));
const MASTER = 'SELECT name, type, tbl_name, sql FROM sqlite_master ORDER BY type, name';
const shapeUpgraded = strip(all(post, MASTER));
const shapeFresh = strip(freshDb.all(MASTER).map((r) => ({ ...r })));
freshDb.close();
const names = (rows) => rows.map((r) => `${r.type}:${r.name}`);
const onlyOne = [...new Set([...names(shapeUpgraded), ...names(shapeFresh)])].filter((n) => names(shapeUpgraded).includes(n) !== names(shapeFresh).includes(n));
const textDiff = shapeUpgraded.filter((r) => { const o = shapeFresh.find((f) => f.type === r.type && f.name === r.name); return o && o.sql !== r.sql; }).map((r) => `${r.type}:${r.name}`);
check('shape', 'upgraded 103→127 has the same objects as a fresh 127 database', onlyOne.length === 0, onlyOne.join(',') || `${shapeUpgraded.length} objects`);
check('shape', 'upgraded 103→127 has identical object SQL as a fresh 127 database (informative: ALTER-added columns may differ in text)', textDiff.length === 0, textDiff.join(',') || 'identical');
post.close();

// ----------------------------------------------------------------------------------------------------------- second open
if (!external) {
  const again = openDatabase(options);
  const rowsAgain = { tasks: again.get('SELECT COUNT(*) AS n FROM tasks').n, messages: again.get('SELECT COUNT(*) AS n FROM messages').n };
  again.close();
  check('idempotent', 'second open: same schema, no second backup, same row counts', listUpgradeBackups(dataDir).length === 1 && rowsAgain.tasks === preTasks.length && rowsAgain.messages === 5, canon(rowsAgain));
}
check('setup', 'original profile database file untouched (the run worked on a copy)', fileSha(path.join(profile, 'workforce.db')) === dbShaBefore, `profile db sha ${dbShaBefore.slice(0, 12)}`);

report(tamper === 'none' ? 'migrate: all checks expected green' : `tamper=${tamper}: the comparison must report at least one failure`);
const failed = results.filter((r) => !r.pass);
process.exit(tamper === 'none' ? (failed.length ? 1 : 0) : (failed.length ? 0 : 1));

function report(expectation) {
  const failed = results.filter((r) => !r.pass);
  const meta = { node: process.version, source: 'main 82eb4db5 TypeScript source run by node (no build, not the packaged app)', clock: realClock ? 'real' : `Date.now fixed to ${new Date(FIXED_NOW).toISOString()}`, tz: Intl.DateTimeFormat().resolvedOptions().timeZone, mode, tamper, expectation, schemaFrom: before.schema };
  writeFileSync(path.join(runDir, 'report.json'), JSON.stringify({ meta, filesBefore, filesAfter, tables: { before: before.tables, after: after?.tables }, results }, null, 2));
  for (const r of results) console.log(`${r.pass ? 'PASS' : 'FAIL'}  [${r.group}] ${r.id}${r.pass ? '' : '  <- ' + r.detail}`);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed; ${failed.length} failed. ${expectation}`);
  console.log(canon(meta));
}
