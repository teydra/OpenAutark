// identity-sync P5: the company wire's vectors (test/link-vectors/company-v1.json) are what the shared code gives today –
// the runtime runs shared/company; the meeting server's own copy of the codes and the certificate
// check (services/remote-relay/src/company.ts) and the runtime's synchronous Company ID (remote/id.ts) agree with it;
// the certificate, row and removal checks take the vectors and refuse a changed byte; the sealed grant opens.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { addOk, backOk, certOk, goneOk, markOf, openAbout, openGrant, removalOk, rowOk } from '../../../src/shared/company/index.ts';
import { companyIdOfKey } from '../../../src/runtime/company/keys.ts';
import { membershipOf, personalIdOf as serverPersonalId } from '../../../../../services/remote-relay/src/company.ts';
import { COMPANY_VECTORS_FILE, COMPANY_INPUT, companyVectors } from '../../link-vectors/company.ts';

const file = JSON.parse(readFileSync(COMPANY_VECTORS_FILE, 'utf8'));

test('the committed company vectors are what the shared code gives today', async () => {
  assert.deepEqual(await companyVectors(), file);
});

test('the meeting server and the runtime derive the same codes; the server proves the same certificate', () => {
  assert.equal(companyIdOfKey(file.keys.company), file.codes.companyId);
  for (const [n, code] of Object.entries(file.codes.personal)) assert.equal(serverPersonalId(file.keys.company, Number(n)), code);
  const member = membershipOf({ cert: file.cert.value, users: [42] }, Buffer.from(file.keys.phone, 'base64url'));
  assert.ok(member);
  assert.equal(member!.companyId, file.codes.companyId);
  assert.equal(member!.answers.get(file.codes.personal[42]), 42);
  assert.equal(member!.answers.get(file.codes.personal[2]), 2, 'its own user\'s Personal ID too');
  assert.equal(membershipOf({ cert: file.cert.value }, Buffer.from(file.keys.pc, 'base64url')), undefined, 'a certificate for another key');
});

test('certificate, row and removal checks take the vectors and refuse a changed byte', async () => {
  assert.ok(await certOk(file.cert.value, file.keys.phone));
  assert.equal(await certOk({ ...file.cert.value, user: 1 }), undefined);
  assert.ok(await rowOk(file.row.value));
  assert.equal(await rowOk({ ...file.row.value, device: { ...file.row.value.device, name: 'Other' } }), undefined);
  assert.ok(await removalOk(file.removal.value));
  assert.equal(await removalOk({ ...file.removal.value, at: file.removal.value.at + 1 }), undefined);
});

test('what a device signs when it goes, adds a company or comes back is taken as it is, and with nothing changed (23.12.2026)', async () => {
  const { gone, add, back, keys } = file;
  assert.deepEqual(await goneOk(gone.value), gone.value);
  assert.equal(await goneOk({ ...gone.value, at: gone.value.at + 1 }), undefined);
  assert.equal(await addOk(keys.phone, keys.company, add.pub, add.sig), true);
  assert.equal(await addOk(keys.phone, keys.company, keys.pc, add.sig), false, 'another fresh key');
  assert.equal(await addOk(keys.pc, keys.company, add.pub, add.sig), false, 'another device');
  assert.deepEqual(await backOk(back.value, back.pub), gone.value);
  assert.equal(await backOk(back.value, keys.pc), undefined, 'a goodbye somebody else saw brings nobody in');
});

test('the sealed grant opens with the session key and transcript, and with nothing else', async () => {
  const opened = await openGrant(COMPANY_INPUT.sessionKey, COMPANY_INPUT.transcript, file.grant.sealed);
  assert.equal(JSON.stringify(opened), file.grant.plain);
  assert.equal(await openGrant(Buffer.alloc(32, 1), COMPANY_INPUT.transcript, file.grant.sealed), undefined);
});

test('what a phone says about itself opens the same way, and a device mark is one on every platform (22.12.2026)', async () => {
  const opened = await openAbout(COMPANY_INPUT.sessionKey, COMPANY_INPUT.transcript, file.about.sealed);
  assert.deepEqual(opened, JSON.parse(file.about.plain));
  assert.equal(await openAbout(Buffer.alloc(32, 1), COMPANY_INPUT.transcript, file.about.sealed), undefined);
  for (const platform of ['android', 'ios'] as const) assert.equal(await markOf(platform, file.marks[platform].value), file.marks[platform].mark);
});