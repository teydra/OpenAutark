// Personal work between two CEOs (review of 18.12.2026): whose a private task or a local calendar event is does not depend
// on the role. A member who becomes a CEO keeps theirs to their own devices, and so do two CEOs from then on; everything
// else travels between them as before.
// Owns: these assertions on a fake mesh. Never: a real company.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { CalendarRepo } from '../../../src/runtime/calendar/repo.ts';
import { link, makePc, Net, settle, type Pc } from './sync-net.ts';

const LENA = 'per_lena000001';

function company(t: { after(fn: () => void): void }) {
  const net = new Net();
  const host = makePc(net, 'dev_host');
  const data = mkdtempSync(join(tmpdir(), 'autark-private-'));
  t.after(() => rmSync(data, { force: true, recursive: true }));
  host.h.services.paths = { data } as typeof host.h.services.paths;
  const lena = makePc(net, 'dev_lena');
  link(host, lena, LENA);
  return { net, host, lena };
}

const privateTask = (pc: Pc, title: string) => pc.h.tasks.create({ title, assigneeKind: 'human', createdBy: 'human', private: true });
const task = (pc: Pc, title: string) => pc.h.tasks.create({ title, assigneeKind: 'human', createdBy: 'human' });
function event(pc: Pc, id: string, title: string): string {
  const row = { id, ownerId: 'human', kind: 'event', title, startAt: 100, endAt: 200, sourceId: 'local', setBy: 'person', state: 'planned', createdBy: 'human', rev: 0, createdAt: 1, updatedAt: 1 } as const;
  new CalendarRepo(pc.h.db).insert(row);
  pc.h.bus.emit('calendar.upserted', row);
  return id;
}
const eventOf = (pc: Pc, id: string) => new CalendarRepo(pc.h.db).get(id)?.title;

/** The host makes Lena a CEO; the role reaches her PC by the sync. */
async function promote({ net, host, lena }: ReturnType<typeof company>): Promise<void> {
  const user = { ...host.numbers.userOf(LENA)!, role: 'ceo' as const };
  net.users.set(user.n, user);
  host.numbers.put({ list: 'users', entry: user });
  await settle();
  assert.equal(lena.numbers.userOf(LENA)?.role, 'ceo');
}

test('what a member had for themselves stays with them when they become a CEO, although their list starts over', async (t) => {
  const c = company(t);
  await settle();
  const mine = privateTask(c.lena, 'Lena private task');
  const own = event(c.lena, 'ev_lena', 'Lena private event');
  await settle();
  const before = c.net.calls.length;
  await promote(c);
  const shared = task(c.lena, 'Shared task');
  await settle();
  assert.equal(c.host.h.tasks.get(shared.id)?.title, 'Shared task', 'the rest travels');
  assert.equal(c.host.h.tasks.get(mine.id), undefined);
  assert.equal(eventOf(c.host, own), undefined);
  assert.doesNotMatch(JSON.stringify(c.net.calls.slice(before).filter((call) => call.to === c.host.id)), /Lena private/);
  assert.equal(c.lena.h.tasks.get(mine.id)?.title, 'Lena private task');
  assert.equal(eventOf(c.lena, own), 'Lena private event');
});

test('two CEOs keep new private work to their own devices, both ways; it travels once it is no longer private', async (t) => {
  const c = company(t);
  await settle();
  await promote(c);
  const second = makePc(c.net, 'dev_lena2');
  link(c.lena, second, LENA);
  await settle();
  const before = c.net.calls.length;
  const mine = privateTask(c.lena, 'Lena private task');
  const own = event(c.lena, 'ev_lena', 'Lena private event');
  const theirs = privateTask(c.host, 'Host private task');
  const theirEvent = event(c.host, 'ev_host', 'Host private event');
  await settle();
  assert.equal(second.h.tasks.get(mine.id)?.title, 'Lena private task', 'her own other PC has it');
  assert.equal(eventOf(second, own), 'Lena private event');
  assert.equal(c.host.h.tasks.get(mine.id), undefined);
  assert.equal(eventOf(c.host, own), undefined);
  assert.equal(c.lena.h.tasks.get(theirs.id), undefined);
  assert.equal(eventOf(c.lena, theirEvent), undefined);
  const between = c.net.calls.slice(before).filter((call) => [call.from, call.to].every((id) => id === c.host.id || id === c.lena.id));
  assert.doesNotMatch(JSON.stringify(between), /private (task|event)/);
  c.lena.h.db.run('UPDATE tasks SET private = 0 WHERE id = ?', [mine.id]);
  const shared = task(c.lena, 'Shared task');
  await settle();
  assert.equal(c.host.h.tasks.get(shared.id)?.title, 'Shared task');
  assert.equal(c.host.h.tasks.get(mine.id)?.title, 'Lena private task');
});