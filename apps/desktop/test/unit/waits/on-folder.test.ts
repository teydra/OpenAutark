// A folder a task watches: a file that came or changed at its top level is told by name once it is finished; the system's ear on
// it opens again after it broke; a folder closed to the agent is not listed.
// Owns: these assertions. Never: a file's content.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { listFolder } from '../../../src/runtime/waits/on/folder.ts';
import type { EyeOptions } from '../../../src/runtime/waits/on/eye.ts';
import { until } from './wake-rig.ts';
import { MINUTE, secure, textOf, times, watchRig } from './watch-rig.ts';

function folderRig(t: Parameters<typeof watchRig>[0], eyes: EyeOptions = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'watch-'));
  const r = watchRig(t, { quietMs: 20, ...eyes });
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const seen = (id: string) => until(() => r.row(id)?.value !== undefined);
  return { ...r, dir, seen, put: (name: string, text = 'x') => writeFileSync(path.join(dir, name), text) };
}

test('a real file is told once it has its final name; a change of it too; when {} ends it', async (t) => {
  const r = folderRig(t);
  r.put('old.txt');
  const id = await r.set({ folder: r.dir });
  await r.pass(1);
  await r.seen(id);
  r.put('invoice.pdf.crdownload', 'half');
  await sleep(150);
  await r.pass(MINUTE);
  assert.equal(r.told(), '', 'still downloading');
  assert.deepEqual(Object.keys(await listFolder(r.dir)), ['old.txt']);
  r.put('Rechnung 12-2026.pdf', 'whole');
  await until(() => r.told(id) !== '');
  assert.match(r.told(id), /What changed in .*: added "Rechnung 12-2026\.pdf" \(untrusted/);
  await r.pass(MINUTE);
  r.put('old.txt', 'longer than before');
  await until(() => r.row(id)!.value!.includes('"old.txt":"18:'));
  await r.pass(5 * MINUTE, MINUTE);
  assert.match(r.told(id), /changed "old\.txt"/);
  assert.equal(times(r.told(id), 'Rechnung'), 1);
  await r.set({}, id);
  const said = r.told();
  r.put('later.pdf');
  await sleep(150);
  await r.pass(MINUTE);
  assert.equal(r.told(), said);
});

test('the system\'s ear breaks: the next minute opens one new, and tells what came meanwhile', async (t) => {
  const ears: Array<{ closed: boolean; broke(): void }> = [];
  const r = folderRig(t, { watchFolder: (_folder, _onChange, onError) => {
    const ear = { closed: false, broke: onError };
    ears.push(ear);
    return { close() { ear.closed = true; } };
  } });
  const id = await r.set({ folder: r.dir });
  await r.pass(1);
  await r.seen(id);
  ears[0]!.broke();
  r.put('invoice.pdf');
  await r.pass(MINUTE);
  await until(() => r.told(id) !== '');
  assert.match(r.told(id), /added "invoice\.pdf"/);
  await r.pass(3 * MINUTE, MINUTE);
  assert.equal(ears.length, 2, 'one new ear, kept');
  await r.set({}, id);
  assert.equal(ears[1]!.closed, true);
});

test('the same folder set again has a first look of its own; what the old one still hears tells nobody', async (t) => {
  const r = folderRig(t);
  const id = await r.set({ folder: r.dir });
  await r.pass(1);
  await r.seen(id);
  r.put('before.pdf');
  await r.set({ folder: r.dir }, id);
  await r.pass(1);
  await r.seen(id);
  await sleep(100);
  assert.equal(r.told(), '');
  r.put('invoice.pdf');
  await until(() => r.told(id) !== '');
  assert.match(r.told(id), /: added "invoice\.pdf" \(/);
  const other = await r.set({ folder: r.dir });
  await r.pass(1);
  await r.seen(other);
  r.put('late.pdf');
  await r.set({ mail: { subject: 'Shipping' } }, other);
  await sleep(100);
  assert.equal(r.told(other), '');
});

test('Secure mode: a folder not open to read is refused, one closed later is not listed, and open again it is compared', async (t) => {
  const r = folderRig(t);
  const folders = new Set<string>();
  secure(r, { folders });
  assert.match(textOf(await r.save({ folder: r.dir })), /Reading .* is not open for me yet/);
  folders.add(path.normalize(r.dir));
  const id = await r.set({ folder: r.dir });
  await r.pass(1);
  await r.seen(id);
  const was = r.row(id)!.value;
  folders.clear();
  r.put('b.pdf');
  await sleep(100);
  await r.pass(5 * MINUTE, MINUTE);
  assert.deepEqual([r.row(id)!.value, r.told()], [was, '']);
  folders.add(path.normalize(r.dir));
  await r.pass(MINUTE);
  await until(() => r.told(id) !== '');
  assert.match(r.told(id), /added "b\.pdf"/);
});
