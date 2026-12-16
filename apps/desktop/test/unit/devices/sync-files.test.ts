// The data files' manifest as units of the version-vector sync (devices/sync/kinds/files.ts, the root `data` of the one
// file engine), on the rig's devices with temporary data folders: the synced roots arrive whole (and nothing else), a
// removal travels as a tombstone, a change the data folder's watcher hands over goes at once; a security text goes out
// only while it is the text the app accepted, its entry is the hash of that very text and only that text is served;
// where Windows refuses the rename the pulled file is copied over the target; a pull that failed is answered as failed and
// comes again (the engine's retry); a file saved here while its pull ran stays and goes back; the same bytes written again
// later are no new version.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { existsSync, type FSWatcher } from 'node:fs';
import { mkdir, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { servePiece } from '../../../src/runtime/devices/sync/kinds/files.ts';
import { securityTopics } from '../../../src/runtime/security/topics.ts';
import { RootWatcher, type WatchFn } from '../../../src/runtime/root/watcher.ts';
import { link, makePc, Net, settle, unitCalls, type Pc } from './sync-net.ts';
import { until, withFolders, withSettings } from './sync-kinds-rig.ts';

type FilePc = Pc & { data: string; workspace: string; logs: unknown[]; done(): void; move?: (from: string, to: string) => void };

/** A device with a data folder and a workspace, the data files' kind on (`tap`: the data folder watcher's; `move`: the rename a pull ends with). */
function withData(net: Net, id: string, tap?: (listener: (name: string, parts?: readonly string[]) => void) => () => void): FilePc {
  const pc = makePc(net, id) as FilePc;
  const folders = withFolders(pc);
  withSettings(pc, { profile: { name: id } });
  const logs: unknown[] = [];
  Object.assign(pc.h.services, { log: { debug() {}, info: (...args: unknown[]) => logs.push(args), warn: (...args: unknown[]) => logs.push(args), error: (...args: unknown[]) => logs.push(args) } });
  Object.assign(pc, { logs });
  Object.assign(pc, { data: folders.data, workspace: folders.workspace, done: folders.done });
  const restart = pc.restart;
  pc.restart = (kinds = { files: { tap, move: (from: string, to: string) => (pc.move ?? defaultMove)(from, to) } }) => restart({ ...kinds, logins: { homeDir: path.join(folders.root, 'user'), env: {} } });
  pc.restart();
  return pc;
}
let defaultMove: (from: string, to: string) => void = () => { throw new Error('unset'); };
import('node:fs').then((fs) => { defaultMove = (from, to) => fs.renameSync(from, to); });

const put = async (base: string, rel: string, text: string, when?: Date) => {
  const file = path.join(base, ...rel.split('/'));
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, text);
  if (when) await utimes(file, when, when);
};
const read = (base: string, rel: string) => readFile(path.join(base, ...rel.split('/')), 'utf8').catch(() => undefined);
const settled = async () => { for (let i = 0; i < 4; i++) await settle(); };
const OLD = new Date(2026, 0, 1);

test('synced roots arrive whole, a removal follows, a watcher tap sends a change at once', async (t) => {
  const net = new Net();
  let fire: ((name: string) => void) | undefined;
  const watch: WatchFn = (_target, _options, listener) => { fire = (name) => listener('change', name); return Object.assign(new EventEmitter(), { close: () => {} }) as unknown as FSWatcher; };
  let watcher: RootWatcher | undefined;
  const a = withData(net, 'dev_a', (listener) => watcher?.tap(listener) ?? (() => {}));
  watcher = new RootWatcher({ root: a.data, clock: a.h.clock, watch, debounceMs: 1, recursive: true }); // the data folder's watcher, without the OS
  watcher.register('memory', () => {});
  watcher.start();
  a.restart(); // its sync hears the watcher's tap now
  const b = withData(net, 'dev_b');
  t.after(() => { watcher!.stop(); a.done(); b.done(); });
  await put(a.data, 'agents/ag_1/SYSTEM.md', '# Mara\nWrites.');
  await put(a.data, 'memory/notes/a.md', 'first note');
  await put(a.data, 'theme.css', ':root { --accent: teal; }');
  await put(a.workspace, 'skills/report/SKILL.md', '# Report');
  await put(a.data, 'agents/README.md', 'generated map');
  await put(a.data, 'connectors/status.json', '{}');
  await put(a.data, 'logs/runtime.log', 'never');
  link(a, b);
  await until(async () => (await Promise.all([read(b.workspace, 'skills/report/SKILL.md'), read(b.data, 'theme.css'), read(b.data, 'memory/notes/a.md'), read(b.data, 'agents/ag_1/SYSTEM.md')])).every((text) => text !== undefined));
  assert.equal(await read(b.data, 'agents/ag_1/SYSTEM.md'), '# Mara\nWrites.');
  assert.equal(await read(b.data, 'memory/notes/a.md'), 'first note');
  assert.equal(await read(b.data, 'theme.css'), ':root { --accent: teal; }');
  assert.equal(await read(b.workspace, 'skills/report/SKILL.md'), '# Report');
  for (const rel of ['agents/README.md', 'connectors/status.json', 'logs/runtime.log']) assert.equal(existsSync(path.join(b.data, rel)), false, rel);

  await put(a.data, 'memory/notes/b.md', 'second note');
  fire!('memory/notes/b.md');
  watcher.flush();
  await until(async () => await read(b.data, 'memory/notes/b.md') !== undefined); // the scan gathers 1 s; a busy machine adds more
  assert.equal(await read(b.data, 'memory/notes/b.md'), 'second note', 'a change the watcher hands over goes at once');

  await rm(path.join(a.data, 'memory/notes/a.md'));
  fire!('memory/notes/a.md');
  watcher.flush();
  await until(() => !existsSync(path.join(b.data, 'memory/notes/a.md')));
  assert.equal(existsSync(path.join(b.data, 'memory/notes/a.md')), false, 'the removal travels (a tombstone, gone once both devices passed it)');
});

test('FX1 H5 and REVIEW-2 12: a security text goes out only while it is the app\'s accepted text, its entry hashes that text, only that text is served', async (t) => {
  const net = new Net();
  const a = withData(net, 'dev_a');
  const b = withData(net, 'dev_b');
  t.after(() => { a.done(); b.done(); });
  await put(a.data, 'security/trust/publish.md', 'I post drafts only.\n');
  const topics = securityTopics(a.h.services); // the first look: what is there is accepted
  await put(a.data, 'security/trust/general.md', 'Ask me about everything.\n'); // an edit nobody looked at yet
  link(a, b);
  await until(async () => await read(b.data, 'security/trust/publish.md') !== undefined);
  assert.equal(await read(b.data, 'security/trust/publish.md'), 'I post drafts only.\n');
  assert.equal(existsSync(path.join(b.data, 'security/trust/general.md')), false, 'not the app\'s text yet');
  assert.equal(new KvRepo(a.h.db).get<{ sha: string }>('sync.files', 'security/trust/publish.md')?.sha, createHash('sha256').update('I post drafts only.\n').digest('hex'));

  topics.reconcile(); // Trust AI mode takes a Trust text over
  a.sync.core.online(b.id); // the next link-up looks at every root again
  await until(async () => await read(b.data, 'security/trust/general.md') !== undefined);
  assert.equal(await read(b.data, 'security/trust/general.md'), 'Ask me about everything.\n');
  assert.equal(securityTopics(b.h.services).isAccepted('security/trust/general.md', 'Ask me about everything.'), true, 'accepted where it landed');

  const piece = await servePiece(a.h.services, { op: 'get', rel: 'security/trust/publish.md', offset: 0 }, 'dev_b') as { data: string };
  assert.ok(piece.data, 'the accepted text is served');
  await writeFile(path.join(a.data, 'security/trust/publish.md'), 'I post everything.\n'); // an edit landing after the look
  await assert.rejects(servePiece(a.h.services, { op: 'get', rel: 'security/trust/publish.md', offset: 0 }, 'dev_b'), (error: unknown) => error instanceof WorkforceError && error.code === 'not_found');
});

test('where Windows refuses the rename the pulled file is copied over; a pull that failed comes again by itself', async (t) => {
  const net = new Net();
  const a = withData(net, 'dev_a');
  const b = withData(net, 'dev_b');
  t.after(() => { a.done(); b.done(); });
  await put(a.data, 'agents/ag_1/agent.json', '{"name":"Mara"}');
  let refusals = 1;
  b.move = (from, to) => {
    if (refusals-- > 0) throw Object.assign(new Error('ENOSPC: no space left on device, rename'), { code: 'ENOSPC' }); // the first pull fails
    throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' }); // then the rename is refused: the copy works
  };
  link(a, b);
  await until(async () => await read(b.data, 'agents/ag_1/agent.json') !== undefined);
  assert.equal(await read(b.data, 'agents/ag_1/agent.json'), '{"name":"Mara"}', 'the engine sent it again, and the copy put it in place');
  assert.deepEqual((await readdir(path.join(b.data, 'agents/ag_1'))).filter((name) => name.endsWith('.tmp')), [], 'no temp file stays');
  await settled();
  assert.deepEqual(new KvRepo(b.h.db).get<{ retry: unknown[] }>('sync.pos', 'dev_a')?.retry, [], 'nothing left to ask for again');
});

test('B-087: a file saved here while its pull ran stays and goes back; the same bytes written again later are no new version', async (t) => {
  const net = new Net();
  const a = withData(net, 'dev_a');
  const b = withData(net, 'dev_b');
  t.after(() => { a.done(); b.done(); });
  await put(a.data, 'agents/ag_1/agent.json', '{"name":"Mara"}');
  await put(b.data, 'agents/ag_1/agent.json', '{}', OLD);
  b.restart(); // B's own file is stamped from before the sync
  link(a, b);
  await until(async () => await read(b.data, 'agents/ag_1/agent.json') === '{"name":"Mara"}');
  assert.equal(await read(b.data, 'agents/ag_1/agent.json'), '{"name":"Mara"}', `both from before the sync: the older PC's wins – ${JSON.stringify(b.logs).slice(0, 600)}`);

  // B saves (its watcher has not looked yet) while A's change is on its way: B's file stays – the later writer – and goes back.
  await writeFile(path.join(b.data, 'agents/ag_1/agent.json'), '{"name":"Mara on B"}');
  await put(a.data, 'agents/ag_1/agent.json', '{"name":"Mara on A"}', OLD);
  a.sync.core.online(b.id); // A's link-up looks again and sends its change; B finds its own save first
  await until(async () => await read(a.data, 'agents/ag_1/agent.json') === '{"name":"Mara on B"}');
  assert.equal(await read(b.data, 'agents/ag_1/agent.json'), '{"name":"Mara on B"}', 'the save here stays');
  assert.equal(await read(a.data, 'agents/ag_1/agent.json'), '{"name":"Mara on B"}', 'and went back');

  const before = unitCalls(net, 'file').length;
  await writeFile(path.join(a.data, 'agents/ag_1/agent.json'), '{"name":"Mara on B"}'); // the same bytes again, later
  a.sync.core.online(b.id);
  await settled();
  assert.equal(unitCalls(net, 'file').length, before, 'no new version');
});
