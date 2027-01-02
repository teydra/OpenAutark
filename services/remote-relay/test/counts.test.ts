// The server's counts of its own use (counts.ts): real clients, current and old, make each kind of use, the
// database is Google's stand-in. Nothing that names a caller may reach the log or the database.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createCounts } from '../src/counts.ts';
import { createRelay, remoteIdOf } from '../src/relay.ts';
import { firestoreNumbers } from '../src/number-store.ts';
import { personNumberOf } from '../src/numbers.ts';
import { settle, connect as connectNew, device, type Client } from './clients.ts';
import { ask, memoryStore, person } from './people.ts';
import { answer, offer } from './sdp.ts';

const DAY = 'projects/p/databases/(default)/documents/counts/2026-12-29';

/** Google's stand-in for the one call that saves counts; keeps every body. */
function database() {
  const writes: any[] = [];
  const ask = (async (url: string, init: RequestInit) => {
    assert.equal(url, 'https://firestore.googleapis.com/v1/projects/p/databases/(default)/documents:commit');
    writes.push(JSON.parse(String(init.body)));
    return new Response('{}');
  }) as unknown as typeof fetch;
  const store = firestoreNumbers({ project: 'p', login: { token: async () => 'token', forget: () => undefined }, ask });
  /** What the database holds: per document, the sum of what was added to each field. */
  const saved = () => {
    const documents: Record<string, Record<string, number>> = {};
    for (const body of writes) for (const { update, updateMask, updateTransforms } of body.writes) {
      // An empty mask: nothing of the document is replaced, and it is made when there is none.
      assert.deepEqual([Object.keys(update), updateMask], [['name'], { fieldPaths: [] }]);
      const fields = documents[update.name] ??= {};
      for (const { fieldPath, increment } of updateTransforms) {
        assert.match(fieldPath, /^`[^`\\]+`$/);
        fields[fieldPath.slice(1, -1)] = (fields[fieldPath.slice(1, -1)] ?? 0) + Number(increment.integerValue);
      }
    }
    return documents;
  };
  return { store, writes, saved };
}

const clock = () => Date.parse('2026-12-29T10:00:00Z');

test('each kind of use is counted by app version, old and new apps alike, and nothing names a caller', async () => {
  const db = database();
  const lines: Array<Record<string, unknown>> = [];
  const relay = await createRelay({
    port: 0, host: '127.0.0.1', trustProxy: true, numbers: { ...memoryStore(), add: db.store.add }, now: clock,
    log: (message, data) => lines.push({ message, ...data }), limits: { maxPerIp: 100, registrationsPerMinute: 1000 },
  });
  const addresses: string[] = [];
  const clients: Client[] = [];
  async function from(connect: typeof connectNew, more: Parameters<typeof connectNew>[1] = {}): Promise<Client> {
    const address = `203.0.113.${addresses.length + 1}`;
    addresses.push(address);
    const client = await connect(relay.port, { ...more, headers: { 'x-forwarded-for': address, ...more?.headers } });
    await client.next('ready');
    clients.push(client);
    return client;
  }
  /** An app from before 0.3.77-beta.6: its hello does not say `directOnly`. */
  const old: typeof connectNew = (port, options = {}) => connectNew(port, { ...options, extra: { ...options.extra, directOnly: undefined } });
  const page = { origin: 'https://page.example' };
  const sends = (app: string) => ({ app });
  try {
    // old apps between linked devices: there is no tunnel, so no use
    const second = device();
    const oldA = await from(old, { peers: [second.fp] });
    const oldB = await from(old, { me: second, peers: [oldA.fp] });
    assert.deepEqual(await ask(oldA, { t: 'open', ref: 1, to: oldB.fp }), { t: 'error', code: 'direct_only' });

    // link, new apps: an introduction. The answer to it is not a second use.
    const other = device();
    const newA = await from(connectNew, { peers: [other.fp], extra: sends('0.3.80') });
    const newB = await from(connectNew, { me: other, peers: [newA.fp], extra: sends('0.3.80') });
    newA.send(offer(newB.fp));
    newB.send(answer((await newB.next('intro')).ref));
    await newA.next('intro');

    // typed number: a person's number (new app without a version) and a Remote ID (old app)
    const me = person();
    const owner = await from(connectNew, { me: me.first, extra: sends('203.0.113.77 123456789') }); // no version: unknown
    assert.equal((await ask(owner, { t: 'take', person: me.proof })).yes, true);
    assert.equal((await ask(owner, { t: 'have', person: me.proof })).yes, true);
    const number = personNumberOf(createHash('sha256').update(Buffer.from(me.proof.root, 'base64url')).digest('hex'));
    const taken = await ask(newA, { t: 'find', id: number });
    assert.equal(taken.entries.length, 1);
    const host = await from(connectNew, { findable: true, extra: sends('0.3.80') });
    assert.equal((await ask(oldA, { t: 'find', id: remoteIdOf(host.fp) })).entries.length, 1, 'an old app finds a new one: its introduction then says to update');
    const visitor = device();
    const oldHost = await from(old, { findable: true, peers: [visitor.fp] }); // as after the pairing the old page asks for
    assert.equal((await ask(oldA, { t: 'find', id: remoteIdOf(oldHost.fp) })).entries.length, 1);

    // guest: a page searches (not counted on its own) and reaches the host; an old page reaches nobody
    const guest = await from(connectNew, { headers: page });
    assert.equal((await ask(guest, { t: 'find', id: remoteIdOf(host.fp) })).entries.length, 1);
    guest.send(offer(host.fp, 1));
    await host.next('intro');
    const oldGuest = await from(old, { me: visitor, headers: page, peers: [oldHost.fp] });
    assert.deepEqual(await ask(oldGuest, { t: 'open', ref: 1, to: oldHost.fp }), { t: 'error', code: 'direct_only' });

    // courier: a company device with no linked device and not to be found carries a removal to another
    const company = device();
    const [target, carrier] = [device(), device()];
    const member = (who: ReturnType<typeof device>, n: number) => ({ v: 2, users: [], removed: [], app: '0.3.80-beta.1',
      cert: { company: company.pub, device: n, user: 1, key: who.pub, sig: company.sign(`wf-cert-v1|${company.pub}|${n}|1|${who.pub}`) } });
    const to = await from(connectNew, { me: target, findable: true, extra: { ...member(target, 1), users: [1] } });
    const courier = await from(connectNew, { me: carrier, extra: member(carrier, 2) });
    courier.send(offer(to.fp));
    await to.next('intro');
    // a phone of the company without a linked device names its user: its way to a PC is a link, no courier
    const bare = device();
    const phone = await from(connectNew, { me: bare, extra: { ...member(bare, 3), users: [1] } });
    phone.send(offer(to.fp));
    await to.next('intro');
    await settle();
  } finally {
    for (const client of clients) client.ws.close();
    await relay.close();
  }

  const uses = {
    'before-0.3.77-beta.6 sign-in': 4, 'before-0.3.77-beta.6 typed-number': 2,
    '0.3.80 sign-in': 3, '0.3.80 link': 1, '0.3.80-beta.1 sign-in': 3, '0.3.80-beta.1 courier': 1, '0.3.80-beta.1 link': 1,
    'unknown sign-in': 2, 'unknown guest': 1,
    '0.3.80 typed-number': 1,
  };
  assert.deepEqual(db.saved(), { [DAY]: { starts: 1, ...uses } });
  assert.deepEqual(lines.filter((line) => line.message === 'uses today'), [{ message: 'uses today', day: '2026-12-29', since: '2026-12-29T10:00:00.000Z', ...uses }]);

  const said = JSON.stringify([db.writes, lines]);
  const names = [...addresses, '127.0.0.1', 'page.example', ...clients.flatMap((client) => [client.fp, client.pub, remoteIdOf(client.fp)])];
  for (const name of names) assert.ok(!said.includes(name), `${name} stands in the output`);
  assert.doesNotMatch(said, /\d{9}|[0-9a-f]{32}|[A-Za-z0-9_-]{40}|\d+\.\d+\.\d+\.\d+/, 'no number, fingerprint, key or address of any form');
});

test('odd and endless version strings stay in few buckets; a day ends with its line; a gap shows', async () => {
  let now = Date.parse('2026-12-29T23:59:00Z');
  const db = database();
  const lines: Array<Record<string, unknown>> = [];
  let down = true;
  const store = { add: async (day: string, amounts: Record<string, number>) => { if (down) throw new Error('no answer'); await db.store.add!(day, amounts); } };
  const counts = createCounts({ store, now: () => now, minuteMs: 5, log: (message, data) => lines.push({ message, ...data }) });
  for (let i = 0; i < 40; i++) counts.add('sign-in', { app: `0.4.${i}`, page: false });
  await settle(40); // the database is down: nothing is lost
  assert.deepEqual(db.writes, []);
  down = false;
  now += 2 * 60_000;
  counts.add('link', { app: '0.4.0', directOnly: true, page: false });
  await settle(100);
  await counts.close();

  const saved = db.saved();
  const { starts, minutes, ...first } = saved[DAY];
  assert.equal(starts, 1);
  assert.ok(minutes >= 1, 'the minutes it ran are kept');
  assert.equal(Object.keys(first).length, 33);
  assert.equal(first['other sign-in'], 8);
  const { minutes: later, ...second } = saved[DAY.replace('12-29', '12-30')];
  assert.ok(later >= 5);
  assert.deepEqual(second, { '0.4.0 link': 1 });
  assert.equal(lines.filter((line) => line.message === 'uses today').length, 2);
  assert.equal(lines.filter((line) => line.message === 'uses not saved').length, 1, 'said once an hour');
});
