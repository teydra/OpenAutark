// The company wire's test vectors (identity-sync P5, 30.11.2026): fixed keys in, the exact values out – the Company ID
// and Personal IDs of a company key, a device certificate (its signed text and Ed25519 signature – deterministic), a list
// row signed by a device, a signed removal, the sealed grant of a pairing (AES-256-GCM under HKDF of a fixed session key
// and transcript), a device mark and what a joining phone says about itself, sealed for the same pairing, the three texts a device signs when it goes, adds one more company or comes back, a leave and signatures no app takes (odd-signatures.ts), and the transcript role texts. `node test/link-vectors/company.ts` writes company-v1.json, read by
// test/unit/company/vectors.test.ts (the runtime runs shared/company) and
// apps/android/test/relay/CompanyVectorsTest.java (Android's port).
// Owns: the vector inputs and how they are run. Never: changes the code it runs.

import { createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { addText, backText, certText, companyIdOf, goneText, leaveText, markOf, personalIdOf, removalText, rowText, sealAbout, sealGrant, type RowBody } from '../../src/shared/company/index.ts';
import { roleText } from '../../src/runtime/remote/requests.ts';
import * as keys from '../../src/runtime/devices/keys.ts';
import { besideThePoint, fromPointOne, mixedKey, withOrder } from './odd-signatures.ts';
import type { Key } from '../unit/person/people.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
export const COMPANY_VECTORS_FILE = path.join(here, 'company-v1.json');
const ED_PKCS8 = Buffer.from('302e020100300506032b657004220420', 'hex');
const edPrivate = (seed: Buffer) => createPrivateKey({ key: Buffer.concat([ED_PKCS8, seed]), format: 'der', type: 'pkcs8' });
const pubOf = (seed: Buffer) => keys.b64url(keys.rawPublic(createPublicKey(edPrivate(seed))));
const signText = (seed: Buffer, text: string) => keys.b64url(sign(null, Buffer.from(text, 'utf8'), edPrivate(seed)));

/** The fixed inputs: seeds of the company key and two device keys, numbers, a session key and transcript. */
export const COMPANY_INPUT = {
  companySeed: Buffer.alloc(32, 0xc1), pcSeed: Buffer.alloc(32, 0x22), phoneSeed: Buffer.alloc(32, 0x11), againSeed: Buffer.alloc(32, 0x12),
  device: 3, user: 2, sessionKey: Buffer.alloc(32, 0x5e), transcript: Buffer.alloc(32, 0x7a), at: 1_790_000_000_000,
};

/** Signatures on which libraries do not all agree, each over the text `textFor` gives for its signer's key: no app takes one, whatever its library says. */
function oddOnes(seed: Buffer, textFor: (key: string) => string): Array<{ why: string; key: string; sig: string }> {
  const by: Key = { name: '', seed, pub: pubOf(seed), sign: (text) => signText(seed, text) };
  const text = textFor(by.pub);
  const mixed = mixedKey(by, textFor, true);
  return [
    { why: 'a key with a small part that falls out: every library takes it', key: mixed.key, sig: mixed.sig },
    { why: 'a point with a small part added: a library that multiplies by 8 takes it', key: by.pub, sig: besideThePoint(by, text) },
    { why: 'a signature that begins with a point of small order', key: by.pub, sig: fromPointOne(by, text) },
    { why: 'the group order added to the second half', key: by.pub, sig: withOrder(by.sign(text)) },
  ];
}

export async function companyVectors(): Promise<Record<string, unknown>> {
  const input = COMPANY_INPUT;
  const company = pubOf(input.companySeed);
  const pc = pubOf(input.pcSeed);
  const phone = pubOf(input.phoneSeed);
  const certBody = { company, device: input.device, user: input.user, key: phone };
  const cert = { ...certBody, sig: signText(input.companySeed, certText(certBody)) };
  const body: RowBody = {
    device: { n: input.device, user: input.user, kind: 'phone', name: 'Pixel', key: phone, ref: 'dev_0123456789abcdefghij', addedAt: input.at, addedBy: 1, token: 'ab'.repeat(32) },
    user: { n: input.user, kind: 'human', name: 'Ana', role: 'member', ref: 'per_ana0000000', manager: 1, addedAt: input.at },
  };
  const row = { ...body, by: pc, sig: signText(input.pcSeed, rowText(body, pc)) };
  const removalBody = { key: phone, at: input.at, by: pc };
  const removal = { ...removalBody, sig: signText(input.pcSeed, removalText(removalBody)) };
  const leaveBody = { user: 'per_ana0000000', keys: [phone], at: input.at };
  const leave = { ...leaveBody, by: pc, sig: signText(input.pcSeed, leaveText({ ...leaveBody, by: pc })) };
  const oddCerts = oddOnes(input.companySeed, (key) => certText({ ...certBody, company: key })).map(({ why, key, sig }) => ({ why, value: { ...certBody, company: key, sig } }));
  const oddLeaves = oddOnes(input.pcSeed, (by) => leaveText({ ...leaveBody, by })).map(({ why, key, sig }) => ({ why, value: { ...leaveBody, by: key, sig } }));
  const grant = { v: 1, me: { user: input.user, device: input.device }, cert, row };
  const goneBody = { ref: body.device!.ref!, key: phone, at: input.at };
  const gone = { ...goneBody, sig: signText(input.phoneSeed, goneText(goneBody)) };
  const again = pubOf(input.againSeed); // the fresh key it makes for the company
  const about = { have: [company], mark: await markOf('android', '9f8e7d6c5b4a3210') };
  return {
    inputs: { companySeed: input.companySeed.toString('hex'), pcSeed: input.pcSeed.toString('hex'), phoneSeed: input.phoneSeed.toString('hex'), againSeed: input.againSeed.toString('hex'), sessionKey: input.sessionKey.toString('hex'), transcript: input.transcript.toString('hex') },
    keys: { company, pc, phone },
    codes: { companyId: await companyIdOf(company), personal: { 1: await personalIdOf(company, 1), 2: await personalIdOf(company, 2), 42: await personalIdOf(company, 42) } },
    cert: { text: certText(certBody), value: cert },
    row: { text: rowText(body, pc), value: row },
    removal: { text: removalText(removalBody), value: removal },
    gone: { text: goneText(goneBody), value: gone },
    add: { text: addText(company, again), pub: again, sig: signText(input.phoneSeed, addText(company, again)) },
    back: { text: backText(goneBody, again), pub: again, value: { gone, sig: signText(input.phoneSeed, backText(goneBody, again)) } },
    leave: { text: leaveText(leave), value: leave },
    odd: { certs: oddCerts, leaves: oddLeaves },
    grant: { plain: JSON.stringify(grant), sealed: await sealGrant(input.sessionKey, input.transcript, grant) },
    marks: { android: { value: '9f8e7d6c5b4a3210', mark: about.mark }, ios: { value: 'b1b2c3d4-e5f6', mark: await markOf('ios', 'b1b2c3d4-e5f6') } },
    about: { plain: JSON.stringify(about), sealed: await sealAbout(input.sessionKey, input.transcript, about) },
    roles: { company: roleText({ kind: 'company' }), personal2: roleText({ kind: 'personal', user: 2 }) },
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  writeFileSync(COMPANY_VECTORS_FILE, `${JSON.stringify(await companyVectors(), null, 2)}\n`);
  console.log(`wrote ${COMPANY_VECTORS_FILE}`);
}
