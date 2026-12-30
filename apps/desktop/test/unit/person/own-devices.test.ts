// The one door to this person's other devices (person/own-devices.ts), and the way to it for a company of this PC that does not hold
// the lines (person/line-ticket.ts). The companies here share one key, one list and one clock, and each has a door of its own; the
// call between them is the real one but for the socket. What must hold: a call into a company is no wish by itself; a wish is done
// once, by the company it was meant for, and only while it is still wanted; and who listens for changes hears of each one.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { MAX_ASK_MS, takeWish, wishAt, wishOf, type LineApp } from '../../../src/runtime/person/line-ticket.ts';
import type { Links } from '../../../src/runtime/person/links.ts';
import type { Look } from '../../../src/runtime/person/look.ts';
import type { Card } from '../../../src/runtime/person/notes.ts';
import { FRESH_MS, OwnDevices, ownDevices, type Answered, type News, type OwnDevice } from '../../../src/runtime/person/own-devices.ts';
import { siblings } from '../../../src/runtime/remote/profile-pc.ts';
import type { callCompany } from '../../../src/runtime/root/companies.ts';
import { ANNA, BEN, folder, root } from './app.ts';
import { net, people } from './lines-net.ts';
import { removes, sent, type Pc } from './pcs.ts';

const says = (code: string) => (error: unknown) => error instanceof WorkforceError && error.code === code;
const sorted = (devices: OwnDevice[]) => [...devices].sort((a, b) => a.key.localeCompare(b.key));
/** What the lines of a company were asked for. */
type Did = ['send' | 'ask' | 'refresh', ...unknown[]];

interface Company {
  own: OwnDevices; app: LineApp;
  /** What the other companies of this PC call it. */
  folder: string;
  /** It holds the lines; its process runs. */
  speaks: boolean; runs: boolean;
  did: Did[]; online: Set<string>; answer: Answered; news: News;
}

/** The office and its companies; laptop and tablet are the other devices. */
async function desk(t: TestContext) {
  const { office, laptop, tablet } = await people(t, ['office'], ['laptop', 'office'], ['tablet', 'office']) as Record<'office' | 'laptop' | 'tablet', Pc>;
  const at = root(t);
  const { time, pass, settle } = net();
  const all: Company[] = [];
  const calls: Array<{ method: string; params: { ticket: string; folder: string }; ms: number | undefined }> = [];
  const cards: Record<string, Card> = { [laptop.me]: { name: 'Laptop', kind: 'pc' } };
  const state = {
    look: (): Look => office.store.look(),
    /** The company that holds the lines, as the notes of this PC name it. */
    company: null as string | null | undefined,
    /** The device whose removal is in question. */
    asked: undefined as string | undefined,
    /** Happens after a call has left and before that company deals with it; and once it has, before its answer is back. */
    before: undefined as ((method: string, ticket: string) => unknown) | undefined,
    after: undefined as ((method: string) => unknown) | undefined,
  };
  const call = (async (dir: string, method: string, params: { ticket: string; folder: string }, options: { timeoutMs?: number } = {}) => {
    calls.push({ method, params, ms: options.timeoutMs });
    const there = all.find(({ app }) => path.resolve(app.dataDir) === path.resolve(dir));
    if (!there?.runs) throw new WorkforceError('unavailable', 'That company does not run.', { details: { reachable: false } });
    state.before?.(method, params.ticket);
    const given = method === 'profiles.takeLine' ? takeWish(params.ticket, params.folder) : await there.own.lend(params.ticket, params.folder);
    state.after?.(method);
    return sent(given);
  }) as typeof callCompany;
  const company = (id: string | null, person = ANNA): Company => {
    const dataDir = folder(at, id, person);
    const app = { dataDir, companies: { first: at.first, dir: at.dir } };
    const one: Company = {
      own: new OwnDevices(), app, folder: siblings(app)!.own.folder, speaks: false, runs: true,
      did: [], online: new Set(), answer: { body: null }, news: { heard: [], silent: [] },
    };
    const links = {
      online: (key: string) => one.online.has(key),
      send: (...what: unknown[]) => { one.did.push(['send', ...what]); return true; },
      ask: (...what: unknown[]) => { one.did.push(['ask', ...what]); return Promise.resolve(one.answer); },
      refresh: (...what: unknown[]) => { one.did.push(['refresh', ...what]); return Promise.resolve(one.news); },
    } as unknown as Links;
    one.own.attach({ app, timers: time.timers, look: () => state.look(), blocks: (key) => key === state.asked, kept: () => ({ cards, company: state.company }), links: () => (one.speaks ? links : undefined), call });
    all.push(one);
    return one;
  };
  const [first, second] = [company(null), company('company-2')];
  first.speaks = true;
  return { office, laptop, tablet, first, second, company, state, cards, calls, time, pass, settle };
}
/** What `wish` came to, or that it still waits. */
function seen<T>(wish: Promise<T>): { is?: T } {
  const got: { is?: T } = {};
  void wish.then((is) => { got.is = is; });
  return got;
}

// ---------------------------------------------------------------- who they are

test('without My ID there is nobody, nothing is sent and nothing waits', async () => {
  const services = {};
  const own = ownDevices(services);
  assert.equal(ownDevices(services), own, 'one door for the whole company');
  let calls = 0;
  own.changed(() => { calls++; });
  own.on('plan.news', () => undefined);
  assert.deepEqual([own.devices(), own.trusts('k'), await own.fresh(), await own.send('k', 'plan.news', 0), await own.ask('k', 'plan.read', 0, 60_000)],
    [[], false, { heard: [], silent: [] }, false, { no: 'away' }]);
  assert.equal(calls, 0);
});

test('the devices that are in, by what they are called; whether one is online knows the company with the lines alone', async (t) => {
  const { office, laptop, tablet, first, second, state } = await desk(t);
  first.online.add(laptop.me);
  const [its, other] = [{ key: laptop.me, name: 'Laptop', kind: 'pc' }, { key: tablet.me }] as const;
  assert.deepEqual(sorted(first.own.devices()), sorted([{ ...its, online: true }, { ...other, online: false }]));
  assert.deepEqual(sorted(second.own.devices()), sorted([its, other]), 'not known there, which is not the same as offline');
  removes(office, tablet.me);
  for (const { own } of [first, second]) {
    assert.deepEqual(own.devices().map(({ key }) => key), [laptop.me]);
    assert.deepEqual([laptop.me, tablet.me, office.me, 'x'.repeat(43)].map((key) => own.trusts(key)), [true, false, false, false], 'this device is no other one');
    assert.equal(own.sure(laptop.me), true);
    state.asked = laptop.me;
    assert.deepEqual([own.trusts(laptop.me), own.sure(laptop.me)], [true, false], 'its removal is in question');
    state.asked = undefined;
  }
});

test('a device that is out itself, or cannot read its list, trusts nobody', async (t) => {
  const { office, laptop, tablet, first, second, state, calls } = await desk(t);
  const list = office.store.look();
  state.look = () => ({ ...list, is: 'out' });
  assert.deepEqual([first.own.devices(), first.own.trusts(laptop.me)], [[], false]);
  state.look = () => list;
  assert.equal(first.own.devices().length, 2);
  state.look = () => { throw new Error('it is being written'); };
  assert.deepEqual(first.own.devices().map(({ key }) => key).sort(), [laptop.me, tablet.me].sort(), 'the names of the last time');
  assert.deepEqual([first.own.trusts(laptop.me), await first.own.send(laptop.me, 'plan.news', 0), await second.own.ask(laptop.me, 'plan.read', 0, 1_000)], [false, false, { no: 'away' }]);
  assert.deepEqual([first.did, calls], [[], []]);
});

// ---------------------------------------------------------------- from another company of this PC

test('a company without the lines sends, asks and hears the news through the one that has them', async (t) => {
  const { laptop, tablet, first, second, calls, time } = await desk(t);
  first.answer = { body: { plan: 7 } };
  first.news = { heard: [laptop.me], silent: [] };
  assert.equal(await second.own.send(laptop.me, 'plan.news', { n: 1 }), true);
  assert.deepEqual(await second.own.ask(laptop.me, 'plan.read', { id: 3 }, 20_000), { body: { plan: 7 } });
  assert.deepEqual(await second.own.fresh(tablet.me), first.news);
  assert.deepEqual(first.did, [['send', laptop.me, 'plan.news', { n: 1 }], ['ask', laptop.me, 'plan.read', { id: 3 }, 20_000], ['refresh', FRESH_MS, tablet.me]]);
  assert.deepEqual([second.did, time.waiting()], [[], 0]);
  // The call names a ticket and the company that made it, and nothing of the wish.
  assert.deepEqual(calls.map(({ method, params }) => [method, params.folder, Object.keys(params).length]),
    [1, 2, 3].flatMap(() => [['profiles.useLine', second.folder, 2], ['profiles.takeLine', first.folder, 2]]));
  assert.equal(new Set(calls.map(({ params }) => params.ticket)).size, 3);
  assert.deepEqual(calls.filter(({ method }) => method === 'profiles.useLine').map(({ ms }) => ms), [10_000, 30_000, 15_000], 'it waits as long as the wish may take');

  first.answer = { no: 'busy' };
  assert.deepEqual(await second.own.ask(laptop.me, 'plan.read', 0, 1_000), { no: 'busy' });
  first.answer = { no: 'a word of a later version' } as unknown as Answered;
  assert.deepEqual(await second.own.ask(laptop.me, 'plan.read', 0, 1_000), { no: 'failed' });
  await second.own.ask(laptop.me, 'plan.read', 0, 99 * MAX_ASK_MS);
  assert.equal(first.did.at(-1)!.at(-1), MAX_ASK_MS);
  calls.length = 0;
  assert.equal(await first.own.send(laptop.me, 'plan.news', 0), true);
  assert.deepEqual(calls, [], 'the one with the lines asks nobody');
});

test('a word that is no further kind and a body that is too large do not even leave the company', async (t) => {
  const { laptop, first, second, calls } = await desk(t);
  for (const { own } of [first, second]) {
    for (const kind of ['list', 'have', 'notice', 'heard', 'ping', 'pong', 'answer', '', 'two words']) {
      await assert.rejects(own.send(laptop.me, kind, 0), says('bad_request'), kind);
      await assert.rejects(own.ask(laptop.me, kind, 0, 1_000), says('bad_request'), kind);
      assert.throws(() => own.on(kind, () => undefined), says('bad_request'), kind);
    }
    await assert.rejects(own.send(laptop.me, 'plan.news', 'x'.repeat(600_000)));
    await assert.rejects(own.ask(laptop.me, 'plan.news', 'x'.repeat(600_000), 1_000));
  }
  assert.deepEqual([first.did, calls], [[], []]);
});

test('a ticket is worth one wish, for the company it was made for', async (t) => {
  const { laptop, first, second, state, calls } = await desk(t);
  state.before = (method, ticket) => {
    if (method === 'profiles.useLine') for (const other of ['company-9', second.folder, '']) assert.throws(() => takeWish(ticket, other), says('forbidden'));
  };
  assert.equal(await second.own.send(laptop.me, 'plan.news', 1), true, 'and whoever is refused uses nothing up');
  state.before = (method, ticket) => { if (method === 'profiles.useLine') assert.deepEqual(takeWish(ticket, first.folder), { what: 'send', key: laptop.me, kind: 'plan.news', body: 2 }); };
  assert.equal(await second.own.send(laptop.me, 'plan.news', 2), false, 'it was fetched before');
  state.before = undefined;
  assert.deepEqual(first.did, [['send', laptop.me, 'plan.news', 1]]);
  for (const { params } of calls) assert.throws(() => takeWish(params.ticket, first.folder), says('forbidden'));
  assert.throws(() => takeWish('0'.repeat(64), first.folder), says('forbidden'));
});

test('what is no longer wanted when it is fetched is not done', async (t) => {
  const { office, laptop, tablet, first, second, state } = await desk(t);
  state.before = (method) => { if (method === 'profiles.useLine') removes(office, laptop.me); };
  assert.deepEqual([await second.own.send(laptop.me, 'plan.news', 0), await second.own.ask(laptop.me, 'plan.read', 0, 1_000)], [false, { no: 'away' }]);
  state.before = (method) => { if (method === 'profiles.takeLine') removes(office, tablet.me); };
  assert.deepEqual(await second.own.ask(tablet.me, 'plan.read', 0, 1_000), { no: 'away' });
  assert.deepEqual(first.did, []);
});

test('a wish that nobody fetched is over when its call is', async (t) => {
  const { laptop, first, second, calls, pass } = await desk(t);
  first.speaks = false;
  const wish = seen(second.own.send(laptop.me, 'plan.news', 0));
  await pass(10_000);
  assert.equal(wish.is, false);
  assert.ok(calls.length > 1);
  for (const { params } of calls) assert.throws(() => takeWish(params.ticket, first.folder), says('forbidden'));
});

test('only the companies of the same person on this PC use the lines, and only a wish of theirs is one', async (t) => {
  const { laptop, first, second, company, state, calls, pass } = await desk(t);
  const bens = company('company-7', BEN);
  const wish = seen(bens.own.send(laptop.me, 'plan.news', 0));
  await pass(10_000);
  assert.deepEqual([wish.is, calls], [false, []]);
  for (const issuer of [bens.folder, 'company-9', first.folder, '']) await assert.rejects(first.own.lend('0'.repeat(64), issuer), says('forbidden'), issuer);
  assert.deepEqual(calls, [], 'nobody of them was even asked');
  await assert.rejects(first.own.lend('0'.repeat(64), second.folder), says('forbidden'), 'she has no such wish');
  assert.deepEqual(await second.own.lend('0'.repeat(64), first.folder), { not: true }, 'a company without the lines asks for nothing');
  assert.equal(calls.length, 1);
  assert.equal(first.did.length, 0);
  state.company = 'company-7'; // whatever the notes say
  const hers = seen(second.own.send(laptop.me, 'plan.news', 0));
  await pass(10_000);
  assert.deepEqual([hers.is, calls.length, bens.did], [false, 1, []]);
});

test('what comes back from the other company is read, not believed', async (t) => {
  const { laptop, first, second } = await desk(t);
  const wish = { what: 'ask', key: laptop.me, kind: 'plan.read', body: 0, ms: 1_000 } as const;
  const odd: unknown[] = [undefined, null, 'send', [], {}, { ...wish, what: 'remove' }, { ...wish, key: 7 }, { ...wish, key: '' }, { ...wish, key: 'k'.repeat(101) }, { ...wish, kind: 7 }, { ...wish, ms: -1 },
    { ...wish, ms: MAX_ASK_MS + 1 }, { ...wish, ms: '5' }, { what: 'fresh', but: 7 }];
  for (const [i, given] of odd.entries()) await assert.rejects(wishOf(first.app, 't', second.folder, () => Promise.resolve(given)), says('forbidden'), String(i));
  assert.deepEqual(await wishOf(first.app, 't', second.folder, () => Promise.resolve({ ...wish, more: 1 })), wish);
  for (const [i, given] of [undefined, null, [], {}, { sent: true }, { answer: 'yes' }, { news: {} }].entries()) {
    await assert.rejects(wishAt(second.app, null, wish, () => true, 0, () => Promise.resolve(given)), says('unavailable'), String(i));
  }
  await assert.rejects(wishAt(second.app, null, { what: 'fresh' }, () => true, 0, () => Promise.resolve({ news: { heard: [7], silent: [] } })), says('unavailable'));
  await assert.rejects(wishAt(second.app, null, { ...wish, what: 'send' }, () => true, 0, () => Promise.resolve({ sent: 1 })), says('unavailable'));
});

// ---------------------------------------------------------------- while the lines go to another company

test('while the lines change hands a wish waits for them, and is done once', async (t) => {
  const { laptop, first, second, state, time, pass } = await desk(t);
  for (const [i, gone] of [() => { first.runs = false; }, () => { first.speaks = false; }].entries()) {
    [first.did.length, second.did.length] = [0, 0];
    gone();
    const wishes = [second.own.send(laptop.me, 'plan.news', i), second.own.ask(laptop.me, 'plan.read', i, 5_000)].map((wish) => seen<unknown>(wish));
    await pass(3_000);
    assert.deepEqual(wishes, [{}, {}]);
    [first.runs, first.speaks] = [true, true];
    await pass(500);
    assert.deepEqual(wishes, [{ is: true }, { is: { body: null } }]);
    assert.deepEqual(first.did, [['send', laptop.me, 'plan.news', i], ['ask', laptop.me, 'plan.read', i, 5_000]]);
  }
  // This company takes them over itself.
  [first.did.length, second.did.length] = [0, 0];
  first.speaks = false;
  const wish = seen(second.own.send(laptop.me, 'plan.news', 'mine'));
  await pass(1_000);
  [second.speaks, state.company] = [true, 'company-2'];
  await pass(500);
  assert.deepEqual([wish.is, first.did, second.did], [true, [], [['send', laptop.me, 'plan.news', 'mine']]]);
  assert.equal(time.waiting(), 0);
});

test('nobody takes them over: a wish ends after eight seconds, and no timer stays', async (t) => {
  const { laptop, tablet, first, second, state, time, pass } = await desk(t);
  first.speaks = false;
  const wishes = [second.own.send(laptop.me, 'plan.news', 0), second.own.ask(laptop.me, 'plan.read', 0, 5_000), second.own.fresh(tablet.me)].map((wish) => seen<unknown>(wish));
  await pass(7_900);
  assert.deepEqual(wishes, [{}, {}, {}]);
  await pass(600);
  assert.deepEqual(wishes, [{ is: false }, { is: { no: 'away' } }, { is: { heard: [], silent: [laptop.me] } }]);
  assert.equal(time.waiting(), 0);
  state.company = undefined; // nobody has had them yet
  const none = seen(second.own.send(laptop.me, 'plan.news', 0));
  await pass(8_500);
  assert.deepEqual([none.is, time.waiting(), first.did, second.did], [false, 0, [], []]);
});

test('a device that goes out while a wish waits is told nothing, and the wish ends with it', async (t) => {
  const { office, laptop, first, second, calls, time, pass } = await desk(t);
  first.speaks = false;
  const wishes = [second.own.send(laptop.me, 'plan.news', 0), second.own.ask(laptop.me, 'plan.read', 0, 5_000)].map((wish) => seen<unknown>(wish));
  await pass(1_000);
  removes(office, laptop.me);
  const before = calls.length;
  await pass(500);
  assert.deepEqual([wishes, calls.length - before, time.waiting()], [[{ is: false }, { is: { no: 'away' } }], 0, 0]);
});

test('the lines are gone by the time the other company names its wish: it is done where they are now', async (t) => {
  const { laptop, first, second, state, pass } = await desk(t);
  state.before = (method) => { if (method === 'profiles.takeLine') first.speaks = false; };
  const wish = seen(second.own.send(laptop.me, 'plan.news', 0));
  await pass(100);
  assert.deepEqual([wish, first.did], [{}, []]);
  [state.before, state.company, second.speaks] = [undefined, 'company-2', true];
  await pass(500);
  assert.deepEqual([wish.is, first.did, second.did.length], [true, [], 1]);
});

test('a wish whose answer is lost is never done a second time', async (t) => {
  const { laptop, tablet, first, second, state, pass, time } = await desk(t);
  state.after = (method) => { if (method === 'profiles.useLine') throw new WorkforceError('unavailable', 'The answer broke off.'); };
  const wishes = [second.own.send(laptop.me, 'plan.news', 0), second.own.ask(laptop.me, 'plan.read', 0, 5_000), second.own.fresh()].map((wish) => seen<unknown>(wish));
  await pass(20_000);
  assert.deepEqual(wishes.slice(0, 2), [{ is: false }, { is: { no: 'silent' } }]);
  assert.deepEqual(new Set((wishes[2]!.is as News).silent), new Set([laptop.me, tablet.me]));
  assert.deepEqual([first.did.map(([what]) => what).sort(), time.waiting()], [['ask', 'refresh', 'send'], 0]);
});

// ---------------------------------------------------------------- what is new

test('whoever listens hears that something changed: a device back, gone, renamed or out, and once that the lines are here', async (t) => {
  const { office, laptop, tablet, first, second, state, cards, settle } = await desk(t);
  let heard = [0, 0];
  first.own.changed(() => { throw new Error('its own matter'); });
  first.own.changed(() => Promise.reject(new Error('its own matter')));
  const ends = first.own.changed(() => { heard[0]!++; });
  second.own.changed(() => { heard[1]!++; });
  /** Something may have changed, said more than once, as it happens in the app. */
  const now = async (what: () => unknown = () => undefined): Promise<number[]> => {
    heard = [0, 0];
    what();
    for (const { own } of [first, second, first, second]) own.noted();
    await settle();
    return heard;
  };
  assert.deepEqual(await now(), [0, 0], 'nothing did');
  assert.deepEqual(await now(() => first.online.add(laptop.me)), [1, 0], 'known only where the lines are');
  assert.deepEqual(await now(() => first.online.delete(laptop.me)), [1, 0]);
  assert.deepEqual(await now(() => { cards[tablet.me] = { name: 'Tablet', kind: 'pc' }; }), [1, 1]);
  assert.deepEqual(await now(() => removes(office, tablet.me)), [1, 1]);
  assert.deepEqual(await now(() => { [first.speaks, second.speaks, state.company] = [false, true, 'company-2']; }), [1, 1]);
  assert.deepEqual(await now(), [0, 0], 'once');
  removes(office, laptop.me);
  await now();
  assert.deepEqual(await now(() => { second.speaks = false; }), [0, 0], 'without a device there is nothing to lose');
  assert.deepEqual(await now(() => { second.speaks = true; }), [0, 1], 'but the lines are here again');
  ends();
  assert.deepEqual(await now(() => { [first.speaks, second.speaks] = [true, false]; }), [0, 0], 'who ended hears no more');
});

test('whoever ends while the others are told is not told; My ID going off is a change, the app ending is none', async (t) => {
  const { laptop, first, second, settle } = await desk(t);
  const heard: string[] = [];
  let ends: () => void = () => undefined;
  first.own.changed(() => { heard.push('one'); ends(); });
  ends = first.own.changed(() => { heard.push('two'); });
  first.online.add(laptop.me);
  first.own.noted();
  await settle();
  assert.deepEqual(heard, ['one']);
  first.own.detach();
  await settle();
  assert.deepEqual([heard, first.own.devices()], [['one', 'one'], []]);
  second.own.changed(() => { heard.push('second'); });
  second.own.close();
  await settle();
  assert.deepEqual([heard.length, second.own.devices(), await second.own.send(laptop.me, 'plan.news', 0)], [2, [], false]);
});
