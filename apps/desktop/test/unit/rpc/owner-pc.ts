// Owns: an invented local PC, numbered using production storage, and a manual clock.
// Never: a real profile, Electron, device keys or network connections.

import type { TestContext } from 'node:test';
import { createPeople } from '../../../src/runtime/compose/people.ts';
import { bootOwnerPc, storedOwnerPc } from '../../../src/runtime/devices/owner-pc.ts';
import { DeviceMesh } from '../../../src/runtime/devices/mesh.ts';
import { b64url, fingerprintOf } from '../../../src/runtime/devices/keys.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { createNumbers } from '../../../src/runtime/numbers/index.ts';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { rpcFixture, TestClient } from './s1-helpers.ts';

export const renderer = { kind: 'owner', desktop: true, person: true } as const;

export function ownerFixture(t: TestContext) {
  const f = rpcFixture({ table: createHandlerTable() });
  t.after(() => { f.cleanup(); f.db.close(); });
  const repo = new DevicesRepo(f.db);
  // The public fields an established profile brings to a second launch. No device keypair or dial.
  const publicKey = Buffer.alloc(32, 7);
  const identity = { deviceId: 'dev_local', publicKey, fingerprint: fingerprintOf(publicKey) };
  const local = repo.upsert({
    id: identity.deviceId, self: true, name: 'Paper PC', kind: 'pc', role: 'home', status: 'online',
    fingerprint: identity.fingerprint, publicKey: b64url(publicKey), addresses: [], caps: {}, lastSeenAt: f.clock.now(),
  });
  const numbers = createNumbers({ ...f, stampIds: true });
  Object.assign(f.services, {
    numbers, host: { ...f.services.host, kind: 'electron' },
    devices: new DeviceMesh({ db: f.db, clock: f.clock, log: f.services.log, bus: f.bus, identity: identity as never,
      dial: async () => { throw new Error('offline'); } }),
  });
  createPeople(f.services);
  const stored = storedOwnerPc(f.db);
  const ownerPc = bootOwnerPc(stored, identity);
  const electron = (client: 'desktop' | 'main', boot?: string) =>
    new TestClient({ attach: connection => f.server.attachElectron(connection, client, boot) }, renderer);
  const pc = electron('desktop', ownerPc);
  const plain = (title: string) => f.tasks.create({ title, assigneeKind: 'human', createdBy: 'human' });
  return { ...f, pc, repo, local, numbers, plain, electron, ownerPc, identity };
}
