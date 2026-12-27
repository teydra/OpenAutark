// Messages of further kinds over real lines between a person's own devices (person/links.ts with talk.ts), on the clock and the
// wires of lines-net.ts. What must hold: a device may use its line as much as talk.ts lets it and never loses it by that; one that
// sends without end loses its own line and nobody else's; a device that is out takes no part, even while its line still stands; and
// the round for news brings a removal along and dials nobody more often than a line may be dialled.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { digestOf } from '../../../src/runtime/person/line.ts';
import { CALM, HEAVY } from '../../../src/runtime/person/patience.ts';
import { type News } from '../../../src/runtime/person/talk.ts';
import { fpOf, hangsUp, has, list, MINUTE, net, people, site, Stolen, type Site } from './lines-net.ts';
import { removes, type Pc } from './pcs.ts';

type Three = Record<'office' | 'laptop' | 'tablet', Pc>;

/** Office began, laptop and tablet came in through it. Those named have Autark and a line to each other; of the others the test has
 *  the key alone. */
async function connected(t: TestContext, ...on: (keyof Three)[]) {
  const pcs = await people(t, ['office'], ['laptop', 'office'], ['tablet', 'office']) as Three;
  const at = net();
  const sites = Object.fromEntries(on.map((name) => [name, site(t, at, pcs[name])])) as Record<keyof Three, Site>;
  for (const { links } of Object.values(sites)) links.reach();
  await at.pass(3 * MINUTE);
  for (const one of on) for (const other of on) if (one !== other) assert.ok(sites[one].links.online(pcs[other].me), `${one} to ${other}`);
  return { ...pcs, at, a: sites.office, b: sites.laptop, c: sites.tablet };
}
const signs = (...sites: Site[]): number => sites.reduce((sum, { seen }) => sum + seen.signs, 0);
const sorted = ({ heard, silent }: News): News => ({ heard: [...heard].sort(), silent: [...silent].sort() });

test('a message and an ask go over the line both ways, and the handler hears whose they are', async (t) => {
  const { at, office, laptop, a, b } = await connected(t, 'office', 'laptop');
  const told = new Map<string, unknown>();
  for (const { kinds } of [a, b]) {
    kinds.on('plan.news', ({ from, body, ask }) => { told.set(from, { body, ask }); });
    kinds.on('plan.read', ({ from, body, ask }) => ({ from, body, ask, plan: 'größer' }));
  }
  assert.ok(b.links.send(office.me, 'plan.news', { n: 1 }) && a.links.send(laptop.me, 'plan.news', { n: 2 }));
  const asked = [a.links.ask(laptop.me, 'plan.read', { id: 3 }, 10_000), b.links.ask(office.me, 'plan.read', { id: 4 }, 10_000)];
  await at.pass(1_000);
  assert.deepEqual(told, new Map([[laptop.me, { body: { n: 1 }, ask: false }], [office.me, { body: { n: 2 }, ask: false }]]));
  assert.deepEqual(await Promise.all(asked), [
    { body: { from: office.me, body: { id: 3 }, ask: true, plan: 'größer' } }, { body: { from: laptop.me, body: { id: 4 }, ask: true, plan: 'größer' } },
  ]);
  assert.deepEqual([a.links.send('x'.repeat(43), 'plan.news', 0), await a.links.ask(office.me, 'plan.read', 0, 1_000)], [false, { no: 'away' }], 'to nobody else, and not to itself');
});

test('an ask ends with its line, however long it was to wait', async (t) => {
  const { at, laptop, a, b } = await connected(t, 'office', 'laptop');
  b.kinds.on('plan.read', () => new Promise(() => undefined));
  let got: unknown;
  void a.links.ask(laptop.me, 'plan.read', 0, 60 * MINUTE).then((answer) => { got = answer; });
  await at.pass(1_000);
  assert.equal(got, undefined);
  b.links.stop();
  await at.pass(1_000);
  assert.deepEqual([got, a.links.online(laptop.me)], [{ no: 'silent' }, false]);
});

test('a device that is out takes no part from that moment, while its line still stands', async (t) => {
  const { at, office, tablet, a, c } = await connected(t, 'office', 'laptop', 'tablet');
  const told: unknown[] = [];
  let answer: (plan: string) => void = () => undefined;
  a.kinds.on('plan.news', ({ body }) => { told.push(body); });
  a.kinds.on('plan.read', () => new Promise<string>((resolve) => { answer = resolve; }));
  c.links.send(office.me, 'plan.news', 'in');
  const between = c.links.ask(office.me, 'plan.read', 0, 20_000);
  await at.pass(1_000);
  removes(office, tablet.me); // nobody told the lines yet
  answer('the plan');
  const later = c.links.ask(office.me, 'plan.read', 0, 20_000);
  assert.equal(c.links.send(office.me, 'plan.news', 'out'), true, 'the tablet does not know it yet');
  assert.deepEqual([a.links.send(tablet.me, 'plan.news', 0), await a.links.ask(tablet.me, 'plan.read', 0, 1_000)], [false, { no: 'away' }]);
  await at.pass(5_000);
  assert.ok(a.links.online(tablet.me) && c.links.online(office.me), 'the line stands');
  assert.deepEqual(told, ['in']);
  await at.pass(20_000);
  assert.deepEqual([await between, await later], [{ no: 'silent' }, { no: 'silent' }]);
});

test('devices that say as much as they may for ten minutes keep their line, and everything arrives in its order', async (t) => {
  const { at, office, laptop, a, b } = await connected(t, 'office', 'laptop');
  const before = signs(a, b);
  const [went, came] = [[0, 0], [[], []] as number[][]];
  let answered = 0;
  for (const [i, { kinds }] of [a, b].entries()) {
    kinds.on('plan.news', ({ body }) => { came[1 - i]!.push(body as number); });
    kinds.on('plan.read', () => 'here');
  }
  for (let second = 0; second < 600; second++) {
    while (a.links.send(laptop.me, 'plan.news', went[0]!)) went[0]!++;
    while (b.links.send(office.me, 'plan.news', went[1]!)) went[1]!++;
    void a.links.ask(laptop.me, 'plan.read', 0, 900).then(({ body }) => { if (body) answered++; });
    await at.pass(1_000);
  }
  assert.ok(went.every((many) => many > 60) && answered >= 1, `${went.join(', ')} messages, ${answered} answers`);
  assert.deepEqual(came, went.map((many) => Array.from({ length: many }, (_, i) => i)));
  assert.deepEqual([signs(a, b) - before, a.links.online(laptop.me), b.links.online(office.me)], [0, true, true], 'the same line stands');
});

test('a device that says something without end loses its own line for it, and the others keep theirs', async (t) => {
  const { at, office, laptop, tablet, a, b } = await connected(t, 'office', 'laptop');
  const heard: string[] = [];
  a.kinds.on('plan.news', ({ from }) => { heard.push(from); });
  const [before, stolen] = [signs(b), new Stolen(at, tablet)];
  const line = (await stolen.open(office))!;
  for (let i = 0; i < 200 && !line.closed(); i++) { line.channel.send({ t: 'plan.news', v: 1, b: i }); await at.pass(50); }
  assert.ok(line.closed() && heard.length <= CALM, `${heard.length} were dealt with`);
  assert.equal(await stolen.open(office), undefined, 'and no new one at once');
  assert.ok(b.links.send(office.me, 'plan.news', 0));
  await at.pass(1_000);
  assert.deepEqual([heard.at(-1), a.links.online(laptop.me), signs(b) - before], [laptop.me, true, 0]);
});

test('a message of a further kind costs more the larger it is', async (t) => {
  const { at, office, tablet, a } = await connected(t, 'office');
  let heard = 0;
  a.kinds.on('plan.news', () => { heard++; });
  const line = (await new Stolen(at, tablet).open(office))!;
  const large = 'x'.repeat(4 * HEAVY);
  for (let i = 0; i < 20 && !line.closed(); i++) { line.channel.send({ t: 'plan.news', v: 1, b: large }); await at.pass(50); }
  assert.ok(line.closed() && heard >= 1 && heard <= CALM / 5, `${heard} of 2 MB each were dealt with`);
});

test('twenty pictures go over the line in three answers, and the list still goes beside them', async (t) => {
  const { at, office, laptop, tablet, a, b } = await connected(t, 'office', 'laptop');
  const before = signs(a, b);
  const pictures = Array.from({ length: 20 }, (_, i) => String.fromCharCode(97 + i).repeat(48_000));
  b.kinds.on('pictures', ({ body }) => pictures.slice(body as number, (body as number) + 8));
  const asked = [0, 8, 16].map((from) => a.links.ask(laptop.me, 'pictures', from, 30_000));
  removes(laptop, tablet.me);
  b.links.tell();
  await at.pass(5_000);
  const got = (await Promise.all(asked)).flatMap(({ body }) => body as string[]);
  assert.ok(got.length === 20 && got.every((one, i) => one === pictures[i]));
  assert.deepEqual([has(office, tablet), signs(a, b) - before], [false, 0]);
});

// ---------------------------------------------------------------- the round for news

test('the round hears the devices that answer, and waits no longer than it was told for one whose line only stands', async (t) => {
  const { at, office, laptop, tablet, a } = await connected(t, 'office', 'laptop');
  const line = (await new Stolen(at, tablet).open(office))!;
  await at.pass(1_000);
  const began = at.time.at;
  let ended = 0;
  const news = a.links.refresh(5_000).then((got) => { ended = at.time.at - began; return got; });
  await at.pass(10_000);
  assert.ok(a.links.online(tablet.me) && line.heard.some(({ t: kind }) => kind === 'ping'));
  assert.deepEqual([await news, ended], [{ heard: [laptop.me], silent: [tablet.me] }, 5_000]);
});

test('a device with an older app that says something after the ask is heard', async (t) => {
  const { at, office, laptop, tablet, a } = await connected(t, 'office', 'laptop');
  const line = (await new Stolen(at, tablet).open(office))!;
  await at.pass(1_000);
  const news = a.links.refresh(5_000);
  await at.pass(1_000);
  line.channel.send({ t: 'have', v: 1, h: digestOf(list(office)) });
  await at.pass(5_000);
  assert.deepEqual(sorted(await news), { heard: [laptop.me, tablet.me].sort(), silent: [] });
});

test('what another device did meanwhile is here when the round ends', async (t) => {
  const { at, office, laptop, tablet, a } = await connected(t, 'office', 'laptop', 'tablet');
  removes(laptop, tablet.me); // the laptop had no moment to tell it
  assert.ok(has(office, tablet));
  let knew: boolean | undefined;
  const news = a.links.refresh(5_000).then((got) => { knew = has(office, tablet); return got; });
  await at.pass(5_000);
  assert.deepEqual([await news, knew], [{ heard: [laptop.me], silent: [] }, false]);
});

test('a message that comes before the list does not end the round, the list does', async (t) => {
  const { at, office, laptop, tablet, a, b } = await connected(t, 'office', 'laptop');
  b.links.stop();
  at.at.delete(fpOf(laptop.me));
  await at.pass(MINUTE);
  assert.ok(!a.links.online(laptop.me));
  const again = site(t, at, laptop); // it is there again and dials nobody itself
  assert.ok(await new Stolen(at, tablet).open(laptop)); // it was the turn of the tablet just now, so the list for the office waits a little
  removes(laptop, tablet.me); // the office does not know it
  again.on.noted = () => { delete again.on.noted; void Promise.resolve().then(() => again.links.send(office.me, 'plan.news', 0)); }; // once, as the line opens
  const told: boolean[] = [];
  a.kinds.on('plan.news', () => { told.push(has(office, tablet)); });
  let knew: boolean | undefined;
  const news = a.links.refresh(5_000, tablet.me).then((got) => { knew = has(office, tablet); return got; });
  await at.pass(5_000);
  assert.deepEqual(told, [true], 'the message was there first');
  assert.deepEqual([await news, knew], [{ heard: [laptop.me], silent: [] }, false]);
});

test('what this device did meanwhile is there when the round ends', async (t) => {
  const { at, office, laptop, tablet, a } = await connected(t, 'office', 'laptop');
  removes(office, tablet.me); // the office had no moment to tell it
  assert.ok(has(laptop, tablet));
  const news = a.links.refresh(5_000);
  await at.pass(5_000);
  assert.deepEqual([await news, has(laptop, tablet)], [{ heard: [laptop.me], silent: [] }, false]);
});

test('a device that is there again is heard, although its rest would go on for long', async (t) => {
  const { at, office, laptop, tablet, a } = await connected(t, 'office', 'laptop');
  let tries = 0;
  at.at.set(fpOf(tablet.me), hangsUp(() => { tries++; }));
  a.links.reach();
  await at.pass(5 * 60 * MINUTE);
  assert.ok(tries > 1);
  site(t, at, tablet); // it is there and dials nobody itself
  const news = a.links.refresh(5_000);
  await at.pass(5_000);
  assert.deepEqual([sorted(await news), a.links.online(tablet.me), has(tablet, office)], [{ heard: [laptop.me, tablet.me].sort(), silent: [] }, true, true]);
});

test('rounds without end add one try a minute at most at a device that is not there, and none at the one who asked', async (t) => {
  const { at, office, laptop, tablet, a } = await connected(t, 'office');
  let [one, other] = [0, 0];
  at.at.set(fpOf(laptop.me), hangsUp(() => { one++; }));
  at.at.set(fpOf(tablet.me), hangsUp(() => { other++; }));
  a.links.reach();
  await at.pass(5 * 60 * MINUTE); // now each of them is tried once a minute anyway
  [one, other] = [0, 0];
  for (let second = 0; second < 600; second++) { void a.links.refresh(5_000, tablet.me); await at.pass(1_000); }
  // Its own try and the round's each come once a minute. They are one when they fall together, two when its own had just failed.
  assert.ok(one >= 9 && one <= 15, `${one} tries in ten minutes`);
  assert.ok(other <= 11, `${other} at the one that asked`);
  const before = other;
  for (let second = 0; second < 120 && other === before; second++) await at.pass(1_000);
  [one, other] = [0, 0]; // the tablet was tried just now, so its own next try is a minute away
  void a.links.refresh(5_000, tablet.me);
  await at.pass(5_000);
  assert.deepEqual([one, other], [1, 0], 'the round dials the laptop at once, and not the one that asked');
  assert.ok(has(office, tablet) && has(office, laptop));
});
