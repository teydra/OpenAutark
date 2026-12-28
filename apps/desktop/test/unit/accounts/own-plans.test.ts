// A person's PCs (remote/own-plans.ts, remote/other-pcs.ts). Only the line below links them, except in the mixed-route
// test where two also share a company network. My ID carries offers and removals, never a provider session.
// Owns: these assertions only. Never: a real CLI, account, login or network; every login here is invented.

import assert from 'node:assert/strict';
import path from 'node:path';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import test from 'node:test';
import { stillOffered } from '../../../src/runtime/remote/offer-life.ts';
import { otherPcs } from '../../../src/runtime/remote/other-pcs.ts';
import { AGAIN_MS, personOffers, type OwnPlansDeps } from '../../../src/runtime/remote/own-plans.ts';
import type { Handler } from '../../../src/runtime/person/own-devices.ts';
import { createLocalUser, usersApart } from '../../../src/runtime/root/local-users.ts';
import { bind, LEGACY } from '../../../src/runtime/root/person.ts';
import { syncedSettings } from '../../../src/runtime/devices/sync/settings.ts';
import { whoseKey } from '../../../src/runtime/accounts/dismissed.ts';
import { link, Net } from '../devices/sync-net.ts';
import { calm, claudeLogin, EMAIL, HOUR, plansPc, soon, T1 } from './plans-rig.ts';

type T = { after(fn: () => void): void };
// The rig invents Claude login files. A Mac uses Keychain instead (keychain-offer.test.ts).
const fileLogin = { skip: process.platform === 'darwin' };
const OPAQUE = /^device:own:[0-9a-f]{32}$/;

/** The line between the person's devices: who is on, who was taken out, and what went over it in either direction. */
class Line {
  readonly sent: Array<{ from: string; to: string; kind: string; body: string }> = [];
  readonly replies: string[] = [];
  unreadable?: string;
  private readonly ends = new Map<string, { name: string; on: boolean; out: boolean; deaf?: boolean; kinds: Map<string, Handler>; changed: Set<() => unknown> }>();

  /** Only one company on the PC holds the lines. Its siblings can still ask over them. */
  own(key: string, name: string, holds: boolean): OwnPlansDeps['own'] {
    if (holds) this.ends.set(key, { name, on: true, out: false, kinds: new Map(), changed: new Set() });
    const here = this.ends.get(key)!;
    const others = () => [...this.ends].filter(([other, end]) => !here.out && other !== key && !end.out);
    return {
      devices: () => others().map(([other, end]) => ({ key: other, name: end.name, ...(holds ? { online: here.on && end.on } : {}) })),
      trusts: (other) => other !== this.unreadable && others().some(([one]) => one === other),
      ask: async (to, kind, body) => {
        const end = this.ends.get(to);
        if (!end || end.out || !end.on || here.out || !here.on) return { no: 'away' };
        const text = JSON.stringify(body);
        this.sent.push({ from: key, to, kind, body: text });
        if (end.deaf) return { no: 'silent' };
        const handler = end.kinds.get(kind);
        if (!handler) return { no: 'unknown' };
        try {
          const reply = JSON.stringify(await handler({ from: key, body: JSON.parse(text), ask: true }) ?? null);
          this.replies.push(reply);
          return { body: JSON.parse(reply) };
        } catch { return { no: 'failed' }; }
      },
      on: (kind, handler) => { if (holds) here.kinds.set(kind, handler); return () => { if (holds) here.kinds.delete(kind); }; },
      changed: (handler) => { if (holds) here.changed.add(handler); return () => { if (holds) here.changed.delete(handler); }; },
    };
  }

  set(key: string, change: { on?: boolean; out?: boolean }): void {
    Object.assign(this.ends.get(key)!, change);
    for (const { changed } of this.ends.values()) for (const handler of changed) handler();
  }

  deaf(key: string, deaf: boolean): void { this.ends.get(key)!.deaf = deaf; }
  told(from: string): number { return this.sent.filter((one) => one.from === from && one.kind === 'plan.removed').length; }

  checkMetadata(): void {
    for (const end of this.ends.values()) assert.deepEqual([...end.kinds.keys()].sort(), ['plan.offers', 'plan.removed']);
    for (const { kind } of this.sent) assert.ok(kind === 'plan.offers' || kind === 'plan.removed', kind);
    for (const text of [...this.sent.map(({ body }) => body), ...this.replies]) {
      assert.doesNotMatch(text, /fixture-session|accessToken|refreshToken|credentials\.json|plan-offers-|"(?:home|path|token)"/i);
    }
  }
}

function herPc(t: T, line: Line, id: string, name: string, options: { studio?: boolean; settings?: boolean; net?: Net } = {}) {
  const close: Array<() => void> = [];
  t.after(() => { for (const stop of close) stop(); }); // before its database closes
  const pc = plansPc(t, options.net ?? new Net(), id, options);
  const here = { ...pc.offerDeps.here(), env: {}, homeDir: pc.homeDir };
  let due: (() => void) | undefined;
  const join = (holds: boolean) => {
    const { own, pcs } = otherPcs(pc.offerDeps, {
      own: line.own(id, name, holds),
      offered: () => personOffers(here, pc.logins, pc.service.removedPlans(), (provider) => pc.service.defaultRemoved(provider)),
      timers: { set: (fn) => { if (holds) due = fn; return fn; }, clear: () => { if (holds) due = undefined; } },
    });
    pc.service.setOtherPcs(pcs);
    close.push(() => own.close());
    if (holds) line.set(id, {}); // both ends hear of the new device once it can answer
  };
  join(true);
  return Object.assign(pc, {
    sibling: () => join(false),
    look: () => { assert.ok(due, 'the line holder is not checking for removals'); due(); },
    looks: () => due !== undefined,
  });
}

function pair(t: T, studio = false) {
  const line = new Line();
  const office = herPc(t, line, 'office', 'Office PC', { studio });
  const laptop = herPc(t, line, 'laptop', 'Laptop');
  return { line, office, laptop };
}

/** The same plan, authorized separately with the provider. Neither the row id nor the sign-in is shared. */
async function signedIn(t: T) {
  const pcs = pair(t);
  pcs.office.teamPlan('plan-1', 'fixture-session-office');
  pcs.laptop.teamPlan('plan-2', 'fixture-session-laptop');
  for (const pc of [pcs.office, pcs.laptop]) pc.later(HOUR);
  await Promise.all([pcs.office.others(), pcs.laptop.others()]); // let both finish checking for removals at startup
  return pcs;
}

test('only her own plans appear, with provider sign-in and no device claim or adoption', fileLogin, async (t) => {
  const { line, office, laptop } = pair(t, true);
  office.teamPlan('plan-1', 'fixture-session-office');
  office.studioPlan('other', 'fixture-session-other', 'other', 'someone@example.com');
  office.teamPlan('unclear', 'fixture-session-unclear', { signer: 'unclear', email: 'unknown@example.com' });

  const found = await laptop.others();
  assert.equal(found.length, 1);
  const { company, key, ...offer } = found[0]!;
  assert.ok(company === undefined || company === 'Team'); // the rig's company row lives in memory
  assert.match(key, OPAQUE);
  assert.deepEqual(offer, { provider: 'claude', where: 'other-device', device: 'Office PC', email: EMAIL, providerSignIn: true });
  assert.equal(await laptop.notMine(), undefined);
  await assert.rejects(laptop.service.useFound(key, true), /Sign in with the provider/);
  assert.deepEqual(laptop.accounts.repo.list(), []);
  assert.ok(line.replies.some((text) => text.includes(EMAIL)));
  for (const text of line.replies) assert.doesNotMatch(text, /someone@example|unknown@example/);
  line.checkMetadata();
});

test('a plan that only another user\'s company on that PC runs never carries the company\'s name to her other PC', fileLogin, async (t) => {
  const { line, office, laptop } = pair(t, true);
  office.studioPlan('plan-1', 'fixture-session-office');
  const { companies } = office.app;
  bind(path.join(companies.dir, 'company-2'), { id: createLocalUser(office.app, 'Kim Reed').id, storeId: LEGACY }); // moved there, its old homes with it
  const switched = usersApart.on;
  t.after(() => { usersApart.on = switched; });
  usersApart.on = false;
  assert.deepEqual((await laptop.others()).map(({ company }) => company), ['Studio'], 'as before while the switch is off');
  usersApart.on = true;
  assert.deepEqual((await laptop.others()).map(({ company }) => company), [undefined]);
  assert.doesNotMatch(line.replies.at(-1)!, /Studio|Kim/);
  line.checkMetadata();
});

test('a different workspace at my address is offered even when both PCs chose the same folder name', fileLogin, async (t) => {
  const { office, laptop, line } = pair(t);
  office.teamPlan('plan-1', 'fixture-session-b', { org: 'workspace-b' });
  laptop.teamPlan('plan-1', 'fixture-session-a', { org: 'workspace-a' });
  const offers = await laptop.others();
  assert.deepEqual(offers.map((p) => [p.email, p.providerSignIn]), [[EMAIL, true]]);
  laptop.teamPlan('plan-2', 'fixture-session-laptop-b', { org: 'workspace-b' });
  assert.deepEqual(await laptop.others(), []);
  line.checkMetadata();
});

test('a later sign-in does not reopen a stale copy at the same address for company Use', fileLogin, async (t) => {
  const net = new Net();
  const line = new Line();
  const office = herPc(t, line, 'office', 'Office PC', { studio: true, net });
  const laptop = herPc(t, line, 'laptop', 'Laptop', { net });
  link(office, laptop);
  await Promise.all([office.others(), laptop.others()]);
  const at = office.accounts.clock.now();
  await office.handlers.get('plans.removed')!({ logins: [{ key: whoseKey('claude', EMAIL), at }], rows: [] }, 'laptop');
  await soon(() => laptop.service.removedPlans().some((item) => item.key === whoseKey('claude', EMAIL)));
  await calm();
  office.later(HOUR);
  laptop.later(HOUR);
  // A file reappears after cleanup. The later row is for another home.
  office.studioPlan('a-old', 'fixture-session-old', 'own', EMAIL, at - 1);
  office.studioPlan('z-new', 'fixture-session-new', 'own', EMAIL, at + 1);
  const key = 'device:office:claude:z-new';
  assert.deepEqual((await laptop.others()).map((p) => p.key), [key]);
  await assert.rejects(office.handlers.get('plans.use')!({ key: 'claude:a-old' }, 'laptop'));
  assert.equal((await laptop.service.useFound(key)).id, 'z-new');
  assert.equal(office.accounts.repo.get('a-old'), undefined);
  line.checkMetadata();
});

test('another company on this PC can ask too; Not here declines only in that company', fileLogin, async (t) => {
  const line = new Line();
  const office = herPc(t, line, 'office', 'Office PC', { studio: true });
  const laptop = herPc(t, line, 'laptop', 'Laptop', { settings: true });
  office.studioPlan('plan-1', 'fixture-session-office');
  laptop.sibling();
  const [offer] = await laptop.others();
  assert.ok(offer);
  assert.match(offer.key, OPAQUE);
  assert.equal(offer?.company, 'Studio');
  assert.equal(offer?.providerSignIn, true);
  await laptop.service.declineFound(offer.key);
  assert.deepEqual(syncedSettings(laptop.store!.get())['preferences.declinedLogins'], [offer.key, whoseKey('claude', EMAIL)]);
  assert.deepEqual(await laptop.others(), [{ ...offer, declined: true }]);
  assert.deepEqual(laptop.accounts.repo.list(), []);
  assert.equal(line.told('laptop'), 0);
  assert.ok(line.replies.every((text) => !text.includes('declined')));
});

test('a known offer survives going offline but leaves with its device', fileLogin, async (t) => {
  const { line, office, laptop } = pair(t);
  office.teamPlan('plan-1', 'fixture-session-office');
  const [offer] = await laptop.others();
  assert.ok(offer);
  assert.match(offer.key, OPAQUE);
  line.set('office', { on: false });
  const [cached] = await laptop.others();
  assert.equal(cached?.key, offer.key);
  assert.equal(cached?.providerSignIn, true);
  line.set('office', { out: true });
  assert.deepEqual(await laptop.others(), []);
});

test('after a separate sign-in, who can use the plan is chosen for each company', fileLogin, async (t) => {
  const { office, laptop, line } = await signedIn(t);
  assert.deepEqual([await laptop.others(), await office.others()], [[], []]);
  laptop.service.update('plan-2', { thisPcOnly: false });
  assert.equal(!!laptop.accounts.repo.get('plan-2')!.thisPcOnly, false);
  assert.equal(office.accounts.repo.get('plan-1')!.thisPcOnly, true);
  laptop.service.update('plan-2', { thisPcOnly: true });
  assert.equal(laptop.accounts.repo.get('plan-2')!.thisPcOnly, true);
  assert.equal(office.login('plan-1'), claudeLogin('fixture-session-office', T1 + 5 * HOUR));
  assert.equal(laptop.login('plan-2'), claudeLogin('fixture-session-laptop', T1 + 5 * HOUR));
  line.checkMetadata();
});

for (const at of ['office', 'laptop'] as const) test(`Remove at the ${at} ends both sign-ins, not another plan`, fileLogin, async (t) => {
  const pcs = await signedIn(t);
  const { line, office, laptop } = pcs;
  const files = [office.file('plan-1'), laptop.file('plan-2')];
  const other = at === 'office' ? laptop : office;
  other.teamPlan('different', 'fixture-session-different', { email: 'second@example.com' });
  await pcs[at].service.remove(at === 'office' ? 'plan-1' : 'plan-2', { everywhere: true });
  await soon(() => !office.accounts.repo.get('plan-1') && !laptop.accounts.repo.get('plan-2'));
  await soon(() => files.every((file) => !existsSync(file)));
  assert.ok(other.login('different'));
  assert.ok(other.accounts.repo.get('different'));
  assert.equal(line.told(at), 1);
  for (const pc of [office, laptop]) assert.ok((await pc.others()).every(({ email }) => email !== EMAIL));
  line.checkMetadata();
});

test('a PC that was off hears of Remove on return, and is not told again', fileLogin, async (t) => {
  const { line, office, laptop } = await signedIn(t);
  line.set('laptop', { on: false });
  assert.deepEqual([office.looks(), laptop.looks()], [false, false]);
  await office.service.remove('plan-1', { everywhere: true });
  assert.ok(laptop.accounts.repo.get('plan-2'));
  assert.equal(line.told('office'), 0);
  line.set('laptop', { on: true });
  await soon(() => !laptop.accounts.repo.get('plan-2'));
  await calm();
  line.set('laptop', { on: false });
  line.set('laptop', { on: true });
  office.look();
  await calm();
  assert.equal(line.told('office'), 1);
});

test('the line holder notices a removal in another company and waits before retrying a silent PC', fileLogin, async (t) => {
  const { line, office, laptop } = await signedIn(t);
  office.sibling();
  await office.others();
  line.deaf('laptop', true);
  await office.service.remove('plan-1', { everywhere: true });
  assert.equal(line.told('office'), 0, 'only the line holder can tell it');
  office.look();
  await calm();
  assert.equal(line.told('office'), 1);
  line.deaf('laptop', false);
  office.later(AGAIN_MS - 1);
  office.look();
  await calm();
  assert.equal(line.told('office'), 1, 'too early to retry');
  assert.ok(laptop.accounts.repo.get('plan-2'));
  office.later(1);
  office.look();
  await soon(() => !laptop.accounts.repo.get('plan-2'));
  await calm();
  office.later(AGAIN_MS);
  office.look();
  await calm();
  assert.equal(line.told('office'), 2, 'one retry, then acknowledged');
});

test('an address alone cannot retire a different workspace or undo a later use', () => {
  const plain = { provider: 'claude', where: 'other-company', key: 'claude:folder', email: EMAIL } as const;
  const a = { ...plain, key: 'claude:first', who: 'One' };
  const b = { ...plain, key: 'claude:second', who: 'Two' };
  const address = whoseKey('claude', EMAIL);
  const removed = (key: string, at = 1) => [{ key, at }];
  assert.deepEqual(stillOffered([a], removed(address)), []);
  assert.deepEqual(stillOffered([a, b], removed(address)), [a, b]);
  assert.deepEqual(stillOffered([plain, a], removed(address + ':only')), [a]);
  assert.deepEqual(stillOffered([a, b], removed(whoseKey('claude', EMAIL, a.who))), [b]);
  const again = { ...a, resumedAfter: 1 };
  assert.deepEqual(stillOffered([again, b], removed(a.key)), [again, b]);
  assert.deepEqual(stillOffered([again, b], removed(a.key, 2)), [b]);
});

test('an unreadable trust record delays Remove without losing it on a live line', fileLogin, async (t) => {
  const { line, office, laptop } = await signedIn(t);
  line.unreadable = 'laptop';
  await office.service.remove('plan-1', { everywhere: true });
  await calm();
  assert.equal(line.told('office'), 0);
  assert.ok(laptop.accounts.repo.get('plan-2'));
  line.unreadable = undefined; // no change of devices or connection
  office.later(AGAIN_MS);
  office.look();
  await soon(() => !laptop.accounts.repo.get('plan-2'));
  await calm();
  office.later(AGAIN_MS);
  office.look();
  await calm();
  assert.equal(line.told('office'), 1);
});

test('a fresh answer before the retry cannot bring back a removed login', fileLogin, async (t) => {
  const { line, office, laptop } = pair(t);
  office.teamPlan('plan-1', 'fixture-session-office');
  office.teamPlan('plan-b', 'fixture-session-b', { email: 'b@example.com' });
  assert.equal((await laptop.others()).length, 2);
  line.deaf('office', true);
  await laptop.service.takeRemoved([{ key: whoseKey('claude', EMAIL), at: laptop.accounts.clock.now() }]);
  laptop.look();
  await calm();
  assert.equal(line.told('laptop'), 1);
  line.deaf('office', false);
  assert.deepEqual((await laptop.others()).map((p) => p.email), ['b@example.com']);
  assert.ok(office.accounts.repo.get('plan-1'), 'the office still offers both');
  laptop.later(AGAIN_MS);
  laptop.look();
  await soon(() => !office.accounts.repo.get('plan-1'));
});

test('a removal heard by My ID expires only that offer in both offline lists; a later sign-in survives', fileLogin, async (t) => {
  const line = new Line();
  const net = new Net();
  const office = herPc(t, line, 'office', 'Office PC', { studio: true, net });
  const laptop = herPc(t, line, 'laptop', 'Laptop', { net });
  link(office, laptop);
  office.studioPlan('plan-1', 'fixture-session-office');
  office.studioPlan('plan-b', 'fixture-session-b', 'own', 'b@example.com');
  const first = await laptop.others();
  assert.ok(first.some((p) => p.key === 'device:office:claude:plan-1'), 'company offer first');
  net.part(office, laptop);
  office.teamPlan('plan-c', 'fixture-session-c', { email: 'c@example.com' });
  const apart = await laptop.others();
  assert.ok(apart.some((p) => p.email === 'c@example.com' && p.providerSignIn));
  assert.deepEqual(apart.filter((p) => p.email === EMAIL).map((p) => [p.providerSignIn, p.off]), [[true, undefined]],
    'the cached company offer must not hide a usable My ID sign-in');
  line.set('office', { on: false });

  const third = herPc(t, line, 'third', 'Third PC');
  third.teamPlan('plan-3', 'fixture-session-third');
  third.later(HOUR);
  await third.service.remove('plan-3', { everywhere: true });
  await soon(() => laptop.service.removedPlans().some((p) => p.key === whoseKey('claude', EMAIL)));
  assert.deepEqual((await laptop.others()).map((p) => p.email).sort(), ['b@example.com', 'c@example.com']);
  office.later(2 * HOUR);
  office.studioPlan('again', 'fixture-session-again', 'own', EMAIL, office.accounts.clock.now());
  line.set('office', { on: true });
  await soon(() => office.service.removedPlans().length > 0);
  await calm();
  const back = (await laptop.others()).find((p) => p.email === EMAIL);
  assert.equal(back?.providerSignIn, true, 'the company route is still off; the new offer came by My ID');
  assert.ok(office.login('again'));
});

test('while cleanup waits for an unreadable company, a leftover file is no offer', fileLogin, async (t) => {
  const { office, laptop, line } = pair(t, true);
  office.teamPlan('plan-1', 'fixture-session-office');
  laptop.teamPlan('plan-2', 'fixture-session-laptop');
  const books = path.join(office.app.companies.dir, 'company-2', 'workforce.db');
  const before = readFileSync(books);
  writeFileSync(books, 'not a database');
  laptop.later(HOUR);
  await laptop.service.remove('plan-2', { everywhere: true });
  await soon(() => !office.accounts.repo.get('plan-1'));
  await calm();
  assert.ok(office.login('plan-1'));
  const start = line.replies.length;
  await laptop.others();
  const replies = line.replies.slice(start).map((text) => JSON.parse(text)).filter((reply) => reply?.plans);
  assert.deepEqual(replies, [{ plans: [] }], 'check the answer itself, before the laptop filters it');
  writeFileSync(books, before);
  await office.others();
  await soon(() => !office.login('plan-1'));
});

test('two removals a moment apart keep their times on both routes, even between different clocks', async (t) => {
  const { office, laptop } = pair(t);
  await Promise.all([office.others(), laptop.others()]);
  office.later(45_000);
  const key = 'claude:plan-1';
  const time = () => laptop.service.removedPlans().find((item) => item.key === key)?.at;
  for (const delay of [0, 1_000]) {
    office.later(delay);
    const at = office.accounts.clock.now();
    // The office heard it from a company PC and now passes it on over My ID.
    assert.equal(await office.service.takeRemoved([{ key, at }]), true);
    office.look();
    await soon(() => time() === at);
    await calm();
    assert.equal(office.service.removedPlans().find((item) => item.key === key)?.at, at);
  }
});

test('Disable does not remove or turn off the plan on the other PC', fileLogin, async (t) => {
  const { line, office, laptop } = await signedIn(t);
  laptop.service.update('plan-2', { enabled: false });
  laptop.look();
  await calm();
  assert.equal(laptop.accounts.repo.get('plan-2')!.enabled, false);
  assert.notEqual(office.accounts.repo.get('plan-1')!.enabled, false);
  assert.equal(office.login('plan-1'), claudeLogin('fixture-session-office', T1 + 5 * HOUR));
  assert.equal(line.told('laptop'), 0);
});

test('a PC that left My ID is no longer told of removals', fileLogin, async (t) => {
  const { line, office, laptop } = await signedIn(t);
  line.set('laptop', { out: true });
  await office.service.remove('plan-1', { everywhere: true });
  await calm();
  assert.equal(line.told('office'), 0);
  assert.ok(laptop.accounts.repo.get('plan-2'));
});

test('Remove retires an offer from the CLI itself but leaves the CLI signed in', fileLogin, async (t) => {
  const { line, office, laptop } = pair(t);
  const dir = path.join(office.homeDir, '.claude');
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, '.credentials.json');
  const login = claudeLogin('fixture-session-cli', T1 + 5 * HOUR);
  writeFileSync(file, login);
  writeFileSync(path.join(office.homeDir, '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: EMAIL } }));
  const [offer] = await laptop.others();
  assert.match(offer!.key, OPAQUE);
  assert.deepEqual([offer?.cli, offer?.providerSignIn], [true, true]);
  laptop.teamPlan('plan-2', 'fixture-session-laptop');
  for (const pc of [office, laptop]) pc.later(HOUR);
  await laptop.service.remove('plan-2', { everywhere: true });
  await soon(() => office.service.defaultRemoved('claude') !== undefined);
  assert.equal(readFileSync(file, 'utf8'), login);
  assert.deepEqual(await laptop.others(), []);
  line.checkMetadata();
});

test('a company hold hides even a cached offer; My ID can only suggest a separate sign-in', fileLogin, async (t) => {
  const line = new Line();
  const net = new Net();
  const office = herPc(t, line, 'office', 'Office PC', { studio: true, net });
  const laptop = herPc(t, line, 'laptop', 'Laptop', { net });
  link(office, laptop);
  office.studioPlan('plan-1', 'fixture-session-office');
  const shared = 'device:office:claude:plan-1';
  assert.ok((await laptop.others()).some((p) => p.key === shared));
  const row = laptop.numbers.deviceByRef('office')!;
  laptop.numbers.hold(new Map([[row.key, { ref: 'office' }]]));
  assert.deepEqual((await laptop.others()).map((p) => [p.company, p.providerSignIn]), [['Studio', true]]);
  line.unreadable = 'office';
  assert.deepEqual(await laptop.others(), []);
  assert.ok(laptop.numbers.held(row));
  line.checkMetadata();
  laptop.numbers.hold(new Map());
  assert.ok((await laptop.others()).some((p) => p.key === shared));
});
