// Two CEOs of one company, for an agent that calls: "human" is the CEO in whose own chat the turn runs, else the one of this
// PC. The ring stands in that CEO's own 1:1 and goes to that CEO's devices, never to the other's. Before, an agent in the
// second CEO's chat on the first CEO's PC rang the first CEO.
// Owns: whom call.ring and call.invite ring with two CEOs, in which chat, on which devices (tools/builtin/call-tool.ts,
// call-invite.ts, calls/live/presence.ts). Never: chat.open (chat-open-ceos.test.ts), or whether a device rings (ring-policy.test.ts).

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { RingRequest } from '../../../src/runtime/calls/ring.ts';
import { callPeople, otherIn } from '../../../src/runtime/calls/live/call-people.ts';
import { useCallHub } from '../../../src/runtime/calls/live/hub-of.ts';
import { createCalls, stopCalls } from '../../../src/runtime/calls/wiring.ts';
import type { UserEntry } from '../../../src/runtime/numbers/types.ts';
import { callInviteTools } from '../../../src/runtime/tools/builtin/call-invite.ts';
import { callTools } from '../../../src/runtime/tools/builtin/call-tool.ts';
import type { ToolContext, ToolDef } from '../../../src/runtime/tools/types.ts';
import type { CallRecord } from '../../../src/shared/model/call.ts';
import type { ConversationSettings } from '../../../src/shared/model/chat.ts';
import { FakeHub } from '../calls/live/fake-hub.ts';
import { agent, harness } from '../chat/harness.ts';
import { FakeNumbers, OWNER as FIRST } from '../devices/sync-net.ts';

const [LENA, BEN] = ['per_lena000001', 'per_ben0000001']; // the second CEO, an employee
const [AVA, CLEO] = ['ag_ava', 'ag_cleo'];
const PAIR: ConversationSettings = { direct: true, directPair: [AVA, 'human'] };
const SECOND: UserEntry = { n: 2, kind: 'human', name: 'Lena', role: 'ceo', ref: LENA, status: 'active' };
const STAFF: UserEntry = { n: 3, kind: 'human', name: 'Ben', role: 'member', ref: BEN, status: 'active' };
const DEVICES = { 1: ['dev_pc1', 'dev_phone1'], 2: ['dev_pc2', 'dev_phone2'] };

/** The PC of user `user`, with each CEO's own 1:1 with Ava. */
function setup(t: TestContext, user: 1 | 2 | 3, users: UserEntry[] = [{ ...FIRST, name: 'Sam' }, SECOND, STAFF]) {
  const h = harness();
  const names: Record<string, string> = { human: 'Sam', [LENA]: 'Lena', [BEN]: 'Ben' };
  for (const [id, scopes] of [[LENA, '{"spaces":"all","role":"ceo"}'], [BEN, '{"spaces":"all"}']] as const) {
    h.db.run(`INSERT INTO people (id, name, status, scopes, created_at, updated_at) VALUES (?, ?, 'active', ?, 0, 0)`, [id, names[id]!, scopes]);
  }
  Object.assign(h.services, {
    secrets: { redact: (text: string) => text },
    settings: { get: () => ({ profile: { name: user === 2 ? 'Lena' : 'Sam', timezone: 'UTC' } }) },
    people: { nameOf: (id: string) => names[id], get: () => undefined },
    devices: {
      online: () => true,
      list: () => [1, 2].flatMap((n) => [
        { id: `dev_pc${n}`, n, name: `PC ${n}`, kind: 'pc', status: 'active', user: n, ...(n === user ? { self: true } : {}) },
        { id: `dev_phone${n}`, n: n + 2, name: `Phone ${n}`, kind: 'phone', status: 'active', user: n },
      ]),
    },
  });
  h.org.add(agent(AVA, 'Ava'));
  h.org.add(agent(CLEO, 'Cleo'));
  const services = h.services as RuntimeServices;
  const { rings } = createCalls(services, { timers: { set: () => 0, clear: () => undefined } });
  t.after(() => stopCalls(services));
  const asked: RingRequest[] = [];
  const ring = rings.ring.bind(rings);
  rings.ring = (request) => { asked.push(request); return ring(request); };
  const hub = new FakeHub(() => h.clock.now());
  useCallHub(services, hub);

  const chat = (settings: ConversationSettings) => h.chats.create({ agentIds: [AVA], createdBy: 'human', settings }).id;
  const several = users.includes(SECOND);
  const own = { 1: chat({ ...PAIR, ...(several ? { ownOf: 'human' } : {}) }), 2: several ? chat({ ...PAIR, ownOf: LENA }) : '' };
  const group = h.chats.create({ title: 'Office', agentIds: [AVA, CLEO], createdBy: 'human' }).id;
  const numbers = new FakeNumbers(h.bus, { user, device: user });
  for (const entry of users) numbers.know({ list: 'users', entry });
  for (const n of [1, 2, 3]) numbers.know({ list: 'devices', entry: { n, user: n, kind: 'pc', name: `PC ${n}`, key: `key_${n}`, commOnly: false, addedAt: 0 } });
  services.numbers = numbers;

  const run = async (tool: ToolDef, args: Record<string, unknown>, conversationId?: string) => {
    const ctx = {
      agent: h.org.get(AVA)!, runId: 'run_ava', mode: 'general', services, signal: new AbortController().signal, status: () => {},
      ...(conversationId ? { conversationId } : {}),
    } as unknown as ToolContext;
    const out = await tool.run(args, ctx);
    return { error: out.isError ? (out.content[0] as { text: string }).text : undefined, result: out.structured as Record<string, any> | undefined };
  };
  const rung = () => {
    const last = asked.at(-1);
    return last && { chat: last.conversationId, devices: last.devices?.map((one) => one.device).sort(), user: last.user };
  };
  /** call.invite rings "auto": every phone, and a PC only while it is in use. Whichever they are, they are this CEO's. */
  const rungOnly = (n: 1 | 2, note?: string) => {
    const devices = rung()?.devices ?? [];
    assert.ok(devices.includes(`dev_phone${n}`), note);
    assert.deepEqual(devices.filter((device) => !DEVICES[n].includes(device)), [], note);
  };
  return {
    ...h, services, own, group, chat, asked, rung, rungOnly, hub,
    call: (args: Record<string, unknown>, where?: string) => run(callTools.find((one) => one.name === 'call.ring')!, { why: 'Budget', ...args }, where),
    invite: (args: Record<string, unknown>, where?: string) => run(callInviteTools.find((one) => one.name === 'call.invite')!, { why: 'Budget', ...args }, where),
  };
}

for (const user of [1, 2] as const) {
  const other = user === 1 ? 2 : 1;

  test(`on the PC of CEO ${user}, "human" in the other CEO's own chat rings the other CEO, in that chat`, async (t) => {
    const h = setup(t, user);
    const { error, result } = await h.call({ to: 'human' }, h.own[other]);
    assert.equal(error, undefined);
    assert.deepEqual([result?.state, result?.chatId], ['ringing', h.own[other]]);
    assert.deepEqual(h.rung(), { chat: h.own[other], devices: DEVICES[other], user: other });
    assert.equal(h.asked[0]?.colleague, true, 'their PC answers the ring to this one');
  });

  test(`on the PC of CEO ${user}, "human" elsewhere rings this PC's CEO in their own chat`, async (t) => {
    for (const where of ['own', 'group', undefined] as const) {
      const h = setup(t, user);
      const { result } = await h.call({ to: 'human' }, where === 'own' ? h.own[user] : where && h.group);
      assert.equal(result?.chatId, h.own[user], String(where));
      assert.deepEqual(h.rung(), { chat: h.own[user], devices: DEVICES[user], user: undefined });
      assert.equal(h.asked[0]?.colleague, false);
    }
  });

  test(`on the PC of CEO ${user}, each CEO can be named by number, from any chat`, async (t) => {
    for (const n of [1, 2] as const) {
      const h = setup(t, user);
      const { error, result } = await h.call({ to: String(n) }, h.group);
      assert.equal(error, undefined);
      assert.equal(result?.chatId, h.own[n]);
      assert.deepEqual(h.rung()?.devices, DEVICES[n]);
    }
  });

  test(`on PC ${user}, a local CEO named in a group invitation needs a seat, including a shared one`, async (t) => {
    const name = user === 1 ? 'Sam' : 'Lena';
    const h = setup(t, user);
    const without = h.chats.create({ agentIds: [AVA, CLEO], humans: false, people: [BEN], createdBy: AVA }).id;
    const invite = async (callId: string, conversationId: string) => {
      h.hub.open({ callId, conversationId, lead: AVA, agents: [{ id: AVA, name: 'Ava' }] });
      return (await h.invite({ call: callId, people: [name] })).result;
    };
    const absent = await invite('call_w', without);
    assert.deepEqual([absent?.ringing, absent?.refused.length, h.asked.length], [[], 1, 0]);
    const topic = h.chats.create({ agentIds: [AVA], createdBy: AVA, title: 'Plans', settings: { ownOf: user === 1 ? LENA : 'human' } }).id;
    h.chats.setMembers(topic, { add: [CLEO] }, AVA);
    const marked = await invite('call_t', topic);
    assert.deepEqual([marked?.ringing, marked?.refused.length, h.asked.length], [[], 1, 0]);
    assert.deepEqual((await invite('call_g', h.group))?.refused, []);
    h.rungOnly(user, name);
  });

  test(`on PC ${user}, a call rings the other CEO after a topic grows into a group with both`, async (t) => {
    const h = setup(t, user);
    const topic = h.chats.create({ agentIds: [AVA], createdBy: AVA, title: 'Plans', settings: { ownOf: 'human' } }).id;
    h.chats.setMembers(topic, { add: [CLEO, LENA] }, AVA);
    h.hub.open({ callId: 'call_t', conversationId: topic, lead: AVA, agents: [{ id: AVA, name: 'Ava' }] });
    const { result } = await h.invite({ call: 'call_t', people: [other === 1 ? 'Sam' : 'Lena'] });
    assert.deepEqual(result?.refused, []);
    assert.deepEqual([h.rung()?.chat, h.rung()?.user], [topic, other]);
    h.rungOnly(other);
  });

  test(`on the PC of CEO ${user}, call.invite rings "human" by the chat the call runs in`, async (t) => {
    const h = setup(t, user);
    const call = (callId: string, conversationId: string) => h.hub.open({ callId, conversationId, lead: AVA, agents: [{ id: AVA, name: 'Ava' }] });
    for (const [callId, chat, who] of [['call_t', h.own[other], other], ['call_m', h.own[user], user], ['call_g', h.group, user]] as const) {
      call(callId, chat);
      const { result } = await h.invite({ call: callId, people: ['human'] });
      assert.deepEqual([result?.refused, result?.ringing.length], [[], 1], callId);
      assert.deepEqual([h.rung()?.chat, h.rung()?.user], [chat, who === user ? undefined : who], callId);
      h.rungOnly(who, callId);
      h.clock.advance(60_000);
    }
  });

  test(`on the PC of CEO ${user}, the CEO of the turn's own chat is not rung into the other's own call`, async (t) => {
    const h = setup(t, user);
    h.hub.open({ callId: 'call_m', conversationId: h.own[user], lead: AVA, agents: [{ id: AVA, name: 'Ava' }] });
    const { result } = await h.invite({ call: 'call_m', people: ['human'] }, h.own[other]);
    assert.deepEqual([result?.ringing, result?.refused.length, h.asked.length], [[], 1, 0]);
  });

  test(`on the PC of CEO ${user}, the other CEO is not rung into a call they are in, but beside anyone else`, async (t) => {
    const h = setup(t, user);
    const name = h.services.numbers!.users().find((one) => one.n === other)!.name;
    h.hub.open({ callId: 'call_t', conversationId: h.own[other], lead: AVA, agents: [{ id: AVA, name: 'Ava' }] });
    const inIt = (who: string) => h.hub.setPeople('call_t', [{ id: `leg:${who}`, name: who, state: 'in', devices: ['A phone'] }]);
    inIt(name);
    const { result } = await h.invite({ call: 'call_t', people: ['human'] }, h.own[other]);
    assert.deepEqual([result?.refused, h.asked.length], [[{ name: 'human', why: 'already in the call' }], 0]);
    inIt('Ben');
    assert.deepEqual((await h.invite({ call: 'call_t', people: ['human'] }, h.own[other])).result?.refused, []);
    h.rungOnly(other);
  });

  test(`on the PC of CEO ${user}, the other CEO in a call is known by their user number: a new name or a namesake changes nothing`, async (t) => {
    const h = setup(t, user);
    const name = h.services.numbers!.users().find((one) => one.n === other)!.name;
    h.hub.open({ callId: 'call_t', conversationId: h.own[other], lead: AVA, agents: [{ id: AVA, name: 'Ava' }] });
    const inIt = (who: string, users: number[]) => h.hub.setPeople('call_t', [{ id: `leg:${who}`, name: who, state: 'in', devices: ['A phone'], users }]);
    const already = [{ name: 'human', why: 'already in the call' }];
    for (const [who, users] of [['Their old name', [other]], [name, [3, other]]] as const) {
      inIt(who, [...users]);
      assert.deepEqual((await h.invite({ call: 'call_t', people: ['human'] }, h.own[other])).result?.refused, already, who);
    }
    assert.equal(h.asked.length, 0);
    inIt(name, [3]);
    assert.deepEqual((await h.invite({ call: 'call_t', people: ['human'] }, h.own[other])).result?.refused, [], 'a namesake is in it');
    h.rungOnly(other);
  });

  test(`on the PC of CEO ${user}, nobody rings this CEO into the other's own chat, by name or as "the person"`, async (t) => {
    const h = setup(t, user);
    h.hub.open({ callId: 'call_t', conversationId: h.own[other], lead: AVA, agents: [{ id: AVA, name: 'Ava' }] });
    const name = user === 1 ? 'Sam' : 'Lena';
    for (const [said, where] of [[name, undefined], [name, h.own[other]], [name, h.own[user]], ['the person', h.own[user]], ['human', h.own[user]]] as const) {
      const { result } = await h.invite({ call: 'call_t', people: [said] }, where);
      assert.deepEqual([result?.ringing, h.asked.length], [[], 0], said);
      assert.match(result?.refused[0].why, /someone else's own chat/, said);
    }
  });

  test(`on the PC of CEO ${user}, an employee's own chat rings neither CEO by name`, async (t) => {
    const h = setup(t, user);
    const { id } = h.chats.create({ agentIds: [AVA], humans: false, people: [BEN], createdBy: BEN, settings: { direct: true, directPair: [AVA, BEN] } });
    h.hub.open({ callId: 'call_b', conversationId: id, lead: AVA, agents: [{ id: AVA, name: 'Ava' }] });
    for (const said of ['Sam', 'Lena']) {
      const { result } = await h.invite({ call: 'call_b', people: [said] });
      assert.deepEqual([result?.ringing, h.asked.length], [[], 0], said);
      assert.match(result?.refused[0].why, /not a person in this call's chat/, said);
    }
  });

  test(`on the PC of CEO ${user}, only this PC's CEO is rung by name into a 1:1 of two agents`, async (t) => {
    const h = setup(t, user);
    const { id } = h.chats.create({ agentIds: [AVA, CLEO], humans: false, createdBy: AVA, settings: { direct: true, directPair: [AVA, CLEO] } });
    h.hub.open({ callId: 'call_a', conversationId: id, lead: AVA, agents: [{ id: AVA, name: 'Ava' }] });
    const [mine, theirs] = user === 1 ? ['Sam', 'Lena'] : ['Lena', 'Sam'];
    const refused = (await h.invite({ call: 'call_a', people: [theirs] })).result;
    assert.deepEqual([refused?.ringing, h.asked.length], [[], 0]);
    assert.match(refused?.refused[0].why, /not a person in this call's chat/);
    assert.deepEqual((await h.invite({ call: 'call_a', people: [mine] })).result?.refused, []);
    assert.deepEqual([h.rung()?.chat, h.rung()?.user], [id, undefined]);
    h.rungOnly(user);
  });

  test(`on the PC of CEO ${user}, "the person" of the other CEO's chat comes into a group that names both, else the reason says what is missing`, async (t) => {
    const h = setup(t, user);
    h.hub.open({ callId: 'call_g', conversationId: h.group, lead: AVA, agents: [{ id: AVA, name: 'Ava' }] });
    const invite = async () => (await h.invite({ call: 'call_g', people: ['the person'] }, h.own[other])).result;
    const before = await invite();
    assert.deepEqual([before?.ringing, h.asked.length], [[], 0]);
    assert.match(before?.refused[0].why, user === 1 ? /not a person in this call's chat/ : /one seat for every CEO/);
    h.chats.setMembers(h.group, { add: [LENA] }, AVA); // what either reason asks for
    assert.deepEqual((await invite())?.refused, []);
    assert.deepEqual([h.rung()?.chat, h.rung()?.user], [h.group, other]);
    h.rungOnly(other);
  });
}

test('a colleague in a call is known by their user number too, by name only where no leg proved one', async (t) => {
  const h = setup(t, 1);
  const group = h.chats.create({ agentIds: [AVA], humans: true, people: [BEN], createdBy: AVA }).id;
  h.hub.open({ callId: 'call_g', conversationId: group, lead: AVA, agents: [{ id: AVA, name: 'Ava' }] });
  const inIt = (name: string, users?: number[]) => h.hub.setPeople('call_g', [{ id: `leg:${name}`, name, state: 'in', devices: ['A phone'], ...(users ? { users } : {}) }]);
  const invite = async () => (await h.invite({ call: 'call_g', people: ['Ben'] })).result;
  for (const [name, users] of [['Benjamin', [3]], ['Ben', undefined]] as const) {
    inIt(name, users && [...users]);
    assert.deepEqual((await invite())?.refused, [{ name: 'Ben', why: 'already in the call' }], name);
  }
  inIt('Ben', [9]);
  assert.deepEqual((await invite())?.ringing.map((one: { person: string }) => one.person), [BEN], 'a namesake is in it');
});

test('the people of a live call carry the user numbers their legs proved, none for this PC\'s owner or a PC without a number', () => {
  const leg = (name: string, personId?: string) => ({ participant: `device:${name}_${personId ?? ''}`, name: `${name}'s phone`, person: name, ...(personId ? { personId } : {}), at: 0 });
  const record = { ...leg('Sam', 'user:1'), pc: 'dev_pc1', joined: [leg('Lena', 'user:2'), leg('Lena', 'user:7'), leg('Lena', 'user:2'), leg('Ben', 'pc:dev_pc3'), leg('Mia')] } as unknown as CallRecord;
  const people = callPeople(record, 'Sam', { personId: 'user:1', name: 'Sam', pc: 'dev_pc1' });
  assert.deepEqual(people.map(({ id, users }) => [id, users]), [['human', undefined], ['leg:Lena', [2, 7]], ['leg:Ben', undefined], ['leg:Mia', undefined]]);
  assert.deepEqual([otherIn(people, { n: 7, name: 'Lena' }), otherIn(people, { n: 8, name: 'Lena' }), otherIn(people, { n: 3, name: 'Ben' }), otherIn(people, { n: 1, name: 'Sam' })], [true, false, true, false]);
});

test('this PC\'s CEO called by name is rung also from the other CEO\'s own chat; "CEO" is the one of that chat', async (t) => {
  for (const to of ['Sam', ' sam ']) {
    const h = setup(t, 1);
    const { error, result } = await h.call({ to }, h.own[2]);
    assert.equal(error, undefined);
    assert.equal(result?.chatId, h.own[1], to);
    assert.deepEqual(h.rung(), { chat: h.own[1], devices: DEVICES[1], user: undefined });
    h.clock.advance(60_000);
    h.hub.open({ callId: 'call_g', conversationId: h.group, lead: AVA, agents: [{ id: AVA, name: 'Ava' }] });
    assert.deepEqual((await h.invite({ call: 'call_g', people: [to] }, h.own[2])).result?.refused, [], to);
    assert.deepEqual([h.rung()?.chat, h.rung()?.user], [h.group, undefined]);
    h.rungOnly(1, to);
  }
  for (const to of ['CEO', 'you', 'Human']) {
    const h = setup(t, 1);
    await h.call({ to }, h.own[2]);
    assert.deepEqual(h.rung(), { chat: h.own[2], devices: DEVICES[2], user: 2 }, to);
  }
});

test('the second CEO named by record or name is rung in her own chat, not in a second one beside it', async (t) => {
  for (const to of [LENA, 'Lena']) {
    const h = setup(t, 1);
    const { result } = await h.call({ to }, h.group);
    assert.equal(result?.chatId, h.own[2], to);
    assert.deepEqual(h.rung()?.devices, DEVICES[2]);
    h.hub.open({ callId: 'call_t', conversationId: h.own[2], lead: AVA, agents: [{ id: AVA, name: 'Ava' }] });
    h.clock.advance(60_000);
    assert.deepEqual((await h.invite({ call: 'call_t', people: [to] })).result?.refused, [], to);
    assert.deepEqual([h.rung()?.chat, h.rung()?.user], [h.own[2], 2]);
    h.rungOnly(2, to);
  }
});

test('on the second PC either CEO can be rung and invited by name from the other chat', async (t) => {
  for (const [to, user, other] of [['Sam', 1, 2], ['Lena', 2, 1]] as const) {
    const h = setup(t, 2);
    assert.equal((await h.call({ to }, h.own[other])).result?.chatId, h.own[user]);
    assert.deepEqual(h.rung()?.devices, DEVICES[user]);
    h.clock.advance(60_000);
    h.hub.open({ callId: 'call_t', conversationId: h.own[user], lead: AVA, agents: [{ id: AVA, name: 'Ava' }] });
    assert.deepEqual((await h.invite({ call: 'call_t', people: [to] }, h.own[other])).result?.refused, []);
    h.rungOnly(user, to);
  }
});

test('either PC rings the other CEO by name in a group that explicitly includes both', async (t) => {
  for (const [user, other, name] of [[2, 1, 'Sam'], [1, 2, 'Lena']] as const) {
    const h = setup(t, user);
    const group = h.chats.create({ agentIds: [AVA], humans: true, people: [LENA], createdBy: AVA }).id;
    h.hub.open({ callId: 'call_g', conversationId: group, lead: AVA, agents: [{ id: AVA, name: 'Ava' }] });
    const { result } = await h.invite({ call: 'call_g', people: [name] }, h.own[user]);
    assert.deepEqual(result?.refused, []);
    assert.deepEqual([h.rung()?.chat, h.rung()?.user], [group, other]);
    h.rungOnly(other, name);
  }
});

test('a restricted meeting can ring the other CEO in their own seat beside the human seat', async (t) => {
  const h = setup(t, 1);
  const meeting = h.chats.create({ agentIds: [AVA], humans: true, people: [LENA], createdBy: AVA, settings: { meeting: 'restricted' } }).id;
  h.hub.open({ callId: 'call_m', conversationId: meeting, lead: AVA, agents: [{ id: AVA, name: 'Ava' }] });
  const { result } = await h.invite({ call: 'call_m', people: ['Lena'] }, h.own[1]);
  assert.deepEqual(result?.refused, []);
  assert.deepEqual([h.rung()?.chat, h.rung()?.user], [meeting, 2]);
  h.rungOnly(2);
});

test('a restricted meeting without a human seat cannot ring the uninvited local CEO, even as "the person"', async (t) => {
  for (const users of [[FIRST, STAFF], [FIRST, SECOND, STAFF]]) {
    const h = setup(t, 1, users);
    const meeting = h.chats.create({ agentIds: [AVA], humans: false, people: [BEN], createdBy: AVA, settings: { meeting: 'restricted' } }).id;
    h.hub.open({ callId: 'call_m', conversationId: meeting, lead: AVA, agents: [{ id: AVA, name: 'Ava' }] });
    const { result } = await h.invite({ call: 'call_m', people: ['the person'] }, h.group);
    assert.deepEqual([result?.ringing, result?.refused.length, h.asked.length], [[], 1, 0]);
  }
});

test('a group without the first CEO or with only a shared human row does not identify him', async (t) => {
  const h = setup(t, 2);
  const without = h.chats.create({ agentIds: [AVA, CLEO], humans: false, people: [LENA], createdBy: AVA }).id;
  for (const [callId, conversationId] of [['call_g', h.group], ['call_w', without]] as const) {
    h.hub.open({ callId, conversationId, lead: AVA, agents: [{ id: AVA, name: 'Ava' }] });
    const { result } = await h.invite({ call: callId, people: ['Sam'] });
    assert.deepEqual([result?.ringing, result?.refused.length, h.asked.length], [[], 1, 0]);
  }
});

test('a CEO with no device here is not replaced by the other one', async (t) => {
  const h = setup(t, 1);
  const { list } = h.services.devices;
  h.services.devices.list = () => list().filter((device) => device.user === 1);
  const { result } = await h.call({ to: 'human' }, h.own[2]);
  assert.deepEqual([result?.ok, h.asked.length], [false, 0]);
});

test('with one CEO, call.invite rings them into every chat, by name or as "human", unless they are in the call', async (t) => {
  const h = setup(t, 1, [{ ...FIRST, name: 'Sam' }, STAFF]);
  const staffs = h.chats.create({ agentIds: [AVA], humans: false, people: [BEN], createdBy: BEN, settings: { direct: true, directPair: [AVA, BEN] } }).id;
  for (const [callId, chat] of [['call_m', h.own[1]], ['call_g', h.group], ['call_b', staffs]] as const) {
    h.hub.open({ callId, conversationId: chat, lead: AVA, agents: [{ id: AVA, name: 'Ava' }] });
    for (const said of ['Sam', 'human']) {
      const { result } = await h.invite({ call: callId, people: [said] });
      assert.deepEqual([result?.refused, h.rung()?.chat, h.rung()?.user], [[], chat, undefined], `${said} ${callId}`);
      h.rungOnly(1, callId);
      h.clock.advance(60_000);
    }
  }
  const before = h.asked.length;
  h.hub.setPeople('call_g', [{ id: 'human', name: 'Sam', state: 'in', devices: ['PC 1'] }]);
  assert.deepEqual((await h.invite({ call: 'call_g', people: ['Sam'] })).result?.refused, [{ name: 'Sam', why: 'already in the call' }]);
  assert.equal(h.asked.length, before);
});

test('with one CEO, and on an employee\'s PC, it is as before', async (t) => {
  const h = setup(t, 1, [FIRST, STAFF]);
  const { result } = await h.call({ to: 'human' }, h.group);
  assert.equal(result?.chatId, h.own[1]);
  assert.deepEqual(h.rung(), { chat: h.own[1], devices: DEVICES[1], user: undefined });
  const staff = setup(t, 3);
  assert.match((await staff.call({ to: '1' }, staff.group)).error ?? '', /from a company PC/);
});
