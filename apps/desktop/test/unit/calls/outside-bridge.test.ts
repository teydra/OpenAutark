// A whole call's seat in an outside meeting (CEO 19.12.2026): it starts with a call whose meeting has a link, there is one per
// call, it follows the link, ends with the call, and a join that fails is told once in the call and not tried again.
// Owns: these checks. Never: a real meeting, a window or sound (test/ui/meeting-bridge-window.test.mjs hears it).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HUMAN_ID, SYSTEM_ID } from '../../../src/shared/ids.ts';
import { isOutsideLeg, type CallRecord } from '../../../src/shared/model/call.ts';
import type { MeetingAsk, MeetingTell } from '../../../src/shared/model/outside-meeting.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { CallLog, writeCallRow } from '../../../src/runtime/calls/call-log.ts';
import { applyNote, callRowId, notedDevice } from '../../../src/runtime/calls/call-row.ts';
import { Bridges, seatName } from '../../../src/runtime/calls/outside/bridge.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { agent, harness } from '../chat/harness.ts';

const MEET = 'https://meet.google.com/abc-defg-hij';
const ZOOM = 'https://zoom.us/j/81234567890';
const PC = { key: 'desk', name: 'PC', signs: true as const };

function setup(t: { after(fn: () => void): void }, look: () => MeetingTell | Promise<MeetingTell> = () => ({ phase: 'in' }), link = MEET, settings: { room?: true; meeting?: 'restricted' } = { room: true }, browser?: { file: string; profile: string }) {
  const h = harness();
  h.org.add(agent('ag_ava', 'Ava'));
  Object.assign(h.services, { settings: { get: () => ({ profile: { name: 'Ben' }, voice: { vocabulary: [] }, calls: {}, devices: {} }) } });
  const services = h.services as unknown as RuntimeServices;
  const log = new CallLog(() => services);
  const asked: MeetingAsk[] = [];
  const answers: { people: () => Promise<MeetingTell> } = { people: async () => ({ sends: [] }) };
  const meeting = async (ask: MeetingAsk): Promise<MeetingTell> => {
    asked.push(ask);
    return ask.do === 'look' ? look() : ask.do === 'people' ? answers.people() : ask.do === 'share' ? { shown: 'screen 0' } : {};
  };
  const alone: string[] = [];
  const bridges = new Bridges(services, { log, meeting, warn: () => undefined, wait: () => new Promise((done) => { setImmediate(done); }), alone: (callId) => alone.push(callId), ...(browser ? { browser: () => browser } : {}) });
  t.after(() => bridges.stop());
  const chat = h.chats.create({ title: 'Design sync', agentIds: ['ag_ava'], humans: true, createdBy: HUMAN_ID, lead: 'ag_ava', settings });
  const setLink = (outsideLink: string) => { h.chats.update(chat.id, { settings: { outsideLink } }, 'human'); };
  if (link) setLink(link);
  const until = async (check: () => boolean, what: string) => { for (let i = 0; i < 3_000 && !check(); i++) await new Promise((r) => { setImmediate(r); }); assert.ok(check(), what); };
  const idle = async () => { for (let i = 0; i < 60; i++) await new Promise((r) => { setImmediate(r); }); };
  const opened = () => asked.filter((one) => one.do === 'open');
  const closed = () => asked.filter((one) => one.do === 'close').length;
  const told = () => h.chats.messages(chat.id).map((one) => one.body).filter((line) => /^(This call is|Autark (waits|is bringing)|The .* meeting is over)/.test(line));
  const outside = (callId: string) => (log.record(chat.id, callId)?.joined ?? []).filter((leg) => isOutsideLeg(leg));
  return { h, services, log, chat, bridges, asked, answers, alone, setLink, until, idle, opened, closed, told, outside };
}

test('a call of a meeting with a link brings one seat along, with its names; it is one more leg and goes with the call', async (t) => {
  const f = setup(t);
  const callId = f.log.start(f.chat.id, PC);
  await f.until(() => f.outside(callId).length === 1, 'the leg is in');
  await f.until(() => f.asked.some((one) => one.do === 'people'), 'the window is asked');
  f.log.joinDevice(f.chat.id, callId, { key: 'tab', name: 'Tablet' }, new AbortController().signal);
  f.h.chats.update(f.chat.id, { title: 'Design' }, 'human');
  await f.idle();
  assert.equal(f.opened().length, 1, 'one per call, whoever joins');
  assert.deepEqual(f.opened()[0], { seat: f.opened()[0].seat, do: 'open', link: `${MEET}?hl=en`, name: 'Ben', camera: true });
  assert.deepEqual(f.alone, [callId], "the agents' own seats give way");
  const last = f.asked.findLast((one) => one.do === 'people')!;
  assert.ok(last.do === 'people' && last.names.includes('Ben') && !last.names.includes('Google Meet'), 'names of the call, never of the service');
  assert.deepEqual(f.h.chats.messages(f.chat.id).map((one) => one.body).filter((line) => /Google Meet/.test(line)), ['Google Meet joined the call'], 'said once, as of any leg');
  f.log.end(callId);
  await f.until(() => f.closed() === 1, 'closed');
  assert.deepEqual([f.log.running(), f.bridges.state(callId)], [[], undefined]);
  const count = f.asked.length;
  await f.idle();
  assert.equal(f.asked.length, count, 'nothing is asked after the end');
});

test('no recording starts with the seat in; one the row still has stands first on the card the people outside see, as long as it does', async (t) => {
  const f = setup(t);
  const callId = f.log.start(f.chat.id, PC);
  f.log.joinDevice(f.chat.id, callId, PC, new AbortController().signal);
  const card = () => { const last = f.asked.findLast((one) => one.do === 'people'); return last?.do === 'people' ? last.names : []; };
  await f.until(() => card().includes('Ben'), 'the card');
  assert.ok(!card().some((line) => /recording/.test(line)), 'nothing before somebody records');
  f.log.tellRecording(f.chat.id, callId, PC, { id: 'rec1', startedAt: 1 });
  assert.equal(f.log.record(f.chat.id, callId)?.recording, undefined, 'the people outside are not reliably told');
  const rowId = callRowId(f.services, f.chat.id, callId)!;
  writeCallRow(f.services, rowId, (record) => ({ ...record, recording: { id: 'rec1', by: '/device:desk', name: 'Ben', startedAt: 1 } }));
  await f.until(() => /^● .+ is recording this meeting$/.test(card()[0] ?? ''), 'first on the card');
  assert.ok(card().includes('Ben'), 'the names stay');
  writeCallRow(f.services, rowId, ({ recording: _over, ...record }) => record);
  await f.until(() => !card().some((line) => /recording/.test(line)), 'gone with it');
});

test('a meeting alone keeps no call: when the last person leaves, the call and the seat end', async (t) => {
  const f = setup(t);
  const here = new AbortController();
  const callId = f.log.start(f.chat.id, PC);
  f.log.joinDevice(f.chat.id, callId, PC, here.signal);
  await f.until(() => f.outside(callId).length === 1, 'in');
  f.log.end(callId, PC.key);
  await f.until(() => f.closed() === 1, 'the seat left');
  assert.deepEqual(f.log.running(), []);
});

test('no link, no seat; a link set in the call brings one, another link changes it, an emptied one ends it', async (t) => {
  const f = setup(t, undefined, '');
  const callId = f.log.start(f.chat.id, PC);
  await f.idle();
  assert.deepEqual(f.asked, []);
  f.setLink(MEET);
  await f.until(() => f.bridges.state(callId)?.phase === 'in', 'in Meet');
  f.setLink('https://teams.live.com/meet/123456789');
  await f.until(() => f.bridges.state(callId)?.service === 'Microsoft Teams' && f.outside(callId).length === 1 && f.bridges.state(callId)?.phase === 'in', 'in Teams');
  assert.deepEqual([f.opened().length, f.closed()], [2, 1]);
  assert.equal(f.outside(callId)[0].name, 'Microsoft Teams');
  f.setLink('');
  await f.until(() => f.closed() === 2, 'out');
  assert.deepEqual([f.bridges.state(callId), f.outside(callId), f.log.running().length], [undefined, [], 1], 'the call goes on');
});

test('where only a person gets on, the seat holds, says so once and shows them its window; then the call is in', async (t) => {
  for (const [phase, link, name, says] of [['person', ZOOM, 'Zoom', /a person has to join there/], ['signin', MEET, 'Google Meet', /only signed-in accounts/], ['passcode', MEET, 'Google Meet', /asks for a passcode/], ['robot', MEET, 'Google Meet', /checks whether a person is joining/]] as const) {
    let now: MeetingTell['phase'] = phase;
    const f = setup(t, () => ({ phase: now }), link);
    const callId = f.log.start(f.chat.id, PC);
    await f.until(() => f.told().length > 0, `${phase}: told`);
    await f.idle();
    assert.equal(f.told().length, 1, `${phase}: once`);
    assert.ok(f.told()[0]!.startsWith(`This call is not in ${name} yet: `), f.told()[0]);
    assert.match(f.told()[0]!, says);
    assert.match(f.told()[0]!, /"Finish joining"/);
    assert.deepEqual([f.closed(), f.outside(callId)], [0, []], 'the seat stays for them');
    assert.equal(await f.bridges.finish('another chat', callId), undefined);
    assert.deepEqual(await f.bridges.finish(f.chat.id, callId), { shown: true });
    assert.deepEqual(f.asked.filter((one) => one.do === 'show').map((one) => one.seat), [f.opened()[0]!.seat]);
    now = 'in';
    await f.until(() => f.outside(callId).length === 1, `${phase}: in`);
    assert.equal(f.opened().length, 1);
  }
});

test("in the PC's own browser the sign-in window comes by itself, once; closed without it, the button brings it back", async (t) => {
  let now: MeetingTell['phase'] = 'signin';
  const browser = { file: 'chrome', profile: 'outside-meet' };
  const f = setup(t, () => ({ phase: now }), MEET, { room: true }, browser);
  const callId = f.log.start(f.chat.id, PC);
  const shows = () => f.asked.filter((one) => one.do === 'show').length;
  await f.until(() => shows() > 0, 'shown');
  await f.idle();
  assert.equal(shows(), 1, 'once, however long it takes them');
  const open = f.opened()[0]!;
  assert.deepEqual(open.do === 'open' && open.browser, browser);
  assert.equal(f.told().length, 1);
  assert.match(f.told()[0]!, /Sign in once in the window that opens/);
  assert.deepEqual(await f.bridges.finish(f.chat.id, callId), { shown: true });
  assert.equal(shows(), 2);
  now = 'in';
  await f.until(() => f.outside(callId).length === 1, 'in');
  assert.deepEqual([f.opened().length, f.closed()], [1, 0], 'the same seat all along');
});

test("what nobody can do in a browser without a window ends the seat and names the way on", async (t) => {
  for (const [phase, says] of [['robot', /checks whether a person is joining.*"Open in Microsoft Teams"/], ['passcode', /Put the whole link from the invitation/], ['joining', /got stuck on the way in.*"Open in Microsoft Teams"/]] as const) {
    const f = setup(t, () => ({ phase }), 'https://teams.live.com/meet/123456789', { room: true }, { file: 'chrome', profile: 'outside-teams' });
    f.log.start(f.chat.id, PC);
    await f.until(() => f.closed() === 1, `${phase}: closed`);
    await f.idle();
    assert.equal(f.told().length, 1, phase);
    assert.match(f.told()[0]!, says);
    assert.doesNotMatch(f.told()[0]!, /Finish joining/);
    assert.ok(!f.asked.some((one) => one.do === 'show'), phase);
  }
});

test('a page that never gets anywhere is handed to a person instead of waiting in silence', async (t) => {
  const f = setup(t, () => ({ phase: 'joining' }));
  const callId = f.log.start(f.chat.id, PC);
  await f.until(() => f.bridges.state(callId)?.phase === 'person', 'handed over');
  assert.deepEqual([f.closed(), f.told().length], [0, 1]);
});

test('Riverside, or another meeting page by its link, brings the whole call along too', async (t) => {
  for (const [link, name] of [['https://riverside.fm/studio/weekly?t=abc', 'Riverside'], ['https://talk.example.org/room', 'talk.example.org']] as const) {
    const f = setup(t, undefined, link);
    const callId = f.log.start(f.chat.id, PC);
    await f.until(() => f.outside(callId).length === 1, `${name}: in`);
    assert.deepEqual([f.opened()[0]!.link, f.outside(callId)[0]!.name], [link, name]);
  }
});

test('a join that fails is told once in plain words and not tried again by itself; asked for, it is', async (t) => {
  const f = setup(t, () => ({ phase: 'refused', words: 'x' }));
  const callId = f.log.start(f.chat.id, PC);
  await f.until(() => f.closed() === 1, 'closed');
  f.h.chats.update(f.chat.id, { title: 'New name' }, 'human');
  await f.idle();
  assert.equal(f.opened().length, 1, 'once');
  assert.equal(f.told().length, 1);
  assert.match(f.told()[0]!, /^This call is not in Google Meet: the people there do not hear it\. It did not let Autark in/);
  assert.deepEqual([f.outside(callId), f.log.running().length], [[], 1]);
  assert.deepEqual(await f.bridges.finish(f.chat.id, callId), { shown: false }, 'the button: a new try');
  await f.until(() => f.opened().length === 2, 'again, as asked');
  assert.match(f.told()[1]!, /^Autark is bringing this call into Google Meet/);
  await f.until(() => f.closed() === 2, 'refused again');
  assert.equal(f.bridges.state(callId, `${MEET}?hl=en`, true)?.phase, 'joining');
  await f.until(() => f.opened().length === 3, "an agent's ask too");
});

test('a link that changes or a call that ends while the window still opens leaves no seat and no word behind', async (t) => {
  let answer: ((tell: MeetingTell) => void) | undefined;
  const f = setup(t, () => new Promise((done) => { answer = done; }));
  const callId = f.log.start(f.chat.id, PC);
  await f.until(() => answer !== undefined, 'looking');
  f.log.end(callId);
  answer!({ phase: 'in' });
  await f.idle();
  assert.deepEqual([f.closed(), f.told(), f.outside(callId)], [1, [], []], 'the late answer changes nothing');
});

test('a lost window ends the seat and says so; shared sound is refused, a picture is not', async (t) => {
  const f = setup(t);
  const callId = f.log.start(f.chat.id, PC);
  await f.until(() => f.outside(callId).length === 1, 'in');
  await assert.rejects(f.bridges.share(callId, { screen: 0 }, { pc: true, mic: false }), /come back to the people there/);
  assert.equal((await f.bridges.share(callId, { screen: 0 }, { pc: false, mic: false })).sharing, 'screen 0');
  f.answers.people = async () => { throw new Error('the window is gone'); };
  await f.until(() => f.closed() === 1, 'closed');
  assert.match(f.told().at(-1)!, /The connection was lost\. \(the window is gone\)/);
  assert.deepEqual([f.outside(callId), f.log.running().length], [[], 1]);
});

test("the seat's name holds who is there, cut where a name field ends", () => {
  assert.equal(seatName(['Ben', 'Cleo']), 'Ben, Cleo (Autark)');
  assert.equal(seatName([]), 'Autark call');
  assert.deepEqual([seatName(['Ben'], true), seatName(['Ben'])], ['Ben', 'Ben (Autark)'], 'one person alone under their own name');
  const long = seatName(Array.from({ length: 12 }, (_, at) => `Person number ${at}`));
  assert.ok(long.length <= 60 && / \+\d+ \(Autark\)$/.test(long), long);
});

test('an invite-only meeting gets no seat: whoever the other service admitted does not come in by the link alone', async (t) => {
  const f = setup(t, undefined, MEET, { meeting: 'restricted' });
  const callId = f.log.start(f.chat.id, PC);
  await f.idle();
  assert.deepEqual([f.opened().length, f.outside(callId).length], [0, 0]);
});

/** Anna's PC holds the call, this one is Ben's: her row is in the chat as the sync brings it, and her PC writes into it who joins and leaves. */
function elsewhere(t: Parameters<typeof setup>[0], look?: Parameters<typeof setup>[1]) {
  const f = setup(t, look);
  new DevicesRepo(f.h.db).upsert({ id: 'dev_ben', name: 'laptop', kind: 'pc', role: 'home', fingerprint: 'fp_ben', addresses: [], caps: {}, status: 'online', self: true });
  const call: CallRecord = { id: 'call_anna', participant: 'device:pc', name: 'office', person: 'Anna', pc: 'dev_anna', startedAt: f.h.clock.now(), lines: [], present: ['ag_ava'] };
  f.h.chats.send({ conversationId: f.chat.id, body: 'Call', kind: 'status', silent: true, authorId: SYSTEM_ID, authorKind: 'system', mentions: [], meta: { status: { type: 'note', text: 'Call' }, call } });
  f.h.bus.on('message.created', (message) => {
    const noted = notedDevice(message);
    if (noted) setImmediate(() => { writeCallRow(f.services, callRowId(f.services, f.chat.id, noted.callId)!, (record) => applyNote(record, noted)); });
  });
  return { ...f, callId: call.id, window: { key: 'pc', name: 'laptop', signs: true as const }, rowId: callRowId(f.services, f.chat.id, call.id)! };
}

test("in a call another PC holds, this PC's person gets a seat of their own, under their name and without the agents; it goes with them", async (t) => {
  const f = elsewhere(t);
  await f.idle();
  assert.equal(f.opened().length, 0, 'nobody of this PC is in');
  const here = new AbortController();
  f.log.joinDevice(f.chat.id, f.callId, f.window, here.signal);
  await f.until(() => f.outside(f.callId).length === 1, 'the seat is in');
  assert.equal(f.opened().length, 1);
  assert.equal(f.opened()[0]!.do === 'open' && f.opened()[0]!.name, 'Ben');
  assert.equal(f.outside(f.callId)[0]!.pc, 'dev_ben');
  const card = () => { const last = f.asked.findLast((one) => one.do === 'people'); return last?.do === 'people' ? last.names.join() : ''; };
  await f.until(() => card() === 'Anna,Ben,Ava (AI)', 'as long as it is the only one there, it brings everyone');
  writeCallRow(f.services, f.rowId, (record) => ({ ...record, joined: [...record.joined!, { pc: 'dev_anna', participant: 'device:outside', name: 'Google Meet' }] }));
  await f.until(() => card() === 'Ben', "Anna's own seat came: each their own");
  assert.match(f.bridges.state(f.callId)!.text, /^Ben is in the Google Meet meeting now/);
  here.abort();
  await f.until(() => f.closed() === 1, 'gone with them');
  await f.until(() => f.outside(f.callId).map((leg) => leg.pc).join() === 'dev_anna', 'its leg too');
  assert.equal(f.log.record(f.chat.id, f.callId)?.endedAt, undefined, 'the call goes on');
});

test("the PC holding the call takes its seat out once its own people left and another person's seat is there, and brings it back with them", async (t) => {
  const f = setup(t);
  new DevicesRepo(f.h.db).upsert({ id: 'dev_ben', name: 'laptop', kind: 'pc', role: 'home', fingerprint: 'fp_ben', addresses: [], caps: {}, status: 'online', self: true });
  const callId = f.log.start(f.chat.id, PC), rowId = callRowId(f.services, f.chat.id, callId)!;
  await f.until(() => f.outside(callId).length === 1, 'in');
  const anna = { pc: 'dev_anna', participant: 'device:pc', name: 'office', person: 'Anna' };
  writeCallRow(f.services, rowId, (record) => ({ ...record, holderOut: true, joined: [...record.joined!, anna] }));
  await f.idle();
  assert.equal(f.closed(), 0, 'Anna has no seat of her own yet: this one brings her');
  const hers = { pc: 'dev_anna', participant: 'device:outside', name: 'Google Meet' };
  writeCallRow(f.services, rowId, (record) => ({ ...record, joined: [...record.joined!, hers] }));
  await f.until(() => f.closed() === 1, "Ben's name leaves the meeting");
  await f.until(() => f.outside(callId).map((leg) => leg.pc).join() === 'dev_anna', 'its leg too');
  await f.idle();
  assert.deepEqual([f.opened().length, f.log.record(f.chat.id, callId)?.endedAt], [1, undefined], 'not again by itself; the call goes on');
  writeCallRow(f.services, rowId, ({ holderOut: _, ...record }) => record);
  await f.until(() => f.outside(callId).length === 2, 'Ben is back');
  assert.equal(f.opened().length, 2);
});

test('a phone alone in a call another PC holds brings no seat along', async (t) => {
  const f = elsewhere(t);
  f.log.joinDevice(f.chat.id, f.callId, { key: 'dev_phone', name: 'phone' }, new AbortController().signal);
  await f.idle();
  assert.equal(f.opened().length, 0);
});

test('an own seat that is refused says that the call still brings them', async (t) => {
  const f = elsewhere(t, () => ({ phase: 'refused' }));
  f.log.joinDevice(f.chat.id, f.callId, f.window, new AbortController().signal);
  await f.until(() => f.closed() === 1, 'closed');
  const line = f.h.chats.messages(f.chat.id).map((one) => one.body).find((body) => /Google Meet/.test(body));
  assert.match(line!, /^Ben has no place of their own in Google Meet\. While this call is in there, the people there still hear and see them through it\./);
  assert.deepEqual(f.outside(f.callId), []);
});

test('the call goes over to another PC while this one stays in: the same seat goes on there', async (t) => {
  const f = elsewhere(t);
  const mine = f.log.start(f.h.chats.create({ title: 'Other', agentIds: ['ag_ava'], humans: true, createdBy: HUMAN_ID, lead: 'ag_ava', settings: { room: true, outsideLink: MEET } }).id, f.window);
  const chat = f.log.running().find((one) => one.callId === mine)!.conversationId;
  const seats = () => (f.log.record(chat, mine)?.joined ?? []).filter((leg) => isOutsideLeg(leg)).map((leg) => leg.pc);
  f.log.joinDevice(chat, mine, { key: 'dev_phone', name: 'phone' }, new AbortController().signal);
  await f.until(() => seats().length === 1, 'in');
  f.log.attach(chat, mine, { key: 'dev_phone', name: 'phone' }, { handoff: true });
  await f.idle();
  assert.deepEqual([seats(), f.opened().length, f.closed()], [['dev_ben'], 1, 0], 'another device of this PC: nothing changes');
  writeCallRow(f.services, callRowId(f.services, chat, mine)!, (record) => ({ ...record, participant: 'device:pc', name: 'office', person: 'Anna', pc: 'dev_anna', joined: [] }));
  await f.until(() => f.closed() === 1, 'nobody of this PC is in any more');
  assert.equal(f.log.record(chat, mine)?.endedAt, undefined);
});
