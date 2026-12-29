// The digits stand on the screen of the device that shows them and nowhere else (My ID, 24.12.2026): two PCs join by the
// calls and by the agents' tool, once wrong and then right, and afterwards everything is searched for them that anybody but the
// person at the screen gets to see: events, logs, the server's log, notices, answers, errors, the agent's journal, the files.
// The same without the server (29.12.2026), and there also for the QR code and the copied link, which let a device in by themselves.

import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { hiddenArgs, journalArgs } from '../../../src/runtime/tools/journal.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import type { MyId } from '../../../src/shared/model/my-id.ts';
import { ONE, open, root, TWO, type Company, type Root } from './app.ts';
import { others } from './join-rig.ts';
import { until } from './homes.ts';
import { Air } from './joining-air.ts';
import { LIMITS, quick } from './joining-homes.ts';
import { meetingServer } from './meeting-server.ts';

const IDA = 'ag_ida00001';
const NAME = 'devices.add_mine';
/** Reads My ID on this PC, but is not its window. */
const ELSEWHERE: ClientScope = { kind: 'owner' };

/** The digits by themselves, also apart ("4 and 7", "4","7"); not those that stand inside a longer number, a key or a time. */
const alone = (digits: string) => new RegExp(`(?<![\\w+/=.-]|\\d:)${[...digits].join('(?:[\\s",]*|\\W{1,3}and\\W{1,3})')}(?![\\w+/=.-]|:\\d)`);

/** Everything one PC says to anybody but its own window. */
interface Heard { app: Company; at: Root; events: unknown[]; notices: unknown[]; answers: unknown[] }

function pc(t: TestContext, how: Parameters<typeof open>[2]): Heard {
  const at = root(t);
  const notices: unknown[] = [];
  const app = open(t, at, { ...how, host: { notify: async (input) => { notices.push(input); return false; }, unnotify: async (tag) => { notices.push(tag); } } });
  const events: unknown[] = [];
  app.bus.onAny((event, data) => { events.push([event, data]); });
  Object.assign(app.s, {
    chats: { members: () => [{ kind: 'agent', memberId: IDA }], message: () => undefined },
    settings: { get: () => ({ profile: { name: 'Anna' } }) },
  } as unknown as Partial<RuntimeServices>);
  return { app, at, events, notices, answers: [] };
}

/** A call that is noted with its answer or its error; `get` and `qr` answer their own window, so those are left out. */
async function call(one: Heard, method: string, params: unknown = {}): Promise<void> {
  const answer: unknown = await one.app.call(method, params).catch((error: Error) => [error.message, { ...error }, error.cause]);
  const { joining: _shown, ...rest } = (answer ?? {}) as Record<string, unknown>;
  one.answers.push(method === 'myId.connect' || method === 'myId.again' ? rest : answer);
}
/** The same for an agent, and how the journal keeps it. */
async function agent(one: Heard, args: Record<string, unknown>): Promise<void> {
  const tool = one.app.seen.tools.get(NAME)!;
  one.answers.push(await one.app.tool(args, { name: NAME }), journalArgs(args, hiddenArgs(tool)), tool.describe!(args as never, {} as never));
}
const says = (one: Heard, body: string) => one.app.s.myId!.said.hear({ id: `msg_${Math.random()}`, conversationId: 'cnv_1', body, mentions: [] });

const ROWS = "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '%fts%'";
/** Written out to be searched: bytes (keys, salts) and how long something took are no digits. */
const written = (all: unknown): string => JSON.stringify(all, (_key, value: unknown) => (value instanceof Uint8Array ? 'bytes' : value)).replace(/\\?"ms\\?":\d+/g, '');

function read(file: string): string {
  if (!file.endsWith('.db')) return readFileSync(file, 'utf8');
  const db = new DatabaseSync(file, { readOnly: true });
  try { return written(db.prepare(ROWS).all().map(({ name }) => db.prepare(`SELECT * FROM "${String(name)}"`).all())); } finally { db.close(); }
}
const files = (at: Root): string[] => [at.first, at.dir].flatMap((dir) => (readdirSync(dir, { recursive: true }) as string[]).map((name) => path.join(dir, name)))
  .filter((file) => statSync(file).isFile()).map(read);

/** Searches everything these PCs said to anybody but their own window. `secrets`: what a code or a link carries. */
function nowhere(all: Record<string, Heard>, digits: string[], number: string, secrets: string[] = []): void {
  for (const [who, one] of Object.entries(all)) {
    const places = {
      events: one.events, logs: one.app.seen.lines, notices: one.notices, answers: one.answers, files: files(one.at),
      database: one.app.db.all<{ name: string }>(ROWS).map(({ name }) => one.app.db.all(`SELECT * FROM "${name}"`)),
    };
    assert.ok(one.events.length && one.answers.length && places.files.length, `${who}: there is something to search`);
    for (const [place, found] of Object.entries(places)) {
      const text = written(found);
      for (const some of digits) assert.doesNotMatch(text, alone(some), `${who}, ${place}`);
      for (const secret of secrets) assert.equal(text.includes(secret), false, `${who}, ${place}: a code`);
      if (place !== 'answers' && place !== 'files') assert.equal(text.includes(number), false, `${who}, ${place}: the number`);
    }
  }
}

test('after two whole joins neither the digits nor wrong ones stand anywhere but on the screen that showed them', async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  const office = pc(t, { seed: ONE, server, start: { timers: quick } });
  const mine = (one: Heard) => one.app.call<MyId>('myId.get');
  const number = await until('its number', async () => (await mine(office)).number);
  const digits: string[] = [];
  const shown = async (one: Heard): Promise<string> => {
    const now = await until('its digits', async () => (await mine(one)).joining?.digits);
    digits.push(now);
    await until('it asks', async () => (await mine(office)).asking);
    one.answers.push(await one.app.call('myId.get', {}, ELSEWHERE), await one.app.call('myId.get', {}, ELSEWHERE));
    office.answers.push(await mine(office));
    return now;
  };
  const inside = (one: Heard) => until('it is in', async () => { const { is, joining } = await mine(one); return is === 'in' && !joining; });

  // Typed: something that is no pair, a wrong one, then the right one.
  const laptop = pc(t, { seed: TWO, server, start: { timers: quick } });
  await call(laptop, 'myId.connect', { number });
  const first = await shown(laptop);
  await call(office, 'myId.enter', { digits: `${first} ${first}` });
  await call(office, 'myId.enter', { digits: `x${first}` });
  digits.push(others(first));
  await call(office, 'myId.enter', { digits: others(first) });
  await until('it says why', async () => (await mine(laptop)).joining?.stop);
  await call(laptop, 'myId.again');
  await call(office, 'myId.enter', { digits: await shown(laptop) });
  await inside(laptop);

  // Again, and an agent passes them on: before the person said them, wrong ones, the right ones while only the person may enter,
  // and the right ones again after she typed two.
  const third = pc(t, { seed: TWO, server, start: { timers: quick } });
  await call(third, 'myId.connect', { number });
  const second = await shown(third);
  await agent(office, { digits: second });
  says(office, `It shows ${others(second)}`);
  digits.push(others(second));
  await agent(office, { digits: others(second) });
  await until('it says why', async () => (await mine(third)).joining?.stop);
  await call(third, 'myId.again');
  const refused = await shown(third);
  says(office, `Now it shows ${refused}`);
  await agent(office, { digits: refused });
  const { is, joining } = await mine(third);
  assert.deepEqual([is === 'in', joining?.digits], [false, refused], 'nothing was tried');
  // She types them when that device no longer asks, so they are no try and the agent may enter again.
  await call(third, 'myId.cancel');
  await until('nobody asks', async () => !(await mine(office)).asking);
  await call(office, 'myId.enter', { digits: refused });
  await call(third, 'myId.connect', { number });
  const last = await shown(third);
  says(office, `And now ${last}`);
  await agent(office, { digits: last });
  await inside(third);

  assert.ok(digits.length >= 6, 'every pair that was shown or entered is looked for');
  nowhere({ office, laptop, third }, digits, number);
  for (const two of digits) assert.doesNotMatch(server.lines.join('\n'), alone(two));
  assert.ok(office.notices.length, 'and there were notices to search');
});

test('without the server: neither the four digits nor what a code or a copied link carries stands anywhere else', { timeout: 120_000 }, async (t) => {
  const air = new Air(t);
  const office = pc(t, { seed: ONE, start: { timers: quick, ...air.on('Office') } });
  const newer = (name: string) => pc(t, { seed: TWO, start: { timers: quick, ...air.on(name) } });
  const mine = (one: Heard) => one.app.call<MyId>('myId.get');
  const number = await until('its number', async () => (await mine(office)).number);
  const digits: string[] = [];
  const secrets: string[] = [];
  const asks = async (one: Heard): Promise<string> => {
    await call(one, 'myId.connect', { number });
    const now = await until('its digits', async () => (await mine(one)).joining?.digits);
    digits.push(now);
    await until('it asks', async () => (await mine(office)).asking);
    one.answers.push(await one.app.call('myId.get', {}, ELSEWHERE));
    office.answers.push(await mine(office));
    return now;
  };
  const slip = (right: string): string => {
    const wrong = [...right].map((one) => (Number(one) + 1) % 10).join('');
    digits.push(wrong);
    return wrong;
  };
  const inside = (one: Heard) => until('it is in', async () => { const { is, joining } = await mine(one); return is === 'in' && !joining; });
  /** A code or a link of the office, as its own window gets it. */
  const carried = async (method: string, params: unknown = {}): Promise<string> => {
    const { url } = (await until(method, () => office.app.call<{ url: string } | null>(method, params)))!;
    secrets.push(url.slice(url.indexOf('#') + 1).split('.')[1]!);
    return url;
  };

  // Typed: something that is no entry, a wrong one, then the right one.
  const laptop = newer('Laptop');
  const first = await asks(laptop);
  for (const typed of [`${first} ${first}`, `x${first}`, slip(first), first]) await call(office, 'myId.enter', { digits: typed });
  await inside(laptop);

  // An agent passes them on: before the person said them, a wrong entry and the right one; then she types it herself.
  const third = newer('Third');
  const second = await asks(third);
  await agent(office, { digits: second });
  const wrong = slip(second);
  for (const said of [wrong, second]) {
    says(office, `It shows ${said}`);
    await agent(office, { digits: said });
  }
  if ((await mine(third)).is !== 'in') await call(office, 'myId.enter', { digits: second });
  await inside(third);

  // By the code, and by the copied link with her yes.
  const fourth = newer('Fourth');
  await call(fourth, 'myId.connect', { url: await carried('myId.qr', { size: 'small' }) });
  await inside(fourth);
  const fifth = newer('Fifth');
  await call(fifth, 'myId.connect', { url: await carried('myId.link') });
  const tap = await until('her yes is asked for', async () => (await mine(office)).asking?.tap);
  await call(office, 'myId.own', { id: tap.id, yes: true });
  await inside(fifth);

  assert.deepEqual([digits.length, new Set(secrets).size, secrets.every((one) => one.length > 80)], [4, 2, true]);
  nowhere({ office, laptop, third, fourth, fifth }, digits, number, secrets);
  assert.ok(office.notices.length, 'and there were notices to search');
});

test('the search finds them where they do stand', () => {
  for (const text of ['["entered",{"digits":"47"}]', 'digits 47', '4 and 7', '["4","7"]', '{"digits":47}', 'It shows 4 7']) assert.match(text, alone('47'), text);
  for (const text of ['{"digits":"4071"}', '4, 0, 7, 1', 'It shows 40 71']) assert.match(text, alone('4071'), text);
  for (const text of ['1766567047123', 'a47b', '"at":147', '10:47:12']) assert.doesNotMatch(text, alone('47'), text);
});
