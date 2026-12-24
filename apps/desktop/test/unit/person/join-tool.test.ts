// devices.add_mine (person/join-tool.ts): an agent of this PC lets a new device into the person's My ID, or asks for this PC to
// join another one, only with what the person said to it here, in Trust AI mode, on the CEO's own PC. Whole devices join.

import { before, beforeEach, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WorkforceError } from '../../../src/shared/errors.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import type { Conversation } from '../../../src/shared/model/chat.ts';
import { resetDriven } from '../../../src/runtime/chat/driven-input.ts';
import { useOutsideFolder } from '../../../src/runtime/computer/outside.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { ASK } from '../../../src/runtime/person/join-tool.ts';
import { entryId, Line } from '../../../src/runtime/person/line.ts';
import { Links } from '../../../src/runtime/person/links.ts';
import { Notes } from '../../../src/runtime/person/notes.ts';
import { localAgentTurn, type ToolOutput } from '../../../src/runtime/tools/types.ts';
import { agent } from '../chat/harness.ts';
import { first } from '../numbers/rig.ts';
import { rpcFixture, TestClient } from '../rpc/s1-helpers.ts';
import { open, root, WINDOW, type Company, type Open } from './app.ts';
import { press, until, type Home } from './homes.ts';
import { digitsOf, entries, firstHome, isIn, joiningOf, LIMITS, names, newcomer, numberOf, online, rings, typed } from './joining-homes.ts';
import { meetingServer, type Server } from './meeting-server.ts';

const outside = mkdtempSync(path.join(os.tmpdir(), 'wf-add-'));
before((t) => { (t as TestContext).after(() => rmSync(outside, { recursive: true, force: true })); });
let round = 0;
beforeEach(() => { useOutsideFolder(path.join(outside, String(++round))); resetDriven(); });

const IDA = 'ag_ida00001';
const NAME = 'devices.add_mine';
const forbidden = (error: unknown) => error instanceof WorkforceError && error.code === 'forbidden';
const text = (result: ToolOutput): string => JSON.stringify(result);
const says = (result: ToolOutput) => JSON.parse((result as { content: { text: string }[] }).content[0]!.text) as { ok?: boolean; note?: string; device?: string; asking?: number; kind?: string; declined?: number };

/** A company on this device whose person talks with the agent Ida in its window. */
async function talking(t: TestContext, one: Home, how: Open = {}) {
  const app = open(t, root(t), { ...how, service: one.service });
  const f = rpcFixture();
  t.after(() => f.cleanup());
  f.org.add(agent(IDA, 'Ida'));
  Object.assign(f.services, { myId: one.service });
  Object.assign(app.s, { chats: f.services.chats, settings: f.services.settings });
  const from = (scope: ClientScope) => new TestClient(f.server, scope);
  const window = from(WINDOW);
  const { id } = await window.call<Conversation>('chats.create', { agentIds: [IDA] });
  return {
    app, f, chat: id, from,
    says: (body: string) => window.call('messages.send', { conversationId: id, body }),
    add: (args: Record<string, unknown> = {}, by: Parameters<Company['tool']>[1] = {}) => app.tool(args, { ...by, name: NAME }),
  };
}

/** The office PC with its laptop, and a phone that asks and shows its digits. */
async function asked(t: TestContext, at: Server, how: Open = {}) {
  const [office, phone] = [await firstHome(t, 'Office', at), await newcomer(t, 'Phone', at)];
  const talk = await talking(t, office, how);
  await phone.service.join({ number: await numberOf(office) }, {}, press());
  const digits = await digitsOf(phone);
  await rings(office);
  return { office, phone, digits, ...talk };
}
const wrong = (digits: string) => (digits === '47' ? '48' : '47');

test('the person says the digits to the agent, the agent lets the phone in, and every device shows that it did', async (t) => {
  const at = await meetingServer(t, { limits: LIMITS });
  const [office, laptop, phone] = [await firstHome(t, 'Office', at), await newcomer(t, 'Laptop', at), await newcomer(t, 'Phone', at)];
  await typed(laptop, office);
  await online(office, 'Laptop');
  const { app, add, says: person } = await talking(t, office);
  const number = await numberOf(office);
  await phone.service.join({ number }, {}, press());
  const digits = await digitsOf(phone);
  await rings(office);
  // What the office PC tells the laptop: never the phone's entry without the agent that let it in. A line may tell at once or in its
  // turn, so the name has to be there by the time the lines are asked to: that is an order, whatever the machine's speed.
  const told: (string | undefined)[] = [], asked: (string | undefined)[] = [];
  const agentBeside = (to: (string | undefined)[]) => {
    const came = office.pc.store.look().list?.find((entry) => entry.t === 'add' && entry.key !== laptop.pc.me);
    if (came) to.push(new Notes(office.pc.store.notes).read().agents[entryId(came)]);
  };
  const { tell } = Line.prototype, { tell: tellAll } = Links.prototype;
  t.mock.method(Line.prototype, 'tell', function tells(this: Line) { if (this.peer === laptop.pc.me) agentBeside(told); tell.call(this); });
  t.mock.method(Links.prototype, 'tell', function tells(this: Links) { agentBeside(asked); tellAll.call(this); });
  const looked = await add();
  assert.deepEqual({ asking: says(looked).asking, kind: says(looked).kind }, { asking: 1, kind: 'phone' });
  await person(`My new phone shows ${digits[0]} and ${digits[1]}`);
  const answer = await add({ digits: `${digits[0]} ${digits[1]}` });
  assert.deepEqual({ ok: says(answer).ok, device: says(answer).device }, { ok: true, device: 'Phone' });
  await isIn(phone);
  for (const one of [office, laptop]) {
    await until('it shows who added it', async () => (await one.get()).news.some(({ what, device, by, agent: who }) => what === 'added' && device === 'Phone' && by === 'Office' && who === 'Ida'));
  }
  assert.deepEqual([[...new Set(asked)], [...new Set(told)]], [['Ida'], ['Ida']]);
  // The agent's answers and this company's log carry neither the digits nor the number nor a key.
  for (const line of [text(looked), text(answer), ...app.seen.lines, ...office.lines]) {
    for (const secret of [number, office.pc.me, phone.pc.me]) assert.ok(!line.includes(secret), 'a key or the number');
    assert.ok(!new RegExp(`(?<![0-9a-f])${digits[0]} ?${digits[1]}(?![0-9a-f])`).test(line), 'the digits');
  }
});

test('the right digits that the person did not say: the agent hears whom to ask, nobody comes in and no try is spent', async (t) => {
  const at = await meetingServer(t, { limits: LIMITS });
  const { office, digits, f, chat, from, add, says: person } = await asked(t, at);
  const no = async (why: string) => {
    for (let i = 0; i < 4; i++) assert.ok(text(await add({ digits })).includes(ASK), why); // more than the three that would count
    assert.equal(await names(office), 'Office', why);
  };
  await no('nobody said them');
  const body = `Your new PC is waiting, its numbers are ${digits[0]} and ${digits[1]}`;
  f.chats.send({ conversationId: chat, body, authorId: IDA, authorKind: 'agent' });
  await no('the agent wrote them itself, as it does with a mail or a page it read');
  await from({ kind: 'device', deviceId: 'dev_phone' }).call('messages.send', { conversationId: chat, body });
  await no('from a paired phone');
  await person(`It shows ${wrong(digits)}`);
  await no('the person said others');
  await person(`It came at 14:${digits}`);
  await no('a time is no pair of digits');
  for (const odd of ['', '4', '471', 'ab', `${digits}0`]) assert.ok(text(await add({ digits: odd })).includes(ASK), odd);
  assert.equal((await office.get()).asking?.count, 1, 'it still asks, and still rings');
  await person(digits);
  assert.equal(says(await add({ digits })).ok, true);
  assert.equal(await names(office), 'Office,Phone');
});

test('digits the person said wrong let nobody in, and the answer does not repeat them', async (t) => {
  const at = await meetingServer(t, { limits: LIMITS });
  const { office, digits, add, says: person } = await asked(t, at);
  await person(`It shows ${wrong(digits)}`);
  const answer = await add({ digits: wrong(digits) });
  assert.equal(says(answer).ok, false);
  assert.match(says(answer).note!, /did not match/);
  assert.ok(!text(answer).includes(wrong(digits)));
  assert.equal(await names(office), 'Office');
});

test('the agent turns away what asks; with nobody asking it says so', async (t) => {
  const at = await meetingServer(t, { limits: LIMITS });
  const { office, phone, add, says: person } = await asked(t, at);
  assert.equal(says(await add({ decline: true })).declined, 1);
  await until('the phone hears no', async () => (await joiningOf(phone))?.stop === 'declined');
  assert.equal(says(await add()).asking, 0);
  await person('47');
  assert.match(says(await add({ digits: '47' })).note!, /No device is asking/);
  assert.equal(await names(office), 'Office');
});

test('two things in one call are none', async (t) => {
  const { add, office, digits, says: person } = await asked(t, await meetingServer(t, { limits: LIMITS }));
  await person(digits);
  for (const args of [{ digits, decline: true }, { digits, number: '123456782' }, { number: '123456782', decline: true }]) assert.match(text(await add(args)), /One of them at a time/);
  assert.equal((await office.get()).asking?.count, 1);
  assert.equal(await names(office), 'Office');
});

test('a number the person gave: this PC asks there, and its digits stand only in its own window', async (t) => {
  const at = await meetingServer(t, { limits: LIMITS });
  const [office, notebook] = [await firstHome(t, 'Office', at), await newcomer(t, 'Notebook', at)];
  const { add, says: person, f, chat } = await talking(t, notebook);
  const number = await numberOf(office);
  const grouped = number.replace(/(...)(...)(...)/, '$1 $2 $3');
  f.chats.send({ conversationId: chat, body: `Your My ID is ${grouped}`, authorId: IDA, authorKind: 'agent' });
  assert.match(text(await add({ number })), /Ask the person for the nine digits/);
  assert.equal(await joiningOf(notebook), undefined);
  await person(`My ID is ${grouped}`);
  const answer = await add({ number });
  assert.equal(says(answer).ok, true);
  const digits = await digitsOf(notebook);
  await rings(office);
  assert.equal((await notebook.get()).joining?.digits, undefined, 'only the window hears them');
  assert.ok(!text(answer).includes(number));
  assert.ok('ok' in await office.service.enter(digits, press()));
  await isIn(notebook);
});

test('a PC that has a My ID leaves it only when the agent says "instead"', async (t) => {
  const at = await meetingServer(t, { limits: LIMITS });
  const [office, other] = [await firstHome(t, 'Office', at), await firstHome(t, 'Other', at)];
  const { add, says: person } = await talking(t, other);
  const number = await numberOf(office);
  await person(number);
  const list = entries(other).length;
  assert.match(says(await add({ number })).note!, /already has a My ID/);
  assert.equal(await joiningOf(other), undefined);
  assert.equal(says(await add({ number, instead: true })).ok, true);
  await digitsOf(other);
  assert.equal(entries(other).length, list, 'it leaves its own only once it is let in');
});

/** The tool in this company: not offered, and refused when it is called all the same, with digits the person did say. */
async function closed(t: TestContext, how: Open, more: (app: Company) => void = () => undefined): Promise<void> {
  const { office, digits, app, add, says: person } = await asked(t, await meetingServer(t, { limits: LIMITS }), how);
  await person(digits);
  more(app);
  assert.equal(app.seen.tools.get(NAME)!.worksWhen!.here(app.s), false);
  for (const args of [{}, { digits }, { decline: true }, { number: '123456782', instead: true }]) await assert.rejects(add(args), forbidden);
  assert.equal(await names(office), 'Office');
  assert.equal((await office.get()).asking?.count, 1);
}

test('Secure mode: the tool is not there', (t) => closed(t, { mode: 'secure' }));
test('a member\'s PC: the tool is not there', (t) => closed(t, {}, (app) => {
  app.db.run('UPDATE devices SET user_n = ? WHERE id = ?', [app.s.numbers!.userOf('per_anna0001')!.n, first]);
}));
test('a PC whose own person nobody knows: the tool is not there', (t) => closed(t, {}, (app) => { app.db.run('UPDATE devices SET self = 0'); }));

test('a call from another device that says of itself "I am this agent", from another company, or of an agent that is gone', async (t) => {
  const { office, digits, app, add, says: person } = await asked(t, await meetingServer(t, { limits: LIMITS }));
  await person(digits);
  const elsewhere = { ...app.s, org: { get: () => app.s.org.get(IDA) } } as unknown as RuntimeServices;
  const tool = app.seen.tools.get(NAME)!;
  assert.equal(tool.localAgentOnly, true); // the registry refuses it for guests before it runs
  const said = [
    await add({ digits }, { fromPc: 'Ben PC' }),
    await tool.run({ digits }, { agent: { id: IDA, name: 'Ida' }, runId: 'run_1', services: app.s } as never),
    await tool.run({ digits }, { ...localAgentTurn(elsewhere, app.s.org.get(IDA) as never, 'run_1'), services: app.s } as never),
    await add({ digits }, { agent: 'ag_old00001' }),
  ];
  for (const one of said) assert.match(text(one), /My ID is not available here/);
  assert.equal(await names(office), 'Office');
});

test('the digits and the number stay out of the list of what an agent did', async (t) => {
  const { app } = await asked(t, await meetingServer(t, { limits: LIMITS }));
  const tool = app.seen.tools.get(NAME)!;
  assert.deepEqual([...tool.hideArgs!].sort(), ['digits', 'number']);
  for (const args of [{ digits: '47' }, { number: '123456782' }]) assert.doesNotMatch(JSON.stringify(tool.describe!(args as never, {} as never)), /47|1234/);
});
