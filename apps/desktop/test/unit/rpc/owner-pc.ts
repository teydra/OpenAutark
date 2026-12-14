// Owns: an invented local PC, numbered using production storage, and a manual clock.
// Never: a real profile, Electron, device keys or network connections.

import type { TestContext } from 'node:test';
import { createPeople } from '../../../src/runtime/compose/people.ts';
import { DevicesRepo, publicDevice } from '../../../src/runtime/devices/repo.ts';
import { createNumbers } from '../../../src/runtime/numbers/index.ts';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { rpcFixture, TestClient } from './s1-helpers.ts';

export const renderer = { kind: 'owner', desktop: true, person: true } as const;

export function ownerFixture(t: TestContext) {
  const f = rpcFixture({ table: createHandlerTable() });
  t.after(() => { f.cleanup(); f.db.close(); });
  const repo = new DevicesRepo(f.db);
  const local = repo.upsert({
    id: 'dev_local', self: true, name: 'Paper PC', kind: 'pc', role: 'home', status: 'online',
    fingerprint: 'invented', publicKey: 'invented', addresses: [], caps: {}, lastSeenAt: f.clock.now(),
  });
  const numbers = createNumbers(f);
  Object.assign(f.services, {
    numbers, host: { ...f.services.host, kind: 'electron' },
    devices: { self: () => publicDevice(repo.get(local.id)!) },
  });
  createPeople(f.services);
  const pc = new TestClient(f.server, renderer);
  const plain = (title: string) => f.tasks.create({ title, assigneeKind: 'human', createdBy: 'human' });
  return { ...f, pc, repo, local, numbers, plain };
}
