// Two companies of one account on one PC, for the tests of the pairing: the first one's folder is the issuer (its runtime
// answers profiles.takePhone over loopback, as the app does), the second one is a rig device whose real handlers answer.
// Owns: these folders and the loopback issuer, both gone when the test ends.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { b64url, generateEd25519, rawPublic } from '../../../src/runtime/devices/keys.ts';
import { linkProfile, takePhone } from '../../../src/runtime/remote/profile-phone.ts';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import type { Dev } from './rig.ts';

export const newKey = () => b64url(rawPublic(generateEd25519().publicKey));
export const handset = (pub = newKey()) => ({ id: 'dev_phone00000000000002', name: 'Pixel', kind: 'phone' as const, pub, addresses: [] });

/** `sibling` is the second company's desk, which redeems its ticket at the first over loopback; `reply` may change what it answers (an older version). */
export async function account(t: { after(fn: () => void): void }, sibling: Dev, reply: (value: unknown) => unknown = (value) => value) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'autark-siblings-'));
  const companies = { first: path.join(root, 'Autark'), dir: path.join(root, 'Autark Companies') };
  const second = path.join(companies.dir, 'company-2');
  for (const [dir, company] of [[companies.first, 'One'], [second, 'Two']]) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ profile: { name: 'Alex Lane', company } }));
  }
  let redeemed = 0;
  const issuer = createServer((req, res) => {
    let text = '';
    req.on('data', (chunk) => { text += chunk; });
    req.on('end', () => {
      const { params } = JSON.parse(text) as { params: { ticket: string; folder: string } };
      redeemed++;
      try { res.end(JSON.stringify({ id: 1, result: reply(takePhone(params.ticket, params.folder)) })); }
      catch { res.end(JSON.stringify({ id: 1, error: { code: 'forbidden', message: 'Approve' } })); }
    });
  });
  await new Promise<void>((resolve) => { issuer.listen(0, '127.0.0.1', resolve); });
  t.after(() => { issuer.close(); rmSync(root, { recursive: true, force: true }); });
  writeFileSync(path.join(companies.first, 'runtime.json'), JSON.stringify({ port: (issuer.address() as AddressInfo).port, token: 't'.repeat(32), pid: process.pid }));
  const table = createHandlerTable();
  const link = linkProfile({ dataDir: companies.first, companies }, ['company-2'], undefined, async (_dir, method, params) => table.get(method)!.handler(params as never, {
    scope: { kind: 'owner' }, services: { host: { app: { dataDir: second, companies } } }, extras: { remote: sibling.remote },
  } as never));
  return { link, redeemed: () => redeemed };
}
