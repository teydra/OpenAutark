// Remove in the running app (compose/network.ts): where the device's own person pressed it (rpc/handlers/devices.ts), the
// removal goes over the record of own removals (company/own-removals.ts), and the company answers by that record how the device
// comes back (remote/standing.ts). A removal without the person's word goes past it.
// Owns: that these parts are joined, in a real runtime on a temporary data folder. Never: the rule (company/own-removals.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { b64url, generateEd25519, rawPublic } from '../../../src/runtime/devices/keys.ts';
import { createNodeHost } from '../../../src/runtime/host-node.ts';
import { createRuntime } from '../../../src/runtime/main.ts';
import { linkOwnPhone, startOwn } from '../../../src/runtime/remote/own-company.ts';

test('in the running app Remove pressed by the person is noted as their own, and a removal without their word is not', { timeout: 120_000 }, async (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wf-own-removals-'));
  writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ devices: { peerPort: 0 } })); // any free port
  const options = { dataDir: dir, resourcesDir: dir, workspaceDir: path.join(dir, 'workspace'), staticDir: dir, version: 'test', launchToken: 'test', fakeEngine: true, port: 0, relay: '', peer: 'self' as const };
  const runtime = await createRuntime({ ...options, host: createNodeHost(options) });
  t.after(async () => { await runtime.shutdown('quit'); rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });
  const { services: s, network } = runtime;
  const { remote, company } = network.extras;
  await startOwn({ s, remote });
  s.settings.update({ profile: { name: 'Jana Vogt' } });
  const numbers = s.numbers!;
  const jana = numbers.user(numbers.self()!.user)!;
  assert.equal(jana.name, 'Jana Vogt');
  // with a second person in the company only the note says that it was Jana
  numbers.put({ list: 'users', entry: { ...jana, n: 77, name: 'Bea', ref: 'per_bea0000000', role: 'member' } });

  /** Each link and each removal is told to the pages once the addresses are read; the runtime must not end before that. */
  const told = async <T>(work: () => T | Promise<T>): Promise<T> => {
    const heard = new Promise<void>((resolve) => { const off = s.bus.on('pwa.updated', () => { off(); resolve(); }); });
    const done = await work();
    await heard;
    return done;
  };
  const link = async (id: string, name: string) => {
    const key = b64url(rawPublic(generateEd25519().publicKey));
    const said = await told(() => linkOwnPhone(remote, { id, name, pub: key }, () => undefined));
    assert.ok(said.grant, `${name} is linked`);
    return { id: (said.grant as { phone: { deviceId: string } }).phone.deviceId, name, key };
  };
  /** How it comes back when another company of Jana's, which still has it, speaks for it. */
  const back = ({ name, key }: { name: string; key: string }) => {
    assert.notEqual(numbers.deviceByKey(key)?.removedAt, undefined, `${name} is out`);
    return remote.standing(jana.name, { kind: 'phone', name, key }, { vouched: true })?.as;
  };

  const pixel = await link('dev_phone000001', 'Pixel');
  await told(() => network.rpc.call('devices.revoke', { id: pixel.id }, { kind: 'owner', person: true }));
  assert.equal(back(pixel), 'tap', 'Jana pressed Remove');

  const galaxy = await link('dev_phone000002', 'Galaxy');
  await told(() => company.remove(galaxy.key, { own: false }));
  assert.equal(back(galaxy), 'accept', 'it was not her word');

  const nokia = await link('dev_phone000003', 'Nokia');
  await told(() => company.remove(nokia.key));
  assert.equal(back(nokia), 'accept', 'nobody said whose word it was');
  assert.equal(back(pixel), 'tap', 'the later removals change nothing about the first');
});
