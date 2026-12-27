// A meeting with a time (settings.when): it shows once where it belongs, moves and goes without leaving an old row or
// reminder, is tidied a day after it ended, and an invite-only one stays invisible to everyone outside it.
// Owns: these assertions. Never: real engines, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { peopleRig } from '../people/rig.ts';
import { TestClient } from '../rpc/s1-helpers.ts';
import { agent, at, DAY, MIN, world } from './fixture.ts';
import { keepEveryoneIn } from '../../../src/runtime/chat/everyone.ts';
import { register as calendarHandlers } from '../../../src/runtime/rpc/handlers/calendar.ts';
import { CalendarServiceImpl } from '../../../src/runtime/calendar/service.ts';
import { KEEP_ENDED_MS, MeetingCleanup } from '../../../src/runtime/calendar/meeting-cleanup.ts';
import { TaskTimes } from '../../../src/runtime/tasks/due.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { OwnEvents } from '../../../src/runtime/rpc/own-events.ts';
import { personMayReceive } from '../../../src/runtime/people/events.ts';
import { calendarTools } from '../../../src/runtime/tools/builtin/calendar.ts';
import { chatRoomTools } from '../../../src/runtime/tools/builtin/chat-rooms.ts';
import { chatUpdateTools } from '../../../src/runtime/tools/builtin/chat-update.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import type { CalendarEvent } from '../../../src/shared/model/calendar.ts';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';
import type { UpcomingMeeting } from '../../../src/shared/model/meeting.ts';
import { HUMAN_ID, SYSTEM_ID } from '../../../src/shared/ids.ts';

const H = 60 * MIN;

// ------------------------------------------------------------------------------------------------ through the RPC handlers

/** The owner, the employees Anna and Ben, an agent that is invited (ag_research) and one that never is (ag_secret). */
async function rig() {
  const r = peopleRig({ modules: [calendarHandlers] });
  const services = r.services as RuntimeServices;
  const calendar = new CalendarServiceImpl(services);
  services.calendar = calendar;
  calendar.start();
  keepEveryoneIn(services); // as compose/people.ts does: a company meeting holds every person
  const anna = await r.join('Anna Berg');
  const ben = await r.join('Ben Vogt');
  const member = new TestClient(r.server, { kind: 'owner', agentId: 'ag_research' });
  const outsider = new TestClient(r.server, { kind: 'owner', agentId: 'ag_secret' });
  const now = r.clock.now();
  const when = { start: now + 2 * H, end: now + 3 * H };
  const rows = async (client: TestClient) => (await client.call<{ events: CalendarEvent[] }>('calendar.list', { from: now - 24 * H, to: now + 30 * 24 * H })).events.filter((row) => row.meetingId);
  const upcoming = async (client: TestClient, params: Record<string, unknown> = {}) => (await client.call<{ meetings: UpcomingMeeting[] }>('meetings.upcoming', params)).meetings;
  const sent: CalendarEvent[] = [];
  const gone: Array<{ id: string; ownerId: string }> = [];
  r.bus.on('calendar.upserted', (row) => sent.push(row));
  r.bus.on('calendar.removed', (row) => gone.push(row));
  const company = (title = 'Planning', time = when) => r.owner.call<ConversationSummary>('chats.create', { title, access: 'company', agentIds: ['ag_research'], when: time });
  const restricted = (title = 'Board', time = when) => r.owner.call<ConversationSummary>('chats.create', { title, access: 'restricted', agentIds: ['ag_research'], people: [anna.person.id], when: time });
  return { ...r, services, anna, ben, member, outsider, now, when, rows, upcoming, sent, gone, company, restricted };
}

test('a scheduled company meeting shows exactly once, to everyone, also after it is changed', async () => {
  const f = await rig();
  const { id } = await f.company();
  for (const [who, client] of [['owner', f.owner], ['Anna', f.anna.client], ['an agent in it', f.member], ['an agent outside', f.outsider]] as const) {
    assert.deepEqual((await f.rows(client)).map((row) => [row.id, row.ownerId, row.startAt, row.endAt]), [[id, 'company', f.when.start, f.when.end]], `${who}: one row`);
    assert.deepEqual((await f.upcoming(client)).map((meeting) => [meeting.meetingId, meeting.access]), [[id, 'company']], `${who}: once in upcoming`);
  }
  await f.owner.call('chats.update', { id, title: 'Weekly planning' });
  await f.owner.call('chats.update', { id, when: f.when });
  assert.deepEqual((await f.rows(f.owner)).map((row) => row.title), ['Weekly planning']);
  assert.equal(f.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM calendar_events')!.n, 0, 'nothing is stored beside the chat');
});

test('an employee sets, moves and clears their own meeting time, without access to chat settings', async () => {
  const f = await rig();
  const me = f.anna.client;
  const { allowedMethods } = await me.call<{ allowedMethods: string[] }>('session.info');
  assert.ok(allowedMethods.includes('meetings.reschedule') && !allowedMethods.includes('chats.update'));
  const { id } = await me.call<ConversationSummary>('chats.create', { title: 'Review', access: 'restricted', agentIds: [], people: [f.ben.person.id] });
  const mine = await me.call<ConversationSummary>('chats.get', { id });
  assert.equal(mine.createdBy, HUMAN_ID);
  assert.ok(mine.members.some((m) => m.memberId === HUMAN_ID && m.leftAt === undefined));
  assert.equal((await f.ben.client.call<ConversationSummary>('chats.get', { id })).createdBy, f.anna.person.id);
  const saved = f.services.chats.get(id)!;
  assert.deepEqual(await me.call('meetings.reschedule', { id, when: f.when }), { ok: true });
  const next = { start: f.now + 4 * H, end: f.now + 5 * H };
  await me.call('meetings.reschedule', { id, when: next });
  assert.deepEqual((await f.rows(f.ben.client)).map((row) => [row.meetingId, row.startAt, row.endAt]), [[id, next.start, next.end]]);
  await assert.rejects(me.call('chats.update', { id, title: 'Changed' }), { code: 'forbidden' });
  for (const bad of [{}, { when: null, title: 'Changed' }, { when: null, settings: { everyone: true } }, { when: { ...next, room: true } },
    { when: { start: next.end, end: next.start } }, { when: { start: f.now - H, end: f.now } }]) {
    await assert.rejects(me.call('meetings.reschedule', { id, ...bad }), { code: 'bad_request' });
  }
  assert.deepEqual(f.services.chats.get(id)!.settings, { ...saved.settings, when: next });
  await me.call('meetings.reschedule', { id, when: null });
  assert.deepEqual(await f.rows(f.ben.client), []);
  assert.deepEqual(f.services.chats.get(id)!.settings, saved.settings);
  assert.equal(f.services.chats.get(id)!.title, 'Review');
  const chat = await me.call<ConversationSummary>('chats.create', { title: 'Chat', agentIds: ['ag_research'] });
  await assert.rejects(me.call('meetings.reschedule', { id: chat.id, when: next }), { code: 'bad_request' });
});

test('meeting time needs a current member who started it and still has access', async () => {
  const f = await rig();
  const { id } = await f.anna.client.call<ConversationSummary>('chats.create', { title: 'Review', access: 'restricted', agentIds: ['ag_research'], when: f.when });
  const clear = { id, when: null };
  await assert.rejects(f.ben.client.call('meetings.reschedule', clear), { code: 'not_found' });
  await f.anna.client.call('chats.members', { id, add: [f.ben.person.id] });
  await assert.rejects(f.ben.client.call('meetings.reschedule', clear), { code: 'forbidden' });
  const carla = await f.join('Carla Roos');
  await f.owner.call('people.save', { id: carla.person.id, managerId: HUMAN_ID });
  await f.owner.call('people.save', { id: carla.person.id, role: 'ceo' });
  const ceo = new TestClient(f.server, { ...(f.service.authenticate(carla.token) as Extract<ClientScope, { kind: 'person' }>), secure: true });
  await assert.rejects(ceo.call('meetings.reschedule', clear), { code: 'not_found' }, 'a later CEO outside');
  await f.anna.client.call('chats.members', { id, add: [carla.person.id] });
  await assert.rejects(ceo.call('meetings.reschedule', clear), { code: 'forbidden' }, 'a later CEO in it who did not start it');
  await f.anna.client.call('chats.members', { id, remove: [HUMAN_ID] });
  await assert.rejects(f.anna.client.call('meetings.reschedule', clear), { code: 'not_found' });
  assert.deepEqual(f.services.chats.get(id)!.settings.when, f.when);
  const company = await f.anna.client.call<ConversationSummary>('chats.create', { title: 'Team', access: 'company', agentIds: [] });
  await f.anna.client.call('meetings.reschedule', { id: company.id, when: f.when });
  for (const other of [ceo, f.ben.client]) await assert.rejects(other.call('meetings.reschedule', { id: company.id, when: null }), { code: 'forbidden' }, 'reading a company meeting is not enough');
  f.service.revoke(f.anna.person.id);
  await assert.rejects(f.server.call('meetings.reschedule', { id: company.id, when: null }, f.anna.scope), { code: 'forbidden' });
  assert.deepEqual(f.services.chats.get(company.id)!.settings.when, f.when);
});

test('an invite-only meeting shows once to each invited person and to nobody else', async () => {
  const f = await rig();
  const { id } = await f.restricted();
  assert.deepEqual((await f.rows(f.owner)).map((row) => [row.id, row.ownerId]), [[id, HUMAN_ID]], 'the owner');
  assert.deepEqual((await f.rows(f.anna.client)).map((row) => [row.id, row.ownerId, row.meetingId]), [[`${id}~${f.anna.person.id}`, f.anna.person.id, id]], 'Anna, her own row');
  assert.equal((await f.rows(f.member)).length, 1, 'the invited agent');
  for (const client of [f.owner, f.anna.client, f.member]) assert.deepEqual((await f.upcoming(client)).map((meeting) => [meeting.meetingId, meeting.access]), [[id, 'restricted']]);
  for (const [who, client] of [['an employee who is not invited', f.ben.client], ['an agent outside', f.outsider]] as const) {
    assert.deepEqual(await f.rows(client), [], `${who}: no calendar row`);
    assert.deepEqual(await f.upcoming(client), [], `${who}: not upcoming`);
  }
});

test('the events of an invite-only meeting reach no outsider: not a person\'s device, not an agent outside', async () => {
  const f = await rig();
  const { id } = await f.restricted();
  assert.ok(f.sent.some((row) => row.meetingId === id), 'the calendar announced it');
  const events = new OwnEvents(() => f.services);
  const scope = f.ben.scope as Extract<ClientScope, { kind: 'person' }>;
  for (const row of f.sent) {
    assert.equal(personMayReceive(f.services, scope, 'tasks', 'calendar.upserted', row), false, `not Ben: ${row.ownerId}`);
    assert.equal(events.hides({ kind: 'owner', agentId: 'ag_secret' }, 'tasks', 'calendar.upserted', row), true, 'not an agent outside');
    assert.equal(events.hides({ kind: 'owner', agentId: 'ag_research' }, 'tasks', 'calendar.upserted', row), false, 'the invited agent hears it');
  }
});

test('a member invited later gets the meeting, a removed one loses it at once', async () => {
  const f = await rig();
  const { id } = await f.restricted();
  f.services.chats.setMembers(id, { add: [f.ben.person.id] }, HUMAN_ID);
  assert.equal((await f.rows(f.ben.client)).length, 1, 'Ben has it');
  assert.ok(f.sent.some((row) => row.ownerId === f.ben.person.id), 'and was told');
  f.services.chats.setMembers(id, { remove: [f.ben.person.id] }, HUMAN_ID);
  assert.deepEqual(await f.rows(f.ben.client), []);
  assert.deepEqual(await f.upcoming(f.ben.client), []);
  assert.ok(f.gone.some((row) => row.ownerId === f.ben.person.id && row.id === `${id}~${f.ben.person.id}`), 'his row was taken back');
});

test('a new time moves the one row; taking the time off or archiving the meeting removes it', async () => {
  const f = await rig();
  const { id } = await f.company();
  const next = { start: f.now + 26 * H, end: f.now + 27 * H };
  f.sent.length = 0;
  await f.owner.call('chats.update', { id, when: next });
  assert.deepEqual((await f.rows(f.owner)).map((row) => [row.startAt, row.endAt]), [[next.start, next.end]], 'one row, at the new time only');
  assert.deepEqual(f.sent.map((row) => [row.id, row.startAt]), [[id, next.start]]);
  assert.deepEqual((await f.upcoming(f.owner)).map((meeting) => meeting.start), [next.start]);
  assert.deepEqual(f.gone, [], 'the row kept its id: nothing to take back');
  await f.owner.call('chats.update', { id, when: null });
  assert.deepEqual(await f.rows(f.owner), []);
  assert.deepEqual(await f.upcoming(f.owner), []);
  assert.deepEqual(f.gone, [{ id, ownerId: 'company', meetingId: id }]);
  await f.owner.call('chats.update', { id, when: next });
  f.gone.length = 0;
  f.services.chats.archive(id);
  assert.deepEqual(await f.rows(f.owner), [], 'an archived meeting has no row');
  assert.deepEqual(f.gone, [{ id, ownerId: 'company', meetingId: id }]);
});

test('upcoming: a running meeting is still there, an ended one is not; soonest first, limit and until', async () => {
  const f = await rig();
  const late = await f.company('Late', { start: f.now + 5 * H, end: f.now + 6 * H });
  const soon = await f.company('Soon', { start: f.now + H, end: f.now + 2 * H });
  assert.deepEqual((await f.upcoming(f.owner)).map((meeting) => meeting.title), ['Soon', 'Late']);
  assert.deepEqual((await f.upcoming(f.owner, { limit: 1 })).map((meeting) => meeting.meetingId), [soon.id]);
  assert.deepEqual((await f.upcoming(f.owner, { until: f.now + 3 * H })).map((meeting) => meeting.meetingId), [soon.id]);
  f.clock.advance(H + 30 * MIN);
  assert.deepEqual((await f.upcoming(f.owner)).map((meeting) => meeting.title), ['Soon', 'Late'], 'running counts');
  f.clock.advance(30 * MIN);
  assert.deepEqual((await f.upcoming(f.owner)).map((meeting) => meeting.meetingId), [late.id], 'ended at its end');
});

test('a time is refused on a chat that is no meeting, when it is wrong, and on the calendar row', async () => {
  const f = await rig();
  const bad = async (params: Record<string, unknown>, method = 'chats.create') => {
    const reply = await f.owner.request(method, params);
    assert.ok(reply.error, `${method} ${JSON.stringify(params)} is refused`);
    return reply.error!.code;
  };
  const meeting = { title: 'X', room: true, agentIds: ['ag_research'] };
  assert.equal(await bad({ agentIds: ['ag_research'], when: f.when }), 'bad_request', 'a plain chat');
  assert.equal(await bad({ ...meeting, when: { start: f.when.end, end: f.when.start } }), 'bad_request', 'end before start');
  assert.equal(await bad({ ...meeting, when: { start: f.when.start, end: f.when.start } }), 'bad_request', 'no length');
  assert.equal(await bad({ ...meeting, when: { start: f.when.start, end: f.when.start + 7 * 24 * H + MIN } }), 'bad_request', 'longer than 7 days');
  assert.equal(await bad({ ...meeting, when: { start: f.now - 2 * H, end: f.now - H } }), 'bad_request', 'already over');
  assert.equal(await bad({ ...meeting, when: { start: 'soon', end: f.when.end } }), 'bad_request', 'not a number');
  const plain = await f.owner.call<ConversationSummary>('chats.create', { agentIds: ['ag_research'] });
  assert.equal(await bad({ id: plain.id, when: f.when }, 'chats.update'), 'bad_request');
  const { id } = await f.company();
  assert.equal(await bad({ id, when: { start: f.when.end, end: f.when.start } }, 'chats.update'), 'bad_request');
  assert.equal(await bad({ id, settings: { when: { start: 1, end: 2 } } }, 'chats.update'), 'bad_request', 'never as a plain setting');
  const row = (await f.rows(f.owner))[0]!;
  assert.equal(await bad({ id: row.id, startAt: row.startAt + H, endAt: row.endAt + H, rev: row.rev }, 'calendar.move'), 'bad_request', 'moved in the meeting, not in the calendar');
  assert.equal(await bad({ id: row.id }, 'calendar.remove'), 'bad_request');
  assert.deepEqual(f.services.chats.get(id)!.settings.when, f.when, 'untouched');
});

// ------------------------------------------------------------------------------------------------- reminders and clean-up

/** A company meeting 10:00–11:00 in the clock's world (now 08:00); `ring` is one run of the task times. */
function clockWorld(options: { restricted?: boolean } = {}) {
  const w = world({ now: '08:00' });
  const when = { start: at('10:00'), end: at('11:00') };
  const chat = w.chats.create({ title: 'Planning', agentIds: ['ag_mara'], createdBy: HUMAN_ID, settings: { ...(options.restricted ? { meeting: 'restricted' as const } : { room: true }), when } });
  const move = (start: number, end: number) => w.chats.update(chat.id, { settings: { when: { start, end } } }, HUMAN_ID);
  const soon = () => w.notified.filter((note) => note.tag?.startsWith('soon:'));
  /** One run of the task times at that wall time: the reminders it gave. */
  const ringAt = (hhmm: string) => { w.clock.set(at(hhmm)); const before = soon().length; w.ring(); return soon().slice(before).map((note) => note.title); };
  return { ...w, when, chat, move, soon, ringAt };
}

for (const restricted of [false, true]) {
  test(`${restricted ? 'an invite-only' : 'a company'} meeting is noticed once, about 10 minutes before, also after a restart`, () => {
    const w = clockWorld({ restricted });
    assert.deepEqual(w.ringAt('09:49'), []);
    assert.deepEqual(w.ringAt('09:50'), ['Soon: Planning at 10:00']);
    assert.deepEqual(w.ringAt('09:51'), []);
    const again = new TaskTimes(w.s);
    again.resumed(w.clock.now());
    again.run(w.clock.now());
    assert.equal(w.soon().length, 1, 'a restarted app does not repeat it');
  });
}

test('a moved meeting is noticed for its new time only', () => {
  const w = clockWorld();
  w.move(at('14:00'), at('15:00'));
  assert.deepEqual(w.ringAt('09:50'), [], 'the old reminder is gone');
  assert.deepEqual(w.ringAt('13:50'), ['Soon: Planning at 14:00']);
  assert.deepEqual(w.ringAt('13:52'), []);
  w.move(at('16:00'), at('17:00'));
  assert.deepEqual(w.ringAt('15:50'), ['Soon: Planning at 16:00'], 'moved again after it was noticed');
});

test('a reminder already showing is replaced, even when the new time is outside the window or removed', async () => {
  const w = clockWorld();
  w.times.join(w.scheduler);
  w.scheduler.start();
  w.clock.set(at('09:50'));
  w.timers.fire();
  const first = w.soon()[0]!;
  assert.equal(first.title, 'Soon: Planning at 10:00');
  w.clock.set(at('09:51'));
  w.move(at('09:58'), at('11:00'));
  await Promise.resolve();
  assert.deepEqual(w.soon().slice(1).map((n) => n.title), ['Soon: Planning at 09:58']);
  w.move(at('14:00'), at('15:00'));
  await Promise.resolve();
  assert.equal(w.soon().at(-1)?.title, 'Meeting reminder withdrawn');
  assert.equal(w.soon().at(-1)?.closeAfterMs, 6000);
  assert.deepEqual(w.ringAt('13:50'), ['Soon: Planning at 14:00']);
  w.chats.update(w.chat.id, { settings: { when: undefined } }, HUMAN_ID);
  await Promise.resolve();
  assert.equal(w.soon().at(-1)?.title, 'Meeting reminder withdrawn');
  assert.equal(w.soon().length, 5);
  assert.ok(w.soon().every((n) => n.tag === first.tag));
  await w.scheduler.stop();
});

for (const restricted of [false, true]) {
  test(`a tap on ${restricted ? 'an invite-only' : 'a company'} meeting's "Soon" notice opens that meeting`, () => {
    const w = clockWorld({ restricted });
    w.ringAt('09:50');
    const [notice] = w.soon();
    assert.deepEqual([notice!.route, notice!.conversationId], [`#/meeting/${w.chat.id}`, undefined], 'the meeting, not its chat');
  });
}

test('once the invitation is withdrawn, what stands in place of the notice no longer opens the meeting', async () => {
  const w = clockWorld({ restricted: true });
  w.times.join(w.scheduler);
  w.scheduler.start();
  w.clock.set(at('09:50'));
  w.timers.fire();
  const first = w.soon()[0]!;
  w.chats.setMembers(w.chat.id, { remove: [HUMAN_ID] }, HUMAN_ID);
  await Promise.resolve();
  const last = w.soon().at(-1)!;
  assert.deepEqual([last.title, last.tag, last.route, last.conversationId], ['Meeting reminder withdrawn', first.tag, '#/tasks', undefined]);
  await w.scheduler.stop();
});

test('a meeting without its time, or archived, is not noticed', () => {
  const off = clockWorld();
  off.chats.update(off.chat.id, { settings: { when: undefined } }, HUMAN_ID);
  assert.deepEqual(off.ringAt('09:50'), []);
  assert.deepEqual(off.calendar.list(HUMAN_ID, at('00:00'), at('23:00')).events, []);
  const gone = clockWorld();
  gone.chats.archive(gone.chat.id);
  assert.deepEqual(gone.ringAt('09:50'), []);
});

test('a PC that was off: noticed late while there is still time, never once the meeting has started', () => {
  const back = clockWorld();
  assert.deepEqual(back.ringAt('09:58'), ['Soon: Planning at 10:00']);
  const missed = clockWorld();
  assert.deepEqual(missed.ringAt('10:00'), []);
  assert.deepEqual(missed.ringAt('10:05'), []);
  assert.deepEqual(missed.ringAt('12:00'), []);
});

test('the clock is armed for the reminder, moved with a new time, and fires it', () => {
  const w = clockWorld();
  w.times.join(w.scheduler);
  w.scheduler.start();
  const armed = () => w.clock.now() + w.timers.only()!.ms;
  assert.equal(armed(), at('09:50'));
  w.move(at('09:00'), at('09:30'));
  assert.equal(armed(), at('08:50'), 'earlier');
  w.clock.set(at('08:50'));
  w.timers.fire();
  assert.deepEqual(w.soon().map((note) => note.title), ['Soon: Planning at 09:00']);
});

test('a person who comes into a meeting that had none in it is still reminded', () => {
  const w = world({ now: '08:00' });
  w.times.join(w.scheduler);
  w.scheduler.start();
  const room = w.chats.create({ title: 'Agents first', agentIds: ['ag_mara'], createdBy: 'ag_mara', settings: { room: true, when: { start: at('10:00'), end: at('11:00') } } });
  w.db.run('DELETE FROM members WHERE conversation_id = ? AND member_id = ?', [room.id, HUMAN_ID]);
  w.scheduler.arm();
  assert.equal(w.timers.only(), undefined, 'nobody to remind yet');
  w.chats.setMembers(room.id, { add: [HUMAN_ID] }, HUMAN_ID);
  assert.equal(w.timers.only() && w.clock.now() + w.timers.only()!.ms, at('09:50'));
});

/** The clean-up of the clock world, run at a given time. */
function cleanupOf(w: ReturnType<typeof clockWorld>) {
  const cleanup = new MeetingCleanup(w.s);
  const run = (time: number) => { w.clock.set(time); cleanup.run(time); return w.chats.get(w.chat.id)!; };
  return { cleanup, run };
}
const lines = (w: ReturnType<typeof clockWorld>) => w.chats.messages(w.chat.id, { limit: 50 }).map((message) => message.body);

test('a day after its end a company meeting only loses its time; the chat and its lines stay', () => {
  const w = clockWorld();
  const c = cleanupOf(w);
  w.clock.set(at('10:30'));
  w.chats.send({ conversationId: w.chat.id, authorId: HUMAN_ID, body: 'notes' });
  const due = w.when.end + KEEP_ENDED_MS;
  assert.equal(c.cleanup.next(w.clock.now()), due);
  assert.deepEqual(c.run(due - MIN).settings.when, w.when, 'not earlier');
  const after = c.run(due);
  assert.equal(after.settings.when, undefined);
  assert.equal(after.settings.room, true);
  assert.equal(after.archivedAt, undefined, 'the room stays');
  assert.ok(lines(w).includes('notes'));
  assert.equal(c.cleanup.next(due), undefined, 'nothing left to do');
});

test('an ended invite-only meeting is archived with its lines, a day after the last line', () => {
  const w = clockWorld({ restricted: true });
  const c = cleanupOf(w);
  const last = at('15:00');
  w.clock.set(last);
  w.chats.send({ conversationId: w.chat.id, authorId: HUMAN_ID, body: 'the decision' });
  assert.equal(c.run(w.when.end + KEEP_ENDED_MS).archivedAt, undefined, 'the wait counts from the last line');
  const after = c.run(last + KEEP_ENDED_MS);
  assert.ok(after.archivedAt, 'archived');
  assert.equal(after.settings.when, undefined);
  assert.equal(after.settings.meeting, 'restricted', 'still closed to outsiders');
  assert.ok(lines(w).includes('the decision'));
});

test('nothing is tidied while a call runs in it', () => {
  const w = clockWorld({ restricted: true });
  const c = cleanupOf(w);
  w.chats.send({ conversationId: w.chat.id, body: 'Call', kind: 'status', silent: true, authorId: SYSTEM_ID, authorKind: 'system', mentions: [], meta: { status: { type: 'note', text: 'Call' }, call: { id: 'call_1', participant: 'device:pc', name: 'PC', startedAt: w.clock.now(), lines: [] } } as never });
  const due = at('12:00', '2026-10-29');
  assert.equal(c.run(due).archivedAt, undefined);
  assert.deepEqual(w.chats.get(w.chat.id)!.settings.when, w.when);
  w.db.run(`UPDATE messages SET meta = json_set(meta, '$.call.endedAt', ?) WHERE conversation_id = ? AND json_extract(meta, '$.call.id') = 'call_1'`, [due, w.chat.id]);
  assert.ok(c.run(due + 15 * MIN).archivedAt, 'looked at again once the call is over');
});

test('an employee\'s PC tidies nothing: the company\'s own PC decides', () => {
  const w = clockWorld({ restricted: true });
  new DevicesRepo(w.db).upsert({ id: 'dev_firm', name: 'firm-pc', kind: 'pc', role: 'home', fingerprint: 'fp_firm', addresses: [], caps: {}, status: 'online', self: false, joinedAs: 'employee' });
  const c = cleanupOf(w);
  assert.equal(c.cleanup.next(w.clock.now()), undefined);
  const after = c.run(at('12:00', '2026-10-29'));
  assert.equal(after.archivedAt, undefined);
  assert.deepEqual(after.settings.when, w.when);
});

// -------------------------------------------------------------------------------------------------------- the agent tools

function toolCtx(w: Pick<ReturnType<typeof world>, 'org' | 's'>, agentId: string, conversationId: string): ToolContext {
  return { agent: w.org.get(agentId)!, runId: 'run_1', mode: 'secretary', services: w.s, signal: new AbortController().signal, status: () => {}, conversationId };
}
const textOf = (out: { content: Array<{ type: string }> }) => (out.content[0] as unknown as { text: string }).text;

test('an agent room without a company invitation does not publish a company calendar row', async () => {
  const w = world({ now: '08:00' });
  const ctx = toolCtx(w, 'ag_mara', w.chat().id);
  const opened = await chatRoomTools[0]!.run({ with: [], title: 'Review', room: true } as never, ctx);
  assert.ok(!opened.isError, textOf(opened));
  const room = w.chats.list({ includeHidden: true }).find((chat) => chat.title === 'Review')!;
  const set = await chatUpdateTools[0]!.run({ start: `${DAY}T15:00` } as never, toolCtx(w, 'ag_mara', room.id));
  assert.ok(!set.isError, textOf(set));
  assert.ok(w.chats.get(room.id)?.settings.when);
  assert.deepEqual(w.calendar.list('per_outside', at('00:00'), at('23:00')).events, []);
  assert.ok(!w.upserted().some((row) => row.ownerId === 'company'));
});

test('the calendar tool shows an invite-only meeting only to an agent in it', async () => {
  const w = clockWorld({ restricted: true });
  w.org.add(agent('ag_nils', 'Nils', { template: 'secretary', mode: 'secretary' }));
  const list = async (agentId: string) => textOf(await calendarTools.find((tool) => tool.name === 'calendar.list')!.run({ from: DAY, to: DAY } as never, toolCtx(w, agentId, w.chat.id)));
  assert.match(await list('ag_mara'), /Planning/);
  assert.doesNotMatch(await list('ag_nils'), /Planning/);
});

test('chat.update sets a meeting\'s time, moves it keeping its length, and takes it off', async () => {
  const w = world({ now: '08:00' });
  const room = w.chats.create({ title: 'Review', agentIds: ['ag_mara'], createdBy: HUMAN_ID, settings: { room: true } });
  const plain = w.chat();
  const run = async (args: Record<string, unknown>, chatId = room.id) => {
    const out = await chatUpdateTools[0]!.run(args as never, toolCtx(w, 'ag_mara', chatId));
    return { text: textOf(out), isError: out.isError === true };
  };
  const when = () => w.chats.get(room.id)!.settings.when;

  const set = await run({ start: `${DAY}T15:00`, end: `${DAY}T15:30` });
  assert.equal(set.isError, false, set.text);
  assert.deepEqual(when(), { start: at('15:00'), end: at('15:30') });
  assert.match(set.text, /15:00.*15:30/, 'the answer names start and end');
  await run({ start: `${DAY}T17:00` });
  assert.deepEqual(when(), { start: at('17:00'), end: at('17:30') }, 'the length is kept');
  assert.equal((await run({ start: `${DAY}T07:00`, end: `${DAY}T07:30` })).isError, true, 'already over');
  assert.equal((await run({ start: `${DAY}T18:00`, end: `${DAY}T17:00` })).isError, true, 'end before start');
  assert.deepEqual(when(), { start: at('17:00'), end: at('17:30') }, 'a refusal changes nothing');
  await run({ start: '' });
  assert.equal(when(), undefined);
  await run({ start: `${DAY}T12:00` });
  assert.deepEqual(when(), { start: at('12:00'), end: at('13:00') }, 'one hour without an end');
  assert.equal((await run({ start: `${DAY}T12:00` }, plain.id)).isError, true, 'not a meeting');
});
