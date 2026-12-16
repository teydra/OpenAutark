// A PC's own newer save of a data file stays (devices/sync/kinds/files.ts): against a removal that arrives before the
// next scan, against bytes changed under the same size and mtime (a copy that kept its timestamp: the change time tells),
// and a removed folder whose name holds an emoji reports its files gone.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { readPiece } from '../../../src/runtime/devices/files/index.ts';
import { applyLines } from '../../../src/runtime/devices/sync/apply.ts';
import { filesKind, type WatcherTap } from '../../../src/runtime/devices/sync/kinds/files.ts';
import { makePc, Net, OWNER, settle } from './sync-net.ts';
import { until, withFolders, withSettings } from './sync-kinds-rig.ts';

const AT = Date.UTC(2026, 11, 14);
const KEY = 'data:theme.css';
const sha = (text: string) => createHash('sha256').update(text).digest('hex');

/** One receiving PC with the data files' kind; `peer` is the other CEO PC whose lines it is handed. */
async function receiver(t: TestContext) {
  const pc = makePc(new Net(), 'dev_a');
  const folders = withFolders(pc);
  withSettings(pc, { profile: { name: 'Owner' } });
  pc.restart({ files: {}, logins: { homeDir: path.join(folders.root, 'user'), env: {} } });
  t.after(() => { pc.detach(); folders.done(); pc.h.db.close(); });
  await settle();
  const core = pc.sync.core;
  const kind = core.kinds.get('file')!;
  const file = path.join(folders.data, 'theme.css');
  const save = (text: string, mtime: number) => { writeFileSync(file, text); utimesSync(file, mtime / 1000, mtime / 1000); };
  const scan = async () => { const changed: string[] = []; await kind.refresh!((_, key) => changed.push(key)); return changed; };
  const peer = { id: 'dev_b', device: { ...pc.device, n: 2, key: 'key_b' }, user: OWNER };
  const arrive = (state: { sha: string; size: number } | null, l: number) => applyLines(core, [{ k: 'file', id: KEY, l, at: AT, by: peer.id, s: state }], peer, false);
  const text = () => (existsSync(file) ? readFileSync(file, 'utf8') : null);
  return { pc, core, kind, data: folders.data, root: folders.root, file, save, scan, arrive, text };
}

/** Writes other bytes of the same size and puts the old mtime back; only the change time moves (a clock tick later). */
async function copyOver(file: string, text: string): Promise<void> {
  const before = statSync(file);
  do {
    await new Promise((resolve) => setTimeout(resolve, 20));
    writeFileSync(file, text);
    utimesSync(file, before.atime, before.mtime);
  } while (statSync(file).ctimeMs === before.ctimeMs);
  assert.deepEqual([statSync(file).size, statSync(file).mtimeMs], [before.size, before.mtimeMs], 'same size and mtime');
}

test('an arriving removal keeps a file saved here later, and takes an unchanged one', async (t) => {
  const { core, save, scan, arrive, text } = await receiver(t);
  save('blue', AT - 2000);
  await scan();
  save('red', AT + 1000); // saved here after the removal elsewhere, not looked at yet
  assert.deepEqual(await arrive(null, 100), []);
  assert.equal(text(), 'red', 'the later save stays');
  const line = core.feed.get('file', KEY)!;
  assert.equal(Boolean(line.gone), false, 'no tombstone');
  assert.ok(line.l > 100, 'it travels back as a newer change of this PC');

  assert.deepEqual(await arrive(null, line.l + 1), []);
  assert.equal(text(), null, 'an unchanged copy is removed');
  assert.equal(Boolean(core.feed.get('file', KEY)!.gone), true);
});

test('a removed folder with an emoji in its name reports its files gone', async (t) => {
  const { pc, data, scan } = await receiver(t);
  let notify!: Parameters<WatcherTap>[0];
  const watching = filesKind(pc.h.services, { tap: (listener) => { notify = listener; return () => {}; } });
  const gone: string[] = [];
  const off = watching.listen!((_, key, removed) => { if (removed) gone.push(key); });
  t.after(off);
  const folders = ['🚀', 'abc'];
  for (const name of folders) { mkdirSync(path.join(data, 'memory', name), { recursive: true }); writeFileSync(path.join(data, 'memory', name, 'a.md'), 'draft'); }
  await scan();
  for (const name of folders) { rmSync(path.join(data, 'memory', name), { recursive: true }); notify('memory', [name]); }
  await until(() => gone.includes('data:memory/abc/a.md')); // the last one scanned
  assert.deepEqual(gone.sort(), ['data:memory/abc/a.md', 'data:memory/🚀/a.md']);
});

test('bytes changed under the same size and mtime are found; an entry from before is hashed once more', async (t) => {
  const { pc, kind, file, save, scan } = await receiver(t);
  save('blue', AT);
  await scan();
  await copyOver(file, 'teal');
  assert.deepEqual(await scan(), [KEY]);
  assert.equal((kind.read(KEY) as { sha: string }).sha, sha('teal'));
  assert.deepEqual(await scan(), [], 'looked at once');

  const kv = new KvRepo(pc.h.db);
  const { size, mtimeMs } = statSync(file);
  kv.set('sync.files', 'theme.css', { sha: sha('blue'), size, mtime: mtimeMs }, AT); // as an older app stored it
  assert.deepEqual(await scan(), [KEY]);
});

test('a file changed under the same size and mtime while its pull runs stays', async (t) => {
  const { pc, root, file, save, scan, arrive, text } = await receiver(t);
  save('blue', AT - 2000);
  await scan();
  const there = path.join(root, 'there.css');
  writeFileSync(there, 'gold');
  Object.assign(pc.h.services.devices, {
    online: () => true,
    call: async (_peer: string, _method: string, params: { offset: number }) => { await copyOver(file, 'teal'); return readPiece(there, params.offset); },
  });
  assert.deepEqual(await arrive({ sha: sha('gold'), size: 4 }, 100), []);
  assert.equal(text(), 'teal', 'the save during the pull stays');
});
