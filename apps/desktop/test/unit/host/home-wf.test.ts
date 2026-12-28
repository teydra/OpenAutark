// An ordinary terminal chooses a single running company of this user only. Explicit targets stay explicit.
// Owns: wf discovery on a temporary filesystem. Never: connects to any endpoint.
import assert from 'node:assert/strict';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { startingCompany } from '../../../src/main/companies.ts';
import { markSetUp } from '../../../src/runtime/devices/connect.ts';
import { leaveHome, publishHome } from '../../../src/runtime/onboarding/user-home.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { LEGACY } from '../../../src/runtime/root/person.ts';
import { removeHome, writeHome } from '../../../src/host/user-home.ts';
import { LOCAL_PROFILE_FILE, REMOVED_FILE } from '../../../src/shared/model/companies.ts';
import { userHomes } from '../../../src/shared/model/my-id.ts';
import { discover, nodeDiscoverEnv, type DiscoverEnv } from '../../../src/runtime/wf-cli/discover.ts';
import { homePc } from './home-fixture.ts';

const runtime = (dir: string, home = false, pid = 1) => writeFileSync(path.join(dir, 'runtime.json'),
  JSON.stringify({ home, pid, port: 1, token: 'test-only' }));

function terminal(p: ReturnType<typeof homePc>): DiscoverEnv {
  const win = process.platform === 'win32';
  return {
    ...nodeDiscoverEnv(), platform: win ? 'win32' : 'linux',
    env: win ? { APPDATA: p.root } : { XDG_CONFIG_HOME: p.root }, alive: (pid) => pid === 1,
  };
}

test('wf chooses just one running company, names explicit choices for several, and never crosses users', (t) => {
  const p = homePc(t);
  const env = terminal(p);
  const own = p.registered();
  p.home(1, own);
  runtime(p.first, true, 2); // last active home is stopped
  runtime(p.add(2, p.registered()));
  runtime(p.add(3));
  runtime(p.add(4, own), false, 2);
  p.loading(5, own);
  runtime(p.folder(5));
  runtime(p.add(6, own));
  writeFileSync(path.join(p.folder(6), REMOVED_FILE), '{}');
  assert.ok(!discover({}, env).ok);
  runtime(p.add(7, own));
  const loading = discover({}, env);
  assert.ok(!loading.ok && loading.message.includes('--data'));
  runtime(p.folder(5), false, 2); // stopped; no ambiguity
  const only = discover({}, env);
  assert.ok(only.ok && only.endpoint.dataDir === p.folder(7));
  runtime(p.add(8, own));
  const many = discover({}, env);
  assert.ok(!many.ok);
  assert.ok(many.message.includes(`--data "${p.folder(7)}"`) && many.message.includes(`--data "${p.folder(8)}"`));
  assert.doesNotMatch(many.message, /company-[2-6]|test-only/);
  const explicit = discover({ data: p.folder(7) }, env);
  assert.ok(explicit.ok && explicit.endpoint.dataDir === p.folder(7));
  runtime(p.first, true);
  const directed = discover({}, { ...env, env: { ...env.env, AUTARK_DATA: p.first } });
  assert.ok(directed.ok && directed.endpoint.dataDir === p.first);
  userHomes.on = false;
  const off = discover({}, env);
  assert.ok(off.ok && off.endpoint.dataDir === p.first);
  userHomes.on = true;
  removeHome(p.first); // a publication alone is not a home
  const promoted = discover({}, env);
  assert.ok(promoted.ok && promoted.endpoint.dataDir === p.first);
});

test('wf never selects a registered company known only by its folder record for the default home', (t) => {
  const p = homePc(t);
  const env = terminal(p);
  p.home(1);
  runtime(p.first, true);
  runtime(p.recorded(2));
  const alone = discover({}, env);
  assert.ok(!alone.ok && !alone.message.includes('company-2'));
  // Old releases wrote this placeholder regardless of the owner; it is not evidence of one.
  writeFileSync(path.join(p.folder(2), LOCAL_PROFILE_FILE), JSON.stringify({ id: LEGACY }));
  assert.equal(startingCompany(null, p.companies), null);
  runtime(p.add(3));
  const owned = discover({}, env);
  assert.ok(owned.ok && owned.endpoint.dataDir === p.folder(3));
});

test('wf sees the same first company during a join, after rollback, and with an old mark after promotion', (t) => {
  const p = homePc(t);
  const env = terminal(p);
  p.home(1, LEGACY, 'connect');
  const { db } = p.boot(1);
  runtime(p.add(2));
  assert.ok(!discover({}, env).ok); // no first publication: never infer a home from a mark
  publishHome(db, (home) => runtime(p.first, home));
  const target = () => {
    const found = discover({}, env);
    assert.ok(found.ok);
    return found.endpoint.dataDir;
  };
  assert.equal(target(), p.folder(2));
  const kv = new KvRepo(db);
  assert.throws(() => leaveHome(db, () => db.tx(() => {
    kv.set('company', 'key', {}, 1);
    throw new Error('test rollback');
  })), /test rollback/);
  assert.equal(target(), p.folder(2));
  leaveHome(db, () => db.tx(() => {
    writeHome(p.first, { user: LEGACY });
    assert.equal(target(), p.first); // withdrawal precedes the commit itself
    kv.set('company', 'key', {}, 2);
    kv.set('company', 'joining', {}, 2);
  }));
  assert.equal(startingCompany(null, p.companies), null);
  assert.equal(target(), p.first);
  rmSync(path.join(p.first, 'runtime.json'));
  assert.ok(!discover({}, env).ok);
});

test('if the home publication cannot change, setup waits and a retry can still finish', (t) => {
  const p = homePc(t);
  const env = terminal(p);
  p.home(1);
  const { db, s } = p.boot(1);
  runtime(p.add(2));
  let held = true;
  publishHome(db, (home, changing) => {
    if (changing && !home && held) throw new Error('test hold');
    runtime(p.first, home);
  });
  assert.throws(() => markSetUp(s), /test hold/);
  assert.equal(new KvRepo(db).has('company.state', 'setUp'), false);
  const before = discover({}, env);
  assert.ok(before.ok && before.endpoint.dataDir === p.folder(2));
  held = false;
  markSetUp(s);
  writeHome(p.first, { user: LEGACY });
  const after = discover({}, env);
  assert.ok(after.ok && after.endpoint.dataDir === p.first);
});

test('a sibling promoted in place stays a choice even if its old mark returns', (t) => {
  const p = homePc(t);
  const env = terminal(p);
  p.home(1);
  runtime(p.first, true);
  p.home(2);
  const { db, s } = p.boot(2);
  publishHome(db, (home) => runtime(p.folder(2), home));
  runtime(p.add(3));
  const before = discover({}, env);
  assert.ok(before.ok && before.endpoint.dataDir === p.folder(3));
  markSetUp(s);
  writeHome(p.folder(2), { user: LEGACY });
  assert.equal(startingCompany(null, p.companies), 'company-2');
  const after = discover({}, env);
  assert.ok(!after.ok && after.message.includes(p.folder(2)) && after.message.includes(p.folder(3)));
});

test('if promotion finishes during discovery, wf asks for an explicit folder', (t) => {
  const p = homePc(t);
  const env = terminal(p);
  p.home(1);
  const { db, s } = p.boot(1);
  publishHome(db, (home) => runtime(p.first, home));
  runtime(p.add(2));
  const result = discover({}, { ...env, alive: () => { markSetUp(s); return true; } });
  assert.ok(!result.ok && result.message.includes('--data'));
  const next = discover({}, env);
  assert.ok(next.ok && next.endpoint.dataDir === p.first);
});

test('wf does not silently choose another folder while a completed or obsolete follow mark remains', (t) => {
  const p = homePc(t);
  const env = terminal(p);
  p.home(1);
  runtime(p.first, true);
  p.loading(2);
  const { db } = p.boot(2);
  const kv = new KvRepo(db);
  kv.set('company', 'key', { pub: 'test' }, 1);
  kv.set('sync.pos', 'fixture', { first: false, retry: [] }, 2);
  runtime(p.folder(2));
  runtime(p.add(3));
  const mark = path.join(p.folder(2), '.follow.json');
  for (const key of ['test', 'obsolete']) {
    writeFileSync(mark, JSON.stringify({ key, from: 'first' }));
    const found = discover({}, env);
    assert.ok(!found.ok && found.message.includes('--data') && found.message.includes(p.folder(2)) && found.message.includes(p.folder(3)));
    assert.doesNotMatch(found.message, /test-only/);
    const explicit = discover({ data: p.folder(2) }, env);
    assert.ok(explicit.ok && explicit.endpoint.dataDir === p.folder(2));
    assert.ok(existsSync(mark)); // wf never repairs a mark
    assert.equal(startingCompany(null, p.companies), 'company-2');
  }
});
