// What keeps a company awake (runtime/compose/rest-readiness.ts), on a real database: one case per kind of busy, each on a
// company that is still without it – so a case proves its own word and that nothing else says it. A new check without a
// case here fails the first test.
// Owns: these assertions. Never: the rule and its times (test/unit/shared/company-rest.test.ts), a real device or network.

import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { createCalls, stopCalls } from '../../../src/runtime/calls/wiring.ts';
import { BROWSER_USED_MS, CHECKS, restReadiness, worksFor, type RestSources } from '../../../src/runtime/compose/rest-readiness.ts';
import { missed } from '../../../src/runtime/devices/back-wake.ts';
import { foldersOf } from '../../../src/runtime/devices/folders/service.ts';
import { b64url, fingerprintOf, generateEd25519, rawPublic } from '../../../src/runtime/devices/keys.ts';
import { receivePiece } from '../../../src/runtime/devices/receive-file.ts';
import { clearRemovedHere, setRemovedHere } from '../../../src/runtime/devices/removed-here.ts';
import { DevicesRepo, type DeviceRecord } from '../../../src/runtime/devices/repo.ts';
import { Feed } from '../../../src/runtime/devices/sync/feed.ts';
import { fileActivity, withFileTransfer } from '../../../src/runtime/devices/sync/lane-activity.ts';
import { HAS_NS } from '../../../src/runtime/devices/sync/pull.ts';
import { SERVICE_ACCOUNT_IDS } from '../../../src/runtime/feedback/receive.ts';
import { createNumbers } from '../../../src/runtime/numbers/index.ts';
import { selfNumbers } from '../../../src/runtime/numbers/store.ts';
import { PeopleRepo } from '../../../src/runtime/people/repo.ts';
import { GRANT_MS } from '../../../src/runtime/security/approvals.ts';
import { Security } from '../../../src/runtime/security/service.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { DEFAULT_PERSON_SCOPES } from '../../../src/shared/model/people.ts';
import { securityDefaults } from '../../../src/shared/model/security-settings.ts';
import { agent } from '../chat/harness.ts';
import { overAt } from '../../../src/shared/model/cloud-machine.ts';
import { jobRow, machineRow } from '../cloud/fake.ts';
import { world } from '../cloud/line-world.ts';
import { rpcFixture } from '../rpc/s1-helpers.ts';

const MINUTE = 60_000;

/** A company at rest-readiness: set up, one own phone that is offline, a meeting server, nothing going on. */
function stillCompany(t: TestContext) {
  const f = rpcFixture();
  t.after(() => { stopCalls(f.services); f.cleanup(); });
  const s = f.services as RuntimeServices;
  const repo = new DevicesRepo(f.db);
  const kv = new KvRepo(f.db);
  const online = new Set<string>();
  const held = { secrets: [] as Array<{ id: string }>, mailboxes: [] as Array<{ transport: string }>, waiting: false };
  Object.assign(s, {
    devices: { list: () => repo.list(), self: () => repo.self(), online: (id: string) => online.has(id) },
    secrets: { list: () => held.secrets },
    apps: { list: () => held.mailboxes },
    notifications: { ...s.notifications, get waiting() { return held.waiting; } },
    host: { ...s.host, app: { packaged: true } },
    security: new Security({ services: () => s, waitMs: 0 }),
  });
  const device = (id: string, kind: 'pc' | 'phone' | 'browser', extra: Partial<DeviceRecord> = {}): DeviceRecord => {
    const pub = rawPublic(generateEd25519().publicKey);
    return repo.upsert({ id, name: id, kind, role: 'home', fingerprint: fingerprintOf(pub), publicKey: b64url(pub), addresses: [], caps: {}, status: 'offline', self: false, pairedAt: f.clock.now(), ...extra } as DeviceRecord);
  };
  device('dev_here', 'pc', { self: true });
  device('dev_phone', 'phone');
  s.settings.update({ devices: { relay: 'wss://meet.example/autark' }, onboarding: { step: 'done' } } as never);
  f.org.add(agent('ag_a', 'Ada'));

  const from = {
    s,
    core: {
      dispatcher: f.dispatcher, leases: [] as Array<{ owner: string; turn?: boolean }>,
      supervisor: { leases: () => from.core.leases },
      word: { open: false, next: null } as { open: boolean; next: number | null } | undefined,
      workState: { now: () => from.core.word },
    },
    isUsed: false, hasBrowser: false, held: false, typed: -Infinity,
    state: { incoming: [] as unknown[] } as Record<string, unknown>, open: [] as Array<{ status: string }>,
    used: () => from.isUsed, browserOpen: () => from.hasBrowser, peerHeld: () => from.held, typedAt: () => from.typed,
    remote: { state: () => from.state, invites: () => from.open },
  };
  const read = (still = false) => restReadiness(from as unknown as RestSources, still);
  return {
    f, s, kv, repo, from, held, online, device, read, busy: () => [...read().busy],
    now: () => f.clock.now(),
    /** Another PC of the same person: online, on this version, and it has everything from here. */
    tower: (extra: Partial<DeviceRecord> = {}) => {
      const record = device('dev_tower', 'pc', { caps: { restWakes: true } as DeviceRecord['caps'], status: 'online', ...extra });
      online.add(record.id);
      kv.set(HAS_NS, String(record.n), { after: 1_000 }, f.clock.now());
      return record;
    },
    /** A line of the change list. */
    line: (kind: string, seq: number) => f.db.run('INSERT INTO feed (kind, id, seq, l, at) VALUES (?, ?, ?, ?, ?)', [kind, `x${seq}`, seq, seq, f.clock.now()]),
  };
}
type Company = ReturnType<typeof stillCompany>;

/** A running call of this PC, with the runtime's real call parts; returns its end. */
function startCall(c: Company): () => void {
  const { log } = createCalls(c.s);
  const chat = c.f.chats.create({ agentIds: ['ag_a'], createdBy: HUMAN_ID });
  assert.deepEqual(c.busy(), [], 'call parts without a call');
  const id = log.start(chat.id, { key: 'desk', name: 'Desk' });
  return () => log.end(id);
}

/** An agent wants to run a command that has to be allowed: the call gives up at once, its request stays. */
async function askToRun(c: Company): Promise<void> {
  c.s.settings.update({ security: securityDefaults('secure') } as never);
  const asked = await c.s.security.gate({ agentId: 'ag_a', capability: 'commands', summary: 'Run: npm install', fingerprint: 'fp_1' });
  assert.equal(asked.ok, false);
  assert.equal(c.s.security.requests().length, 1);
}

/** No real send: read the same job and stop rows that a company would find after a restart. */
function stopping(c: Company, owed = false) {
  const w = world();
  Object.assign(c.s, { cloud: w });
  const job = jobRow('cj_one', { at: c.now() - 90 * MINUTE, sentAt: c.now(), state: 'running', stopping: !owed });
  if (owed) w.kv.set('cloud.jobs.owed', 'word', { why: 'Stop all', jobs: [job.id] }, c.now());
  w.kv.set('cloud.jobs', job.id, job, c.now());
  return { w, job };
}

test('6.1.36: an owed stop keeps the company awake only while a script can still run there', (t) => {
  const c = stillCompany(t);
  const { w, job } = stopping(c, true);
  const put = (changes: Partial<typeof job>) => w.kv.set('cloud.jobs', job.id, { ...job, ...changes }, c.now());
  assert.deepEqual(c.busy(), ['cloud']);
  put({ state: 'stopped' });
  assert.deepEqual(c.busy(), [], 'the stop arrived');
  put({ state: 'queued' });
  assert.deepEqual(c.busy(), [], 'nothing went out');
  put({ state: 'sent', unsent: true });
  assert.deepEqual(c.busy(), [], 'only files went out');
  w.kv.set('cloud.machines', job.machine, machineRow({ off: c.now() }), c.now());
  put({ state: 'sent', held: c.now() });
  assert.deepEqual(c.busy(), [], 'only a person can let it go on');
  w.kv.set('cloud.machines', job.machine, machineRow({ state: 'signed_out', since: c.now() }), c.now());
  put({ stopping: true });
  assert.deepEqual(c.busy(), [], 'signed out after the stop, so no held notice was due');
  w.kv.set('cloud.machines', job.machine, machineRow(), c.now());
  put({ state: 'sent' });
  assert.deepEqual(c.busy(), ['cloud'], 'the script may already have arrived');
  c.f.clock.set(overAt(job));
  assert.deepEqual(c.busy(), [], 'its own time is over');
});

/** What makes each word true. */
const CASES: Record<string, (c: Company) => unknown> = {
  work: (c) => { c.f.dispatcher.active = [{ agentId: 'ag_a' } as never]; },
  process: (c) => c.from.core.leases.push({ owner: 'shell:build' }),
  browser: (c) => { c.from.hasBrowser = true; },
  client: (c) => { c.from.isUsed = true; },
  phone: (c) => c.repo.seen('dev_phone', 'online', c.now()),
  page: (c) => c.device('dev_page', 'browser', { lastSeenAt: c.now() - BROWSER_USED_MS + MINUTE }),
  typing: (c) => { c.from.typed = c.now() - 1_000; },
  call: (c) => startCall(c),
  'phone-answering': (c) => c.s.settings.update({ calls: { phone: { answer: true } } } as never),
  watch: (c) => c.f.tasks.create({ title: 'Watch the folder', assigneeId: 'ag_a', createdBy: HUMAN_ID, watch: { on: { folder: 'C:/in' }, since: c.now() } } as never),
  mail: (c) => c.held.mailboxes.push({ transport: 'mail' }),
  folder: (c) => foldersOf(c.s).store.setMember('fo', 'here', { name: 'Papers', device: 'dev_here', path: 'C:/papers' }),
  feedback: (c) => {
    mkdirSync(path.join(c.s.paths.resources, 'feedback'), { recursive: true });
    writeFileSync(path.join(c.s.paths.resources, 'feedback', 'receiver.json'), JSON.stringify({ project: 'example-project', apiKey: 'public' }));
    c.held.secrets.push({ id: SERVICE_ACCOUNT_IDS[0] });
  },
  approval: (c) => askToRun(c),
  delivery: (c) => {
    const chat = c.f.chats.create({ agentIds: ['ag_a'], createdBy: HUMAN_ID });
    const message = c.f.chats.send({ conversationId: chat.id, authorId: HUMAN_ID, body: 'Hello' });
    c.f.db.run('INSERT OR IGNORE INTO pending_deliveries (message_id) VALUES (?)', [message.id]);
  },
  notice: (c) => { c.held.waiting = true; },
  cloud: (c) => stopping(c),
  'back-wake': (c) => missed(c.s, 'dev_tower', { agentId: 'ag_a', conversationId: 'c1' }),
  handover: (c) => {
    c.tower();
    c.f.org.add(agent('ag_there', 'Tim', { deviceId: 'dev_tower' }));
    c.f.wakes.wake({ agentId: 'ag_there', reason: 'task', dueAt: c.now() });
  },
  file: (c) => receivePiece(c.s, { id: '0'.repeat(36), begin: { name: 'plan.pdf', folder: false, size: 10 } }, 'dev_phone'),
  sync: (c) => { c.tower(); c.line('messages', 1_001); },
  people: (c) => c.tower({ personId: 'per_anna' } as Partial<DeviceRecord>),
  'old-pc': (c) => c.tower({ caps: {} }),
  'no-helper': (c) => c.s.settings.update({ devices: { wakeHelper: false } } as never),
  unreachable: (c) => c.s.settings.update({ devices: { relay: '' } } as never),
  setup: (c) => { c.s.settings.update({ onboarding: { step: 'tour' } } as never); c.kv.delete('company.state', 'setUp'); },
  linking: (c) => { c.from.held = true; },
};

test('every check has its case', () => {
  assert.deepEqual(Object.keys(CASES).sort(), CHECKS.map(([word]) => word).sort());
});

for (const [word, make] of Object.entries(CASES)) {
  test(`busy: ${word}`, async (t) => {
    const c = stillCompany(t);
    assert.deepEqual(c.busy(), [], 'still before');
    await make(c);
    assert.deepEqual(c.busy(), [word]);
    if (word === 'file') await receivePiece(c.s, { id: '0'.repeat(36), abort: true }, 'dev_phone'); // its idle timer ends
  });
}

test('a file keeps the company up until the last overlapping piece ends; only progress changes the mark', async (t) => {
  const c = stillCompany(t);
  const before = c.read().mark;
  const piece = Promise.withResolvers<string>();
  const serving = withFileTransfer(c.s, () => piece.promise);
  assert.deepEqual(c.read(true).busy, ['file']);
  await assert.rejects(withFileTransfer(c.s, async () => { throw new Error('not here'); }), /not here/);
  assert.deepEqual(c.busy(), ['file'], 'another request ending did not release this one');
  assert.equal(c.read().mark, before);
  piece.resolve('bytes');
  assert.equal(await serving, 'bytes');
  const after = c.read();
  assert.deepEqual(after.busy, []);
  assert.notEqual(after.mark, before);
  await assert.rejects(withFileTransfer(c.s, () => { throw new Error('gone'); }), /gone/);
  assert.deepEqual(c.read(), after, 'no hold or new pulse from a failed retry');
});

test('file progress between looks starts the still time again even in the same clock tick', (t) => {
  const c = stillCompany(t);
  let mark = c.read().mark;
  for (let i = 0; i < 2; i++) {
    fileActivity(c.s);
    const after = c.read();
    assert.deepEqual(after.busy, []);
    assert.notEqual(after.mark, mark);
    mark = after.mark;
  }
  assert.equal(c.read().mark, mark);
});

test('a call keeps it awake while it runs and no longer', (t) => {
  const c = stillCompany(t);
  const end = startCall(c);
  assert.deepEqual(c.busy(), ['call']);
  end();
  assert.deepEqual(c.busy(), []);
});

test('a request to allow something keeps it awake until it is answered, a day at most', async (t) => {
  const c = stillCompany(t);
  await askToRun(c);
  c.f.clock.set(c.now() + GRANT_MS);
  assert.deepEqual(c.busy(), ['approval'], 'still to be answered from another PC');
  assert.equal(c.s.security.reconcile?.(), 0, 'a start now would keep it');
  c.f.clock.set(c.now() + 1);
  assert.deepEqual(c.busy(), []);
  assert.equal(c.s.security.reconcile?.(), 1, 'the next start ends it');
  await askToRun(c);
  assert.deepEqual(c.busy(), ['approval']);
  c.s.security.answer(c.s.security.requests()[0]!.id, 'decline');
  assert.ok(!c.busy().includes('approval'), 'answered');
});

test('held files keep both linked PCs awake through replay even after acknowledgement', (t) => {
  const c = stillCompany(t);
  const { id, n } = c.tower();
  c.kv.set('sync.pos', id, { after: 1, scan: [0, 1] }, c.now());
  assert.deepEqual(c.busy(), ['sync']);
  c.online.delete(id);
  assert.deepEqual(c.busy(), [], 'the held keys will survive a rest while the other PC is off');
  c.online.add(id);
  c.kv.delete('sync.pos', id);
  c.kv.set(HAS_NS, String(n), { after: 1000, holding: true }, c.now());
  assert.deepEqual(c.busy(), ['sync']);
  c.kv.set(HAS_NS, String(n), { after: 1000 }, c.now());
  assert.deepEqual(c.busy(), []);
});

test('on the way to a rest an older request ends here, and the other PC hears so first', async (t) => {
  const c = stillCompany(t);
  const feed = new Feed(c.f.db, c.now);
  feed.watch(); // as it runs while the company syncs with another PC
  await askToRun(c);
  const { todoId } = c.s.security.requests()[0]!;
  const waiting = () => c.s.security.requests().length;
  const { n } = c.tower();
  const towerHas = (after: number) => c.kv.set(HAS_NS, String(n), { after }, c.now());
  const before = feed.latest();
  towerHas(before);
  c.f.clock.set(c.now() + GRANT_MS + 1);
  const { busy, mark } = c.read();
  assert.deepEqual([busy, waiting()], [[], 1], 'a first look only looks');
  c.from.isUsed = true;
  assert.deepEqual([c.read(true).busy, waiting()], [['client'], 1], 'something keeps the company up: it can still be answered');
  c.from.isUsed = false;
  assert.deepEqual([c.read(true).busy, waiting()], [['approval'], 0]);
  assert.equal(c.f.tasks.get(todoId!)?.status, 'dropped');
  assert.ok(feed.after(before, 50).some(({ kind, id }) => kind === 'tasks' && id === todoId), 'the end of its to-do is in the change list');
  assert.deepEqual(c.read(true).busy, ['sync'], 'the other PC has not heard so yet');
  towerHas(feed.latest());
  const after = c.read(true);
  assert.deepEqual(after.busy, []);
  assert.notEqual(after.mark, mark, 'the still time starts again');
});

test('open work and the next due time come from the work state; none to be had is no stillness', (t) => {
  const c = stillCompany(t);
  c.from.core.word = { open: false, next: c.now() + 5 * MINUTE };
  assert.deepEqual([c.busy(), c.read().next], [[], c.now() + 5 * MINUTE]);
  c.from.core.word = { open: true, next: null };
  assert.deepEqual(c.busy(), ['work']);
  c.from.core.word = undefined;
  assert.deepEqual(c.busy(), ['unknown']);
});

test('a fact that cannot be read counts as busy, and the others are read all the same', (t) => {
  const c = stillCompany(t);
  c.from.browserOpen = () => { throw new Error('gone'); };
  c.from.isUsed = true;
  assert.deepEqual(c.busy().sort(), ['client', 'unknown']);
});

test('an own PC that is linked, current and has everything does not keep it awake', (t) => {
  const c = stillCompany(t);
  c.tower();
  assert.deepEqual(c.busy(), []);
  c.line('readings', 1_001);
  assert.deepEqual(c.busy(), [], 'readings are written all the time');
  c.online.clear();
  assert.deepEqual(c.busy(), [], 'nor does it while it is off: it asks the helper here by itself when it has something (devices/rest-wake.ts)');
  c.line('messages', 1_002);
  assert.deepEqual(c.busy(), ['sync']);
});

test("another CEO's PC or phone cannot start it again, nor can one that does not say whose it is: the company stays up for them", (t) => {
  const c = stillCompany(t);
  c.tower();
  const LENA = 50;
  createNumbers({ db: c.f.db, clock: c.f.clock, bus: c.s.bus, stampIds: true })
    .put({ list: 'users', entry: { n: LENA, kind: 'human', name: 'Lena', role: 'ceo', ref: 'per_lena', status: 'active', addedAt: 1 } });
  new PeopleRepo(c.f.db).save({ id: 'per_lena', name: 'Lena', title: '', avatar: { kind: 'initials', value: 'L' }, status: 'active', owner: false, role: 'ceo', scopes: DEFAULT_PERSON_SCOPES, createdAt: 0, updatedAt: 0 });
  const me = selfNumbers(c.f.db)!.user;
  const give = (id: string, user: number | null) => c.f.db.run('UPDATE devices SET user_n = ? WHERE id = ?', [user, id]);
  for (const id of ['dev_tower', 'dev_phone']) {
    give('dev_tower', me);
    give('dev_phone', me);
    assert.deepEqual(c.busy(), [], 'two CEOs, and every device here is mine');
    for (const user of [LENA, null]) {
      give(id, user);
      assert.deepEqual(c.busy(), ['people'], `${id} of ${user}`);
    }
  }
});

test("not busy: a page nobody opened for long, another PC's folder, another PC's watch, an ended watch, an old line typed", (t) => {
  const c = stillCompany(t);
  c.tower();
  c.device('dev_page', 'browser', { pairedAt: c.now() - 3 * BROWSER_USED_MS, lastSeenAt: c.now() - BROWSER_USED_MS - MINUTE });
  foldersOf(c.s).store.setMember('fo', 'there', { name: 'Papers', device: 'dev_tower', path: '/papers' });
  c.f.org.add(agent('ag_there', 'Tim', { deviceId: 'dev_tower' }));
  const watch = { on: { folder: 'C:/in' }, since: c.now() };
  c.f.tasks.create({ title: 'There', assigneeId: 'ag_there', createdBy: HUMAN_ID, watch } as never);
  const ended = c.f.tasks.create({ title: 'Ended', assigneeId: 'ag_a', createdBy: HUMAN_ID, watch } as never);
  c.f.db.run("UPDATE tasks SET status = 'done' WHERE id = ?", [ended.id]);
  c.f.db.run('DELETE FROM wakes'); // the new tasks woke their agents: not what this test is about
  c.from.typed = c.now() - 2 * MINUTE;
  assert.deepEqual(c.busy(), []);
});

test('linking: a request in or out, a code being entered, and an open invitation', (t) => {
  const c = stillCompany(t);
  for (const state of [{ incoming: [{}] }, { incoming: [], outgoing: {} }, { incoming: [], enter: {} }, { incoming: [], adding: {} }]) {
    c.from.state = state;
    assert.deepEqual(c.busy(), ['linking'], JSON.stringify(state));
  }
  c.from.state = { incoming: [] };
  c.from.open = [{ status: 'used' }];
  assert.deepEqual(c.busy(), []);
  c.from.open.push({ status: 'open' });
  assert.deepEqual(c.busy(), ['linking']);
});

test('a PC that was taken out of the company does not rest: it has no wake helper any more; let in again, it may', (t) => {
  const c = stillCompany(t);
  assert.deepEqual(c.busy(), []);
  setRemovedHere(c.f.db, { key: c.repo.self()!.publicKey!, at: 1, by: 'key_other' }, c.now());
  assert.deepEqual(c.busy(), ['no-helper']);
  clearRemovedHere(c.f.db);
  assert.deepEqual(c.busy(), []);
});

test('a meeting server and one pinned phone are not enough: every linked phone and PC must be able to wake it', (t) => {
  const c = stillCompany(t);
  c.device('dev_second', 'phone');
  c.tower();
  assert.deepEqual(c.busy(), [], 'all three pinned');
  for (const id of ['dev_second', 'dev_tower']) {
    const key = c.repo.get(id)!.publicKey!;
    c.f.db.run('UPDATE devices SET public_key = NULL WHERE id = ?', [id]);
    assert.deepEqual(c.busy(), ['unreachable'], id);
    c.f.db.run('UPDATE devices SET public_key = ? WHERE id = ?', [key, id]);
    assert.deepEqual(c.busy(), [], 'key restored');
  }
  c.f.db.run("UPDATE devices SET public_key = 'bad' WHERE id = 'dev_second'");
  assert.deepEqual(c.busy(), ['unreachable'], 'the helper discards an invalid pin');
});

test('without a meeting server a linked phone or PC could not start it again, so it does not rest; with no device linked it may', (t) => {
  const c = stillCompany(t);
  c.s.settings.update({ devices: { relay: '' } } as never);
  assert.deepEqual(c.busy(), ['unreachable'], 'a phone');
  c.f.db.run("UPDATE devices SET public_key = NULL WHERE id = 'dev_phone'");
  assert.deepEqual(c.busy(), ['unreachable'], 'a phone the wake file cannot name');
  c.f.db.run("DELETE FROM devices WHERE id = 'dev_phone'");
  assert.deepEqual(c.busy(), [], 'nobody is linked: only what is open or due starts it, and that needs no server');
  c.tower();
  assert.deepEqual(c.busy(), ['unreachable'], 'a PC');
  c.s.settings.update({ devices: { relay: 'wss://meet.example/autark' } } as never);
  assert.deepEqual(c.busy(), [], 'with a server it can be reached');
});

test('programs: a kept engine server and a short look hold nothing, a turn and everything unnamed do', () => {
  for (const owner of ['codex', 'acp:x', 'claude-usage', 'detect']) assert.equal(worksFor({ owner }), false, owner);
  assert.equal(worksFor({ owner: 'codex', turn: true }), true);
  for (const owner of ['shell:1', 'something-new']) assert.equal(worksFor({ owner }), true, owner);
});

test('"Keep this PC awake" is told, and a night with work ahead keeps the company up', (t) => {
  const c = stillCompany(t);
  assert.equal(c.read().awake, true, 'on by default');
  c.f.clock.set(Date.UTC(2026, 9, 17, 23));
  c.from.core.word = { open: false, next: Date.UTC(2026, 9, 18, 3) };
  assert.deepEqual(c.busy(), ['night']);
  c.s.settings.update({ preferences: { keepPcAwake: false } } as never);
  assert.deepEqual(c.busy(), [], 'nobody wants this PC awake');
  assert.equal(c.read().awake, false);
  c.s.settings.update({ preferences: { keepPcAwake: true } } as never);
  c.from.core.word = { open: false, next: Date.UTC(2026, 9, 18, 9) };
  assert.deepEqual(c.busy(), [], 'the work comes after the night');
});

test('the pulse changes with a message, a task and a typed word, and stays when nothing happens', (t) => {
  const c = stillCompany(t);
  const chat = c.f.chats.create({ agentIds: ['ag_a'], createdBy: HUMAN_ID });
  let last = c.read().mark;
  assert.equal(c.read().mark, last);
  const changed = (what: string) => { const mark = c.read().mark; assert.notEqual(mark, last, what); last = mark; };
  c.f.chats.send({ conversationId: chat.id, authorId: HUMAN_ID, body: 'Hello' });
  changed('a message');
  c.f.tasks.create({ title: 'Later', assigneeId: 'ag_a', createdBy: HUMAN_ID } as never);
  changed('a task');
  c.from.typed = c.now();
  changed('a typed word');
  assert.equal(c.read().mark, last);
});
