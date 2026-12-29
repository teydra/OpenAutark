// A device on hold (held.test.ts: who is held) as a person meets it: what Settings › Devices reads of it (company/held-view.ts),
// Keep and who may press it (rules.ts mayKeep), the word to the open windows when it changes, and the one notice about it
// (company/held-notice.ts).
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { holdNotice, noticeHolds, SOON_MS, WAIT_MS, type HeldNoticeDeps } from '../../../src/runtime/company/held-notice.ts';
import { holdOf, keepHeld } from '../../../src/runtime/company/held-view.ts';
import { noteBrought } from '../../../src/runtime/company/heard.ts';
import { accountsOf } from '../../../src/runtime/company/origin.ts';
import { mayKeep } from '../../../src/runtime/company/rules.ts';
import type { NotificationInput } from '../../../src/runtime/contracts.ts';
import { DEVICES_ROUTE } from '../../../src/runtime/devices/connect-signals.ts';
import type { Device } from '../../../src/shared/model/devices.ts';
import { companyOf, Fresh, hears, holding, HOUR, how, keeps, keyOf, knowsBy, later, live, saysOut, tells } from './outsiders.ts';
import { company, join, level, makePc, pair, type Pc } from './pcs.ts';
import { phoneKeys } from './phone.ts';
import { settle, World, type Dev } from './rig.ts';
import { until } from './stage.ts';

const five = () => companyOf('Beta', 'Gamma', 'Delta', 'Epsilon');
const refused = (code: string) => (error: unknown): boolean => (error as { code?: string }).code === code;
const viewOf = (on: Dev, key: string) => {
  const hold = holdOf(on.numbers, keyOf(on), key);
  return hold && { ...hold, waits: [...hold.waits].sort() };
};

/** Another person in the list of `on`, with these devices: n → kind. Their keys are made up: nothing signs with them. */
function person(on: Dev, n: number, name: string, role: 'ceo' | 'member', devices: Record<number, 'pc' | 'phone' | 'web'>): void {
  on.numbers.put({ list: 'users', entry: { n, kind: 'human', name, role, ref: `per_${name.toLowerCase()}`, status: 'active', addedAt: on.clock.now() } });
  for (const [one, kind] of Object.entries(devices)) {
    on.numbers.put({ list: 'devices', entry: { n: Number(one), user: n, kind, name: `${name} ${kind}`, key: `key-${one}`, ref: `dev_of${one}`, commOnly: false, addedAt: on.clock.now() } });
  }
}

test('what the page reads: after whose removal it came, whose word is missing, and that this PC may keep it', async () => {
  const devs = await five();
  const [a, , c, d, e] = devs as [Dev, Dev, Dev, Dev, Dev];
  assert.equal(viewOf(c, keyOf(a)), undefined, 'a device like any other');
  const evil = await holding(devs, 'dev_evil0000001');
  assert.deepEqual(viewOf(c, evil.key), { of: 'Beta', waits: ['Alpha', 'Epsilon'], keep: true });
  assert.equal(viewOf(c, 'nobody'), undefined);
  await tells(d, a);
  await tells(a, c);
  assert.deepEqual(viewOf(c, evil.key)?.waits, ['Epsilon'], 'Alpha has spoken');
  await tells(d, e);
  await tells(e, c);
  assert.deepEqual(viewOf(c, evil.key), { of: 'Beta', waits: [], keep: true }, 'nobody is left who could settle it');
  assert.equal(holdOf(undefined, keyOf(c), evil.key), undefined, 'no list yet');
});

test('Keep lets it in for good; a second press changes nothing, and one that is out or unknown is not found', async () => {
  const devs = await five();
  const c = devs[2]!;
  const evil = await holding(devs, 'dev_evil0000001');
  assert.throws(() => c.company.keep('dev_unknown0001'), refused('not_found'));
  c.company.keep(evil.ref);
  assert.equal(how(c, evil.key), 'in');
  assert.equal(viewOf(c, evil.key), undefined);
  c.company.keep(evil.ref);
  assert.equal(how(c, evil.key), 'in');
  const other = await holding(devs, 'dev_evil0000002');
  c.company.remove(other.key);
  assert.throws(() => keepHeld(c.numbers, keyOf(c), other.key, () => assert.fail('it is out')), refused('not_found'));
  assert.throws(() => keepHeld(undefined, keyOf(c), evil.key, () => assert.fail('no list')), refused('not_found'));
});

test('who may keep: a device of that person, or a CEO – not for a CEO who has another device that works', async () => {
  const c = (await five())[2]!;
  person(c, 50, 'Mia', 'member', { 60: 'pc', 61: 'phone' });
  person(c, 51, 'Jon', 'ceo', { 62: 'pc' });
  person(c, 52, 'Ida', 'ceo', { 63: 'web' });
  const may = (decider: string, user: number): string | undefined => mayKeep(c.numbers, decider, { user });
  const mine = c.numbers.self()!.user;
  assert.equal(may(keyOf(c), mine), undefined, 'the CEO their own');
  assert.equal(may(keyOf(c), 50), undefined, 'a CEO a member\'s');
  assert.equal(may('key-60', 50), undefined, 'a member their own');
  assert.match(may('key-60', mine)!, /^Only a device of that person or of a CEO keeps it\.$/);
  assert.match(may('key-60', 51)!, /^Only a device/);
  assert.match(may(keyOf(c), 51)!, /^Jon is a CEO and keeps their own devices: press Keep in Settings › Devices on one of them\.$/);
  assert.equal(may('key-62', 51), undefined);
  assert.equal(may(keyOf(c), 52), undefined, 'a browser is no device to press Keep on');
  assert.match(may('nobody', mine)!, /not in the company's devices list/);
});

test('a CEO\'s only PC that is held can be kept by the other CEO; once they have another one it cannot', async () => {
  const devs = await five();
  const [, b, c] = devs as [Dev, Dev, Dev];
  await holding(devs, 'dev_evil0000001'); // Beta is out by now
  person(c, 51, 'Jon', 'ceo', { 62: 'pc' });
  noteBrought(c.db, c.numbers, 'key-62', [keyOf(b)], c.clock.now());
  assert.equal(how(c, 'key-62'), 'held');
  assert.equal(viewOf(c, 'key-62')?.keep, true, 'what is held does not count as a device he has');
  person(c, 51, 'Jon', 'ceo', { 64: 'phone' });
  assert.equal(how(c, 'key-64'), 'in');
  assert.equal(viewOf(c, 'key-62')?.keep, false);
  assert.throws(() => c.company.keep('dev_of62'), refused('forbidden'));
  assert.equal(how(c, 'key-62'), 'held');
});

/** The notice of one PC, with what it said. */
function notices(on: Dev, extra: Partial<HeldNoticeDeps> = {}) {
  const said: NotificationInput[] = [];
  const made = noticeHolds({
    db: on.db, clock: on.clock, bus: { on: () => () => {} } as unknown as HeldNoticeDeps['bus'], numbers: () => on.numbers, selfKey: keyOf(on),
    notify: (note) => { said.push(note); }, warn: (message, facts) => assert.fail(`${message}: ${JSON.stringify(facts)}`), ...extra,
  });
  return { ...made, told: (): string[] => { made.look(); return said.splice(0).map((note) => note.title); }, said };
}

test('one notice: after a day while a PC could still settle it, and never a second one, also not after a restart', async (t) => {
  const devs = await five();
  const c = devs[2]!;
  const before = notices(c);
  t.after(before.stop);
  assert.deepEqual(before.told(), []);
  const evil = await holding(devs, 'dev_evil0000001');
  const name = c.numbers.deviceByKey(evil.key)!.name;
  assert.deepEqual(before.told(), [], 'just now');
  later(SOON_MS, ...devs);
  assert.deepEqual(before.told(), [], 'Alpha or Epsilon may still say it');
  before.stop();
  const after = notices(c); // the app was started again: the day goes on
  t.after(after.stop);
  later(WAIT_MS - SOON_MS - 1, ...devs);
  assert.deepEqual(after.told(), []);
  later(1, ...devs);
  assert.deepEqual(after.told(), [`${name} is on hold`]);
  later(WAIT_MS, ...devs);
  assert.deepEqual([after.told(), notices(c).told()], [[], []]);
});

test('with nobody left who could settle it the notice comes after a few minutes; several devices make one', async (t) => {
  const devs = await five();
  const [a, b, c, d, e] = devs as [Dev, Dev, Dev, Dev, Dev];
  await holding(devs, 'dev_evil0000001');
  person(c, 50, 'Mia', 'member', { 60: 'phone' });
  noteBrought(c.db, c.numbers, 'key-60', [keyOf(b)], c.clock.now());
  await tells(d, a);
  await tells(d, e);
  await tells(a, c);
  await tells(e, c);
  assert.deepEqual(viewOf(c, 'key-60')?.waits, []);
  const page = notices(c);
  t.after(page.stop);
  assert.deepEqual(page.told(), []);
  later(SOON_MS, ...devs);
  page.look();
  assert.deepEqual(page.said.map(({ kind, title, route, tag }) => ({ kind, title, route, tag })), [{ kind: 'important', title: '2 devices are on hold', route: DEVICES_ROUTE, tag: 'devices-on-hold' }]);
  assert.match(page.said[0]!.body!, /Mia phone/);
});

test('a person is told once about each device that is asked about (asks.ts), with who took out whom, and no more after the answer', async (t) => {
  const devs = await five();
  const [a, b, c, d] = devs as [Dev, Dev, Dev, Dev, Dev];
  knowsBy(c, keyOf(d), keyOf(a)); // so Delta waits with Alpha, and its word is one against Beta's
  const page = notices(c, { asks: () => c.company.asks() });
  t.after(page.stop);
  await hears(c, saysOut(b, keyOf(a), c.numbers.deviceByKey(keyOf(a))!.addedAt + 1));
  assert.deepEqual(page.told(), [], 'one word alone is no question');
  await hears(d, saysOut(d, keyOf(b)));
  await tells(d, c);
  page.look();
  assert.deepEqual(page.said.splice(0).map(({ kind, title, body, route, tag }) => ({ kind, title, body, route, tag })), [{
    kind: 'important', title: 'Is Alpha still yours?', body: 'Beta removed it, and Delta removed Beta. Answer in Settings › Devices.', route: DEVICES_ROUTE, tag: 'devices-asked',
  }]);
  assert.deepEqual([page.told(), notices(c, { asks: () => c.company.asks() }).told()], [[], []], 'also after a restart');
  keeps(c, keyOf(a));
  later(HOUR, ...devs);
  assert.deepEqual(page.told(), []);
});

test('no notice for one that is kept or removed in time, nor on a PC that may not keep it', async (t) => {
  const devs = await five();
  const [, b, c] = devs as [Dev, Dev, Dev];
  const page = notices(c);
  t.after(page.stop);
  const kept = await holding(devs, 'dev_kept0000001');
  const gone = await holding(devs, 'dev_gone0000001');
  person(c, 51, 'Jon', 'ceo', { 64: 'phone' });
  person(c, 51, 'Jon', 'ceo', { 62: 'pc' });
  noteBrought(c.db, c.numbers, 'key-62', [keyOf(b)], c.clock.now());
  assert.deepEqual([how(c, 'key-64'), how(c, 'key-62')], ['in', 'held']);
  assert.deepEqual(page.told(), []);
  c.company.keep(kept.ref);
  c.company.remove(gone.key);
  later(WAIT_MS + SOON_MS, ...devs);
  assert.deepEqual(page.told(), []);
});

test('it looks when the devices change, all changes of a second at once, again while one waits, and no more once it ended', async (t) => {
  const devs = await five();
  const c = devs[2]!;
  await holding(devs, 'dev_evil0000001');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let changed: (event: { list: 'users' | 'devices'; n: number }) => void = () => {};
  let looks = 0;
  let broken = false;
  const warned: string[] = [];
  const said: string[] = [];
  const page = notices(c, {
    bus: { on: (_: string, hear: typeof changed) => { changed = hear; return () => { changed = () => {}; }; } } as unknown as HeldNoticeDeps['bus'],
    numbers: () => { looks++; if (broken) throw new Error('closed'); return c.numbers; },
    notify: (note) => { said.push(note.title); }, warn: (message) => { warned.push(message); },
  });
  changed({ list: 'users', n: 1 });
  t.mock.timers.tick(5000);
  assert.equal(looks, 0, 'the people are not looked at');
  for (let n = 0; n < 5; n++) changed({ list: 'devices', n });
  t.mock.timers.tick(1000);
  assert.equal(looks, 1);
  later(WAIT_MS, ...devs);
  t.mock.timers.tick(SOON_MS);
  assert.deepEqual([looks, said.length], [2, 1], 'without another change');
  t.mock.timers.tick(10 * SOON_MS);
  assert.equal(looks, 2, 'told: nothing to wait for');
  broken = true;
  changed({ list: 'devices', n: 1 });
  t.mock.timers.tick(1000);
  assert.deepEqual([looks, warned.length], [3, 1], 'a look that fails is a line in the log, not a crash');
  changed({ list: 'devices', n: 1 });
  page.stop();
  t.mock.timers.tick(10 * SOON_MS);
  assert.equal(looks, 3);
});

test('the words of the notice: one device by its name, several in one line', () => {
  const one = holdNotice([{ name: 'Pixel', of: 'Tower' }]);
  assert.deepEqual([one.title, one.body], ['Pixel is on hold', 'It came in after Tower was removed, maybe through it. Keep or remove it in Settings › Devices.']);
  assert.match(holdNotice([{ name: 'Pixel' }]).body!, /^It came in after another device was removed/);
  const more = holdNotice([{ name: 'Pixel', of: 'Tower' }, { name: 'Desk' }, { name: 'Attic' }]);
  assert.deepEqual([more.title, more.body], ['3 devices are on hold', 'Pixel, Desk and Attic came in after another device was removed. Keep or remove them in Settings › Devices.']);
});

/** A changed list is told a second later (company/index.ts TELL_MS). What is still due goes out now: later it would end the hold a test sets up. */
async function toldAll(world: World): Promise<void> {
  const due = () => [...world.devs.values()].some((dev) => (dev.company as unknown as { telling?: unknown }).telling !== undefined);
  do { await until('every list is told', () => !due()); await settle(20); } while (due());
}
/** The CEO's PC Alpha with Gamma and Tau of the same person, and Tau taken out an hour ago. */
async function withoutTau(before: (tau: Pc) => Promise<void> = async () => {}): Promise<{ a: Pc; c: Pc; tau: string }> {
  const world = new World({ realNumbers: true });
  const { a } = await company(world);
  const c = await makePc(world, 'Gamma', 'http://10.0.0.3:47812');
  const t = await makePc(world, 'Tau', 'http://10.0.0.4:47812');
  await join(c, a);
  await join(t, a);
  await before(t);
  await level(a, c, t);
  const tau = keyOf(t.dev);
  for (const one of [a, c]) one.clock.advance(1000);
  a.dev.company.remove(tau);
  await settle(30);
  await toldAll(world);
  for (const one of [a, c]) one.clock.advance(3_600_000);
  return { a, c, tau };
}
/** What the open windows of `on` hear of this device from now on. */
function windows(on: Pc, id: string): () => Array<Device['held'] | 'free'> {
  const heard: Array<Device['held'] | 'free'> = [];
  on.dev.bus.on('device.upserted', (device) => { if (device.id === id) heard.push(device.held ?? 'free'); });
  return () => heard.splice(0);
}

test('a real PC: its row says it is on hold and offline, the windows hear it at once, and Keep links it again', async () => {
  const { a, c, tau } = await withoutTau();
  const id = c.dev.identity.deviceId;
  const row = (): Device => a.dev.mesh.list().find((device) => device.id === id)!;
  assert.deepEqual([row().held, row().status], [undefined, 'online']);
  assert.equal(Object.values(accountsOf(a.dev.db)).filter((told) => told.knows[tau] !== undefined).length, 2, 'Beta and Gamma say at once that they know: nobody would be waited for');
  const heard = windows(a, id);
  knowsBy(a.dev, keyOf(c.dev), tau);
  await settle(20);
  const hold = { of: 'Tau', waits: ['Beta'], keep: true }; // Bea's PC was here before Tau went, and has not said yet that it knows (knowsBy)
  assert.deepEqual([row().held, row().status], [hold, 'offline']);
  assert.deepEqual(heard().at(-1), hold);
  assert.ok(!('held' in (a.repo.get(id) ?? {})), 'it is read with the view, not stored');
  a.dev.company.keep(id);
  await settle(30);
  assert.deepEqual([row().held, row().status, live(a.dev, keyOf(c.dev))], [undefined, 'online', true]);
  assert.equal(heard().at(-1), 'free');
});

test('a phone: the windows hear that it waits and that it is kept', async () => {
  const keys = phoneKeys();
  const { a, tau } = await withoutTau(async (t) => { await pair(t, { keys }); });
  const key = keys.publicKey.export({ format: 'jwk' }).x!;
  const id = a.dev.numbers.deviceByKey(key)!.ref!;
  assert.equal(how(a.dev, key), 'in', 'it came before Tau was taken out');
  const heard = windows(a, id);
  knowsBy(a.dev, key, tau);
  await settle(20);
  assert.equal(how(a.dev, key), 'held');
  assert.deepEqual(heard().at(-1), { of: 'Tau', waits: ['Beta', 'Gamma'], keep: true });
  a.dev.company.keep(id);
  await settle(20);
  assert.equal(how(a.dev, key), 'in');
  assert.equal(heard().at(-1), 'free');
});

test('the helper of these tests: one that Beta let in is held on Gamma, and only there', async () => {
  const devs = await five();
  const evil: Fresh = await holding(devs, 'dev_evil0000001');
  assert.deepEqual(devs.map((dev) => how(dev, evil.key)), [undefined, undefined, 'held', undefined, undefined]);
});
