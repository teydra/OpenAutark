// The AI's tools for synced folders (devices/folders/tools.ts) and the person's calls (rpc/handlers/devices.ts folders.*) over
// the fake mesh with real folders on disk (folders-rig.ts): set up by device number, shown, decided and ended; what an agent
// may not do is refused by the device it would happen on.

import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { folderTools } from '../../../src/runtime/devices/folders/tools.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import type { HandlerContext } from '../../../src/runtime/rpc/table.ts';
import type { FolderView } from '../../../src/shared/model/folders.ts';
import { type Device, calm, code, down, mesh, places, up } from './folders-rig.ts';
import { record } from './sync-net.ts';

const NUMBERS: Record<string, number> = { a: 1, b: 2, c: 3, phone: 4 };
interface Shown {
  folder: string; name: string; devices: Array<{ device: number; name: string; path: string; rests?: string; online?: boolean }>;
  conflictCount?: number; conflicts?: Array<{ path: string; shown: string; versions: Array<{ keep: string; devices: string[]; size: number; changed: string; deleted?: true }> }>; ended?: true;
}

/** The devices with their numbers, as devices.list shows them. */
function numbered(...devices: Device[]): void {
  for (const { pc } of devices) {
    const { list } = pc.h.services.devices;
    pc.h.services.devices.list = () => list().map((one) => ({ ...one, n: NUMBERS[one.id] }));
  }
}
const tool = (device: Device, name: string) => async (args: object = {}) => {
  const ctx = { services: device.pc.h.services, agent: { id: 'agt_1' } } as unknown as ToolContext;
  return (await folderTools.find((one) => one.name === `folders.${name}`)!.run(args as never, ctx)).structured as unknown;
};
const list = async (device: Device) => (await tool(device, 'list')() as { folders: Shown[] }).folders;
const judge = (device: Device, verdict: string) => {
  const asked: string[] = [];
  device.pc.h.services.security = { check: (input: { agentId: string; capability: string; path: string }) => { asked.push(`${input.agentId} ${input.capability} ${input.path}`); return verdict; } } as unknown as RuntimeServices['security'];
  return asked;
};

test('the AI sets a folder up by device number, sees a conflict, decides it and ends the folder; the files stay', async (t) => {
  const { net, all: [a, b] } = mesh(t, 'a', 'b');
  numbered(a, b);
  a.write('plan.md', 'one');
  b.write('other.md', 'was there');
  const made = await tool(a, 'sync')({ name: 'Notes', places: [{ device: 1, path: a.root }, { device: 2, path: b.root }] }) as Shown;
  assert.deepEqual(made.devices.map(({ device, name, path: at }) => [device, name, at]).sort(), [[1, 'a', a.root], [2, 'b', b.root]]);
  await calm(a, b);
  assert.deepEqual(a.tree(), b.tree());
  assert.deepEqual(Object.keys(a.tree()), ['other.md', 'plan.md'], 'two folders with files are joined');

  down(net);
  a.write('plan.md', 'from a');
  b.write('plan.md', 'from b!');
  await calm(a, b);
  up(net);
  await calm(a, b);
  const [shown] = await list(b);
  assert.equal(shown.conflictCount, 1);
  const [{ path: at, shown: token, versions }] = shown.conflicts!;
  assert.deepEqual(versions.map((one) => [one.devices, one.size]).sort(), [[['a'], 6], [['b'], 7]]);
  assert.match(versions[0].changed, /^2026-/);
  await assert.rejects(tool(b, 'settle')({ folder: shown.folder, path: at, shown: 'older', keep: 'both' }), code('conflict'));
  const after = await tool(b, 'settle')({ folder: shown.folder, path: at, shown: token, keep: versions.find((one) => one.devices[0] === 'b')!.keep }) as Shown;
  assert.equal(after.folder, shown.folder);
  await calm(a, b);
  assert.equal(a.read('plan.md'), 'from b!');
  assert.equal((await list(a))[0].conflictCount, undefined);

  assert.deepEqual(await tool(a, 'end')({ folder: shown.folder }), { ok: true, ended: true });
  await calm(a, b);
  assert.deepEqual([await list(a), await list(b)], [[], []]);
  a.write('plan.md', 'alone');
  await calm(a, b);
  assert.deepEqual([a.read('plan.md'), b.read('plan.md'), b.read('other.md')], ['alone', 'from b!', 'was there']);
});

test('a device joins later and leaves alone; the others go on', async (t) => {
  const { all: [a, b, c] } = mesh(t, 'a', 'b', 'c');
  numbered(a, b, c);
  a.write('plan.md', 'one');
  const { folder } = await tool(a, 'sync')({ name: 'Notes', places: [{ device: 1, path: a.root }, { device: 2, path: b.root }] }) as Shown;
  await calm(a, b);
  await tool(b, 'sync')({ folder, places: [{ device: 3, path: c.root }] });
  await calm(a, b, c);
  assert.equal(c.read('plan.md'), 'one');
  const left = await tool(a, 'end')({ folder, onlyDevice: 3 }) as Shown;
  assert.deepEqual(left.devices.map((one) => one.device).sort(), [1, 2]);
  a.write('plan.md', 'two');
  await calm(a, b, c);
  assert.deepEqual([b.read('plan.md'), c.read('plan.md')], ['two', 'one']);
  await assert.rejects(tool(a, 'end')({ folder, onlyDevice: 9 }), code('not_found'));
  await assert.rejects(tool(a, 'end')({ folder, onlyDevice: 3 }), code('not_found'));
});

test('each device judges the path on it for the agent, when a folder is set up and when a conflict is decided', async (t) => {
  const { net, all: [a, b] } = mesh(t, 'a', 'b');
  numbered(a, b);
  const asked = judge(b, 'ask');
  const set = () => tool(a, 'sync')({ name: 'Notes', places: [{ device: 1, path: a.root }, { device: 2, path: b.root }] });
  await assert.rejects(set(), code('forbidden'));
  assert.deepEqual(asked, [`agt_1 write ${path.resolve(b.root)}`]);
  judge(b, 'open');
  await set();
  a.write('plan.md', 'common');
  await calm(a, b);
  down(net);
  a.write('plan.md', 'from a');
  b.write('plan.md', 'from b');
  await calm(a, b);
  up(net);
  await calm(a, b);
  const [{ folder, conflicts }] = await list(a);
  const keep = conflicts![0].versions.find((one) => one.devices[0] === 'b')!.keep;
  const decide = { folder, path: 'plan.md', shown: conflicts![0].shown, keep };
  judge(b, 'closed');
  await assert.rejects(tool(a, 'settle')(decide), code('forbidden'));
  await calm(a, b);
  assert.deepEqual([a.read('plan.md'), b.read('plan.md')], ['from a', 'from b']);
  judge(b, 'open');
  await tool(a, 'settle')(decide);
  await calm(a, b);
  assert.deepEqual([a.read('plan.md'), b.read('plan.md')], ['from b', 'from b']);
});

test('numbers: an unknown one, a removed one and a phone no PC reaches are told apart; a phone goes through the PC that holds it', async (t) => {
  const { all: [a, b] } = mesh(t, 'a', 'b');
  for (const { pc } of [a, b]) pc.repo.upsert(record('phone', { kind: 'phone', role: 'client', name: 'Pixel', status: 'offline' }));
  numbered(a, b);
  const set = (device: number) => tool(a, 'sync')({ name: 'Notes', places: [{ device: 1, path: a.root }, { device, path: 'Documents/Notes' }] });
  await assert.rejects(set(9), code('bad_request'));
  await assert.rejects(set(4), (error: unknown) => code('unavailable')(error) && /Pixel is not connected to a PC/.test(String(error)));
  // b says it holds the phone: b is asked, and answers that the phone is not there.
  a.pc.repo.upsert(record('b', { ...a.pc.repo.get('b')!, caps: { appPhones: ['phone'] } }));
  await assert.rejects(set(4), (error: unknown) => code('unavailable')(error) && /Pixel is not connected to b /.test(String(error)));
  assert.deepEqual(await list(a), []);
});

test("the person's calls show, decide and end the same folders", async (t) => {
  const { net, all: [a, b] } = mesh(t, 'a', 'b');
  const table = createHandlerTable();
  const call = async (device: Device, method: 'folders.list' | 'folders.settle' | 'folders.end', params?: object) =>
    table.get(method)!.handler(params as never, { services: device.pc.h.services, scope: { kind: 'owner', person: true } } as unknown as HandlerContext) as unknown;
  await a.write(' a file .md', 'common').folders.set({ name: 'Notes', places: places(a, b) });
  await calm(a, b);
  down(net);
  a.write(' a file .md', 'from a');
  b.write(' a file .md', 'from b');
  await calm(a, b);
  up(net);
  await calm(a, b);
  const [view] = await call(b, 'folders.list') as FolderView[];
  const [{ path: rel, shown }] = view.conflicts;
  assert.equal(rel, ' a file .md');
  await assert.rejects(async () => call(b, 'folders.settle', { folder: view.id, path: rel, shown }), code('bad_request'));
  await call(b, 'folders.settle', { folder: view.id, path: rel, shown, keep: 'both' });
  await calm(a, b);
  assert.deepEqual(a.tree(), b.tree());
  assert.equal(Object.keys(a.tree()).length, 2);
  await call(b, 'folders.end', { folder: view.id });
  await calm(a, b);
  assert.deepEqual(await call(a, 'folders.list'), []);
});
