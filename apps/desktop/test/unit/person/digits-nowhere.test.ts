// The two digits stand on the screen of the device that shows them and nowhere else (My ID, 24.12.2026): two PCs join by the
// calls and by the agents' tool, once wrong and then right, and afterwards everything is searched for them that anybody but the
// person at the screen gets to see: events, logs, the server's log, notices, answers, errors, the agent's journal, the files.

import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { hiddenArgs, journalArgs } from '../../../src/runtime/tools/journal.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import type { MyId, MyIdQr } from '../../../src/shared/model/my-id.ts';
import { ONE, open, root, TWO, type Company, type Root } from './app.ts';
import { others } from './join-rig.ts';
import { until } from './homes.ts';
import { LIMITS, quick } from './joining-homes.ts';
import { meetingServer } from './meeting-server.ts';

const IDA = 'ag_ida00001';
const NAME = 'devices.add_mine';
/** Reads My ID on this PC, but is not its window. */
const ELSEWHERE: ClientScope = { kind: 'owner' };

/** The two digits by themselves, also apart ("4 and 7", "4","7"); not two that stand inside a longer number, a key or a time. */
const alone = (digits: string) => new RegExp(`(?<![\\w+/=.-]|\\d:)${digits[0]}(?:[\\s",]*|\\W{1,3}and\\W{1,3})${digits[1]}(?![\\w+/=.-]|:\\d)`);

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

  // Scanned, and an agent passes them on: before the person said them, wrong ones, the right ones while only the person may enter,
  // and the right ones again after she typed two.
  const third = pc(t, { seed: TWO, server, start: { timers: quick } });
  const code = await office.app.call<MyIdQr>('myId.qr', { size: 'large' });
  await call(third, 'myId.connect', { url: code.url });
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
  await call(third, 'myId.connect', { url: code.url });
  const last = await shown(third);
  says(office, `And now ${last}`);
  await agent(office, { digits: last });
  await inside(third);

  assert.ok(digits.length >= 6, 'every pair that was shown or entered is looked for');
  for (const [who, one] of Object.entries({ office, laptop, third })) {
    const places = {
      events: one.events, logs: one.app.seen.lines, notices: one.notices, answers: one.answers, files: files(one.at),
      database: one.app.db.all<{ name: string }>(ROWS).map(({ name }) => one.app.db.all(`SELECT * FROM "${name}"`)),
    };
    assert.ok(one.events.length && one.answers.length && places.files.length, `${who}: there is something to search`);
    for (const [place, all] of Object.entries(places)) {
      const text = written(all);
      for (const two of digits) assert.doesNotMatch(text, alone(two), `${who}, ${place}`);
      if (place !== 'answers' && place !== 'files') assert.equal(text.includes(number), false, `${who}, ${place}: the number`);
      assert.equal(text.includes(code.url), false, `${who}, ${place}: the code`);
    }
  }
  for (const two of digits) assert.doesNotMatch(server.lines.join('\n'), alone(two));
  assert.ok(office.notices.length, 'and there were notices to search');
});

test('the search finds them where they do stand', () => {
  for (const text of ['["entered",{"digits":"47"}]', 'digits 47', '4 and 7', '["4","7"]', '{"digits":47}', 'It shows 4 7']) assert.match(text, alone('47'), text);
  for (const text of ['1766567047123', 'a47b', '"at":147', '10:47:12']) assert.doesNotMatch(text, alone('47'), text);
});
