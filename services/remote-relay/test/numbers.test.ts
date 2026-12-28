// Numbers of people ("My ID", 23.12.2026): who gets one, who may answer for it, what is stored, what a lost answer or a dead
// database does, and the limits per address. The database is a stand-in in memory (people.ts); number-store.test.ts has the real calls.

import { offer, answer } from './sdp.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { EventEmitter } from 'node:events';
import type { Socket } from 'node:net';
import { DEFAULT_LIMITS, Recent, wideOf } from '../src/limits.ts';
import { remoteIdOf } from '../src/protocol.ts';
import { MAX_PERSON_LINKS, addText, createNumbers, isPersonNumber, openText, personNumberOf, personOf, type PersonProof } from '../src/numbers.ts';
import { connect, device, settle, type Client } from './clients.ts';
import { added, ask, memoryStore, online, opened, person, server, type Proof } from './people.ts';

const longOf = (proof: Proof) => createHash('sha256').update(Buffer.from(proof.root, 'base64url')).digest('hex');
const numberOf = (proof: Proof) => personNumberOf(longOf(proof));

test('a number of a person never looks like an ID from before', () => {
  assert.equal(personNumberOf('0'.repeat(64)).length, 9);
  for (let index = 0; index < 5_000; index++) {
    const long = createHash('sha256').update(String(index)).digest('hex');
    assert.ok(isPersonNumber(personNumberOf(long)));
    assert.ok(!isPersonNumber(remoteIdOf(long)));
  }
  for (const no of ['', '12345678', '1234567890', '12345678a']) assert.ok(!isPersonNumber(no));
});

test('a device takes a number, says it has it, and is found under it alone; only number, long form and state are stored', async (t) => {
  const { relay, store, from } = await server();
  t.after(() => relay.close());
  const me = person();
  const number = numberOf(me.proof);
  const mine = await from('203.0.113.1', me.first, { findable: true });
  const asker = await from('198.51.100.1');

  assert.deepEqual(await ask(mine, { t: 'take', person: me.proof }), { t: 'number', yes: true });
  assert.deepEqual(await ask(asker, { t: 'find', id: number }), { t: 'found', entries: [] }, 'taken, but nobody said "I have it"');
  assert.deepEqual([...store.records], [[number, { long: longOf(me.proof), state: 'taken' }]]);
  assert.deepEqual(await ask(mine, { t: 'have', person: me.proof }), { t: 'number', yes: true });
  assert.deepEqual([...store.records], [[number, { long: longOf(me.proof), state: 'set up' }]]);

  const tablet = device();
  const second = added(me.proof, me.first, tablet);
  const other = await from('203.0.113.2', tablet);
  assert.deepEqual(await ask(other, { t: 'have', person: second }), { t: 'number', yes: true });
  const found = await ask(asker, { t: 'find', id: number });
  assert.equal(found.root, me.root.pub);
  assert.deepEqual(found.entries.map((entry: { pub: string }) => entry.pub).sort(), [me.first.pub, tablet.pub].sort());
  const shown = found.entries.find((entry: { pub: string }) => entry.pub === tablet.pub);
  assert.deepEqual(shown.links, second.links, 'the asker can check every signature itself');
  assert.ok(personOf({ root: found.root, links: shown.links }, tablet.fp));
  assert.deepEqual(await ask(asker, { t: 'find', id: remoteIdOf(me.first.fp) }), { t: 'found', entries: [] }, 'no longer under a Remote ID of its own');

  mine.send({ t: 'update', peers: [], findable: false });
  await settle();
  assert.deepEqual((await ask(asker, { t: 'find', id: number })).entries.map((entry: { pub: string }) => entry.pub), [tablet.pub]);
});

test('two servers, one number, at once: exactly one yes', async () => {
  const store = memoryStore(20);
  const make = () => createNumbers({ store, limits: DEFAULT_LIMITS, now: Date.now, log: () => undefined });
  const claim = (long: string): PersonProof => ({ root: '', long, number: '123456780', links: [] });
  const [one, two] = await Promise.all([make().take(claim('a'.repeat(64)), 'x'), make().take(claim('b'.repeat(64)), 'y')]);
  assert.deepEqual([one, two].map((answer) => 'yes' in answer && answer.yes).sort(), [false, true]);
  assert.equal(store.records.size, 1);
});

test('a lost answer locks nobody out: asked again with the same root key it is yes, with another one no', async (t) => {
  const { relay, store, clock, from } = await server();
  t.after(() => relay.close());
  const me = person();
  const mine = await from('203.0.113.1', me.first);
  const lose = async (client: Client, command: string) => {
    store.mode = 'lost';
    const lost = await ask(client, { t: command, person: me.proof });
    assert.equal(lost.code, 'busy', `${command}: neither yes nor no`);
    store.mode = 'up';
    clock.now += lost.wait * 1000;
    assert.deepEqual(await ask(client, { t: command, person: me.proof }), { t: 'number', yes: true }, command);
  };
  await lose(mine, 'take');
  const restarted = await server({ store, now: () => clock.now }); // knows no number yet, so "I have it" asks the database
  t.after(() => restarted.relay.close());
  await lose(await restarted.from('203.0.113.1', me.first), 'have');
  assert.equal(store.records.size, 1);
  assert.equal(store.records.get(numberOf(me.proof))!.state, 'set up');

  const other = person();
  store.records.set(numberOf(other.proof), { long: 'c'.repeat(64), state: 'taken' }); // another root key gave the same nine digits
  const late = await from('203.0.113.9', other.first);
  assert.deepEqual(await ask(late, { t: 'take', person: other.proof }), { t: 'number', yes: false });
  assert.deepEqual(await ask(late, { t: 'take', person: other.proof }), { t: 'number', yes: false }, 'also when the server remembers it');
  assert.equal(store.records.get(numberOf(other.proof))!.long, 'c'.repeat(64));
});

test('"set up" could not be written: whoever took the number still answers for it, others wait for nothing, and it is written later', async (t) => {
  const { relay, store, clock, lines, from } = await server({ limits: { missesPerHour: 1 } });
  t.after(() => relay.close());
  const me = person();
  const mine = await from('203.0.113.1', me.first);
  assert.equal((await ask(mine, { t: 'take', person: me.proof })).yes, true);
  const { setUp } = store;
  let tries = 0;
  store.setUp = () => { tries++; return Promise.reject(new Error('no answer')); };
  for (let index = 0; index < 3; index++) assert.deepEqual(await ask(mine, { t: 'have', person: me.proof }), { t: 'number', yes: true });
  assert.equal(tries, 1, 'not at every "I have it"');
  assert.equal(lines.filter((line) => line.includes('was not written')).length, 1);
  assert.equal((await ask(await from('198.51.100.1'), { t: 'find', id: numberOf(me.proof) })).entries.length, 1);
  const other = person();
  assert.equal((await ask(await from('203.0.113.2', other.first), { t: 'take', person: other.proof })).yes, true, 'the database is not left alone for it');

  const no = person();
  const wrong = await from('203.0.113.1', no.first);
  assert.equal((await ask(wrong, { t: 'have', person: no.proof })).yes, false);
  assert.equal((await ask(wrong, { t: 'have', person: no.proof })).code, 'blocked');
  store.setUp = setUp;
  clock.now += 5_000;
  assert.equal(store.records.get(numberOf(me.proof))!.state, 'taken');
  assert.equal((await ask(mine, { t: 'have', person: me.proof })).yes, true, 'also behind an address that rests');
  assert.equal(store.records.get(numberOf(me.proof))!.state, 'set up');
});

test('nobody answers for a number that is not taken, or taken with another root key', async (t) => {
  const { relay, store, from } = await server();
  t.after(() => relay.close());
  const free = person();
  const stranger = person();
  store.records.set(numberOf(stranger.proof), { long: 'd'.repeat(64), state: 'set up' }); // the owner's root key gave the same nine digits
  const a = await from('203.0.113.1', free.first);
  const b = await from('203.0.113.2', stranger.first);
  const no = await ask(a, { t: 'have', person: free.proof });
  assert.deepEqual(no, { t: 'number', yes: false });
  assert.deepEqual(await ask(b, { t: 'have', person: stranger.proof }), no, 'the answer does not say that another one has it');
  const asker = await from('198.51.100.1');
  for (const proof of [free.proof, stranger.proof]) assert.deepEqual(await ask(asker, { t: 'find', id: numberOf(proof) }), { t: 'found', entries: [] });
  assert.equal(store.records.get(numberOf(stranger.proof))!.long, 'd'.repeat(64));
});

test('a proof goes from the root key to exactly this device, signature by signature', () => {
  const me = person();
  const tablet = device();
  const good = added(me.proof, me.first, tablet);
  assert.equal(personOf(good, tablet.fp)?.number, numberOf(me.proof));
  const thief = device();
  const wrong: Array<[string, unknown, string]> = [
    ['shown by another device', good, thief.fp],
    ['the last step missing', me.proof, tablet.fp],
    ['signed by a device that is not the one before', added(me.proof, thief, tablet), tablet.fp],
    ['first step signed by another root key', { root: me.root.pub, links: opened(thief, thief).links }, thief.fp],
    ['another root key put in', { ...good, root: thief.pub }, tablet.fp],
    ['value of the join changed', { ...good, links: [good.links[0], { ...good.links[1], join: 'b3RoZXI' }] }, tablet.fp],
    ['value of the join left out', { ...good, links: [good.links[0], { pub: tablet.pub, sig: good.links[1].sig }] }, tablet.fp],
    ['the first step used as a later one', { root: me.root.pub, links: [me.proof.links[0], { ...me.proof.links[0], join: 'eA' }] }, me.first.fp],
    ['no steps', { root: me.root.pub, links: [] }, me.first.fp],
    ['nothing', null, me.first.fp],
  ];
  for (const [what, proof, fp] of wrong) assert.equal(personOf(proof, fp), undefined, what);
  assert.notEqual(openText('r', 'k'), addText('r', 'r', 'k', ''));

  let proof = me.proof;
  let by = me.first;
  while (proof.links.length < MAX_PERSON_LINKS) { const next = device(); proof = added(proof, by, next); by = next; }
  assert.ok(personOf(proof, by.fp), 'as long as it may be');
  assert.ok(JSON.stringify({ t: 'have', ref: 2 ** 31 - 1, person: proof }).length < 16 * 1024, 'and it fits a control frame');
  const last = device();
  assert.equal(personOf(added(proof, by, last), last.fp), undefined, 'one more is too many');
});

test('a wrong proof is refused before the database is asked, and one command runs at a time', async (t) => {
  const { relay, store, from } = await server({ store: memoryStore(40) });
  t.after(() => relay.close());
  const me = person();
  const thief = await from('203.0.113.1');
  for (const t2 of ['take', 'have']) assert.equal((await ask(thief, { t: t2, person: me.proof })).code, 'bad_request');
  assert.deepEqual(store.calls, []);
  const mine = await from('203.0.113.2', me.first);
  const first = ask(mine, { t: 'take', person: me.proof });
  assert.equal((await ask(mine, { t: 'take', person: me.proof })).code, 'busy');
  assert.deepEqual(await first, { t: 'number', yes: true });
});

test('five new numbers per address and hour; an IPv6 line counts as one address', async (t) => {
  const { relay, clock, store, from } = await server();
  t.after(() => relay.close());
  const take = async (address: string) => { const me = person(); return ask(await from(address, me.first), { t: 'take', person: me.proof }); };
  for (let index = 0; index < 5; index++) assert.equal((await take(`2001:db8:1:${(0x4200 + index).toString(16)}::1`)).yes, true);
  const sixth = await take('2001:db8:1:42ff::1');
  assert.deepEqual([sixth.code, sixth.wait], ['blocked', 3600]);
  assert.equal((await take('2001:db8:1:4300::1')).yes, true, 'the next line is another address');
  assert.equal((await take('203.0.113.7')).yes, true);
  assert.equal(store.records.size, 7);
  clock.now += 3600_000;
  assert.equal((await take('2001:db8:1:42ff::1')).yes, true, 'an hour later it goes again');
});

test('asking again costs nothing, and a try at a taken number counts for the address but not for the day', async (t) => {
  const { relay, store, from } = await server({ limits: { numbersPerHour: 2, numbersPerDayTotal: 2 } });
  t.after(() => relay.close());
  const me = person();
  const mine = await from('203.0.113.1', me.first);
  for (let index = 0; index < 6; index++) assert.equal((await ask(mine, { t: 'take', person: me.proof })).yes, true);
  const hit = person();
  store.records.set(numberOf(hit.proof), { long: 'e'.repeat(64), state: 'taken' });
  assert.equal((await ask(await from('203.0.113.1', hit.first), { t: 'take', person: hit.proof })).yes, false);
  const third = person();
  assert.equal((await ask(await from('203.0.113.1', third.first), { t: 'take', person: third.proof })).code, 'blocked', 'the address had its two');
  assert.equal((await ask(await from('203.0.113.2', third.first), { t: 'take', person: third.proof })).yes, true, 'the day had one left');
});

test('a take the database breaks off half way gives back its own place in the day, not another one’s', async () => {
  const store = memoryStore();
  let clock = Date.parse('2026-12-23T10:00:00Z');
  const numbers = createNumbers({ store, limits: { ...DEFAULT_LIMITS, numbersPerDayTotal: 2 }, now: () => clock, log: () => undefined });
  const claim = (letter: string, number: string): PersonProof => ({ root: '', long: letter.repeat(64), number, links: [] });
  assert.deepEqual(await numbers.take(claim('a', '100000001'), 'x'), { yes: true });
  store.records.set('100000002', { long: 'f'.repeat(64), state: 'taken' });
  const { get } = store;
  store.get = () => Promise.reject(new Error('no answer')); // "there is one" came, whose it is did not
  assert.deepEqual(await numbers.take(claim('b', '100000002'), 'y'), { error: 'busy', wait: 5 });
  store.get = get;
  clock += 5_000;
  assert.deepEqual(await numbers.take(claim('c', '100000003'), 'z'), { yes: true });
  assert.ok('error' in await numbers.take(claim('d', '100000004'), 'w'), 'the day had two');
});

test('the numbers of a day end: neither yes nor no until the next one, and the log says so without an address', async (t) => {
  const { relay, clock, lines, from } = await server({ limits: { numbersPerDayTotal: 2 } });
  t.after(() => relay.close());
  const people = [person(), person(), person()];
  const clients = await Promise.all(people.map((me, index) => from(`203.0.113.${index + 1}`, me.first)));
  const take = (index: number) => ask(clients[index], { t: 'take', person: people[index].proof });
  assert.deepEqual([(await take(0)).yes, (await take(1)).yes], [true, true]);
  assert.deepEqual(await take(2), { t: 'error', code: 'blocked', wait: 14 * 3600 });
  assert.equal((await take(0)).yes, true, 'who has one keeps it');
  assert.deepEqual(lines.filter((line) => line.includes('used up')), ['{"message":"numbers of the day used up","count":2}']);
  clock.now += 14 * 3600_000;
  assert.equal((await take(2)).yes, true);
});

test('a free number and one whose devices are off answer the same, without a word to the database', async (t) => {
  const { relay, store, from } = await server();
  t.after(() => relay.close());
  const me = person();
  const mine = await online(from, '203.0.113.1', me.first, me.proof);
  mine.ws.close();
  await mine.closed;
  await settle();
  const asker = await from('198.51.100.1');
  const before = store.calls.length;
  const off = await ask(asker, { t: 'find', id: numberOf(me.proof) });
  assert.deepEqual(off, await ask(asker, { t: 'find', id: numberOf(person().proof) }));
  assert.deepEqual(off, { t: 'found', entries: [] });
  assert.equal(store.calls.length, before);
});

test('searching in bulk: ten a minute, and after thirty that nobody answered the address rests for an hour', async (t) => {
  const { relay, clock, from } = await server();
  t.after(() => relay.close());
  const me = person();
  await online(from, '203.0.113.1', me.first, me.proof);
  const known = numberOf(me.proof);
  const none = numberOf(person().proof);
  // A new key each time, one connection after the other: open ones would stop at the connections an address may hold.
  const find = async (id: string, address = '198.51.100.1') => {
    const client = await from(address);
    const answer = await ask(client, { t: 'find', id });
    client.ws.close();
    await client.closed;
    return answer;
  };
  for (let index = 0; index < 10; index++) assert.equal((await find(known)).entries.length, 1);
  assert.equal((await find(known)).code, 'blocked', 'the eleventh in a minute');
  for (let minute = 0; minute < 3; minute++) {
    clock.now += 60_000;
    for (let index = 0; index < 10; index++) assert.deepEqual((await find(none)).entries, []);
  }
  clock.now += 60_000;
  const rest = await find(known);
  assert.deepEqual([rest.code, rest.wait > 3000], ['blocked', true]);
  assert.equal((await find(known, '198.51.100.2')).entries.length, 1, 'others go on');
  clock.now += rest.wait * 1000;
  assert.equal((await find(known)).entries.length, 1, 'after the hour it goes again');
});

test('"I have it" is no way to search either: a wrong one counts as a miss, an own device still gets its yes', async (t) => {
  const { relay, from } = await server({ limits: { missesPerHour: 3 } });
  t.after(() => relay.close());
  const me = person();
  const mine = await online(from, '203.0.113.1', me.first, me.proof);
  for (let index = 0; index < 3; index++) { const no = person(); assert.equal((await ask(await from('203.0.113.1', no.first), { t: 'have', person: no.proof })).yes, false); }
  const no = person();
  assert.equal((await ask(await from('203.0.113.1', no.first), { t: 'have', person: no.proof })).code, 'blocked');
  assert.equal((await ask(mine, { t: 'have', person: me.proof })).yes, true, 'behind the same address');
});

test('the database is down: only new numbers wait; links, old IDs and numbers in use go on', async (t) => {
  const { relay, store, clock, lines, from } = await server();
  t.after(() => relay.close());
  const me = person();
  await online(from, '203.0.113.1', me.first, me.proof);
  store.mode = 'down';
  const late = person();
  const mine = await from('203.0.113.2', late.first);
  const calls = store.calls.length;
  for (let index = 0; index < 8; index++) assert.equal((await ask(mine, { t: 'take', person: late.proof })).code, 'busy');
  assert.equal(store.calls.length, calls + 1, 'it is left alone for a moment');
  assert.equal(lines.filter((line) => line.includes('did not answer')).length, 1);

  const [a, b] = [device(), device()];
  const one = await from('203.0.113.3', a, { peers: [b.fp], findable: true });
  const two = await from('203.0.113.4', b, { peers: [a.fp] });
  assert.equal((await one.next('presence')).online, true);
  two.send(offer(a.fp));
  one.send(answer((await one.next('intro')).ref));
  assert.equal((await two.next('intro')).op, 'answer');
  assert.equal((await ask(two, { t: 'find', id: remoteIdOf(a.fp) })).entries[0].pub, a.pub);
  assert.equal((await ask(two, { t: 'find', id: numberOf(me.proof) })).entries.length, 1);

  const again = await from('203.0.113.1', me.first); // the device comes back while the database is down
  assert.equal((await ask(again, { t: 'have', person: me.proof })).yes, true);
  store.mode = 'up';
  clock.now += 5_000;
  assert.equal((await ask(mine, { t: 'take', person: late.proof })).yes, true, 'the tries before did not count');
});

test('eight devices are named at most, four behind one address, and not always the same', async (t) => {
  const { relay, from } = await server();
  t.after(() => relay.close());
  const me = person();
  await online(from, '203.0.113.1', me.first, me.proof);
  const join = async (address: string) => { const next = device(); assert.equal((await ask(await from(address, next), { t: 'have', person: added(me.proof, me.first, next) })).yes, true); return next.pub; };
  const crowd = new Set<string>();
  for (let index = 0; index < 12; index++) crowd.add(await join(`2001:db8:1:42${(index + 16).toString(16)}::1`)); // a removed device with many keys
  const asker = await from('198.51.100.1');
  const seen = new Set<string>();
  for (let index = 0; index < 5; index++) {
    const { entries } = await ask(asker, { t: 'find', id: numberOf(me.proof) });
    assert.equal(entries.length, 5);
    assert.ok(entries.some((entry: { pub: string }) => entry.pub === me.first.pub), 'the good device is always among them');
    for (const entry of entries) seen.add(entry.pub);
  }
  assert.ok(seen.size > 5);
  for (let index = 0; index < 8; index++) await join(`203.0.113.${index + 10}`);
  assert.equal((await ask(asker, { t: 'find', id: numberOf(me.proof) })).entries.length, 8);
});

test('a device that is gone before the database answered is not listed', async (t) => {
  const { relay, from } = await server({ store: memoryStore(80) });
  t.after(() => relay.close());
  const me = person();
  const mine = await online(from, '203.0.113.1', me.first, me.proof);
  mine.ws.close();
  await mine.closed;
  const next = device();
  const short = await from('203.0.113.2', next);
  short.send({ t: 'have', ref: 1, person: added(me.proof, me.first, next) });
  await settle(20);
  short.ws.terminate();
  await settle(200);
  assert.deepEqual((await ask(await from('198.51.100.1'), { t: 'find', id: numberOf(me.proof) })).entries, []);
});

test('two crowded addresses do not push out the device behind a third one', async (t) => {
  const { relay, clock, from } = await server();
  t.after(() => relay.close());
  const me = person();
  await online(from, '203.0.113.1', me.first, me.proof);
  for (let index = 0; index < 40; index++) { // a removed device with many keys and two addresses
    const next = device();
    assert.equal((await ask(await from(`203.0.113.${10 + (index % 2)}`, next), { t: 'have', person: added(me.proof, me.first, next) })).yes, true);
    if (index % 10 === 9) clock.now += 60_000;
  }
  const asker = await from('198.51.100.1');
  for (let index = 0; index < 50; index++) {
    if (index % 10 === 9) clock.now += 60_000;
    const { entries } = await ask(asker, { t: 'find', id: numberOf(me.proof) });
    assert.equal(entries.length, 8);
    assert.ok(entries.some((entry: { pub: string }) => entry.pub === me.first.pub));
  }
});

test('a connection that was replaced says nothing more: no search names it once the device is gone', async (t) => {
  const { relay, from } = await server();
  t.after(() => relay.close());
  const me = person();
  const pc = device();
  const asker = await from('198.51.100.1');
  for (const [key, id] of [[me.first, numberOf(me.proof)], [pc, remoteIdOf(pc.fp)]] as const) {
    const first = key === pc ? await from('203.0.113.1', pc, { findable: true }) : await online(from, '203.0.113.1', me.first, me.proof);
    assert.equal((await ask(asker, { t: 'find', id })).entries.length, 1);
    // Leaves the server's goodbye unanswered, as any program may, and goes on talking.
    (first.ws as unknown as { _receiver: EventEmitter })._receiver.removeAllListeners('conclude');
    const second = await from('203.0.113.1', key);
    first.send({ t: 'update', peers: [], findable: true });
    first.send({ t: 'have', ref: 1, person: me.proof });
    await settle();
    first.ws.terminate();
    second.ws.close();
    await second.closed;
    await settle();
    assert.equal(relay.stats().devices, 1, 'the asker');
    assert.deepEqual(await ask(asker, { t: 'find', id }), { t: 'found', entries: [] });
  }
});

test('what a device says while "I have it" waits for the database counts: a company\'s connection gets no number, a hidden one stays hidden', async (t) => {
  const { relay, from } = await server({ store: memoryStore(60) });
  t.after(() => relay.close());
  const asker = await from('198.51.100.1');
  const wait = async (address: string, update: (key: ReturnType<typeof device>) => object) => {
    const me = person();
    const mine = await from(address, me.first);
    assert.equal((await ask(mine, { t: 'take', person: me.proof })).yes, true);
    const have = ask(mine, { t: 'have', person: me.proof });
    mine.send({ t: 'update', peers: [], ...update(me.first) });
    return { mine, answer: await have, id: numberOf(me.proof) };
  };
  const company = device();
  const joined = await wait('203.0.113.1', (key) => ({ cert: { company: company.pub, device: 1, user: 1, key: key.pub, sig: company.sign(`wf-cert-v1|${company.pub}|1|1|${key.pub}`) } }));
  assert.equal(joined.answer.code, 'forbidden');
  assert.deepEqual((await ask(asker, { t: 'find', id: joined.id })).entries, []);

  const hidden = await wait('203.0.113.2', () => ({ findable: false }));
  assert.equal(hidden.answer.yes, true);
  assert.deepEqual((await ask(asker, { t: 'find', id: hidden.id })).entries, []);
  hidden.mine.send({ t: 'update', peers: [], findable: true });
  await settle();
  assert.equal((await ask(asker, { t: 'find', id: hidden.id })).entries.length, 1);
});

test('a client that reads none of its answers is ended before they fill the memory; one that reads stays', async (t) => {
  const { relay, from } = await server({ limits: { maxBufferedBytes: 0, controlPerSecond: 20 } });
  t.after(() => relay.close());
  const [deaf, good] = [await from('203.0.113.1'), await from('203.0.113.2')];
  (deaf.ws as unknown as { _socket: Socket })._socket.pause();
  for (let sent = 0; sent < 400_000 && relay.stats().connections > 1; sent += 2000) { for (let index = 0; index < 2000; index++) deaf.ws.send('x'); await settle(5); }
  assert.equal(relay.stats().connections, 1);
  deaf.ws.terminate();
  assert.deepEqual(await ask(good, { t: 'find', id: numberOf(person().proof) }), { t: 'found', entries: [] });
});

test('a flood of addresses pushes out the oldest one only; forgotten addresses leave the memory', () => {
  let now = 0;
  const recent = new Recent(1000, () => now, 3);
  for (const key of ['a', 'b', 'c']) { recent.add(key); now += 1; }
  recent.add('a');
  recent.add('d');
  assert.deepEqual(['a', 'b', 'c', 'd'].map((key) => recent.wait(key, 1) > 0), [true, false, true, true]);
  const back = recent.add('d');
  back();
  back();
  assert.equal(recent.wait('d', 2), 0, 'given back once');
  now += 1000;
  recent.sweep();
  assert.equal(recent.size, 0);
  assert.deepEqual(['::ffff:203.0.113.5', '2001:db8:1:42ff::1', '2001:db8::1', 'unknown'].map(wideOf), ['203.0.113.5', '2001:db8:1:4200::/56', '2001:db8:0:0000::/56', 'unknown']);
});

test('a server without numbers: old IDs still work but no forwarding', async (t) => {
  const plain = await server({ numbers: undefined });
  const { relay, from } = await server();
  t.after(() => Promise.all([relay.close(), plain.relay.close()]));
  const me = person();
  assert.equal((await ask(await plain.from('203.0.113.1', me.first), { t: 'take', person: me.proof })).code, 'no_numbers');
  assert.deepEqual([plain.relay.stats().numbersOn, relay.stats().numbersOn], [false, true]);
  assert.deepEqual(await ask(await plain.from('203.0.113.2'), { t: 'find', id: numberOf(me.proof) }), { t: 'found', entries: [] });

  const old = device();
  const pc = await connect(relay.port, { me: old, findable: true });
  await pc.next('ready');
  const phone = await from('198.51.100.1');
  const found = await ask(phone, { t: 'find', id: remoteIdOf(old.fp) });
  assert.deepEqual(found, { t: 'found', entries: [{ pub: old.pub, box: old.box, boxSig: found.entries[0].boxSig }] });
  phone.send({ t: 'pair', ref: 5, to: old.fp, e: 'ZQ', c: 'Yw' });
  assert.equal((await phone.next('error')).code, 'direct_only');
});

test('no address, number or key is ever logged', async (t) => {
  const { relay, store, clock, lines, from } = await server({ limits: { numbersPerDayTotal: 2 } });
  t.after(() => relay.close());
  const people = [person(), person(), person()];
  for (const [index, me] of people.entries()) {
    const client = await from(`203.0.113.${index + 1}`, me.first);
    if (index === 1) { store.mode = 'down'; await ask(client, { t: 'take', person: me.proof }); store.mode = 'up'; clock.now += 5_000; }
    await ask(client, { t: 'take', person: me.proof });
    await ask(client, { t: 'have', person: me.proof });
  }
  assert.ok(lines.length >= 3);
  const text = lines.join('\n');
  assert.ok(!text.includes('203.0.113'));
  for (const me of people) for (const secret of [numberOf(me.proof), longOf(me.proof), me.root.pub, me.first.pub, me.first.fp]) assert.ok(!text.includes(secret));
});
