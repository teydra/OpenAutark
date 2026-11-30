// What the iPhone web app takes of a grant (src/ui/hosted/company.ts takeGrant) and which devices found under a code it
// asks (pair.ts provenOf), with keys made by node:crypto the way the PC signs: a grant that holds gives the membership and
// the company's PCs (the device that answered first, a removed one and phones left out); a certificate for another key,
// a row another device signed, numbers that differ, a company key that does not sign for its public half and a device
// that is not in its own list are refused. Found entries: no certificate, a certificate for another key, another
// company's – not asked; that person's own devices before a CEO's device that answers for the Personal ID.
// Owns: these assertions. Never: a network (pair-flow.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign as nodeSign } from 'node:crypto';
import { b64url, fromB64url, utf8 } from '../../../src/shared/bytes.ts';
import { certText, companyIdOf, personalIdOf, rowText, type RowBody } from '../../../src/shared/company/index.ts';
import { fingerprint, sign, verify } from '../../../src/shared/link/index.ts';
import { takeGrant } from '../../../src/ui/hosted/company.ts';
import { provenOf } from '../../../src/ui/hosted/pair.ts';

interface Ed { pub: string; pkcs8: string; sign(text: string): string }
function ed(): Ed {
  const pair = generateKeyPairSync('ed25519');
  return {
    pub: b64url(pair.publicKey.export({ type: 'spki', format: 'der' }).subarray(-32)),
    pkcs8: pair.privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'),
    sign: (text) => b64url(nodeSign(null, Buffer.from(text, 'utf8'), pair.privateKey)),
  };
}

const cert = (company: Ed, device: number, user: number, key: string) => {
  const body = { company: company.pub, device, user, key };
  return { ...body, sig: company.sign(certText(body)) };
};

function world() {
  const company = ed();
  const pc = ed();
  const other = ed();
  const gone = ed();
  const phone = ed();
  const phoneId = 'dev_phone0000000000001';
  const row = (by: Ed, body: RowBody) => ({ ...body, by: by.pub, sig: by.sign(rowText(body, by.pub)) });
  const phoneRow: RowBody = { device: { n: 4, user: 1, kind: 'phone', name: 'iPhone', key: phone.pub, ref: phoneId, addedAt: 5 }, user: { n: 1, kind: 'human', name: 'Owner', role: 'ceo', ref: 'human' } };
  const grant = () => ({
    v: 1,
    company: { key: { pub: company.pub, pkcs8: company.pkcs8, gen: 0, madeAt: 1 }, name: 'Dojo' },
    cert: cert(company, 4, 1, phone.pub),
    row: row(pc, phoneRow),
    me: { user: 1, device: 4 },
    users: [phoneRow.user],
    devices: [
      { n: 1, user: 1, kind: 'pc', name: 'Tower', key: other.pub, ref: 'dev_tower000000000001', addedAt: 1, addresses: ['http://10.0.0.3:47812', 'file:///x'] },
      { n: 2, user: 1, kind: 'pc', name: 'Desk', key: pc.pub, ref: 'dev_desk0000000000001', addedAt: 1 },
      { n: 3, user: 1, kind: 'pc', name: 'Old', key: gone.pub, ref: 'dev_old00000000000001', addedAt: 1 },
      phoneRow.device,
    ],
    removed: [{ key: gone.pub, at: 9, by: pc.pub, sig: 'x'.repeat(86) }],
    phone: { token: 'tok', deviceId: phoneId },
  });
  return { company, pc, other, phone, phoneId, row, phoneRow, grant, mine: { pub: phone.pub, id: phoneId } };
}

test('a grant that holds: the membership, the company key inside WebCrypto, the company\'s PCs with the one that answered first', async () => {
  const w = world();
  const { company, pcs } = await takeGrant(w.grant(), w.mine, w.pc.pub);
  assert.equal(company.pub, w.company.pub);
  assert.equal(company.name, 'Dojo');
  assert.equal(company.companyId, await companyIdOf(w.company.pub));
  assert.deepEqual(company.me, { user: 1, device: 4 });
  assert.equal(company.cert.key, w.phone.pub);
  assert.equal(company.row.by, w.pc.pub);
  assert.equal(company.privateKey.extractable, false);
  assert.ok(await verify(fromB64url(w.company.pub), utf8('x'), await sign(company.privateKey, utf8('x'))), 'the company key signs for its public half');
  assert.deepEqual(pcs, [
    { deviceId: 'dev_desk0000000000001', name: 'Desk', fingerprint: await fingerprint(fromB64url(w.pc.pub)), publicKey: w.pc.pub },
    { deviceId: 'dev_tower000000000001', name: 'Tower', fingerprint: await fingerprint(fromB64url(w.other.pub)), publicKey: w.other.pub, addresses: ['http://10.0.0.3:47812'] },
  ], 'the answering PC first, the removed PC and the phone left out');
});

test('a grant that does not hold is refused with the reason', async () => {
  const w = world();
  const stranger = ed();
  const bad = async (change: (grant: ReturnType<typeof w.grant>) => void, why: RegExp, by = w.pc.pub) => {
    const grant = w.grant();
    change(grant);
    await assert.rejects(takeGrant(grant, w.mine, by), why);
  };
  await bad((g) => { g.cert = cert(w.company, 4, 1, stranger.pub); }, /certificate is not for this phone/);
  await bad((g) => { g.cert = cert(stranger, 4, 1, w.phone.pub); }, /certificate is not for this phone/);
  await bad((g) => { g.row = w.row(stranger, w.phoneRow); }, /row is not signed by the device that accepted/);
  await bad((g) => { g.row = { ...g.row, sig: g.row.sig.replace(/^./, (c) => (c === 'A' ? 'B' : 'A')) }; }, /row is not signed/);
  await bad((g) => { g.me = { user: 1, device: 5 }; }, /numbers differ/);
  await bad((g) => { g.company.key.pkcs8 = stranger.pkcs8; }, /company key does not open/);
  await bad((g) => { g.company.key.pkcs8 = 'not base64!'; }, /company key does not open/);
  await bad((g) => { g.devices = g.devices.filter((device) => device.key !== w.pc.pub); }, /not in its own list/);
  await assert.rejects(takeGrant(w.grant(), { pub: w.phone.pub, id: 'dev_other0000000000001' }, w.pc.pub), /row is not signed/, 'a row for another device id');
});

test('only devices whose certificate proves the code are asked; that person\'s own devices first', async () => {
  const company = ed();
  const other = ed();
  const keys = [ed(), ed(), ed(), ed(), ed()];
  const entry = (key: Ed, extra: { cert?: unknown; as?: number }) => ({ fp: key.pub.slice(0, 8), pub: fromB64url(key.pub), box: 'box', ...extra });
  const companyId = await companyIdOf(company.pub);
  const found = [
    entry(keys[0], {}), // a device from before: no certificate
    entry(keys[1], { cert: cert(company, 2, 1, keys[0].pub) }), // a certificate for another key
    entry(keys[2], { cert: cert(other, 3, 1, keys[2].pub) }), // another company's
    entry(keys[3], { cert: cert(company, 4, 1, keys[3].pub) }),
  ];
  assert.deepEqual((await provenOf(found, companyId)).map((proven) => [proven.fp, proven.meaning.kind]), [[keys[3].pub.slice(0, 8), 'company']]);
  const personal = await personalIdOf(company.pub, 2);
  const ceos = entry(keys[3], { cert: cert(company, 4, 1, keys[3].pub), as: 2 });
  const own = entry(keys[4], { cert: cert(company, 5, 2, keys[4].pub), as: 2 });
  const proven = await provenOf([ceos, own, entry(keys[2], { cert: cert(other, 3, 2, keys[2].pub), as: 2 })], personal);
  assert.deepEqual(proven.map((row) => [row.fp, row.meaning]), [[own.fp, { kind: 'personal', user: 2 }], [ceos.fp, { kind: 'personal', user: 2 }]]);
  assert.deepEqual(await provenOf([entry(keys[4], { cert: cert(company, 5, 2, keys[4].pub), as: 3 })], personal), [], 'a Personal ID it does not answer for');
});
