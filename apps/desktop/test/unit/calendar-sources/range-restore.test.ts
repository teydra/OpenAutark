// Only generated identities, temporary SQLite fixtures and a synthetic keychain.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { applyFreshStart, stageBringBack } from '../../../src/main/old-profile.ts';
import { OLD_PROFILE_FILE } from '../../../src/shared/model/old-profile.ts';
import { CompanyKeys } from '../../../src/runtime/company/keys.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate, SCHEMA_VERSION } from '../../../src/runtime/db/migrate.ts';
import { generateEd25519, rawPublic, signEd25519 } from '../../../src/runtime/devices/keys.ts';
import { BACKUP_FORMAT, BACKUP_VERSION, DB_FILE, MANIFEST_FILE } from '../../../src/runtime/portability/backup.ts';
import { RANGE_CONSENT } from '../../../src/runtime/portability/machine-bound.ts';
import { applyPendingRestore, stageRestore } from '../../../src/runtime/portability/restore.ts';
import { withCaller } from '../../../src/runtime/rpc/caller.ts';
import { calendarConsent } from '../../../src/runtime/settings/calendar-consent.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { nullLogger } from '../fakes.ts';
import { clock, tempDir } from '../store/helpers.ts';

async function snapshot(t: TestContext) {
  const { dir, cleanup } = tempDir('synthetic-snapshot-');
  t.after(cleanup);
  const data = path.join(dir, 'current');
  const saved = path.join(dir, 'saved');
  mkdirSync(data);
  mkdirSync(saved);
  const file = path.join(data, DB_FILE);
  const time = clock();
  const pair = generateEd25519();
  const pc = { deviceId: 'dev_test', publicKey: rawPublic(pair.publicKey), sign: (bytes: Uint8Array) => signEd25519(pair.privateKey, bytes) };
  const scope = { kind: 'owner', person: true, desktop: true } as const;
  const open = async () => {
    const db = new Db(file);
    migrate(db);
    const keys = new CompanyKeys({ db, clock: time, log: nullLogger, host: {
      encrypt: async (plain) => Buffer.from(plain), decrypt: async (cipher) => Buffer.from(cipher).toString(),
    } });
    const consent = calendarConsent(db, pc, time, data);
    consent.bind(keys, () => {});
    assert.equal(consent.enabled(), false, 'a stored but unopened key is insufficient');
    await keys.load();
    return { db, keys, consent };
  };
  const { db, keys, consent } = await open();
  await keys.make();
  const change = (on: boolean) => withCaller({ scope }, () => consent.set(scope, on));
  change(true);
  assert.equal(consent.enabled(), true);
  db.run('VACUUM INTO ?', [path.join(saved, DB_FILE)]); // simulate an older backup containing a valid proof
  const verify = async (enabled: boolean) => {
    const after = await open();
    try {
      assert.ok(after.keys.verifiedPub());
      assert.equal(after.consent.enabled(), enabled);
      assert.equal(new KvRepo(after.db).has(...RANGE_CONSENT), enabled);
    } finally { after.db.close(); }
  };
  return { data, saved, db, change, keys, verify };
}

for (const mode of ['revoked', 'live', 'different company', 'carry-over failed'] as const) {
  test(`staged restore only preserves a current local decision for the same company (${mode})`, async (t) => {
    const { data, saved, db, change, keys, verify } = await snapshot(t);
    writeFileSync(path.join(saved, MANIFEST_FILE), JSON.stringify({ format: BACKUP_FORMAT, version: BACKUP_VERSION, createdAt: 1, schemaVersion: SCHEMA_VERSION }));
    stageRestore(data, saved, 2);
    if (mode === 'different company') { await keys.make(); change(true); }
    if (mode === 'revoked' || mode === 'carry-over failed') change(false);
    if (mode === 'carry-over failed') db.exec('DROP TABLE push_subscriptions'); // roll back carryOver after copying kv
    db.close();
    assert.equal(applyPendingRestore(data, nullLogger), true);
    await verify(mode === 'live');
  });
}

test('bringing back a set-aside profile at its old path discards its valid signature', async (t) => {
  const { data, saved, db, change, verify } = await snapshot(t);
  change(false);
  db.close();
  writeFileSync(path.join(data, OLD_PROFILE_FILE), JSON.stringify({ reason: 'older_schema', path: saved, at: 1 }));
  const version = '1.0.0';
  const token = stageBringBack(data, version, SCHEMA_VERSION);
  assert.equal(applyFreshStart({ dataDir: data, version }, token).kind, 'moved');
  await verify(false);
});
