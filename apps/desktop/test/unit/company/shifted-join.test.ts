// Reserved Company IDs: the input, signed discovery and the answering device all have to agree.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newCompanyNumberOf } from '../../../../../services/remote-relay/src/numbers.ts';
import { fingerprintOf } from '../../../../../services/remote-relay/src/protocol.ts';
import { codeLink, companyIdOf, isNewCompanyId, isPairText, newCompanyIdOf, readPairCode } from '../../../src/shared/company/index.ts';
import { validRemoteId } from '../../../src/shared/model/remote.ts';
import { isPersonNumber } from '../../../src/shared/person/proof.ts';
import { markNewCompany } from '../../../src/runtime/company/keys.ts';
import { newCompanyIdOfFingerprint } from '../../../src/runtime/remote/id.ts';
import { provesCode } from '../../../src/runtime/remote/join-parts.ts';
import { proves, type Found } from '../../../src/runtime/remote/find.ts';
import { readCode } from '../../../src/ui/settings/connect-text.ts';
import { memoryDb } from '../devices/fakes.ts';
import { key } from '../person/people.ts';
import { acceptOn, settle, World } from './rig.ts';

test('new Company ID: both local paths agree with the server, not with legacy codes or My ID', async () => {
  assert.equal(newCompanyIdOfFingerprint('0'.repeat(64)), '994429225');
  const pub = 'rNzISU1Fj0SnqqwdaoTsYk2u6IQ22yribme6ZFoQYig';
  assert.equal(await newCompanyIdOf(pub), '529280952');
  for (const company of [pub, key('other').pub, key('first').pub]) {
    const long = fingerprintOf(Buffer.from(company, 'base64url'));
    const id = await newCompanyIdOf(company);
    assert.equal(id, newCompanyNumberOf(long));
    assert.equal(id, newCompanyIdOfFingerprint(long));
    assert.ok(isNewCompanyId(id) && !validRemoteId(id) && !isPersonNumber(id));
    assert.ok(!isNewCompanyId(await companyIdOf(company)));
  }
  assert.ok(isNewCompanyId('000000002'));
  assert.throws(() => readPairCode('000000005'), /typo/);
  assert.throws(() => readPairCode('000000003'), /typo/);
});

for (const qr of [false, true]) test(`reserved Company ID by ${qr ? 'QR' : 'typed digits'}: proof and acceptance, no legacy fallback`, async () => {
  const db = memoryDb();
  markNewCompany(db);
  const world = new World();
  const holder = await world.add('Here', 'http://10.0.0.1:47812', { db });
  const pub = holder.company.keys.pub()!;
  const id = await newCompanyIdOf(pub);
  assert.equal(holder.hello?.(), undefined, 'not advertised while waiting for confirmation');
  await holder.company.keys.reserve(async () => ({ yes: true }));
  await settle();
  assert.equal(holder.company.ids().companyId, id);
  const answer = holder.hello!() as Found;
  const other = key('not this company').pub;
  const wrong = await newCompanyIdOf(other);
  assert.equal(await proves(answer, wrong), undefined);
  assert.equal(await proves({ ...answer, pub: other }, id), undefined);
  assert.equal(await provesCode(answer.cert, answer.pub, wrong, { kind: 'company' }), undefined);
  assert.equal(await provesCode(answer.cert, answer.pub, id, { kind: 'personal', user: 1 }), undefined);
  const fresh = await world.add('There', 'http://10.0.0.2:47812', { setUp: false });
  await assert.rejects(fresh.remote.connect({ code: codeLink(id, other) }), { code: 'not_found' });
  assert.equal(holder.shown.length, 0);
  const text = qr ? codeLink(id, pub) : id;
  assert.ok(isPairText(text));
  assert.deepEqual(readCode(qr ? text : id.slice(0, 3) + ' ' + id.slice(3), true), { code: text });
  const out = await fresh.remote.connect({ code: text, name: 'Jamie' });
  await settle();
  assert.equal(out.code.length, qr ? 4 : 8);
  await acceptOn(holder, holder.shown[0]!.id);
  await settle(20);
  assert.equal(fresh.remote.state().outgoing?.status, 'accepted', fresh.remote.state().outgoing?.reason);
  assert.equal(fresh.company.keys.pub(), pub);
  assert.equal(fresh.company.keys.shifted(), true);
  assert.equal(fresh.company.ids().companyId, undefined, 'confirmation is not transferred');
  await fresh.company.keys.reserve(async () => ({ yes: true }));
  assert.equal(fresh.company.ids().companyId, id);
});
