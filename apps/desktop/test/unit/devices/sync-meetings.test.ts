// A restricted meeting follows its invitation across three in-memory PCs. The employee is BEN on the host
// and human on his own PC. Check both the calendar list and the saved row id after each sync.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { meetingRowId } from '../../../src/runtime/calendar/meetings.ts';
import { CalendarRepo } from '../../../src/runtime/calendar/repo.ts';
import { TURN_MS, turnOf } from '../../../src/runtime/devices/sync/home.ts';
import { Notifications } from '../../../src/runtime/notify/service.ts';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { SETTLE_MS, SOON_MS, TaskTimes } from '../../../src/runtime/tasks/due.ts';
import { AGENT, BEN, company, employee, settled } from './ceo-net.ts';
import { link, type Pc } from './sync-net.ts';

test('a synced meeting moves once, disappears on withdrawal, and disappears again on archive', async (t) => {
  const { net, make } = company(t);
  const host = make('dev_host', 1);
  const user = employee(net, host);
  const ben = make('dev_ben', user);
  const laptop = make('dev_laptop', user);
  link(ben, laptop); // the second PC learns of the meeting only through Ben's first
  link(host, ben, BEN);
  await settled();

  const { chats, clock } = host.h;
  clock.advance(1000);
  const start = clock.now() + 3_600_000;
  const first = { start, end: start + 900_000 };
  const next = { start: start + 3_600_000, end: start + 4_500_000 };
  const { id } = chats.create({
    title: 'Board', createdBy: 'human', agentIds: [AGENT], settings: { meeting: 'restricted', when: first },
  });

  let title = 'Board';
  function check(pc: Pc, owner: string, when?: typeof first) {
    const repo = new CalendarRepo(pc.h.db);
    const key = meetingRowId(id, owner);
    const rows = repo.inRange(owner, first.start, next.end).filter((event) => event.meetingId === id);
    const label = pc.id + '/' + owner;
    assert.deepEqual(rows.map((e) => [e.id, e.ownerId, e.title, e.startAt, e.endAt]),
      when ? [[key, owner, title, when.start, when.end]] : [], label + ' in range');
    assert.deepEqual(repo.get(key), rows[0], label + ' by id');
  }

  async function calendars(organizer?: typeof first, invited?: typeof first) {
    await settled();
    check(host, 'human', organizer);
    check(host, BEN, invited);
    check(ben, 'human', invited);
    check(laptop, 'human', invited);
  }

  await calendars(first);
  clock.advance(1000);
  chats.setMembers(id, { add: [BEN] }, 'human');
  await calendars(first, first);
  const ref = chats.get(id)?.chatRef;
  assert.ok(ref);
  assert.equal(ben.h.chats.get(id)?.chatRef, ref);

  clock.advance(1000);
  chats.update(id, { settings: { when: next } }, 'human');
  await calendars(next, next);

  clock.advance(1000);
  net.part(host, ben);
  // A busy seat may be far ahead of the company's logical clock. A withdrawal is not a local edit.
  for (let i = 0; i < 10; i++) ben.h.chats.create({ title: 'Local ' + i, createdBy: 'human', agentIds: [] });
  chats.setMembers(id, { remove: [BEN] }, 'human');
  clock.advance(1000);
  chats.update(id, { title: 'After withdrawal', settings: { when: first } }, 'human');
  await settled();
  net.together(host, ben);
  host.sync.core.online(ben.id);
  ben.sync.core.online(host.id);
  await settled();
  check(ben, 'human');
  check(laptop, 'human');
  check(host, BEN);
  const old = ben.h.chats.get(id);
  assert.ok(old?.archivedAt);
  assert.equal(old.title, '');
  assert.equal(old.settings.when, undefined);
  assert.equal(old.chatRef, ref, 'the open window of the former invitee can remove it');
  assert.equal(laptop.h.chats.get(id)?.chatRef, ref);
  assert.equal(chats.get(id)?.title, 'After withdrawal');

  assert.equal(laptop.h.chats.get(id)?.title, '');
  assert.equal(laptop.h.chats.get(id)?.settings.when, undefined);

  // The very next change restores the invitation, without another title or time edit.
  title = 'After withdrawal';
  clock.advance(1000);
  chats.setMembers(id, { add: [BEN] }, 'human');
  await calendars(first, first);
  assert.equal(ben.h.chats.get(id)?.chatRef, ref);

  clock.advance(1000);
  chats.archive(id);
  await calendars();
});

test('one employee desktop opens the reminder; only the company sends the phone copy', async (t) => {
  const { net, make } = company(t, false);
  const host = make('dev_host', 1);
  const user = employee(net, host);
  const ben = make('dev_ben', user);
  const laptop = make('dev_laptop', user);
  link(ben, laptop);
  link(host, ben, BEN);
  await settled();
  const pcs = [ben, laptop];
  let pushes = 0;
  for (const { h } of pcs) {
    const { db, bus, clock, services } = h;
    const notifications = new Notifications({
      bus, clock, log: services.log, host: { notify: async () => true }, relay: () => { pushes++; },
      settings: new SettingsStore({ db, bus, clock, env: { locale: 'en-US', timezone: 'UTC' } }),
    });
    notifications.addChannel(() => { pushes++; });
    services.notifications = notifications;
  }
  const { chats, clock } = host.h;
  clock.advance(1000);
  const start = clock.now() + 3_600_000;
  const { id } = chats.create({
    title: 'Board', createdBy: 'human', agentIds: [AGENT], settings: { meeting: 'restricted', when: { start, end: start + 900_000 } },
  });
  chats.setMembers(id, { add: [BEN] }, 'human');
  await settled();
  assert.equal(turnOf(ben.h.services, id), undefined, 'the seat still does no company work');
  const notes = () => pcs.flatMap(({ h }) => h.of('notify').filter((note) => note.tag?.startsWith('soon:')));
  const due = start - SOON_MS;
  clock.set(due);
  host.h.ring();
  await settled();
  assert.deepEqual(host.h.of('person.notice').filter((n) => n.title.startsWith('Soon:')).map((n) => n.personId), [BEN]);

  // Both clocks tick before either one's mark arrives. The other desktop waits its turn.
  for (const { h } of pcs) { h.clock.set(due); h.ring(); }
  assert.equal(notes().length, 1);
  const first = notes()[0]!;
  assert.match(first.title, /^Soon: Board at /);
  assert.deepEqual([first.to, first.toast, first.route, first.closeAfterMs], ['pc', true, '#/meeting/' + id, SOON_MS]);
  await settled();
  for (const { h } of pcs) {
    h.clock.advance(TURN_MS);
    new TaskTimes(h.services).run(h.clock.now());
  }
  assert.equal(notes().length, 1, 'not again after a restart or on the other PC');

  clock.advance(TURN_MS + 1000);
  chats.setMembers(id, { remove: [BEN] }, 'human');
  await settled();
  for (const { h } of pcs) new TaskTimes(h.services).run(h.clock.now());
  assert.equal(notes().length, 2);
  const last = notes()[1]!;
  assert.deepEqual([last.title, last.tag, last.to, last.route], ['Meeting reminder withdrawn', first.tag, 'pc', '#/tasks']);
  assert.equal(pushes, 0);
  for (const { h } of pcs) assert.deepEqual(h.of('person.notice').filter((n) => n.kind === 'todo'), []);
});

test('a fresh employee seat waits for sync, then reminds once, never after the start', async (t) => {
  const { net, make } = company(t, false);
  const host = make('dev_host', 1);
  const ben = make('dev_ben', employee(net, host));
  link(host, ben, BEN);
  await settled();
  const { chats, clock } = host.h;
  const h = ben.h;
  h.times.resumed(h.clock.now());
  for (const minutes of [2, 8]) {
    clock.advance(1000);
    const start = h.clock.now() + minutes * 60_000;
    const { id } = chats.create({
      title: 'Review ' + minutes, createdBy: 'human', agentIds: [AGENT], settings: { meeting: 'restricted', when: { start, end: start + 900_000 } },
    });
    chats.setMembers(id, { add: [BEN] }, 'human');
  }
  await settled();
  h.ring();
  assert.equal(h.notified.filter((n) => n.title.startsWith('Soon:')).length, 0, 'not during the initial sync');
  assert.equal(h.times.next(h.clock.now()), h.clock.now() + SETTLE_MS);
  // A delayed tick at the first start: only the second meeting is still ahead.
  h.clock.advance(2 * 60_000);
  h.ring();
  h.ring();
  const notices = h.notified.filter((n) => n.title.startsWith('Soon:'));
  assert.equal(notices.length, 1);
  assert.match(notices[0]!.title, /^Soon: Review 8 at /);
});

test('a last-minute invitation keeps the employee desktops in turn, even on resume', async (t) => {
  const { net, make } = company(t, false);
  const host = make('dev_host', 1);
  const user = employee(net, host);
  const ben = make('dev_ben', user);
  const laptop = make('dev_laptop', user);
  link(ben, laptop);
  link(host, ben, BEN);
  await settled();
  const pcs = [ben.h, laptop.h];
  const { chats, clock } = host.h;
  const count = () => pcs.flatMap((h) => h.notified.filter((n) => n.title.startsWith('Soon:'))).length;
  for (const seconds of [45, 90]) {
    clock.advance(180_000);
    const now = clock.now();
    const start = now + seconds * 1000;
    const { id } = chats.create({
      title: 'Review ' + seconds, createdBy: 'human', agentIds: [AGENT], settings: { meeting: 'restricted', when: { start, end: start + 900_000 } },
    });
    chats.setMembers(id, { add: [BEN] }, 'human');
    await settled();
    const tick = (at: number) => { for (const h of pcs) { h.clock.set(at); h.ring(); } };
    if (seconds === 90) {
      for (const h of pcs) h.times.resumed(now);
      tick(start - 60_000);
      assert.equal(count(), 1, 'no second meeting reminder until the PCs have synced');
      tick(now + SETTLE_MS);
    } else tick(now);
    assert.equal(count(), seconds === 45 ? 1 : 2, 'one more notice, even before the mark reaches the other desktop');
    await settled();
    tick(start);
    await settled();
  }
});
