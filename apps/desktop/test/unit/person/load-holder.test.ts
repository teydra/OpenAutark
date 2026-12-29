// The whole way of a tap through one PC: the speaking company offers a ticket, the company that is meant takes it back over
// the real loopback call and writes the place with its own lists. Real here: LoadHolder, its handlers, callCompany and
// companyAnswers, RemoteService with company numbers, the book of ties. Stand-ins: the person's line and who speaks on it.

import assert from 'node:assert/strict';
import { createPrivateKey, randomBytes, sign } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { signLoad, type Load } from '../../../src/runtime/person/companies/ask.ts';
import { Book } from '../../../src/runtime/person/companies/book.ts';
import { LoadHolder } from '../../../src/runtime/person/companies/holder.ts';
import { Loads } from '../../../src/runtime/person/companies/loads.ts';
import { finishTie, halfTie, type Tie } from '../../../src/runtime/person/companies/ties.ts';
import type { Handler } from '../../../src/runtime/person/talk.ts';
import { DB_FILE } from '../../../src/runtime/portability/backup.ts';
import { callCompany } from '../../../src/runtime/root/companies.ts';
import { register } from '../../../src/runtime/rpc/handlers/remote.ts';
import { HandlerTable, type HandlerContext } from '../../../src/runtime/rpc/table.ts';
import { toErrorData } from '../../../src/shared/errors.ts';
import { RUNTIME_FILE } from '../../../src/shared/model/companies.ts';
import { standingOf, type Entries } from '../../../src/shared/person/index.ts';
import { World } from '../company/rig.ts';
import { ANNA, folder, root } from './app.ts';

const examples = JSON.parse(readFileSync(new URL('../../link-vectors/person-load-v1.json', import.meta.url), 'utf8'));
const [pcLoad, phoneLoad] = (examples.loads as { body: Load }[]).map(({ body }) => body) as [Load, Load];
const { person, holder: speakerKey, device, ref } = pcLoad;
const signer = (key: string) => {
  const seed = Buffer.from(examples.keys[key].seed, 'hex');
  const priv = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]), format: 'der', type: 'pkcs8' });
  return (data: Uint8Array) => sign(null, data, priv);
};
const asPerson = (data: Uint8Array) => signer('person')(data).toString('base64url');
const nonce = () => randomBytes(16).toString('base64url');
const ALONE: Entries = [{ t: 'open', root: 'test', key: speakerKey, yes: '', sig: '' }];
const BOTH: Entries = [...ALONE, { t: 'add', root: 'test', key: person, by: speakerKey, join: '', yes: '', sig: '' }];
const timers = { set: (run: () => void, ms: number) => setTimeout(run, ms).unref(), clear: (timer: unknown) => clearTimeout(timer as NodeJS.Timeout) };
const forbidden = { code: 'forbidden' };

async function pc(t: TestContext) {
  const at = root(t);
  const world = new World({ realNumbers: true });
  const companies = path.join(at.dir, '.profiles', ANNA + '.companies');
  mkdirSync(path.dirname(companies));
  const line = { n: nonce(), list: BOTH, speaker: '', full: false, called: 'Tower', call: callCompany };
  const opened: string[] = [];
  const calls: string[] = [];
  const answers: { method: string; result: { undo?: string } }[] = [];
  /** Runs once, just before a company handles a call ("Two profiles.handOver") or once it did ("… done"). */
  const hooks = new Map<string, () => unknown>();
  const once = async (name: string) => { const hook = hooks.get(name); hooks.delete(name); await hook?.(); };
  const starts = new Map<string | null, () => Promise<void>>();
  const store = { companies, look: () => ({ is: 'in', root: 'test', me: speakerKey, list: line.list }) } as never;

  async function add(id: string | null, name: string) {
    const dir = folder(at, id, ANNA);
    writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ profile: { name: 'Anna', company: name } }));
    const dev = await world.add(name, `http://127.0.0.1:${7021 + starts.size}`);
    const company = dev.company.keys.pub()!;
    {
      using db = new DatabaseSync(path.join(dir, DB_FILE));
      db.exec('CREATE TABLE kv(ns TEXT, key TEXT, value TEXT)');
      db.prepare("INSERT INTO kv VALUES('company', 'key', ?)").run(JSON.stringify({ pub: company }));
    }
    const app = { dataDir: dir, companies: { first: at.first, dir: at.dir } };
    const sent: { kind: string; body: Record<string, any> }[] = [];
    let hears = new Map<string, Handler>();
    let server: Server | undefined;
    let holder: LoadHolder | undefined;
    const stop = () => { holder?.stop(); server?.close(); server?.closeAllConnections(); };

    /** A new process of this company: nothing that only lived in the last one, and a new port and token. */
    async function start() {
      stop();
      const mine = hears = new Map();
      const speaks = () => line.speaker === name && hears === mine;
      const book = new Book(companies);
      const loadHolder = holder = new LoadHolder({
        app, person: ANNA, store, timers, now: Date.now, changed() {}, name: () => line.called, log: { info() {}, warn() {} },
        own: {
          on: (kind: string, hear: Handler) => { mine.set(kind, hear); return () => mine.delete(kind); },
          trusts: (key: string) => standingOf(line.list).in.has(key),
        },
        myId: {
          holdLoad: () => () => {}, kept: () => ({ cards: {} }),
          get links() {
            return speaks() ? { refresh: async () => ({ heard: [], silent: [] }), send: (_to: string, kind: string, body: object) => { sent.push({ kind, body }); return true; } } : undefined;
          },
        },
        companies: {
          nonce: () => speaks() ? line.n : undefined, older: () => [],
          reserve: (tie: Tie) => { book.open(); return line.full ? undefined : book.reserve(tie); },
          remember: (tie: Tie) => { book.open(); const kept = book.add(tie); book.keep(speakerKey, new Set([person])); return kept; },
          ties: (key: string) => { book.open(); return [...book.ties.values()].filter((tie) => tie.company === key); },
        },
        claims: { blocks: () => false, waiting: () => [], mine: () => false },
        loads: new Loads(store, Date.now, () => {}),
        call: (...all: Parameters<typeof callCompany>) => line.call(...all),
        open: async (which: string | null) => { opened.push(String(which)); await starts.get(which)!(); await once('opened'); },
      } as never);
      const table = new HandlerTable();
      register(table);
      const ctx = { scope: { kind: 'owner' }, services: { host: { app }, loadHolder }, extras: { remote: dev.remote } } as unknown as HandlerContext;
      const token = randomBytes(24).toString('hex');
      const listening = server = createServer((req, res) => {
        let text = '';
        req.on('data', (chunk) => { text += chunk; });
        req.on('end', async () => {
          const { method, params } = JSON.parse(text);
          const what = `${name} ${method}`;
          calls.push(what);
          try {
            assert.equal(req.headers.authorization, `Bearer ${token}`);
            await once(what);
            const result = await table.get(method)!.handler(params as never, ctx) as { undo?: string };
            answers.push({ method, result });
            await once(what + ' done');
            res.end(JSON.stringify({ id: 1, result }));
          } catch (error) { res.end(JSON.stringify({ id: 1, error: toErrorData(error) })); }
        });
      });
      await new Promise<void>((ready) => { listening.listen(0, '127.0.0.1', ready); });
      writeFileSync(path.join(dir, RUNTIME_FILE), JSON.stringify({ port: (listening.address() as AddressInfo).port, token, pid: process.pid }));
    }
    starts.set(id, start);
    at.close.push(stop);
    return {
      name, dir, dev, company, sent, start, stop,
      hear: async (kind: string, body: unknown) => { await hears.get(kind)!({ from: person, body, ask: false }); },
      kinds: () => sent.map(({ kind }) => kind),
      places: () => dev.numbers.devices({ withRemoved: true }).filter((row) => row.key === device),
      notices: () => holder!.view().loads,
    };
  }

  /** From now on this company speaks for the PC, on a new line to the asker. */
  const speak = ({ name }: { name: string }) => { line.speaker = name; line.n = nonce(); };
  const tap = (body: Load, company: string, id = nonce()) => {
    const half = halfTie({ publicKey: Buffer.from(device, 'base64url'), sign: signer('device') }, company, person, ref);
    return signLoad({ ...body, company, n: line.n, id, tie: finishTie(half, asPerson)! }, asPerson);
  };
  const given = () => answers.filter(({ method }) => method === 'profiles.handOver').map(({ result }) => result);
  /** Every row on the disk, also one whose hand-over is still on its way. */
  const onDisk = (): { company: string; way?: true }[] => existsSync(companies + '.loads') ? JSON.parse(readFileSync(companies + '.loads', 'utf8')).loads : [];
  return { add, speak, tap, line, opened, calls, hooks, given, onDisk, lock: companies + '.loads.lock' };
}

for (const body of [pcLoad, phoneLoad]) for (const where of ['the speaking company', 'a company that runs', 'a resting company']) {
  test(`${body.kind}, ${where}: one place and one notice, also when the finished tap comes again`, async (t) => {
    const { add, speak, tap, opened, calls, given, hooks, onDisk } = await pc(t);
    const [one, two] = [await add(null, 'One'), await add('company-2', 'Two')];
    await one.start();
    if (where === 'a company that runs') await two.start();
    speak(one);
    const [target, other] = where === 'the speaking company' ? [one, two] : [two, one];
    const load = tap(body, target.company);
    const seen: unknown[] = [];
    const look = () => { seen.push([target.places().length, onDisk().map(({ company, way }) => [company, way]), one.notices()]); };
    hooks.set(target.name + ' profiles.handOver', look);
    hooks.set(target.name + ' profiles.handOver done', look);

    await one.hear('load', load);
    assert.deepEqual(opened, where === 'a resting company' ? ['company-2'] : []);
    assert.deepEqual(calls, [`${target.name} profiles.handOver`, 'One profiles.takeLoad']);
    assert.deepEqual(one.kinds(), ['wait', 'loaded']);
    assert.deepEqual(seen, [0, 1].map((places) => [places, [[target.name, true]], []]), 'a crash at any moment leaves the notice on the disk');
    const [place, ...more] = target.places();
    assert.ok(place && !more.length);
    assert.deepEqual([place.kind, place.ref, place.removedAt], [body.kind, ref, undefined]);
    assert.deepEqual(other.places(), [], 'only the company that was tapped');
    const { id, holder, grant, ...rest } = one.sent[1]!.body;
    assert.deepEqual([id, holder.id, rest], [load.id, target.dev.identity.deviceId, {}], 'the ticket to undo it stays on this PC');
    assert.equal(grant.phone?.deviceId, body.kind === 'phone' ? ref : undefined);
    assert.ok(given()[0]!.undo);
    const noted = () => one.notices().map(({ company, name, on, unconfirmed }) => [company, name, on, unconfirmed]);
    assert.deepEqual(noted(), [[target.name, load.name, 'Tower', true]], 'sent is not yet arrived');
    await one.hear('load.taken', { id });
    assert.deepEqual(noted(), [[target.name, load.name, 'Tower', undefined]]);

    await one.hear('load', load); // the answer got lost
    assert.deepEqual(one.kinds(), ['wait', 'loaded', 'wait', 'loaded']);
    assert.deepEqual(target.places(), [place], 'the same place');
    assert.equal(one.sent[3]!.body.grant.phone?.deviceId, grant.phone?.deviceId);
    assert.equal(given()[1]!.undo, undefined, 'nobody can take back a place that was there before');
    await one.hear('load.taken', { id });
    assert.deepEqual(noted(), [[target.name, load.name, 'Tower', undefined]], 'one, and settled');
    assert.equal(opened.length, where === 'a resting company' ? 1 : 0);
  });
}

test('another company speaks before the ticket is taken: no place, until the asker taps on the new line', async (t) => {
  const { add, speak, tap, hooks, onDisk } = await pc(t);
  const [one, two] = [await add(null, 'One'), await add('company-2', 'Two')];
  await one.start();
  await two.start();
  speak(one);
  hooks.set('Two profiles.handOver', () => speak(two));
  await one.hear('load', tap(pcLoad, two.company));
  assert.deepEqual([one.kinds(), two.places(), onDisk()], [['wait'], [], []], 'surely no place, so no notice either');
  await two.hear('load', tap(pcLoad, two.company));
  assert.deepEqual([two.kinds(), two.places().length], [['wait', 'loaded'], 1]);
});

test('another company speaks while the resting one starts: it is not even asked, and starts once', async (t) => {
  const { add, speak, tap, hooks, calls, opened } = await pc(t);
  const [one, two] = [await add(null, 'One'), await add('company-2', 'Two')];
  await one.start();
  speak(one);
  hooks.set('opened', () => speak(two));
  await one.hear('load', tap(pcLoad, two.company));
  assert.deepEqual([one.kinds(), two.places(), calls], [['wait'], [], []]);
  await two.hear('load', tap(pcLoad, two.company));
  assert.deepEqual([two.kinds(), two.places().length, opened], [['wait', 'loaded'], 1, ['company-2']]);
});

test('another company speaks once the place is written: it stays, and the new line gives the same one', async (t) => {
  const { add, speak, tap, hooks, given } = await pc(t);
  const [one, two] = [await add(null, 'One'), await add('company-2', 'Two')];
  await one.start();
  await two.start();
  speak(one);
  hooks.set('Two profiles.handOver done', () => speak(two));
  await one.hear('load', tap(pcLoad, two.company));
  const places = two.places();
  assert.deepEqual([one.kinds(), places.length, places[0]?.removedAt], [['wait'], 1, undefined]);
  assert.deepEqual(two.notices().map(({ company, unconfirmed }) => [company, unconfirmed]), [['Two', true]], 'the device is in, and the person hears it');
  await assert.rejects(callCompany(two.dir, 'profiles.undoLoad', { ticket: given()[0]!.undo, folder: 'first' }), forbidden);
  await two.hear('load', tap(pcLoad, two.company));
  assert.deepEqual([two.kinds(), two.places()], [['wait', 'loaded'], places]);
});

test('the asker is removed once the place is written: the place goes too, and the same ticket again changes nothing', async (t) => {
  const { add, speak, tap, line, hooks, calls, given } = await pc(t);
  const [one, two] = [await add(null, 'One'), await add('company-2', 'Two')];
  await one.start();
  await two.start();
  speak(one);
  hooks.set('Two profiles.handOver done', () => { line.list = ALONE; });
  await one.hear('load', tap(pcLoad, two.company));
  assert.deepEqual([one.kinds(), calls.at(-1)], [['wait'], 'Two profiles.undoLoad']);
  const places = two.places();
  assert.ok(places[0]?.removedAt !== undefined);
  assert.deepEqual(one.notices(), []);
  await callCompany(two.dir, 'profiles.undoLoad', { ticket: given()[0]!.undo, folder: 'first' });
  assert.deepEqual(two.places(), places);
});

test('taking the place back: the answer is lost and the Company ID changes, and the next try still ends it', async (t) => {
  const { add, speak, tap, line, hooks, calls, onDisk } = await pc(t);
  const [one, two] = [await add(null, 'One'), await add('company-2', 'Two')];
  await one.start();
  await two.start();
  speak(one);
  const waits: unknown[] = [];
  line.call = (dir, method, params, options) => {
    if (method === 'profiles.undoLoad') waits.push(options?.timeoutMs);
    return callCompany(dir, method, params, options);
  };
  hooks.set('Two profiles.handOver done', () => { line.list = ALONE; });
  hooks.set('Two profiles.undoLoad', async () => {
    await two.dev.company.newCompanyId();
    throw new Error('not now');
  });
  const lost = () => { throw new Error('the answer got lost'); };
  hooks.set('Two profiles.undoLoad done', lost);
  await one.hear('load', tap(pcLoad, two.company));
  assert.deepEqual([calls.filter((call) => call === 'Two profiles.undoLoad').length, waits], [3, [15_000, 15_000, 15_000]], 'a company that hangs holds no try for ever');
  assert.ok(two.places()[0]?.removedAt !== undefined);
  assert.deepEqual(onDisk(), []);
});

for (const [fails, wrote] of [['it was never reached, so nothing is said', false], ['it cannot ask back, so nothing is said', false], ['its answer got lost, so the add is known', true]] as const) test('the call to the company fails: ' + fails, async (t) => {
  const { add, speak, tap, line, hooks, onDisk } = await pc(t);
  const [one, two] = [await add(null, 'One'), await add('company-2', 'Two')];
  await one.start();
  await two.start();
  speak(one);
  if (wrote) hooks.set('Two profiles.handOver done', () => { throw new Error('the answer got lost'); });
  else line.call = (dir, method, ...rest) => {
    if (method === 'profiles.handOver' && fails.startsWith('it was never')) two.stop();
    return method === 'profiles.takeLoad' ? Promise.reject(new Error('not now')) : callCompany(dir, method, ...rest);
  };
  await one.hear('load', tap(pcLoad, two.company));
  assert.deepEqual([one.kinds(), two.places().length], [wrote ? ['wait'] : ['wait', 'no'], wrote ? 1 : 0], 'never a clear no while it can be in');
  if (!wrote) assert.equal(one.sent[1]!.body.reason, 'busy', 'surely not in: the asker tries again');
  assert.deepEqual([one.notices().map(({ company, unconfirmed }) => [company, unconfirmed]), onDisk().length], wrote ? [[['Two', true]], 1] : [[], 0]);
});

for (const what of ['does not start at once', 'cannot be read while it is looked for', 'cannot be read once it runs', 'has no key ready yet']) test('a company that is still starting is not gone, the asker tries again and has it: it ' + what, async (t) => {
  const { add, speak, tap, hooks } = await pc(t);
  const [one, two] = [await add(null, 'One'), await add('company-2', 'Two')];
  await one.start();
  const file = path.join(two.dir, DB_FILE);
  const unreadable = () => { renameSync(file, file + '.away'); writeFileSync(file, 'not a database yet'); };
  const readable = () => { unlinkSync(file); renameSync(file + '.away', file); };
  let after = () => {};
  if (what === 'does not start at once') hooks.set('opened', () => { throw new Error('not now'); });
  if (what === 'cannot be read while it is looked for') { await two.start(); unreadable(); after = readable; }
  if (what === 'cannot be read once it runs') { hooks.set('opened', unreadable); after = readable; }
  if (what === 'has no key ready yet') { await two.start(); t.mock.method(two.dev.remote, 'keyReady', async () => false, { times: 1 }); }
  speak(one);
  await one.hear('load', tap(pcLoad, two.company));
  assert.deepEqual([one.kinds(), one.sent[1]?.body.reason, two.places()], [['wait', 'no'], 'busy', []]);
  after();
  await one.hear('load', tap(pcLoad, two.company));
  assert.deepEqual([one.kinds().at(-1), two.places().length], ['loaded', 1]);
});

test('a company that is not on this PC is gone, not busy', async (t) => {
  const { add, speak, tap } = await pc(t);
  const [one, two] = [await add(null, 'One'), await add('company-2', 'Two')];
  await one.start();
  speak(one);
  unlinkSync(path.join(two.dir, DB_FILE));
  await one.hear('load', tap(pcLoad, two.company));
  assert.deepEqual([one.kinds(), one.sent[1]!.body.reason], [['wait', 'no'], 'gone']);
});

test('the history cannot be written: the company is not even asked, and the asker may go on', async (t) => {
  const { add, speak, tap, calls, lock } = await pc(t);
  const [one, two] = [await add(null, 'One'), await add('company-2', 'Two')];
  await one.start();
  await two.start();
  speak(one);
  writeFileSync(lock, JSON.stringify({ pid: process.pid }));
  await one.hear('load', tap(pcLoad, two.company));
  assert.deepEqual([one.kinds(), one.sent[1]!.body.reason, calls, two.places()], [['wait', 'no'], 'busy', [], []]);
  unlinkSync(lock);
  await one.hear('load', tap(pcLoad, two.company));
  assert.deepEqual([one.kinds().at(-1), one.notices().length], ['loaded', 1]);
});

test('two companies of one name are two in the history, and the same one keeps its key', async (t) => {
  const { add, speak, tap } = await pc(t);
  const [one, two, twin] = [await add(null, 'One'), await add('company-2', 'Two'), await add('company-3', 'Three')];
  writeFileSync(path.join(twin.dir, 'settings.json'), JSON.stringify({ profile: { name: 'Anna', company: 'Two' } }));
  for (const company of [one, two, twin]) await company.start();
  speak(one);
  for (const target of [two, twin, two]) await one.hear('load', tap(pcLoad, target.company));
  const [again, other, first] = one.notices();
  assert.deepEqual([again, other, first].map((notice) => notice?.company), ['Two', 'Two', 'Two']);
  assert.deepEqual([again!.key === first!.key, other!.key === first!.key, first!.key === two.company], [true, false, false]);
});

for (const removed of [false, true]) test('the company cannot be read once it has answered: ' + (removed ? 'a removal still takes the place back' : 'the add is known all the same'), async (t) => {
  const { add, speak, tap, line, hooks } = await pc(t);
  const [one, two] = [await add(null, 'One'), await add('company-2', 'Two')];
  await one.start();
  await two.start();
  speak(one);
  line.called = ' ';
  const file = path.join(two.dir, DB_FILE);
  hooks.set('Two profiles.handOver done', () => {
    renameSync(file, file + '.away');
    if (removed) line.list = ALONE;
  });
  hooks.set('Two profiles.undoLoad done', () => renameSync(file + '.away', file));
  await one.hear('load', tap(pcLoad, two.company));
  assert.deepEqual(one.kinds(), removed ? ['wait'] : ['wait', 'loaded']);
  assert.deepEqual(one.notices().map(({ company, on, unconfirmed }) => [company, on, unconfirmed]), removed ? [] : [['Two', 'Another device', true]]);
  assert.equal(two.places()[0]?.removedAt !== undefined, removed);
});

test('the company cannot remove the device just now: the same ticket takes the place back on the next try', async (t) => {
  const { add, speak, tap, line, hooks, calls } = await pc(t);
  const [one, two] = [await add(null, 'One'), await add('company-2', 'Two')];
  await one.start();
  await two.start();
  speak(one);
  hooks.set('Two profiles.handOver done', () => { line.list = ALONE; });
  const { company } = two.dev, remove = company.remove.bind(company);
  let tries = 0;
  t.mock.method(company, 'remove', ((...all) => {
    if (!tries++) throw new Error('database is locked');
    return remove(...all);
  }) as typeof remove);
  await one.hear('load', tap(pcLoad, two.company));
  assert.deepEqual([tries, calls.filter((call) => call === 'Two profiles.undoLoad').length], [2, 2]);
  assert.ok(two.places()[0]?.removedAt !== undefined);
  assert.deepEqual([one.kinds(), one.notices()], [['wait'], []]);
});

for (const again of ['another', 'the same']) test(`a request id used again on a new line for ${again} company hides nothing: two notices, and a receipt settles only its own`, async (t) => {
  const { add, speak, tap } = await pc(t);
  const [one, two] = [await add(null, 'One'), await add('company-2', 'Two')];
  await one.start();
  await two.start();
  const id = nonce(), next = again === 'another' ? one : two;
  const open = () => one.notices().map(({ company, unconfirmed }) => [company, !!unconfirmed]);
  speak(one);
  await one.hear('load', tap(pcLoad, two.company, id));
  speak(one);
  await one.hear('load.taken', { id });
  assert.deepEqual(open(), [['Two', true]], 'a receipt from the new line is not for the old one');
  await one.hear('load', tap(pcLoad, next.company, id));
  assert.deepEqual(open(), [[next.name, true], ['Two', true]]);
  await one.hear('load.taken', { id });
  assert.deepEqual(open(), [[next.name, false], ['Two', true]]);
});

test('no room here for one more device: the company that runs writes no place and says how to join instead', async (t) => {
  const { add, speak, tap, line, given, hooks, onDisk } = await pc(t);
  const [one, two] = [await add(null, 'One'), await add('company-2', 'Two')];
  await one.start();
  await two.start();
  speak(one);
  line.full = true;
  let meanwhile: unknown; // the clear "no" would take a notice away again, but a crash before it would leave one
  hooks.set('Two profiles.handOver', () => { meanwhile = onDisk(); });
  await one.hear('load', tap(pcLoad, two.company));
  assert.deepEqual(meanwhile, []);
  assert.deepEqual([one.kinds(), two.places(), given()[0]!.undo], [['wait', 'no'], [], undefined]);
  assert.equal(one.sent[1]!.body.reason, 'accept');
  assert.ok(one.sent[1]!.body.code, 'the ordinary join stays open');
  assert.deepEqual(onDisk(), []);
  line.full = false;
  await one.hear('load', tap(pcLoad, two.company));
  assert.deepEqual([one.kinds().at(-1), two.places().length], ['loaded', 1]);
});

test('a restart of the speaking company ends its tickets; one of the company itself keeps the place', async (t) => {
  const { add, speak, tap, hooks, onDisk } = await pc(t);
  const [one, two] = [await add(null, 'One'), await add('company-2', 'Two')];
  await one.start();
  await two.start();
  speak(one);
  hooks.set('Two profiles.handOver', async () => { await one.start(); speak(one); });
  await one.hear('load', tap(pcLoad, two.company));
  assert.deepEqual([one.kinds(), two.places(), onDisk()], [['wait'], [], []]);
  await one.hear('load', tap(pcLoad, two.company));
  const places = two.places();
  assert.deepEqual([one.kinds(), places.length], [['wait', 'wait', 'loaded'], 1]);
  await two.start();
  await one.hear('load', tap(pcLoad, two.company));
  assert.deepEqual([one.kinds().at(-1), two.places()], ['loaded', places]);
  await one.start();
  assert.deepEqual(one.notices().map(({ company, unconfirmed }) => [company, unconfirmed]), [['Two', true], ['Two', true]],
    'who got the company is known after a restart, although no receipt came');
});
