// What the company needs done once, on two PCs of the same person (devices/sync/home.ts turnOf, 18.12.2026 – no PC is the
// one that does it): with both on, each ring, appointment, ownerless task and digest is done once and the two share the
// work; with either one off the other does all of it, and the one that comes back does nothing again; cut off from each
// other, each reminds (twice rather than never) and nothing comes again once they are linked; an employee's seat does none.
// Owns: these assertions only. Never: a model, a real channel or a real timer of the app.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { FSWatcher } from 'node:fs';
import path from 'node:path';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { CalendarRepo } from '../../../src/runtime/calendar/repo.ts';
import type { Scheduler } from '../../../src/runtime/contracts.ts';
import { TURN_MS, turnOf } from '../../../src/runtime/devices/sync/home.ts';
import { PICTURE_EVERY_MS, PICTURE_FIRST_MS, startCompanyPicture, type DigestDeps } from '../../../src/runtime/router/digest.ts';
import { loadPicture } from '../../../src/runtime/router/picture-file.ts';
import { RootWatcher, type WatchFn } from '../../../src/runtime/root/watcher.ts';
import { SETTLE_MS, SOON_MS } from '../../../src/runtime/tasks/due.ts';
import { adoptSchedules } from '../../../src/runtime/tasks/old-schedules.ts';
import { agent } from '../chat/harness.ts';
import { link, makePc, Net, relink, settle, type Pc } from './sync-net.ts';
import { until, withFolders, withSettings } from './sync-kinds-rig.ts';

const M = 60_000;
const H = 60 * M;

function twoPcs() {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const b = makePc(net, 'dev_b');
  const pcs = [a, b];
  for (const pc of pcs) pc.h.org.add(agent('ag_ida', 'Ida'));
  link(a, b);
  const other = (pc: Pc) => (pc === a ? b : a);
  /** Time goes on for both; those that are on do what is due, and what they mark travels. */
  const pass = async (ms: number, on: Pc[] = pcs) => {
    for (const pc of pcs) pc.h.clock.advance(ms);
    for (const pc of on) { pc.h.ring(); await settle(); }
  };
  const gone = (from: Pc, peer: Pc) => from.repo.patch(peer.id, { status: 'offline', lastSeenAt: from.h.clock.now() });
  return {
    net, a, b, pcs, other, pass,
    off: (pc: Pc) => { net.pcs.delete(pc.id); gone(other(pc), pc); gone(pc, other(pc)); },
    on: async (pc: Pc) => { net.pcs.set(pc.id, pc); pc.h.times.resumed(pc.h.clock.now()); relink(net); await settle(); },
    cut: () => { net.part(a, b); gone(a, b); gone(b, a); },
    join: async () => { net.together(a, b); relink(net); await settle(); },
  };
}

const todo = (pc: Pc, title: string, at: number) => pc.h.tasks.create({ title, assigneeKind: 'human', createdBy: HUMAN_ID, at });
/** How many notices of the PCs say `words`. */
const told = (pcs: Pc[], words: string) => pcs.reduce((sum, pc) => sum + pc.h.notified.filter((note) => `${note.title} ${(note as { body?: string }).body ?? ''}`.includes(words)).length, 0);

test('both on: every to-do rings once, at the latest one turn after its time, and both PCs ring some', async () => {
  const { a, b, pcs, pass } = twoPcs();
  await pass(7 * M); // off the full hour: 00:00 is a day without a time, which rings when the working day starts
  const t0 = a.h.clock.now();
  const titles = Array.from({ length: 16 }, (_, i) => `Errand-${String(i + 1).padStart(2, '0')}`);
  titles.forEach((title, i) => todo(i % 2 ? a : b, title, t0 + (i + 1) * H));
  await settle();
  for (const title of titles) {
    await pass(H - TURN_MS);
    await pass(TURN_MS);
    assert.ok(told(pcs, title) <= 1, title);
  }
  await pass(TURN_MS);
  for (const title of titles) assert.equal(told(pcs, title), 1, title);
  assert.ok(a.h.notified.length > 0 && b.h.notified.length > 0, `shared: ${a.h.notified.length} and ${b.h.notified.length}`);
});

test('either PC off: the other one rings all of it within a turn; back on, the first rings nothing again', async () => {
  for (const gone of [0, 1]) {
    const { pcs, off, on, pass, other } = twoPcs();
    const away = pcs[gone];
    const stays = other(away);
    const t0 = away.h.clock.now();
    const titles = ['Dentist', 'Taxes', 'Bins', 'Plants'];
    titles.forEach((title, i) => todo(away, title, t0 + (i + 1) * H));
    await settle();
    off(away);
    for (let hour = 0; hour < titles.length; hour++) { await pass(H, [stays]); assert.equal(told([stays], titles[hour]), 1, `${titles[hour]} rings at its time, without ${away.id}`); }
    await on(away);
    for (const ms of [0, SETTLE_MS, TURN_MS, TURN_MS]) await pass(ms);
    for (const title of titles) assert.equal(told(pcs, title), 1, `${title}: not again when ${away.id} is back`);
  }
});

test('one that just went off keeps its turn for TURN_MS, then the other one does it', async () => {
  const { a, b, pcs, off, pass } = twoPcs();
  const titles = Array.from({ length: 8 }, (_, i) => `Call-${i}`);
  const at = a.h.clock.now() + H;
  titles.forEach((title) => todo(a, title, at));
  await settle();
  for (const pc of pcs) pc.h.clock.advance(H);
  off(a);
  await pass(0, [b]);
  await pass(TURN_MS, [b]);
  for (const title of titles) assert.ok(b.h.notified.some((note) => JSON.stringify(note).includes(title)) || b.h.tasks.list({}).some((task) => task.title === title && (task.ledger.ringedAt ?? 0) >= at), title);
  assert.equal(b.h.tasks.list({}).filter((task) => task.title.startsWith('Call-') && !task.ledger.ringedAt).length, 0, 'nothing waits for dev_a');
});

test('both on but cut off from each other: each rings once (twice rather than never); linked again, nothing rings again', async () => {
  const { a, b, pcs, cut, join, pass } = twoPcs();
  todo(a, 'Medicine', a.h.clock.now() + H);
  await settle();
  cut();
  await pass(H);
  assert.deepEqual([told([a], 'Medicine'), told([b], 'Medicine')], [1, 1]);
  await join();
  for (const ms of [0, TURN_MS, TURN_MS, H]) await pass(ms);
  assert.equal(told(pcs, 'Medicine'), 2);
});

test('an appointment is noticed once: one made in the app, and one a connected calendar brought to each PC under its own row id', async () => {
  for (const connected of [false, true]) {
    const { a, b, pcs, off, on, pass } = twoPcs();
    const now = a.h.clock.now();
    const insert = (pc: Pc, title: string, startAt: number) => new CalendarRepo(pc.h.db).insert({
      id: connected ? `${title}-${pc.id}` : title, ownerId: HUMAN_ID, kind: 'event', title, startAt, endAt: startAt + H, setBy: 'person', state: 'planned', createdBy: HUMAN_ID, rev: 0, createdAt: now, updatedAt: now,
      ...(connected ? { sourceId: `src-${pc.id}`, externalId: `google-${title}` } : { sourceId: 'local' }),
    });
    for (const pc of pcs) {
      if (connected) pc.h.db.run("INSERT INTO calendar_sources (id, owner_id, kind, label, created_at) VALUES (?, 'human', 'google', 'Google', 1)", [`src-${pc.id}`]);
      insert(pc, 'Standup', now + H);
      insert(pc, 'Review', now + 3 * H);
    }
    await pass(H - SOON_MS);
    await pass(TURN_MS);
    assert.equal(told(pcs, 'Soon: Standup'), 1, `connected: ${connected}`);
    off(a);
    await pass(2 * H - TURN_MS, [b]);
    assert.equal(told([b], 'Soon: Review'), 1, 'dev_a is off: dev_b notices it');
    await on(a);
    for (const ms of [0, SETTLE_MS, TURN_MS]) await pass(ms);
    assert.equal(told(pcs, 'Soon: Review'), 1, 'dev_a, back, does not notice it again');
  }
});

/** The placings of both PCs, each giving the row to Ida (the router's pick is tasks/router.test.ts). */
function placings(pcs: Pc[]): string[] {
  const out: string[] = [];
  for (const pc of pcs) pc.h.services.ownership = { place: async (id: string) => { out.push(pc.id); await pc.h.tasks.give(id, 'ag_ida', HUMAN_ID); } } as never;
  return out;
}

test('a task nobody owns: placed at once where it is made; left by a PC that went off, the other one places it, once', async () => {
  const { a, b, pcs, off, on, pass } = twoPcs();
  const placed = placings(pcs);
  const made = await a.h.tasks.createTo({ title: 'Write the offer', createdBy: HUMAN_ID }, 'team');
  await settle();
  assert.deepEqual(placed, ['dev_a'], 'no wait for a turn');
  await pass(TURN_MS * 3);
  assert.deepEqual(placed, ['dev_a']);
  assert.equal(b.h.tasks.get(made.id)!.assigneeId, 'ag_ida');

  const left = a.h.tasks.create({ title: 'Book the hall', assigneeKind: 'team', createdBy: HUMAN_ID });
  await settle();
  await pass(0, [b]);
  assert.equal(placed.length, 1, 'dev_a may be placing it now');
  off(a);
  for (let i = 0; i < 3; i++) await pass(TURN_MS, [b]);
  assert.deepEqual(placed, ['dev_a', 'dev_b']);
  await on(a);
  for (const ms of [0, SETTLE_MS, TURN_MS, TURN_MS]) await pass(ms);
  assert.deepEqual(placed, ['dev_a', 'dev_b'], 'dev_a, back, does not place it again');
  assert.equal(a.h.tasks.get(left.id)!.assigneeId, 'ag_ida');

  a.h.tasks.create({ title: 'Order paper', assigneeKind: 'team', createdBy: HUMAN_ID });
  await settle();
  for (let i = 0; i < 4; i++) await pass(TURN_MS);
  assert.equal(placed.length, 3, 'both on and its maker did not place it: one of them does');
});

/** A PC whose data files travel, its watcher hearing every picture written, and the digest running on a timer the test moves. */
function withPicture(pc: Pc, t: TestContext) {
  const folders = withFolders(pc);
  withSettings(pc, { profile: { name: 'Sam', timezone: 'UTC' } });
  pc.h.db.run("INSERT OR IGNORE INTO conversations (id, title, title_named, created_by, created_at, updated_at) VALUES ('ch_one', 'Launch', 1, 'human', 1, 1)");
  for (const [id, name] of [['ag_ida', 'Ida'], ['ag_paul', 'Paul']]) pc.h.db.run("INSERT OR IGNORE INTO agents (id, name, role, avatar, created_by, created_at, updated_at) VALUES (?, ?, 'Dev', '{}', 'human', 1, 1)", [id, name]);
  for (const [id, kind] of [['human', 'human'], ['ag_ida', 'agent'], ['ag_paul', 'agent']]) pc.h.db.run("INSERT OR IGNORE INTO members (conversation_id, member_id, kind, joined_at) VALUES ('ch_one', ?, ?, 1)", [id, kind]);
  let fire: ((name: string) => void) | undefined;
  const watch: WatchFn = (_target, _options, listener) => { fire = (name) => listener('change', name); return Object.assign(new EventEmitter(), { close: () => {} }) as unknown as FSWatcher; };
  const rootWatcher = new RootWatcher({ root: folders.data, clock: pc.h.clock, watch, debounceMs: 1, recursive: true });
  rootWatcher.start();
  Object.assign(pc.h.services, { rootWatcher });
  pc.restart({ files: { tap: (listener) => rootWatcher.tap(listener) }, logins: { homeDir: path.join(folders.root, 'user'), env: {} } });
  const jobs = new Set<{ at: number; run: () => Promise<unknown> }>();
  const timer: Pick<Scheduler, 'every'> = { every: (_ms, at, run) => { const job = { at, run }; jobs.add(job); return () => { jobs.delete(job); }; } };
  const out = { asked: 0, fails: false, data: folders.data, at: () => loadPicture(folders.data)?.at, due: async () => {
    for (const job of [...jobs]) if (job.at <= pc.h.clock.now()) await job.run();
    fire?.('company-picture.md');
  } };
  const stop = startCompanyPicture(pc.h.services as unknown as DigestDeps, timer, async () => {
    out.asked++;
    if (out.fails) throw new Error('no model');
    return { text: `## Who is on what\nIda – written on ${pc.id}, number ${out.asked}, for the launch.`, model: 'test/small' };
  });
  t.after(() => { stop(); rootWatcher.stop(); pc.detach(); folders.done(); });
  return out;
}

test('the digest is written once per interval by either PC and lies on both; with one off or its model failing the other writes it', async (t) => {
  const { net, a, b, pcs, off, on } = twoPcs();
  const pictures = pcs.map((pc) => withPicture(pc, t));
  relink(net);
  await settle();
  let seq = 0;
  const say = () => { seq++; for (const pc of pcs) pc.h.db.run("INSERT INTO messages (id, conversation_id, seq, author_id, author_kind, kind, body, state, created_at) VALUES (?, 'ch_one', ?, 'human', 'human', 'text', ?, 'final', ?)", [`msg_p${seq}`, 1000 + seq, `News ${seq}`, pc.h.clock.now()]); };
  const go = async (ms: number, on = [0, 1]) => {
    for (const pc of pcs) pc.h.clock.advance(ms);
    for (const i of on) {
      const before = pictures[i].at();
      await pictures[i].due();
      if (on.length === 2 && pictures[i].at() !== before) await until(() => pictures[1 - i].at() === pictures[i].at());
    }
  };
  const asked = () => pictures[0].asked + pictures[1].asked;
  say();
  await go(PICTURE_FIRST_MS);
  await go(20 * M);
  assert.equal(asked(), 1, 'the first one, once');
  assert.ok(pictures[0].at() && pictures[0].at() === pictures[1].at(), 'it lies on both');
  say();
  await go(PICTURE_EVERY_MS);
  await go(20 * M);
  assert.equal(asked(), 2, 'the next one, once');

  off(a);
  say();
  await go(PICTURE_EVERY_MS, [1]);
  await go(20 * M, [1]);
  assert.equal(asked(), 3, 'dev_a is off: dev_b writes it');
  await on(a);
  await until(() => pictures[0].at() === pictures[1].at());
  await go(M);
  assert.equal(asked(), 3, 'dev_a, back, writes none of its own');

  pictures[1].fails = true;
  const before = pictures[0].at()!;
  say();
  await go(PICTURE_EVERY_MS);
  await go(20 * M);
  assert.ok(pictures[0].at()! > before, 'dev_b has no model that works: dev_a writes it');
  assert.ok(pictures[1].asked <= 3, 'and dev_b does not ask again and again');
});

test('what an old build had scheduled for the person lies on both PCs: one takes it over', async () => {
  const { a, pcs } = twoPcs();
  const now = a.h.clock.now();
  const jobs: Array<{ pc: Pc; at: number; run: () => Promise<unknown> }> = [];
  for (const pc of pcs) {
    Object.assign(pc.h.services, { knowledge: { memoryWrite: () => ({}) } });
    const chat = "INSERT OR IGNORE INTO conversations (id, title, created_by, created_at, updated_at) VALUES ('ch_old', '', 'human', 1, 1)";
    pc.h.db.run(chat);
    for (const [id, kind] of [['human', 'human'], ['ag_ida', 'agent']]) pc.h.db.run("INSERT OR IGNORE INTO members (conversation_id, member_id, kind, joined_at) VALUES ('ch_old', ?, ?, 1)", [id, kind]);
    pc.h.db.run("INSERT INTO schedules (id, owner_id, conversation_id, kind, title, spec, payload, next_at, active, created_at) VALUES ('sch_1', 'human', 'ch_old', 'message', 'Numbers', '{\"everyMs\":86400000}', '{\"body\":\"Send me the numbers\"}', ?, 1, 1)", [now + H]);
    assert.equal(adoptSchedules(pc.h.services as never, { every: (_ms, at, run) => { const job = { pc, at, run }; jobs.push(job); return () => {}; } }), 0, 'it waits for the sync');
  }
  for (const job of jobs.sort((x, y) => x.at - y.at)) {
    for (const pc of pcs) pc.h.clock.set(Math.max(pc.h.clock.now(), job.at));
    await job.run();
    await settle();
  }
  for (const pc of pcs) {
    assert.equal(pc.h.tasks.list({}).filter((task) => task.title === 'Send me the numbers').length, 1, pc.id);
    assert.equal(pc.h.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM schedules')!.n, 0);
  }
});

test('an employee\'s seat never does the company\'s work, and the company\'s PC does not wait for it; a PC with agents off comes last but does it alone', () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const seat = makePc(net, 'dev_seat');
  link(a, seat, 'per_lena');
  const keys = Array.from({ length: 30 }, (_, i) => `task_${i}`);
  for (const key of keys) assert.deepEqual([turnOf(a.h.services, key), turnOf(seat.h.services, key)], [{ ahead: 0, others: false }, undefined]);

  const { a: first, b: second, off } = twoPcs();
  for (const pc of [first, second]) pc.h.db.run("UPDATE devices SET comm_only = 1 WHERE id = 'dev_a'");
  for (const key of keys) assert.deepEqual([turnOf(first.h.services, key)?.ahead, turnOf(second.h.services, key)?.ahead], [1, 0]);
  off(second);
  first.h.clock.advance(TURN_MS);
  for (const key of keys) assert.equal(turnOf(first.h.services, key)?.ahead, 0);
});
