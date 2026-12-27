// A pairing whose connection breaks while it waits (remote/join.ts wait): what the new PC says at the end. The person there
// may have accepted without this PC hearing of it, so it says where an unused PC would stand; where nobody could accept yet,
// it says so. The phones do the same (apps/android RemotePair.java, apps/ios RemotePair.swift).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { codeLink } from '../../../src/shared/company/index.ts';
import { LOST } from '../../../src/runtime/remote/join-parts.ts';
import { DELIVERY_GRACE_MS } from '../../../src/runtime/remote/requests.ts';
import { joinLine } from '../../../src/ui/settings/connect-text.ts';
import type { Body } from './phone.ts';
import { acceptOn, linkedIds, settle, type Dev } from './rig.ts';
import { kinds, pair, request, untouched } from './typed-pair.ts';

const NOBODY = ['expired', 'Nobody accepted it in time.'];
/** The QR code's text: with the company's key, so four digits show and an Accept there is enough. */
const linkOf = (dev: Dev): string => codeLink(dev.company.ids().companyId!, dev.company.keys.pub()!);
const ended = (fresh: Dev) => [request(fresh).status, request(fresh).reason];

interface Held { timer: number; waiters: Set<() => void> }
const held = (at: Dev): Held[] => [...(at.remote as unknown as { target: { bySession: Map<string, Held> } }).target.bySession.values()];
/** The other device's time for the request is over: it forgets it. */
const givesUp = (at: Dev): void => { for (const { timer } of held(at)) at.timers.pending.get(timer)!.fn(); };
/** The other device answers the open wait with "pending", as after its 55 s. */
const answersPending = (at: Dev): void => { for (const { waiters } of held(at)) for (const done of [...waiters]) done(); };
/** The pause the new PC is in between two questions. */
const pauseOf = (fresh: Dev) => [...fresh.timers.pending.values()].at(-1)!;

/** A new PC that has asked, on a road that breaks. `short`: with the QR code. While `line.held` is a list, answers wait in it. */
async function onTheRoad(short: boolean) {
  const all = await pair();
  const { at, fresh } = all;
  const row = await all.ask(short ? linkOf(at) : undefined);
  assert.equal(request(fresh).code.length, short ? 4 : 8);
  const pass = (ms: number) => { for (const dev of [at, fresh]) dev.clock.advance(ms); };
  const road = fresh.via!;
  const open: Array<() => void> = [];
  const line: { away: boolean; loses(body: Body): boolean; held?: Array<() => void> } = { away: false, loses: () => false };
  const gone = () => new Error('The connection ended.');
  fresh.via = (address, body) => new Promise((resolve, reject) => {
    if (line.away) return reject(gone());
    open.push(() => reject(gone()));
    road(address, body).then((reply) => { if (line.loses(body)) { line.away = true; reject(gone()); } else if (line.held) line.held.push(() => resolve(reply)); else resolve(reply); }, reject);
  });
  pass(55_000);
  answersPending(at); // from its next wait on, everything goes over this road
  await settle();
  return {
    ...all, row, line, pass,
    /** The connection ends, and the open wait with it; the other device does not notice. */
    drop: async (away: boolean) => { line.away = away; for (const end of open.splice(0)) end(); await settle(); },
    /** The pause is over, and the new PC asks again. */
    asksAgain: async () => { const { fn, ms } = pauseOf(fresh); fn(); await settle(20); return ms; },
  };
}

test('accepted while the connection was gone and given up there before it was back: this PC says where to remove the unused one', async () => {
  const { at, fresh, sent, row, line, drop, pass, asksAgain } = await onTheRoad(true);
  await drop(true);
  await acceptOn(at, row.id);
  await settle(20);
  assert.deepEqual(linkedIds(at), [fresh.identity.deviceId], 'it stands in the list there');
  pass(row.expiresAt - at.clock.now() + 30_000);
  givesUp(at);
  line.away = false;
  await asksAgain();
  assert.deepEqual(ended(fresh), ['failed', LOST]);
  const { title, hint } = joinLine(request(fresh));
  assert.deepEqual([title, hint], [
    'Could not join: The connection to the other device was lost',
    'If you accepted there, its Settings › Devices may list an unused PC: remove it, then ask again.',
  ]);
  assert.equal(kinds(sent).at(-1), 'remoteCancel');
  untouched(fresh);
});

test('eight digits: the same once they were typed there, and "nobody accepted" while they were not', async () => {
  const typed = await onTheRoad(false);
  typed.line.loses = (body) => body.proved === true;
  await acceptOn(typed.at, typed.row.id);
  await settle(20);
  assert.deepEqual(linkedIds(typed.at), [typed.fresh.identity.deviceId], 'the answer was made, and got lost');
  const untyped = await onTheRoad(false);
  await untyped.drop(true);
  for (const { at, fresh, row, line, pass, asksAgain } of [typed, untyped]) {
    pass(row.expiresAt - at.clock.now() + 30_000);
    givesUp(at);
    line.away = false;
    line.loses = () => false;
    await asksAgain();
    untouched(fresh);
  }
  assert.deepEqual([ended(typed.fresh), ended(untyped.fresh)], [['failed', LOST], NOBODY]);
});

test('away for good: it ends when its time is over, and names the unused PC only where one can be', async () => {
  const noWay = 'The other device is not reachable any more. Check the internet on both devices, then try again.';
  for (const [short, reason] of [[true, LOST], [false, noWay]] as const) {
    const { fresh, drop, pass, asksAgain } = await onTheRoad(short);
    const end = request(fresh).expiresAt + DELIVERY_GRACE_MS;
    await drop(true);
    for (let i = 0; i < 40 && request(fresh).status === 'waiting'; i++) { pass(pauseOf(fresh).ms); await asksAgain(); }
    assert.deepEqual([ended(fresh), fresh.clock.now()], [['failed', reason], end]);
  }
});

test('this PC slept past the end: it asks once more, and the other device says how it ended', async () => {
  for (const [short, told] of [[true, ['failed', LOST]], [false, NOBODY]] as const) {
    const { at, fresh, drop, pass, asksAgain } = await onTheRoad(short);
    pass(600_000);
    givesUp(at);
    await drop(false); // the connection had ended in the sleep
    assert.equal(request(fresh).status, 'waiting', request(fresh).reason);
    assert.equal(await asksAgain(), 0, 'at once');
    assert.deepEqual(ended(fresh), told);
  }
});

test('an old "pending" heard after the sleep is a break too', async () => {
  const { at, fresh, line, pass } = await onTheRoad(true);
  const late: Array<() => void> = line.held = [];
  pass(55_000);
  answersPending(at);
  await settle(20);
  assert.equal(late.length, 1, 'on its way to this PC, which sleeps');
  pass(600_000);
  givesUp(at);
  line.held = undefined;
  late[0]!();
  await settle(20);
  assert.deepEqual(ended(fresh), ['failed', LOST]);
});

test('a "pending" that came in time ends an earlier break: after it, nobody accepted', async () => {
  const { at, fresh, drop, pass, asksAgain } = await onTheRoad(true);
  await drop(false);
  await asksAgain();
  pass(55_000);
  answersPending(at);
  await settle(20);
  assert.equal(request(fresh).status, 'waiting');
  givesUp(at);
  await settle(20);
  assert.deepEqual(ended(fresh), NOBODY);
});
