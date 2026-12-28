// "Add to this device" on a PC under load (23.12.2026; runtime/remote/follow-lock.ts): the tap waits as long as the company can
// still start, says so meanwhile, and a second tap waits with the first; a start that really failed ends at once and leaves
// no folder; what a restart broke off is tidied away. Two made-up PCs (account-rig.ts) on a clock of their own.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs, { existsSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { createServer, type AddressInfo } from 'node:net';
import path from 'node:path';
import { REMOVED_FILE, RUNTIME_FILE } from '../../../src/shared/model/companies.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { heldSince, lockOf, takeLock, type Time } from '../../../src/runtime/remote/follow-lock.ts';
import { FOLLOW_FILE, addingHere, claimByHand } from '../../../src/runtime/remote/profile-pc.ts';
import { FIRST, Phone, SHOP, WINERY, hasMark, listed, loopback, twoPcs, type Pc } from './account-rig.ts';

const NOT_NOW = /could not be added now/;
interface Deps { runs?: unknown; startMs?: number; time?: Time; open(input: { id: string | null; create?: boolean }): Promise<unknown>; remove?: unknown }
const depsOf = (pc: Pc, dir: string): Deps => (pc.offers(dir) as unknown as { deps: Deps }).deps;

/** This PC starts a company only `after` ms on the clock here, and its app is too busy to answer `open` in time. `look` runs once on the way. */
function slowly(pc: Pc, dir: string, after: number, look?: () => Promise<void>): { at(): number } {
  const deps = depsOf(pc, dir);
  let clock = 0;
  let due: { at: number; run(): Promise<unknown> } | undefined;
  let looked = look;
  delete deps.startMs;
  deps.open = async (input) => {
    due = { at: clock + after, run: () => pc.run(pc.dir(input.id), input.create ? { setUp: false } : {}) };
    throw new WorkforceError('timeout', 'The app did not answer (company.open).');
  };
  deps.time = {
    now: () => clock,
    wait: async (ms) => {
      if (due) clock += ms; // it stands still once the company starts: what is real here takes real time
      if (due && clock > after / 2) { const once = looked; looked = undefined; await once?.(); }
      if (due && clock >= due.at) { const { run } = due; due = undefined; await run(); }
      await new Promise((resolve) => setTimeout(resolve, 1));
    },
  };
  return { at: () => clock };
}

/** A port that takes connections, as a company that runs does. */
async function answering(t: TestContext): Promise<number> {
  const server = createServer((socket) => { socket.on('error', () => {}); });
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  t.after(() => server.close());
  return (server.address() as AddressInfo).port;
}
/** The runtime file of `dir`, with a process number that lives: the company's own, or another program's by now. */
const says = (dir: string, port: number) => writeFileSync(path.join(dir, RUNTIME_FILE), JSON.stringify({ port, token: 'test', pid: process.pid }));

test('a company that needs two minutes to start is still added; meanwhile the list says so and a second tap waits with the first', async () => {
  const { two, a2Dir, b } = await twoPcs('slow');
  let second: Promise<unknown> | undefined;
  const clock = slowly(two, a2Dir, 120_000, async () => {
    const list = await two.list(a2Dir);
    assert.equal(typeof list[SHOP]?.adding, 'number', 'a page opened anew sees that it is on its way');
    assert.equal(list[WINERY]?.adding, undefined);
    second = two.offers(a2Dir).addHere(b);
  });
  assert.deepEqual(await two.offers(a2Dir).addHere(b), { ok: true, id: 'company-2' });
  assert.ok(clock.at() >= 120_000, `it waited: ${clock.at()}`);
  assert.deepEqual(await second, { ok: true, id: 'company-2' }, 'the same company, no error and no second folder');
  assert.deepEqual(two.ids(), [null, 'company-2']);
  assert.deepEqual(Object.keys(await two.list(a2Dir)), [WINERY]);
});

test('a phone\'s tap waits too while the PC starts the company it asked for', async () => {
  const { one, a1, a1Dir, c } = await twoPcs('slow-phone');
  const phone = new Phone('Pixel');
  await phone.accepted(a1);
  const clock = slowly(one, a1Dir, 120_000);
  assert.ok('grant' in await phone.tap(one, a1Dir, c));
  assert.ok(clock.at() >= 120_000);
});

test('a company that has ended is started for a phone\'s tap, also when another program has its old process number', async (t) => {
  const { one, a1, a1Dir, c } = await twoPcs('old-number');
  const phone = new Phone('Pixel');
  await phone.accepted(a1);
  const port = await answering(t);
  const dir = one.dir('company-3');
  says(dir, 1); // nothing listens there
  const deps = depsOf(one, a1Dir);
  delete deps.runs; // how the app itself finds out
  deps.startMs = 20_000;
  let opened = 0;
  let up: Promise<void> | undefined;
  deps.open = async () => {
    opened++;
    up = new Promise((resolve) => setTimeout(resolve, 300)).then(async () => { await one.run(dir); says(dir, port); });
  };
  const added = await phone.tap(one, a1Dir, c);
  await up;
  assert.equal(opened, 1);
  assert.ok('grant' in added, JSON.stringify(added));
  assert.equal(listed(one.dev('company-3'), 'phone').length, 1);
});

test('the folder of an add that broke off is started for the next tap, also when another program has its old process number', async (t) => {
  const { two, a2Dir, b, b1Dir } = await twoPcs('old-number-pc');
  const deps = depsOf(two, a2Dir);
  const { remove } = deps;
  delete deps.remove;
  loopback.linkFails = b1Dir;
  try { await assert.rejects(two.offers(a2Dir).addHere(b), NOT_NOW); } finally { loopback.linkFails = undefined; deps.remove = remove; }
  const left = two.ids()[1]!;
  const dir = two.dir(left);
  const port = await answering(t);
  two.quit(dir);
  says(dir, 1); // nothing listens there
  delete deps.runs; // how the app itself finds out
  deps.startMs = 20_000;
  const opened: unknown[] = [];
  deps.open = async ({ id }) => {
    opened.push(id);
    setTimeout(() => { void two.run(dir, { setUp: false }).then(() => says(dir, port)); }, 300);
  };
  assert.deepEqual(await two.offers(a2Dir).addHere(b), { ok: true, id: left });
  assert.deepEqual(opened, [left]);
  assert.equal(two.key(left), b);
});

test('a phone taken out while the PC starts the company it asked for gets into neither', async () => {
  const { one, a1, a1Dir, c } = await twoPcs('slow-phone-out');
  const phone = new Phone('Pixel');
  await phone.accepted(a1);
  slowly(one, a1Dir, 120_000, async () => { a1.company.remove(Phone.pub(phone.keys.get(a1.company.keys.pub()!)!)); });
  const added = await phone.tap(one, a1Dir, c);
  assert.ok('error' in added, JSON.stringify(added));
  assert.deepEqual(listed(a1, 'phone'), []);
  assert.deepEqual(listed(one.dev('company-3'), 'phone'), []);
});

test('the folder of an add is nobody else\'s while it runs: nothing is set up or joined in it by hand', async () => {
  const { two, a2Dir, b } = await twoPcs('by-hand');
  let looked = false;
  slowly(two, a2Dir, 120_000, async () => {
    const app = two.app(two.dir(two.ids()[1]!));
    assert.equal(addingHere(app), true, 'its first run shows the waiting card');
    assert.throws(() => claimByHand(app), /being added here right now/);
    looked = true;
  });
  const { id } = await two.offers(a2Dir).addHere(b) as { id: string };
  assert.ok(looked);
  const app = two.app(two.dir(id));
  assert.equal(addingHere(app), false);
  claimByHand(app);
  assert.equal(two.key(id), b, 'the company that was tapped is in it');
});

/** Stop before any registration request. An ambiguous refusal after sending is not an unused folder. */
async function unused(two: Pc, a2Dir: string, key: string): Promise<void> {
  const deps = depsOf(two, a2Dir);
  const { remove } = deps;
  delete deps.remove;
  loopback.before = (method) => { if (method === 'profiles.followPc') throw new Error('Not started'); };
  try { await assert.rejects(two.offers(a2Dir).addHere(key), NOT_NOW); } finally { loopback.before = undefined; deps.remove = remove; }
}

test('a folder left by an add that broke off before asking is the person\'s once they use it by hand: no later add takes or removes it', async () => {
  const { two, a2Dir, b } = await twoPcs('by-hand-left');
  await unused(two, a2Dir, b);
  const left = two.ids()[1]!;
  const app = two.app(two.dir(left));
  assert.equal(addingHere(app), false, 'its own first run shows again');
  claimByHand(app);
  assert.equal(existsSync(path.join(app.dataDir, FOLLOW_FILE)), false);
  await two.offers(a2Dir).tidyNow();
  const { id } = await two.offers(a2Dir).addHere(b) as { id: string };
  assert.notEqual(id, left);
  assert.equal(hasMark(two, left), false);
});

test('a folder the person takes by hand in the moment the tidying looks at it stays', async (t) => {
  const { two, a2Dir, b } = await twoPcs('by-hand-tidy');
  await unused(two, a2Dir, b);
  const left = two.ids()[1]!;
  const app = two.app(two.dir(left));
  let taken = false;
  const real = fs.existsSync;
  t.mock.method(fs, 'existsSync', (file: string) => { // after the tidying read the mark, before it holds the lock
    if (!taken && file === path.join(app.dataDir, REMOVED_FILE)) { taken = true; claimByHand(app); }
    return real(file);
  });
  syncBuiltinESMExports();
  try { await two.offers(a2Dir).tidyNow(); } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
  assert.ok(taken);
  assert.ok(two.ids().includes(left), 'the folder is theirs');
  assert.equal(hasMark(two, left), false);
});

test('the add ends in the moment the person takes its folder by hand: no error of the file system reaches them', async (t) => {
  const { two, a2Dir, b } = await twoPcs('by-hand-ends');
  await unused(two, a2Dir, b);
  const app = two.app(two.dir(two.ids()[1]!));
  const mark = path.join(app.dataDir, FOLLOW_FILE);
  assert.equal(existsSync(mark), true);
  let ended = false;
  const real = fs.writeFileSync;
  t.mock.method(fs, 'writeFileSync', (...args: Parameters<typeof real>) => { // after its mark was read, before the lock is held
    if (!ended && String(args[0]).endsWith('.lock')) { ended = true; rmSync(mark); }
    return real(...args);
  });
  syncBuiltinESMExports();
  try { claimByHand(app); } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
  assert.ok(ended);
  assert.equal(addingHere(app), false);
});

test('the mark of an add cannot be read or taken off now: the folder is not set up by hand, or it would be tidied away later with what is in it', async (t) => {
  const { two, a2Dir, b } = await twoPcs('by-hand-busy');
  await unused(two, a2Dir, b);
  const app = two.app(two.dir(two.ids()[1]!));
  for (const call of ['readFileSync', 'unlinkSync'] as const) {
    const real = fs[call] as (...args: unknown[]) => unknown;
    t.mock.method(fs, call, ((...args: unknown[]) => {
      if (String(args[0]).endsWith(FOLLOW_FILE)) throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' });
      return real(...args);
    }) as never);
    syncBuiltinESMExports();
    try { assert.throws(() => claimByHand(app), /using this company's folder right now/, call); } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
    assert.equal(existsSync(path.join(app.dataDir, FOLLOW_FILE)), true);
  }
  claimByHand(app); // free again
  assert.equal(existsSync(path.join(app.dataDir, FOLLOW_FILE)), false);
});

test('a folder the tidying removed while it started is not set up by hand: what is done in it would go to the bin', async () => {
  const { two, a2Dir, b } = await twoPcs('by-hand-late');
  await unused(two, a2Dir, b);
  const deps = depsOf(two, a2Dir);
  const { remove } = deps;
  const left = two.ids()[1]!;
  const app = two.app(two.dir(left));
  deps.remove = async ({ id }: { id: string }) => { writeFileSync(path.join(two.dir(id), REMOVED_FILE), '{}'); }; // it still starts: nothing ends it, the bin waits
  await two.offers(a2Dir).tidyNow();
  assert.ok(!hasMark(two, left), 'an unused reservation has a week');
  writeFileSync(path.join(app.dataDir, FOLLOW_FILE), JSON.stringify({ key: b, from: FIRST, operation: 'a'.repeat(32), pressed: Date.now() - 8 * 86_400_000 }));
  try { await two.offers(a2Dir).tidyNow(); } finally { deps.remove = remove; }
  assert.throws(() => claimByHand(app), /was removed from this PC/);
  assert.equal(existsSync(path.join(app.dataDir, FOLLOW_FILE)), true);
  rmSync(path.join(app.dataDir, FOLLOW_FILE));
  assert.throws(() => claimByHand(app), /was removed from this PC/, 'also without the mark of the add');
});

test('a folder that holds a company is never used for another one, also with a mark that was left in it', async () => {
  const { two, a2Dir, b, c } = await twoPcs('held');
  const { id: winery } = await two.offers(a2Dir).addHere(c) as { id: string };
  writeFileSync(path.join(two.dir(winery), FOLLOW_FILE), JSON.stringify({ key: b, from: FIRST }));
  const { id: shop } = await two.offers(a2Dir).addHere(b) as { id: string };
  assert.notEqual(shop, winery);
  assert.deepEqual([two.key(winery), two.key(shop)], [c, b]);
  assert.equal(hasMark(two, winery), false);
});

test('a leftover mark that another program holds open hinders no add: the other company comes into a folder of its own', async (t) => {
  const { two, a2Dir, b, c } = await twoPcs('held-open');
  const { id: winery } = await two.offers(a2Dir).addHere(c) as { id: string };
  const mark = path.join(two.dir(winery), FOLLOW_FILE);
  writeFileSync(mark, JSON.stringify({ key: b, from: FIRST }));
  const unlink = fs.unlinkSync;
  t.after(() => { fs.unlinkSync = unlink; syncBuiltinESMExports(); });
  fs.unlinkSync = ((file: fs.PathLike) => {
    if (path.resolve(String(file)) === path.resolve(mark)) throw Object.assign(new Error('in use'), { code: 'EBUSY' });
    unlink(file);
  }) as typeof fs.unlinkSync;
  syncBuiltinESMExports();
  const { id: shop } = await two.offers(a2Dir).addHere(b) as { id: string };
  assert.notEqual(shop, winery);
  assert.deepEqual([two.key(winery), two.key(shop)], [c, b]);
  assert.ok(existsSync(mark), 'it could not go');
});

test('a start that really failed ends the tap at once and leaves no folder', async () => {
  const { two, a2Dir, b } = await twoPcs('no-start');
  const deps = depsOf(two, a2Dir);
  const clock = slowly(two, a2Dir, 1e9);
  const slow = deps.open;
  deps.open = async () => { throw new WorkforceError('unavailable', 'The company could not start.'); };
  await assert.rejects(two.offers(a2Dir).addHere(b), NOT_NOW);
  assert.equal(clock.at(), 0, 'nothing to wait for');
  assert.deepEqual(two.ids(), [null]);

  deps.open = async (input) => { writeFileSync(path.join(two.dir(input.id), REMOVED_FILE), '{}'); return slow(input); };
  await assert.rejects(two.offers(a2Dir).addHere(b), NOT_NOW);
  assert.ok(clock.at() < 1000, 'its folder was removed meanwhile');

  deps.open = slow;
  await assert.rejects(two.offers(a2Dir).addHere(b), NOT_NOW, 'one that never runs has five minutes');
  assert.ok(clock.at() >= 300_000 && clock.at() < 310_000, `${clock.at()}`);
  assert.deepEqual(two.ids(), [null]);
});

test('a restart in the middle: the lock of a process that is gone holds nobody up, and no empty company stays', async () => {
  const { two, a2Dir, b, c } = await twoPcs('restart');
  await unused(two, a2Dir, b);
  const [, left] = two.ids();
  const lock = lockOf(two.companies.dir, b);

  two.busy = two.dir(left!); // it starts just now: what it holds cannot be read, but its mark says which company it is for
  assert.deepEqual(Object.keys(await two.list(a2Dir)).sort(), [SHOP, WINERY].sort());
  assert.equal((await two.offers(a2Dir).addHere(c) as { ok?: true }).ok, true, 'another company is added meanwhile');
  await assert.rejects(two.offers(a2Dir).addHere(b), NOT_NOW, 'the same one not twice');
  await two.offers(a2Dir).tidyNow();
  assert.ok(existsSync(two.dir(left!)) && !hasMark(two, left!), 'and nothing unread goes');
  two.busy = undefined;

  assert.equal(takeLock(lock), true); // an add runs
  await two.offers(a2Dir).tidyNow();
  assert.equal(hasMark(two, left!), false);
  writeFileSync(lock, JSON.stringify({ pid: 999_999_999 })); // its process is gone
  assert.equal(heldSince(lock), undefined);
  await two.offers(a2Dir).tidyNow();
  assert.equal(hasMark(two, left!), false, 'a restart alone leaves the folder for another tap');
  writeFileSync(path.join(two.dir(left!), FOLLOW_FILE), JSON.stringify({ key: b, from: FIRST, operation: 'a'.repeat(32), pressed: Date.now() - 8 * 86_400_000 }));
  await two.offers(a2Dir).tidyNow();
  assert.ok(hasMark(two, left!));
  assert.equal(existsSync(lock), false);
  assert.equal(two.ids().length, 2, 'only what joined is left');

  const added = await two.offers(a2Dir).addHere(b) as { id: string };
  writeFileSync(path.join(two.dir(added.id), FOLLOW_FILE), JSON.stringify({ key: b, from: FIRST })); // it joined, and its mark was left
  await two.offers(a2Dir).tidyNow();
  assert.equal(hasMark(two, added.id), false, 'a company that joined stays');
});

test('an empty folder whose key was refused for good goes after seven days; one that may have a place stays', async () => {
  const { two, a2Dir, b } = await twoPcs('refused');
  await unused(two, a2Dir, b);
  const [, left] = two.ids();
  const file = path.join(two.dir(left!), FOLLOW_FILE);
  const tidied = async (days: number, more: object) => {
    writeFileSync(file, JSON.stringify({ key: b, from: FIRST, asked: 'holder', device: 'key', operation: 'a'.repeat(32), ...more }));
    const then = new Date(Date.now() - days * 86_400_000);
    utimesSync(file, then, then);
    await two.offers(a2Dir).tidyNow();
    return hasMark(two, left!);
  };
  assert.equal(await tidied(8, {}), false, 'no answer yet');
  assert.equal(await tidied(8, { retired: true, unanswered: true }), false, 'an earlier request had no answer');
  assert.equal(await tidied(6, { retired: true }), false, 'too early');
  assert.equal(await tidied(8, { retired: true }), true);
});

test('the first reservation and its profile appear together, also if writing the reservation fails', async (t) => {
  const { two, a2Dir, b } = await twoPcs('staged');
  const real = fs.renameSync;
  let visible: Array<string | null> | undefined;
  t.mock.method(fs, 'renameSync', (...args: Parameters<typeof real>) => {
    if (path.basename(String(args[1])) === FOLLOW_FILE) {
      visible = two.ids(); // a cut just before the first mark
      throw new Error('disk full');
    }
    real(...args);
  });
  syncBuiltinESMExports();
  try { await assert.rejects(two.offers(a2Dir).addHere(b), NOT_NOW); } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
  assert.deepEqual(visible, [null]);
  assert.deepEqual(two.ids(), [null]);
  assert.deepEqual(await two.offers(a2Dir).addHere(b), { ok: true, id: 'company-2' });
});
