// A restricted meeting follows its invitation across three in-memory PCs. The employee is BEN on the host
// and human on his own PC. Check both the calendar list and the saved row id after each sync.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { meetingRowId } from '../../../src/runtime/calendar/meetings.ts';
import { CalendarRepo } from '../../../src/runtime/calendar/repo.ts';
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
