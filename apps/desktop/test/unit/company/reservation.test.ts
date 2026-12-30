// Shifted Company IDs: real company key, encrypted row, transaction, grant and signatures;
// only the registered connection is a fake. No number service or live data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CompanyKeys, companyIdIn, markNewCompany } from '../../../src/runtime/company/keys.ts';
import { fromB64url, verifyEd25519 } from '../../../src/runtime/devices/keys.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { companyIdOf, newCompanyIdOf } from '../../../src/shared/company/index.ts';
import { ManualClock, fakeHost, memoryDb, silentLog } from '../devices/fakes.ts';
import { World } from './rig.ts';

const keysFor = (db: ReturnType<typeof memoryDb>) => new CompanyKeys({ db, host: fakeHost(), clock: new ManualClock(), log: silentLog });
const yes = async () => ({ yes: true });

test('new company: local identity before confirmation, signature only on take, have on every connection', async () => {
  const db = memoryDb();
  markNewCompany(db);
  const { company } = await new World().add('New', 'http://10.0.0.1:47812', { db });
  const keys = company.keys;
  const pub = keys.pub()!;
  const id = await newCompanyIdOf(pub);
  assert.equal(company.cert()?.company, pub);
  assert.equal(company.relay().shifted, true);
  assert.equal(keys.grant()?.shifted, true);
  const read = () => companyIdIn(new KvRepo(db).get('company', 'key'));
  assert.equal(company.ids().companyId, undefined);
  assert.equal(read(), undefined);
  assert.equal(keys.storedCompanyId(), undefined);
  const sent: string[] = [];
  const heard: string[] = [];
  keys.onChange(() => { if (keys.companyId()) heard.push(keys.companyId()!); });
  assert.deepEqual(await keys.reserve(async (op, claim) => {
    sent.push(op);
    assert.equal(company.ids().companyId, undefined);
    assert.equal(read(), undefined);
    if (op === 'take') {
      const { sig, ...publicPart } = claim;
      assert.deepEqual(publicPart, { company: pub, number: id });
      assert.match(sig!, /^[A-Za-z0-9_-]{86}$/);
      assert.ok(verifyEd25519(fromB64url(pub), Buffer.from(`wf-company-number-v2|${pub}|${id}`), fromB64url(sig!)));
    } else assert.deepEqual(claim, { company: pub, number: id });
    return { yes: true };
  }), { yes: true });
  assert.deepEqual(sent, ['take', 'have']);
  assert.deepEqual(heard, [id]);
  assert.equal(company.ids().companyId, id);
  assert.equal(read(), id);
  const restart = keysFor(db);
  assert.equal(restart.storedCompanyId(), id);
  await restart.load();
  assert.equal(restart.companyId(), id);
  await restart.reserve(async (op) => { sent.push(op); return { yes: true }; });
  assert.deepEqual(sent, ['take', 'have', 'have']);
  await restart.reserve(async () => ({ code: 'busy' }));
  assert.equal(restart.companyId(), id);
  await restart.reserve(async () => ({ yes: false }));
  assert.equal(restart.companyId(), undefined);
  assert.equal(read(), undefined);
  assert.equal(restart.pub(), pub);
});

test('grant carries the format, not a local confirmation, and never downgrades the same key', async () => {
  const db = memoryDb();
  markNewCompany(db);
  const keys = keysFor(db);
  await keys.makeInitial();
  await keys.reserve(yes);
  const grant = keys.grant()!;
  assert.equal('confirmed' in grant, false);
  const next = keysFor(memoryDb());
  assert.equal(await next.take({ ...grant, confirmed: true }, true), true);
  assert.equal(next.companyId(), undefined);
  assert.equal(next.shifted(), true);
  assert.equal(await next.take({ ...grant, shifted: undefined }, true), false);
  assert.equal(next.grant()?.shifted, true);
  await next.reserve(yes);
  assert.equal(next.companyId(), keys.companyId());
});

test('legacy bootstrap, upgrade and explicit legacy rotation do not reserve or change format', async () => {
  const db = memoryDb();
  const keys = keysFor(db);
  await keys.makeInitial();
  assert.equal(keys.companyId(), await companyIdOf(keys.pub()!));
  assert.equal(keys.grant()?.shifted, undefined);
  markNewCompany(db); // even a repeat Start cannot upgrade a held key
  const restart = keysFor(db);
  await restart.load();
  assert.equal(restart.companyId(), keys.companyId());
  await restart.reserve(async () => assert.fail('legacy number command'));
  await restart.make();
  assert.equal(restart.companyId(), await companyIdOf(restart.pub()!));
});

test('refusal, interruption, delayed responses and manual rotation cannot publish an unconfirmed key', async () => {
  const db = memoryDb();
  markNewCompany(db);
  const keys = keysFor(db);
  await keys.makeInitial();
  const pub = keys.pub();
  await assert.rejects(keys.reserve(async () => { throw new Error('offline'); }), /offline/);
  const busy = { code: 'busy', wait: 17 };
  assert.deepEqual(await keys.reserve(async () => busy), busy);
  assert.deepEqual(await keys.reserve(async (op) => { assert.equal(op, 'take'); return { yes: false }; }), { yes: false });
  await keys.reserve(async (op) => ({ yes: op === 'take' }));
  assert.equal(keys.pub(), pub);
  assert.equal(keys.companyId(), undefined);
  const restart = keysFor(db);
  await restart.load();
  assert.equal(restart.pub(), pub);
  assert.equal(restart.companyId(), undefined);
  for (const delayed of ['take', 'have']) {
    assert.deepEqual(await restart.reserve(async (op) => {
      if (op === delayed) await restart.make(); // an explicit user action while the old request was in flight
      return { yes: true };
    }), { yes: false });
    assert.equal(restart.companyId(), undefined);
    assert.equal(restart.storedCompanyId(), undefined);
    assert.equal(restart.shifted(), true);
  }
  await restart.reserve(yes);
  assert.equal(restart.companyId(), await newCompanyIdOf(restart.pub()!));
});
