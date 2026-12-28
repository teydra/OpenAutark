// 23.12.2026 (a reader's finding on "a member's phone may say it leaves"): a phone keeps "Remove … from …" while no PC answers and says
// it later with nothing but its time. Given to another person in between (company/give.ts), that wish counted for the new
// person: they lost the company on all their devices, on a CEO's PC and on their own. Real gifts between two linked PCs
// (give-rig.ts), the real leaves and the real steps of leaving.ts; what a leave does to the PC itself is only counted.
// Owns: these assertions only. Never: a network or real data.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { give } from '../../../src/runtime/company/give.ts';
import { Leaves, SKEW_MS } from '../../../src/runtime/company/leave.ts';
import { Leaving, type LeavingDeps } from '../../../src/runtime/company/leaving.ts';
import { deviceKey, givenAt } from '../../../src/runtime/devices/sync/kinds/assigned.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { silentLog } from '../devices/fakes.ts';
import { quiet } from '../devices/switch-rig.ts';
import { first, SEED } from '../numbers/rig.ts';
import { ANNA, linked, whose, type Pc } from './give-rig.ts';

const HOUR = 60 * 60_000;
const annaPc = SEED.pcs.find((pc) => pc.name === 'Anna PC')!.id;
const keyOf = (pc: Pc, name: string) => pc.numbers.devices().find((device) => device.name === name)!.key;

/** The leave steps on `pc`; what they would do to the PC, its people and its phones is recorded. */
function leavingOn(pc: Pc) {
  const run = { answers: 0, removed: 0, revoked: [] as string[] };
  const selfKey = pc.numbers.deviceByRef(pc.id)!.key;
  const now = () => pc.h.clock.now();
  const leaves = new Leaves({ db: pc.h.db, selfKey, sign: () => 'signed', now });
  const company = { leaves, selfKey, self: () => pc.numbers.self(), broadcast: () => undefined, offerLeave: async () => true, linkUp: async () => undefined };
  const leaving = new Leaving({
    company: company as unknown as LeavingDeps['company'], numbers: () => pc.numbers, now, log: silentLog, name: () => 'Teydra',
    mesh: { online: () => false, bye: async () => undefined },
    lists: async () => true,
    rows: () => pc.repo.list().filter((row) => !row.self).map((row) => ({ id: row.id, kind: row.kind, ...(row.publicKey ? { key: row.publicKey } : {}) })),
    tellPhones: async (ids) => ids,
    parcels: { write: () => undefined, withdraw: () => undefined, decide: () => undefined, heard: () => undefined },
    removeHere: async () => { run.removed++; return 'removed'; },
    givenAt: (device) => givenAt(pc.h.db, deviceKey(device)),
    revoke: (ref) => { run.revoked.push(ref); },
    notify: () => undefined,
  });
  return Object.assign(run, { leaves, wish: (phone: string, at?: number) => leaving.forPhone(keyOf(pc, phone), () => { run.answers++; }, at) });
}

/** Alex asks on the Pixel while every PC is off; an hour later it is given to Anna, who has a PC of her own; `later` passes. */
async function given(t: { after(fn: () => void): void }, later: number) {
  const { world, pcs } = await linked(t, [first, annaPc]);
  const [tower, anna] = pcs;
  const both = [tower, anna];
  const pass = (ms: number) => { for (const pc of both) pc.h.clock.set(pc.h.clock.now() + ms); };
  const asked = tower.h.clock.now();
  pass(HOUR);
  const at = tower.h.clock.now();
  give(tower.deps, { devices: ['dev_phone2'], to: ANNA });
  await quiet(world);
  for (const pc of both) assert.equal(whose(pc).Pixel, ANNA, `${pc.id} knows whose it is`);
  pass(later);
  return { world, tower, anna, both, asked, at };
}

test('the wish of whoever had the phone before never takes its new person out, on a CEO\'s PC and on their own', async (t) => {
  const { both, asked, at } = await given(t, 3 * HOUR);
  for (const pc of both) {
    const run = leavingOn(pc);
    const refused = async (wish: number | undefined, why: string) => assert.rejects(run.wish('Pixel', wish), (error: { code?: string; message: string }) => {
      assert.equal(error.code, 'conflict', `${why}: the phone asks the next PC`);
      assert.match(error.message, /given to another person/, why);
      return true;
    });
    await refused(asked, 'asked for an hour before the gift');
    await refused(at, 'at the moment of the gift');
    await refused(at + SKEW_MS - 1, 'so close after it that a clock may be off');
    await refused(undefined, 'without a time nothing says whose it is');
    await refused(pc.h.clock.now() + 24 * HOUR, 'a clock that runs ahead proves nothing');
    assert.deepEqual([run.answers, run.leaves.list(), run.removed, run.revoked], [0, [], 0, []], 'nothing was said, kept or done');
  }
});

test('what its new person asks for themselves is taken, also after the phone got another name', async (t) => {
  const { world, tower, anna, both, at } = await given(t, 3 * HOUR);
  const pixel = tower.numbers.deviceByRef('dev_phone2')!;
  tower.numbers.put({ list: 'devices', entry: { ...pixel, name: 'Anna\'s Pixel' } });
  await quiet(world);
  for (const pc of both) {
    const run = leavingOn(pc);
    await run.wish('Anna\'s Pixel', at + SKEW_MS);
    assert.equal(run.answers, 1);
    const [leave] = run.leaves.list();
    assert.deepEqual([leave.user, leave.at], [ANNA, at + SKEW_MS]);
    assert.deepEqual([...leave.keys].sort(), [keyOf(anna, 'Anna PC'), pixel.key].sort(), 'her devices and nobody else\'s');
    assert.deepEqual([run.removed, run.revoked], pc === anna ? [1, []] : [0, [ANNA]], 'her own PC goes, a CEO\'s ends her access');
  }
});

test('a phone that never changed hands says it as before, live and with its time', async (t) => {
  const { tower, asked } = await given(t, 3 * HOUR);
  for (const at of [undefined, asked]) {
    const run = leavingOn(tower);
    await run.wish('Galaxy', at);
    assert.deepEqual([run.answers, run.removed, run.leaves.list()[0].user], [1, 1, HUMAN_ID]);
  }
});
