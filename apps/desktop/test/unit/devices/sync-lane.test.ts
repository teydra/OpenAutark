// The files that wait for their way (devices/sync/lane.ts, lane-files.ts), on two fake devices with a disk each whose link
// is direct, offline or simulates a legacy metered link ('tunnel') for the queue tests: a message never stands behind a file; a
// file that grew sends its new end only; a link that drops and a restart start nothing over; past the day's share the small
// ones come and the large ones wait, told per device and never as a failure, until a straight way or the next day is there;
// the online events of real meshes linking over LAN or WebRTC release a legacy backlog without an offline event;
// one with more than 5 MB to come waits a day for a straight way first; one larger than a day's share comes over days; a
// newer version, a removal and an edit here meet a waiting file as they meet any other; a browser's sign-ins never lie on
// the disk while they come, go before every file and wait no day; a sync that stops notes no file nobody looks after; one
// that something else than its way holds up is tried again more and more seldom, and told apart.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { appendFile, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import type { Device } from '../../../src/shared/model/devices.ts';
import type { DeviceRecord } from '../../../src/runtime/devices/repo.ts';
import { Guard, type Piece } from '../../../src/runtime/devices/files/index.ts';
import { Allowance, allowanceOf } from '../../../src/runtime/devices/folders/allowance.ts';
import { syncHealth, waitsOf } from '../../../src/runtime/devices/sync/health.ts';
import { waitingFiles, waitingOf } from '../../../src/runtime/devices/sync/lane.ts';
import { POSITION_NS, type Position } from '../../../src/runtime/devices/sync/position.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { profileHooks } from '../../../src/runtime/browser/sessions.ts';
import { Net, link } from './sync-net.ts';
import { idOf, linkedBoth, linkedPair, settle } from './mesh-nodes.ts';
import { socketPair } from './socket-pair.ts';
import { MARA, calm, cookie, homePc, profile, sessionOf, until, type HomePc } from './home-rig.ts';

const KB = 1024;
const MB = 1024 * KB;
const HOUR = 60 * 60_000;
/** Bytes of files that leave only about 100 KB of a day's share. */
const NEARLY_ALL = 49_600_000;
/** Shorter than the 30 seconds after which a failed try is repeated anyway: what a new way starts at once must be there by then. */
const SOON_MS = 25_000;

type Straight = 'direct' | 'rtc';
type Way = 'tunnel' | Straight | 'none';
/** `bytes` is what a piece weighed on the way. Text travels packed, so only `last` says that the file ends with it. */
interface Served { op: string; what: string; at: number; bytes: number; last: boolean }

const put = async (base: string, rel: string, bytes: Buffer) => {
  const file = path.join(base, ...rel.split('/'));
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, bytes);
};
const has = async (pc: HomePc, rel: string, bytes: Buffer) => (await readFile(path.join(pc.root, ...rel.split('/'))).catch(() => undefined))?.equals(bytes) === true;
const share = (pc: HomePc, dir = '') => readdir(path.join(pc.data, 'share', dir)).catch(() => [] as string[]);
/** What B says about the files that wait for A, a minute later. */
const told = async (b: HomePc, files: number) => { b.h.clock.advance(61_000); await until(() => (waitingOf(b.h.db, 'A')?.files ?? 0) === files, `${files} waiting files told`); };
const failures = (pc: HomePc) => pc.logged.filter((line) => /not taken|not pulled|not put|failed/.test(line));

/** A and B, both homes of Mara, linked over `way`; `served`: the pieces A gave, `gate`: what a piece waits for before it goes. */
async function pair(first: Way = 'tunnel', files: Record<string, Buffer> = {}, project = true) {
  const net = new Net();
  const [a, b] = [await homePc(net, 'A', 'A', ['B'], project), await homePc(net, 'B', 'A', ['B'], project)];
  let now: Way = 'none';
  for (const [pc, peer] of [[a, 'B'], [b, 'A']] as const) {
    const devices = pc.h.services.devices as unknown as { list(): DeviceRecord[] };
    const list = devices.list;
    devices.list = () => list().map((record) => (record.id === peer ? { ...record, n: (peer === 'A' ? a : b).device.n, status: now === 'none' ? 'offline' : 'online', ...(now === 'none' ? {} : { via: now }) } as DeviceRecord : record));
  }
  const say = () => { for (const [pc, peer] of [[a, 'B'], [b, 'A']] as const) pc.h.bus.emit('device.upserted', pc.h.services.devices!.list().find(({ id }) => id === peer)!); };
  /** The devices reach each other `way` from now on. */
  const reach = (way: Way) => {
    if (way === 'none') net.part(a, b);
    const came = now === 'none' && way !== 'none';
    now = way;
    if (came) { net.together(a, b); a.sync.core.online('B'); b.sync.core.online('A'); }
    say();
  };
  const served: Served[] = [];
  const pair = { net, a, b, reach, served, sum: (what: string) => served.filter((one) => one.what === what).reduce((all, one) => all + one.bytes, 0), gate: async (_piece: Served): Promise<void> => {} };
  const serve = a.handlers.get('sync.file')!;
  a.handlers.set('sync.file', async (params, from) => {
    const asked = params as { op: string; rel?: string; offset: number };
    const piece = await serve(params, from) as Piece;
    const [at, sent] = [piece.from ?? asked.offset, Buffer.from(piece.data, 'base64')];
    const last = at + (piece.z ? inflateRawSync(sent) : sent).length >= piece.size;
    const one = { op: asked.op, what: asked.rel ?? asked.op, at, bytes: Math.floor(piece.data.length * 0.75), last };
    served.push(one);
    await pair.gate(one);
    return piece;
  });
  for (const [rel, bytes] of Object.entries(files)) await put(a.root, rel, bytes);
  now = first;
  link(a, b);
  say();
  return pair;
}

/** Online announcements from two real meshes. Only the data channel itself is an in-memory socket pair. */
async function saidOnLink(route: Straight): Promise<Way[][]> {
  const { a: home, b: away } = await linkedPair({ connectOnPair: false });
  const accepted = Promise.withResolvers<string | undefined>();
  if (route === 'rtc') {
    away.down = true; // its advertised LAN address is unreachable
    home.mesh.setMeeting({ rtc: async () => {
      const [mine, theirs] = socketPair();
      accepted.resolve(away.mesh.accept(theirs, home.identity.fingerprint, 'rtc'));
      return mine;
    } });
  }
  const both = [[home, away], [away, home]] as const;
  const link = home.mesh.connect(idOf(away));
  const from = both.map(([node]) => node.events.length); // after the initial 'connecting', before either end links
  if (route === 'rtc') assert.equal((await Promise.all([link, accepted.promise]))[1], idOf(home));
  else await link;
  await settle();
  assert.ok(linkedBoth(home, away));
  return both.map(([node, other], i) => node.events.slice(from[i]).filter(({ event, data }) => event === 'device.upserted' && (data as Device).id === idOf(other))
    .map(({ data }) => ((data as Device).status === 'online' ? (data as Device).via as Way : 'none')));
}

for (const route of ['direct', 'rtc', 'tunnel'] as const) test(`a chat arrives while a large file is on its way (${route})`, async () => {
  const film = randomBytes(2 * MB);
  const rig = await pair(route, { 'readme.md': Buffer.from('hello') });
  const { a, b } = rig;
  await until(async () => await b.read('readme.md') === 'hello', 'a new home gets the project');
  await calm(); // the file is a new change, not part of the initial sync
  const gate = Promise.withResolvers<void>();
  rig.gate = async ({ what }) => { if (what === 'film.bin') await gate.promise; };
  await put(a.root, 'film.bin', film);
  const changed = a.changed('film.bin');
  try {
    await until(() => rig.sum('film.bin') > 0, 'the first piece on its way');
    const chat = a.h.chats.create({ agentIds: [MARA], createdBy: 'human', title: 'Said meanwhile' }).id;
    await until(() => Boolean(b.h.chats.get(chat)), 'the chat on B while the piece is on its way', SOON_MS);
    assert.equal(rig.served.filter(({ what }) => what === 'film.bin').length, 1, 'one piece in flight');
    assert.equal(await has(b, 'film.bin', film), false);
  } finally { gate.resolve(); await changed; }
  await until(() => has(b, 'film.bin', film), 'the film on B');
  assert.deepEqual(failures(b), []);
});

test('a file that only grew sends its new end; the same edit in the middle sends it whole once', async () => {
  const log = randomBytes(900 * KB);
  const rig = await pair('tunnel', { 'run.log': log });
  const { a, b } = rig;
  await until(() => has(b, 'run.log', log), 'the log on B');
  const before = rig.sum('run.log');
  assert.ok(before >= log.length && before < log.length + 100, `each byte came once: ${before}`);
  let grown = log;
  for (let i = 1; i <= 3; i++) {
    const end = randomBytes(20 * KB);
    grown = Buffer.concat([grown, end]);
    await appendFile(path.join(a.root, 'run.log'), end); // written anew it would be empty for a moment, and A looks on its own too
    await a.changed('run.log');
    await until(() => has(b, 'run.log', grown), `the log's new end ${i} on B`);
  }
  const added = rig.sum('run.log') - before;
  assert.ok(added >= 60 * KB && added < 61 * KB, `60 KB were added, ${added} bytes came`);
  const edited = Buffer.concat([randomBytes(10), grown.subarray(10)]);
  await put(a.root, 'run.log', edited);
  await a.changed('run.log');
  await until(() => has(b, 'run.log', edited), 'the edited log on B');
  const whole = rig.sum('run.log') - before - added;
  assert.ok(whole >= edited.length && whole < edited.length + 100, `whole and once: ${whole}`);
});

test('a log that grows while its device looks at it sends its new end only', async (t) => {
  const [log, first, second] = [randomBytes(900 * KB), randomBytes(20 * KB), randomBytes(20 * KB)];
  const rig = await pair('tunnel', { 'run.log': log });
  const { a, b } = rig;
  await until(() => has(b, 'run.log', log), 'the log on B');
  const before = rig.sum('run.log');
  const { ok } = Guard.prototype;
  t.after(() => { Guard.prototype.ok = ok; });
  let grows = false;
  Guard.prototype.ok = async function (this: Guard, rel: string) { // a look asks it between the file's size and its hash
    if (grows && this.root === a.root && rel === 'run.log') { grows = false; await appendFile(path.join(a.root, rel), second); }
    return ok.call(this, rel);
  };
  await appendFile(path.join(a.root, 'run.log'), first);
  grows = true;
  await a.changed('run.log');
  assert.equal(grows, false, 'it grew during the look');
  await until(() => rig.sum('run.log') > before, 'the new end on its way');
  await calm();
  assert.deepEqual(failures(b), []);
  await a.changed('run.log');
  await until(() => has(b, 'run.log', Buffer.concat([log, first, second])), 'the whole log on B');
  const added = rig.sum('run.log') - before;
  assert.ok(added >= 40 * KB && added < 41 * KB, `40 KB were added, ${added} bytes came`);
});

test('a dropped link and a restart start nothing over, also for a file that began on a straight way', async () => {
  const film = randomBytes(4 * MB);
  const rig = await pair('direct');
  const { a, b, served, reach } = rig;
  await calm();
  let cuts = 0;
  rig.gate = async (piece) => { // the first way ends after the first piece, the next ones with 1 and 3 MB here
    if (cuts === 0 && piece.what === 'film.bin') { cuts++; reach('none'); }
    else if (cuts === 1 && piece.at + piece.bytes > MB) { cuts++; reach('none'); }
    else if (cuts === 2 && piece.at + piece.bytes > 3 * MB) { cuts++; reach('none'); }
  };
  await put(a.root, 'film.bin', film);
  await a.changed('film.bin');
  for (let round = 1; round <= 3; round++) {
    await until(() => cuts === round, `cut ${round}`, SOON_MS);
    await calm();
    if (round === 2) b.again();
    reach('tunnel');
  }
  await until(() => has(b, 'film.bin', film), 'the film on B', SOON_MS);
  const over = served.filter(({ what }) => what === 'film.bin');
  assert.equal(over[0].at, 0);
  assert.ok(over[1].at > 0, 'the first piece from the direct link was kept');
  const twice = over.reduce((all, one) => all + one.bytes, 0) - film.length;
  assert.ok(twice <= 2 * 256 * KB + 100, `only the pieces whose answer was lost came twice: ${twice}`);
  for (const [i, piece] of over.entries()) if (i) assert.ok(piece.at >= over[i - 1].at, 'never from the start again');
});

test('past the day\'s share the small file comes and the large one waits, told and never failed – until a straight way is there', async () => {
  const rig = await pair();
  const { a, b, reach, sum } = rig;
  await calm();
  allowanceOf(b.h.services).carried('A', NEARLY_ALL);
  const [large, small] = [randomBytes(800 * KB), randomBytes(20 * KB)];
  await put(a.root, 'large.bin', large);
  await put(a.root, 'small.bin', small);
  await a.changed('large.bin', 'small.bin');
  await until(() => has(b, 'small.bin', small), 'the small file on B');
  await calm();
  assert.equal(sum('large.bin'), 0, 'the large one was not asked for');
  assert.equal(waitingOf(b.h.db, 'A'), undefined, 'what waits for a moment only is not told');
  await told(b, 1);
  assert.equal(waitingOf(b.h.db, 'A')!.bytes, large.length);
  assert.deepEqual(failures(b), []);
  assert.deepEqual(new KvRepo(b.h.db).get<Position>(POSITION_NS, 'A')!.retry, [], 'nothing is asked for again as failed');
  reach('direct');
  await until(() => has(b, 'large.bin', large), 'the large file on the straight way');
  await told(b, 0);
  await until(async () => !(await share(b, 'waiting')).length, 'nothing is left of it');
});

for (const route of ['direct', 'rtc'] as const) test(`${route} releases a waiting file without an offline event`, async () => {
  const said = await saidOnLink(route);
  for (const ways of said) assert.deepEqual([...new Set(ways)], [route], 'both meshes announce only the new online route');
  const rig = await pair();
  const { a, b, reach, sum } = rig;
  await calm();
  allowanceOf(b.h.services).carried('A', NEARLY_ALL);
  const large = randomBytes(800 * KB);
  await put(a.root, 'large.bin', large);
  await a.changed('large.bin');
  await calm();
  await told(b, 1);
  assert.equal(sum('large.bin'), 0, 'it waits');
  assert.deepEqual(waitsOf(b.h.db, 'A', 'tunnel'), { waiting: { files: 1, bytes: large.length } }, 'the device row says so');
  assert.deepEqual(waitsOf(b.h.db, 'A', route), {}, 'on a direct link there is nothing to say');
  assert.deepEqual(syncHealth(b.h.services)[0].waiting, [{ name: `large.bin (home project of ${MARA})`, left: large.length }], 'STATUS.md names it');
  let started = false, release = () => {};
  const hold = new Promise<void>((resolve) => { release = resolve; });
  rig.gate = async ({ what }) => { if (what === 'large.bin') { started = true; await hold; } };
  try {
    for (const way of said[1]!) reach(way); // exactly what a mesh said, and no more
    await until(() => started, 'the waiting file starts', SOON_MS);
    const chat = a.h.chats.create({ agentIds: [MARA], createdBy: 'human', title: 'While catching up' }).id;
    await until(() => Boolean(b.h.chats.get(chat)), 'the chat on B ahead of the waiting file');
    assert.equal(await has(b, 'large.bin', large), false);
  } finally { release(); }
  await until(() => has(b, 'large.bin', large), 'the file over the direct link');
  await told(b, 0);
  assert.deepEqual(failures(b), []);
});

test('what does not fit today comes tomorrow; the count outlives a restart; the other PC\'s count holds too', async () => {
  const rig = await pair();
  const { a, b, reach, sum } = rig;
  await calm();
  allowanceOf(b.h.services).carried('A', NEARLY_ALL);
  assert.equal(new Allowance(b.h.services).room(800 * KB), false, 'counted after a restart too');
  const large = randomBytes(800 * KB);
  await put(a.root, 'large.bin', large);
  await a.changed('large.bin');
  await calm();
  assert.equal(sum('large.bin'), 0);
  for (const pc of [a, b]) pc.h.clock.advance(24 * HOUR);
  reach('none');
  reach('tunnel');
  await until(() => has(b, 'large.bin', large), 'the file the next day');

  allowanceOf(a.h.services).carried('B', NEARLY_ALL - large.length); // A gave its share to others: B hears it and asks for what fits
  const [next, small] = [randomBytes(800 * KB), randomBytes(20 * KB)];
  await put(a.root, 'next.bin', next);
  await a.changed('next.bin');
  await calm();
  await put(a.root, 'small.bin', small);
  await a.changed('small.bin');
  await until(() => has(b, 'small.bin', small), 'the small file on B');
  assert.equal(sum('next.bin'), 0);
  assert.deepEqual(failures(b), []);
  reach('direct');
  await until(() => has(b, 'next.bin', next), 'the large one on the straight way');
});

test('with more than 5 MB to come a file waits a day for a straight way; who never has one gets it over the tunnel then', async () => {
  const film = randomBytes(6 * MB);
  const rig = await pair('tunnel', { 'film.bin': film, 'a.txt': Buffer.from('a') });
  const { a, b, reach, sum } = rig;
  await until(async () => await b.read('a.txt') === 'a', 'the small file on B');
  await calm();
  assert.equal(sum('film.bin'), 0, 'not over the tunnel');
  for (const pc of [a, b]) pc.h.clock.advance(23 * HOUR);
  reach('none');
  reach('tunnel');
  await calm();
  assert.equal(sum('film.bin'), 0, 'not after a new link either');
  await told(b, 1);
  for (const pc of [a, b]) pc.h.clock.advance(2 * HOUR);
  reach('none');
  reach('tunnel');
  await until(() => has(b, 'film.bin', film), 'the film a day later');

  const next = randomBytes(6 * MB);
  await put(a.root, 'next.bin', next);
  await a.changed('next.bin');
  await calm();
  assert.equal(sum('next.bin'), 0);
  reach('direct');
  await until(() => has(b, 'next.bin', next), 'the next one at once on a straight way');
});

test('a file larger than what a day leaves comes over days, its bytes once', async () => {
  const film = randomBytes(14 * MB);
  const rig = await pair('tunnel', { 'film.bin': film });
  const { a, b, reach, sum } = rig;
  await calm();
  for (const pc of [a, b]) pc.h.clock.advance(25 * HOUR);
  allowanceOf(b.h.services).carried('A', 36_000_000);
  reach('none');
  reach('tunnel');
  await until(() => sum('film.bin') > MB, 'its first part');
  await calm();
  const first = sum('film.bin');
  assert.ok(first < 4 * MB, `the rest of the share stays for smaller ones: ${first}`);
  const left = waitingOf(b.h.db, 'A')!.bytes;
  assert.ok(Math.abs(film.length - first - left) < 1000, `told is what is left of it: ${left}`);
  for (const pc of [a, b]) pc.h.clock.advance(24 * HOUR);
  reach('none');
  reach('tunnel');
  await until(() => has(b, 'film.bin', film), 'the rest the next day');
  assert.ok(sum('film.bin') < film.length + 1000, `each byte once: ${sum('film.bin')}`);
});

test('a waiting file meets a newer version, a removal and an edit here like any other', async () => {
  const notes = Buffer.from('first');
  const rig = await pair('tunnel', { 'notes.md': notes, 'old.bin': Buffer.from('old') });
  const { a, b, reach, sum } = rig;
  await until(async () => await has(b, 'notes.md', notes) && await b.read('old.bin') === 'old', 'the project on B');
  await calm();
  allowanceOf(b.h.services).carried('A', NEARLY_ALL);
  const [one, two, away, theirs] = [800, 700, 900, 600].map((kb) => randomBytes(kb * KB));
  await put(a.root, 'plan.bin', one);
  await put(a.root, 'away.bin', away);
  await put(a.root, 'notes.md', theirs);
  await a.changed('plan.bin', 'away.bin', 'notes.md');
  await told(b, 3);
  await put(a.root, 'plan.bin', two);
  await rm(path.join(a.root, 'away.bin'));
  await a.changed('plan.bin', 'away.bin');
  await b.write('notes.md', 'edited on B');
  await b.changed('notes.md');
  reach('direct');
  await until(() => has(b, 'plan.bin', two), 'the newer version on B');
  await until(async () => (await readdir(b.root)).filter((name) => name.startsWith('notes')).length === 2 && (await readdir(a.root)).filter((name) => name.startsWith('notes')).length === 2, 'both notes on both');
  await calm();
  assert.equal(sum('away.bin'), 0);
  assert.ok(sum('plan.bin') < two.length + 100, 'the older version was never sent');
  const names = (await readdir(b.root)).filter((name) => name.startsWith('notes'));
  const texts = await Promise.all(names.map((name) => readFile(path.join(b.root, name))));
  assert.ok(texts.some((text) => text.equals(theirs)) && texts.some((text) => String(text) === 'edited on B'), 'neither is lost');
  assert.equal((await readdir(b.root)).includes('away.bin'), false);
  await told(b, 0);
});

test('a waiting file that is put in place while a newer version is on its way does not replace it, and is done', async () => {
  const rig = await pair('none', {}, false);
  const { a, b, reach, served } = rig;
  const [large, small] = [randomBytes(200 * KB).toString('hex'), 'the newer one'];
  await writeFile(path.join(a.data, 'theme.css'), large);
  let [lastAsked, smallAsked] = [false, false];
  const [lastGoes, smallGoes] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  rig.gate = async ({ what, at, last }) => {
    if (what !== 'theme.css' || !last) return;
    if (at === 0) { smallAsked = true; await smallGoes.promise; }
    else { lastAsked = true; await lastGoes.promise; }
  };
  reach('tunnel');
  await until(() => lastAsked, 'the last piece of the large one asked for');
  await writeFile(path.join(a.data, 'theme.css'), small);
  a.h.bus.emit('theme.updated', { css: small });
  await until(() => smallAsked, 'the newer version asked for');
  const { core } = b.sync;
  const apply = core.apply.bind(core);
  let behind = false;
  core.apply = (...args) => { behind = true; return apply(...args); };
  lastGoes.resolve();
  await until(() => behind, 'the large one, whole now, put in place'); // it stands behind the newer version, 5 s at most (files.ts TURN_MS): no calm() here, that takes longer on Windows
  smallGoes.resolve();
  await until(async () => !(await share(b, 'waiting')).length, 'nothing waits');
  await calm();
  const css = (pc: HomePc) => readFile(path.join(pc.data, 'theme.css'), 'utf8');
  assert.deepEqual([await css(a), await css(b)], [small, small]);
  const line = (pc: HomePc) => { const { l, by, gone } = pc.sync.core.feed.get('file', 'data:theme.css')!; return { l, by, gone: Boolean(gone) }; };
  assert.deepEqual(line(b), line(a), 'the version of A, no change of B');
  assert.equal(served.filter(({ what, at, last }) => what === 'theme.css' && at === 0 && !last).length, 1, 'the large one was sent once');
  assert.deepEqual(failures(b), []);
  await told(b, 0);
});

test('a larger data file and a browser\'s sign-ins wait too; the sign-ins never lie on the disk while they come', async () => {
  const rig = await pair('none', {}, false);
  const { a, b, reach, sum } = rig;
  const theme = randomBytes(200 * KB).toString('hex');
  await writeFile(path.join(a.data, 'theme.css'), theme);
  const onA = profile({ cookies: [cookie('sid', randomBytes(300 * KB).toString('hex'))], origins: [] });
  await profileHooks.get(a.h.services.paths)!.closing(sessionOf(onA));
  let seen: string[] = [];
  rig.gate = async ({ op }) => { if (op === 'browser') seen = [...seen, ...await share(b, 'waiting')]; };
  reach('tunnel');
  const css = () => readFile(path.join(b.data, 'theme.css'), 'utf8').catch(() => '');
  await until(async () => await css() === theme, 'the theme on B');
  await until(async () => (await share(b)).includes(`browser-${MARA}.in.bin`), 'the sign-ins on B');
  const largest = Math.max(...rig.served.map(({ bytes }) => bytes));
  assert.ok(largest <= 256 * KB, `no piece a message waits long behind: ${largest}`);
  assert.ok(rig.served.filter(({ op }) => op === 'browser').length > 1 && sum('theme.css') > 0);
  assert.ok(seen.every((name) => name.endsWith('.part')) && new Set(seen).size <= 1, 'at most the theme lay there');
  const onB = profile({ cookies: [], origins: [] });
  await profileHooks.get(b.h.services.paths)!.opened(sessionOf(onB));
  assert.deepEqual(onB.state.cookies, onA.state.cookies);
});

test('a browser\'s sign-ins go before every file and wait no day, yet they count in the day\'s share', async () => {
  const rig = await pair('none');
  const { a, b, reach, sum } = rig;
  reach('none'); // the net too, or the film comes before the sign-ins are there
  const signIn =(bytes: number) => profileHooks.get(a.h.services.paths)!.closing(sessionOf(profile({ cookies: [cookie('sid', randomBytes(bytes).toString('hex'))], origins: [] })));
  const film = randomBytes(2 * MB);
  await put(a.root, 'film.bin', film);
  await a.changed('film.bin');
  await signIn(3 * MB); // as hex twice that: past the 5 MB that make a file wait a day
  rig.gate = async ({ what }) => { if (what === 'film.bin') await until(() => sum('browser') > 0 || new KvRepo(b.h.db).list('sync.lane').length === 2, 'both noted before the second piece'); };
  reach('tunnel');
  await until(async () => (await share(b)).includes(`browser-${MARA}.in.bin`), 'the sign-ins on B, although more than 5 MB');
  await until(() => has(b, 'film.bin', film), 'the film after them');
  const order = rig.served.map(({ what }) => what).filter((what) => what === 'browser' || what === 'film.bin');
  assert.ok(order.indexOf('browser') <= 1, `the film gave way after its piece: ${order.join()}`);
  assert.ok(order.slice(order.indexOf('browser'), order.lastIndexOf('browser')).every((what) => what === 'browser'), `nothing came between: ${order.join()}`);

  allowanceOf(b.h.services).carried('A', NEARLY_ALL);
  const before = sum('browser');
  await signIn(MB);
  await calm();
  await told(b, 1);
  assert.equal(sum('browser'), before, 'past the share they wait as well');
  assert.deepEqual(waitingFiles(b.h.db, 'A').map(({ name }) => name), [`browser sign-ins of ${MARA}`]);
});

test('a file whose way is lost while the sync stops is asked for again, not noted where nothing holds it', async () => {
  const rig = await pair('none', {}, false);
  const { a, b, reach } = rig;
  const theme = randomBytes(200 * KB).toString('hex');
  await writeFile(path.join(a.data, 'theme.css'), theme);
  let stopped = false;
  rig.gate = async ({ what }) => {
    if (what !== 'theme.css' || stopped) return;
    stopped = true;
    reach('tunnel');
    b.detach();
    throw new Error('the link closed');
  };
  reach('direct');
  await until(() => stopped, 'the pull on its way');
  await calm();
  b.again();
  reach('none');
  reach('tunnel');
  await until(async () => await readFile(path.join(b.data, 'theme.css'), 'utf8').catch(() => '') === theme, 'the theme, asked for again');
});

test('a half file goes on although the folder of the waiting ones is gone after a restart', async () => {
  const film = randomBytes(2 * MB);
  const rig = await pair('tunnel');
  const { a, b, reach, sum } = rig;
  await calm();
  let cut = false;
  rig.gate = async (piece) => { if (!cut && piece.at + piece.bytes > MB) { cut = true; reach('none'); } };
  await put(a.root, 'film.bin', film);
  await a.changed('film.bin');
  await until(() => cut, 'the cut');
  await calm();
  assert.equal((await share(b, 'waiting')).length, 1, 'its first half is here');
  b.detach();
  await rm(path.join(b.data, 'share', 'waiting'), { recursive: true });
  b.again();
  reach('tunnel');
  await until(() => has(b, 'film.bin', film), 'the film on B');
  assert.ok(sum('film.bin') > film.length, 'from the start again');
  assert.deepEqual(b.logged.filter((line) => line.includes('waiting file not taken')), []);
});

test('a file its holder cannot give rests before it is asked for again, and is not said to wait for its way', async () => {
  const film = randomBytes(600 * KB);
  const rig = await pair('tunnel');
  const { a, b, reach } = rig;
  await calm();
  let [asked, broken] = [0, true];
  rig.gate = async ({ what }) => { if (what === 'film.bin' && broken && ++asked) throw new Error('its disk does not answer'); };
  await put(a.root, 'film.bin', film);
  await a.changed('film.bin');
  await until(() => asked > 0, 'the first try');
  await calm();
  assert.equal(asked, 1, 'the next try is 30 seconds later');
  b.h.clock.advance(61_000);
  assert.deepEqual(waitingFiles(b.h.db, 'A'), [{ name: `film.bin (home project of ${MARA})`, left: film.length, failed: true }]);
  await new Promise((resolve) => setTimeout(resolve, 1000)); // a count is kept for a second
  assert.equal(waitingOf(b.h.db, 'A'), undefined, 'Settings count only what waits for its way');
  reach('direct');
  await until(() => asked > 1, 'a new way is tried at once', SOON_MS);
  await calm();
  assert.deepEqual(syncHealth(b.h.services)[0].waiting?.map(({ failed }) => failed), [true], 'on a direct link too');
  broken = false;
  reach('tunnel');
  await until(() => has(b, 'film.bin', film), 'the film when its holder can give it', SOON_MS);
});
