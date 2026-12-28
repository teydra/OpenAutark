// An isolated desktop with no personal data, no network and no app process. Only this fixture changes its gates.
// Owns: fresh folders and databases. Never: reads a real profile, a runtime token or a stored company key.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { TestContext } from 'node:test';
import { writeHome, type HomeBegin } from '../../../src/host/user-home.ts';
import { userHomes } from '../../../src/shared/model/my-id.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { bind, bindingFile, LEGACY, startPerson, verifiedBindings } from '../../../src/runtime/root/person.ts';
import { usersApart } from '../../../src/runtime/root/local-users.ts';
import { startHome } from '../../../src/runtime/onboarding/user-home.ts';

export function homePc(t: TestContext) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'autark-home-'));
  const first = path.join(root, 'Autark');
  const dir = first + ' Companies';
  const companies = { first, dir };
  const enabled = userHomes.on;
  const apart = usersApart.on;
  const open = new Set<Db>();
  userHomes.on = true;
  usersApart.on = true;
  t.after(() => {
    userHomes.on = enabled;
    usersApart.on = apart;
    for (const db of open) db.close();
    rmSync(root, { recursive: true, force: true });
  });
  const folder = (n: number) => n === 1 ? first : path.join(dir, `company-${n}`);
  const app = (n: number) => ({ dataDir: folder(n), companies });
  const add = (n: number, user: string = LEGACY) => {
    const data = folder(n);
    mkdirSync(data, { recursive: true });
    bind(data, { id: user, storeId: user });
    return data;
  };
  const home = (n: number, user: string = LEGACY, begin?: HomeBegin) => writeHome(add(n, user), { user, begin });
  const loading = (n: number, user: string = LEGACY) => writeFileSync(path.join(add(n, user), '.follow.json'), JSON.stringify({ key: 'test', from: 'first' }));
  const registered = () => {
    const id = randomUUID();
    mkdirSync(path.join(dir, '.profiles', 'local', id), { recursive: true });
    return id;
  };
  // A registered person's company whose binding is known only to the PC's record of started folders.
  const recorded = (n: number) => {
    const user = registered();
    const data = add(n, user);
    writeFileSync(path.join(data, 'settings.json'), '{}');
    startPerson(app(n));
    rmSync(bindingFile(data));
    assert.equal(verifiedBindings(app(n))(data)?.id, user);
    return data;
  };
  const boot = (n: number, flags: { noScreen?: boolean; start?: 'new' | 'join'; step?: string } = {}) => {
    const db = new Db(path.join(folder(n), 'workforce.db'));
    open.add(db);
    migrate(db);
    let step = flags.step ?? 'tour';
    const heard = new Set<() => void>();
    const s = {
      db, host: { app: { ...app(n), start: flags.start }, noScreen: flags.noScreen },
      settings: { get: () => ({ onboarding: { step } }), keepWhole: () => {} },
      bus: { on: (_event: string, run: () => void) => { heard.add(run); return () => { heard.delete(run); }; } },
    } as unknown as Pick<RuntimeServices, 'db' | 'host' | 'settings' | 'bus'>;
    startHome(s);
    /** The settings say another step, as after an edit of their file or a word from another device. */
    const say = (next: string) => { step = next; for (const run of [...heard]) run(); };
    return { s, db, say, listeners: () => heard.size, close: () => { db.close(); open.delete(db); } };
  };
  mkdirSync(first);
  mkdirSync(dir);
  return { root, first, dir, companies, folder, app, add, home, loading, registered, recorded, boot };
}
