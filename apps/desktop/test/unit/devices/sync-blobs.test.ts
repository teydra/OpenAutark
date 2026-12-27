// Stored files' bytes between the CEO's PCs (devices/sync/blobs.ts, the root `blobs` of the one file engine): a blob's
// `files` row travels as a unit, its bytes when first needed – pulled from a CEO PC by its sha (op 'blob' of 'sync.file',
// kinds/files.ts servePiece), checked by their hash, never from an employee's PC; B-080: a CEO PC without a live link is
// asked too, and bytes that landed are reported to the file store's arrival listener once. And the data folder watcher's
// tap (root/watcher.ts), which the data files' kind hears: every handed-over path, the app's own writes too.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { existsSync, renameSync, type FSWatcher } from 'node:fs';
import { EventEmitter } from 'node:events';
import os from 'node:os';
import path from 'node:path';
import { WorkforceError } from '../../../src/shared/errors.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { Settings } from '../../../src/shared/model/system.ts';
import { DevicesRepo, type DeviceRecord } from '../../../src/runtime/devices/repo.ts';
import { servePiece } from '../../../src/runtime/devices/sync/kinds/files.ts';
import { putInPlaceSync } from '../../../src/runtime/devices/files/index.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { needBlob, onArrival } from '../../../src/runtime/devices/sync/blobs.ts';
import { settingsPatch } from '../../../src/runtime/devices/sync/settings.ts';
import { deepMerge } from '../../../src/runtime/settings/validate.ts';
import { RootWatcher, type WatchFn } from '../../../src/runtime/root/watcher.ts';
import { ManualClock, memoryDb, recordingBus, silentLog } from './fakes.ts';
import { securityTopics } from '../../../src/runtime/security/topics.ts';

const RESOURCES = path.resolve(import.meta.dirname, '../../../resources');

const record = (id: string, extra: Partial<DeviceRecord> = {}): DeviceRecord => ({
  id, name: id, kind: 'pc', role: 'home', fingerprint: `fp_${id}`, addresses: [], caps: {}, status: 'online', self: false, ...extra,
});

const settingsOf = (name: string, width: number) => ({
  profile: { name }, preferences: { theme: name ? 'dark' : 'system', sidebarWidth: width }, devices: { peer: 'lan', peerPort: width }, pwa: { bind: 'lan' },
}) as unknown as Settings;

type Handlers = Map<string, (params: unknown, from: string) => Promise<unknown>>;

async function makePc(pcs: Map<string, { handlers: Handlers }>, id: string, settings: Settings) {
  const root = await mkdtemp(path.join(os.tmpdir(), `sync-${id}-`));
  const data = path.join(root, 'data');
  const workspace = path.join(root, 'workspace');
  await mkdir(data, { recursive: true });
  await mkdir(workspace, { recursive: true });
  const db = memoryDb();
  const { bus } = recordingBus();
  const repo = new DevicesRepo(db);
  repo.upsert(record(id, { self: true }));
  const handlers = new Map<string, (params: unknown, from: string) => Promise<unknown>>();
  const store = { current: settings };
  const blobs = path.join(data, 'blobs');
  const fileRows = new Set<string>(); // the `files` rows here (blob metadata)
  const s = {
    db, bus, clock: new ManualClock(), log: silentLog, paths: { data, workspace, blobs, resources: RESOURCES },
    files: { get: (fileId: string) => (fileRows.has(fileId) ? { id: fileId } : undefined), path: (fileId: string) => path.join(blobs, fileId.slice(0, 2), fileId.slice(2, 4), fileId) },
    settings: { get: () => store.current, update: (patch: unknown) => { store.current = deepMerge(store.current, patch); bus.emit('settings.updated', store.current); return store.current; } },
    devices: {
      list: () => repo.list(),
      online: (peer: string) => pcs.has(peer),
      call: async (peer: string, method: string, params: unknown) => {
        const target = pcs.get(peer);
        if (!target) throw new WorkforceError('unavailable', 'offline');
        return target.handlers.get(method)!(JSON.parse(JSON.stringify(params)), id);
      },
    },
  } as unknown as RuntimeServices;
  handlers.set('sync.file', (params, from) => servePiece(s, params, from));
  const pc = { id, root, data, workspace, repo, handlers, store, s, fileRows };
  pcs.set(id, pc);
  return pc;
}
type Pc = Awaited<ReturnType<typeof makePc>>;

const settle = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms));
/** Waits until `check` holds (a scan gathers 1 s first; a busy machine adds more), at most 10 s. */
const until = async (check: () => Promise<boolean>) => { for (const end = Date.now() + 10_000; !(await check()) && Date.now() < end;) await settle(10); };


test('the data folder watcher\'s tap hears every handed-over path – the app\'s own writes too – and never stops an owner', async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'sync-tap-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let fire: ((name: string) => void) | undefined;
  const watch: WatchFn = (_target, _options, listener) => {
    fire = (name) => listener('change', name);
    return Object.assign(new EventEmitter(), { close: () => {} }) as unknown as FSWatcher;
  };
  const watcher = new RootWatcher({ root: dir, clock: new ManualClock(), watch, debounceMs: 1, recursive: true });
  const owner: string[] = [];
  const tapped: string[] = [];
  watcher.register('memory', (event) => { owner.push(event.parts?.join('/') ?? '*'); });
  const off = watcher.tap((name, parts) => { tapped.push([name, ...(parts ?? [])].join('/')); });
  watcher.tap(() => { throw new Error('a broken tap'); });
  watcher.start();
  t.after(() => watcher.stop());
  const file = path.join(dir, 'memory', 'a.md');
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, 'written by the app');
  watcher.wrote(file, 'written by the app');
  const event = (name: string) => { fire!(name); watcher.flush(); };

  event('memory/a.md');
  event('logs/runtime.log');
  assert.deepEqual(owner, [], 'the owner skips the app\'s own write');
  assert.deepEqual(tapped, ['memory/a.md'], 'the tap hears it; a path no owner has is not handed over');

  await writeFile(file, 'edited outside');
  event('memory/a.md');
  assert.deepEqual(owner, ['a.md'], 'a broken tap never stops the owner');
  assert.deepEqual(tapped, ['memory/a.md', 'memory/a.md']);

  off();
  event('memory/a.md');
  assert.equal(tapped.length, 2, 'off ends it');
});


test('a stored file\'s bytes come from a CEO PC when first needed – checked by their hash, never from an employee\'s PC', async (t) => {
  const pcs = new Map<string, Pc>();
  const a = await makePc(pcs, 'dev_a', settingsOf('Lena', 300));
  const b = await makePc(pcs, 'dev_b', settingsOf('', 260));
  t.after(async () => { for (const pc of [a, b]) await rm(pc.root, { recursive: true, force: true }); });
  a.repo.upsert(record('dev_b'));
  b.repo.upsert(record('dev_a', { joinedAs: 'ceo' }));
  const bytes = Buffer.from('a picture of Lena');
  const id = createHash('sha256').update(bytes).digest('hex');
  await mkdir(path.dirname(a.s.files.path(id)), { recursive: true });
  await writeFile(a.s.files.path(id), bytes);
  a.fileRows.add(id);
  b.fileRows.add(id); // its row arrived with the rows (tables.ts), its bytes not yet

  assert.equal(await needBlob(b.s, id), true);
  assert.deepEqual(await readFile(b.s.files.path(id)), bytes, 'the bytes are there');
  assert.equal(await needBlob(b.s, id), true, 'there already: no second pull');
  const other = createHash('sha256').update('nobody has this').digest('hex');
  b.fileRows.add(other);
  assert.equal(await needBlob(b.s, other), false, 'no CEO PC has it');
  assert.equal(existsSync(b.s.files.path(other)), false);
  assert.deepEqual(await readdir(path.join(b.s.paths.blobs, 'tmp')), [], 'no part file stays');

  a.repo.upsert(record('dev_b', { personId: 'per_lena000001' })); // now an employee's PC
  await assert.rejects(servePiece(a.s, { op: 'blob', id, offset: 0 }, 'dev_b'), (error: unknown) => error instanceof WorkforceError && error.code === 'forbidden');
});

test('a shared report-output.txt gets the full first-piece wait even when its card is old', async (t) => {
  const pcs = new Map<string, Pc>();
  const a = await makePc(pcs, 'dev_a', settingsOf('Lena', 300));
  const b = await makePc(pcs, 'dev_b', settingsOf('', 260));
  t.after(async () => { for (const pc of [a, b]) await rm(pc.root, { recursive: true, force: true }); });
  a.repo.upsert(record('dev_b'));
  b.repo.upsert(record('dev_a', { joinedAs: 'ceo' }));
  const bytes = Buffer.from('a report saved by a person');
  const id = createHash('sha256').update(bytes).digest('hex');
  await mkdir(path.dirname(a.s.files.path(id)), { recursive: true });
  await writeFile(a.s.files.path(id), bytes);
  a.fileRows.add(id);
  b.fileRows.add(id);
  b.s.db.run('INSERT INTO files (id, name, mime, size, created_at) VALUES (?, ?, ?, ?, ?)',
    [id, 'report-output.txt', 'text/plain', bytes.length, b.s.clock.now() - 4 * 86_400_000]);
  // The holder answers after six seconds. Model the deadline without sleeping or depending on the runner.
  const real = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, 'timeout', (ms: number) => ms <= 6_000 ? AbortSignal.abort() : real(ms));
  const call = b.s.devices.call.bind(b.s.devices);
  b.s.devices.call = async (peer, method, params, signal) => {
    signal?.throwIfAborted();
    return call(peer, method, params, signal);
  };
  assert.equal(await needBlob(b.s, id), true);
  assert.deepEqual(await readFile(b.s.files.path(id)), bytes);
});

test('B-080: a CEO PC without a live link is asked too (devices.call dials it) – a gap in a flapping link no longer ends the pull', async (t) => {
  const pcs = new Map<string, Pc>();
  const a = await makePc(pcs, 'dev_a', settingsOf('Lena', 300));
  const b = await makePc(pcs, 'dev_b', settingsOf('', 260));
  t.after(async () => { for (const pc of [a, b]) await rm(pc.root, { recursive: true, force: true }); });
  a.repo.upsert(record('dev_b'));
  b.repo.upsert(record('dev_a', { joinedAs: 'ceo', status: 'offline' }));
  const asked: string[] = [];
  const devices = b.s.devices as { online(peer: string): boolean; call(peer: string, method: string, params: unknown): Promise<unknown> };
  const call = devices.call.bind(devices);
  devices.online = () => false; // the link is down this moment
  devices.call = (peer, method, params) => { asked.push(peer); return call(peer, method, params); };
  const bytes = Buffer.from('the APK from the notebook');
  const id = createHash('sha256').update(bytes).digest('hex');
  await mkdir(path.dirname(a.s.files.path(id)), { recursive: true });
  await writeFile(a.s.files.path(id), bytes);
  a.fileRows.add(id);
  b.fileRows.add(id);
  assert.equal(await needBlob(b.s, id), true);
  assert.deepEqual(await readFile(b.s.files.path(id)), bytes);
  assert.ok(asked.includes('dev_a'), 'the CEO PC was asked although it was not online');
});

test('B-080 F4: bytes a pull put in place are reported to that file store\'s arrival listener, once', async (t) => {
  const pcs = new Map<string, Pc>();
  const a = await makePc(pcs, 'dev_a', settingsOf('Lena', 300));
  const b = await makePc(pcs, 'dev_b', settingsOf('', 260));
  t.after(async () => { for (const pc of [a, b]) await rm(pc.root, { recursive: true, force: true }); });
  a.repo.upsert(record('dev_b'));
  b.repo.upsert(record('dev_a', { joinedAs: 'ceo' }));
  const heard: string[] = [];
  const elsewhere: string[] = [];
  onArrival(b.s.files, (id) => heard.push(id));
  onArrival(a.s.files, (id) => elsewhere.push(id));
  const bytes = Buffer.from('a dictation recorded on the notebook');
  const id = createHash('sha256').update(bytes).digest('hex');
  await mkdir(path.dirname(a.s.files.path(id)), { recursive: true });
  await writeFile(a.s.files.path(id), bytes);
  a.fileRows.add(id);
  b.fileRows.add(id);
  assert.equal(await needBlob(b.s, id), true);
  assert.deepEqual(heard, [id], 'the media library hears it and probes it');
  assert.equal(await needBlob(b.s, id), true);
  assert.deepEqual(heard, [id], 'already here: no second arrival');
  assert.deepEqual(elsewhere, [], 'another runtime\'s store hears nothing');
});
