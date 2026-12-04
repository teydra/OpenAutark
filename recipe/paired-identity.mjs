// Synthetic fixture only. In CI, prepare operates on the disposable output of build-profile.mjs.
// verify is a source-only test; it creates and removes its own temp profiles. No links are opened.
import { cpSync, mkdtempSync, rmSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const [mode, src, data] = process.argv.slice(2);
const here = path.dirname(fileURLToPath(import.meta.url));
const mod = (rel) => import(pathToFileURL(path.resolve(src, 'apps/desktop/src/runtime', rel)).href);
const id = 'dev_laptop';
const ids = [id, 'dev_employer', 'dev_phone'];
const require = (condition) => { if (!condition) throw new Error('invariant'); };
const openIdentity = (db) => JSON.parse(db.get("SELECT value FROM kv WHERE ns='device' AND key='identity'").value);
const self = (db) => db.get('SELECT * FROM devices WHERE id=? AND self=1', [id]);
const peers = (db) => db.all("SELECT * FROM devices WHERE id IN ('dev_employer','dev_phone') AND self=0 ORDER BY id");
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const hostFor = (dataDir) => createNodeHost({ dataDir, resourcesDir: dataDir, version: 's103-test-only' });

let Db, createNodeHost, keys;
async function prepare(dir) {
  require(existsSync(path.join(dir, 'workforce.db')) && !existsSync(path.join(dir, 'runtime.key')) && !existsSync(path.join(dir, 'Local State')));
  const db = new Db(path.join(dir, 'workforce.db'));
  try {
    require(db.get("SELECT value FROM meta WHERE key='schema'").value === '103');
    require(db.get("SELECT value FROM meta WHERE key='seed'").value === 's103-synthetic-v1');
    const old = openIdentity(db);
    require(old.id === id && old.cipher === 'fake-ciphertext' && self(db)?.fingerprint === 'synthetic-fingerprint' && peers(db).length === 2);
    const host = hostFor(dir);
    const pair = keys.generateEd25519();
    const publicKey = keys.b64url(keys.rawPublic(pair.publicKey));
    const privateBytes = Buffer.from(await host.encrypt(keys.exportPrivate(pair.privateKey)));
    // v0.3.9 predated keyHost. Its Node host used the same encrypted file-key format.
    const stored = { deviceId: id, publicKey, privateCipher: privateBytes.toString('base64') };
    db.tx(() => {
      for (const device of ids) {
        const raw = device === id ? keys.rawPublic(pair.publicKey) : keys.rawPublic(keys.generateEd25519().publicKey);
        require(db.run('UPDATE devices SET public_key=?, fingerprint=? WHERE id=?', [keys.b64url(raw), keys.fingerprintOf(raw), device]).changes === 1);
      }
      for (const [device, role] of [[id, 'home'], ['dev_employer', 'node'], ['dev_phone', 'client']]) {
        require(db.run('UPDATE devices SET role=? WHERE id=?', [role, device]).changes === 1);
      }
      require(db.run("UPDATE kv SET value=? WHERE ns='device' AND key='identity'", [JSON.stringify(stored)]).changes === 1);
    });
  } finally { db.close(); }
}

async function verify() {
  const { openDatabase } = await mod('db/upgrade.ts');
  const { DeviceIdentity, DeviceKeyUnavailable } = await mod('devices/identity.ts');
  const tmp = mkdtempSync(path.join(os.tmpdir(), 's103-fixture-'));
  const clock = { now: () => Date.UTC(2026, 11, 4) };
  try {
    for (const label of ['paired', 'invalid', 'mismatched']) {
      const dir = path.join(tmp, label);
      const built = spawnSync(process.execPath, [path.join(here, 'build-profile.mjs'), path.resolve(src, 'apps/desktop/test/fixtures/schema-0.3.9.sql'), dir], { stdio: 'ignore' });
      require(built.status === 0);
      if (label !== 'invalid') await prepare(dir);
      // The wrong-host control uses another synthetic file key, never a production key.
      const wrongHost = label === 'mismatched' ? hostFor(path.join(tmp, 'other-host')) : undefined;
      const baseline = path.join(tmp, 'baseline');
      if (label === 'paired') cpSync(dir, baseline, { recursive: true, filter: (file) => path.basename(file) !== 'runtime.key' });
      const file = path.join(dir, 'workforce.db');
      const db = openDatabase({ file, dataDir: dir, version: 's103-source-only', freeBytes: () => Infinity });
      try {
        require(db.get("SELECT value FROM meta WHERE key='schema'").value === '127');
        const before = openIdentity(db);
        const pairedBefore = peers(db);
        require(pairedBefore.length === 2);
        let identity;
        try { identity = await DeviceIdentity.load({ db, host: wrongHost ?? hostFor(dir), clock }); }
        catch (error) {
          require(label !== 'paired' && error instanceof DeviceKeyUnavailable && !error.wrongHost);
          require(same(openIdentity(db), before) && same(peers(db), pairedBefore));
          console.log('S103-IDENTITY profile=' + label + ' schema=127 identity=refused unchanged=1');
          continue;
        }
        require(label === 'paired' && identity.deviceId === id && keys.b64url(identity.publicKey) === before.publicKey);
        const message = Buffer.from('synthetic identity continuity check');
        require(keys.verifyEd25519(Buffer.from(before.publicKey, 'base64url'), message, identity.sign(message)));
        require(same(openIdentity(db), { ...before, keyHost: 'node' }) && same(peers(db), pairedBefore));
        require(self(db)?.public_key === before.publicKey && self(db)?.fingerprint === identity.fingerprint);
        console.log('S103-IDENTITY profile=paired schema=127 identity=accepted continuity=1 peers=2');
      } finally { db.close(); }
      if (label === 'paired') {
        const compare = spawnSync(process.execPath, [path.join(here, 'run-migration.mjs'), '--src', src, '--profile', baseline,
          '--post', dir, '--expect-schema', '127', '--run', path.join(tmp, 'compare'), '--paired-start', '--start-scope', 'pairing'], { encoding: 'utf8' });
        const counts = /^(\d+)\/(\d+) checks passed; (\d+) failed\./m.exec(compare.stdout ?? '');
        if (counts) console.log('S103-IDENTITY paired_compare checks=' + counts[2] + ' failed=' + counts[3]);
        require(compare.status === 0 && counts !== null && counts[3] === '0');
      }
    }
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

try {
  require((mode === 'prepare' && src && data) || (mode === 'verify' && src && !data));
  ({ Db } = await mod('db/database.ts'));
  ({ createNodeHost } = await mod('host-node.ts'));
  keys = await mod('devices/keys.ts');
  if (mode === 'prepare') await prepare(data);
  else await verify();
} catch {
  console.error('S103-IDENTITY failed'); // never print error text, keys, or profile contents
  process.exitCode = 1;
}
