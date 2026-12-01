// A deletion in the home-project mirror (devices/sync/share-project.ts, share-take.ts) when the messages between the PCs
// arrive in another order than they were sent: the other PC's confirmation of a file reaches this PC only after the file
// was deleted here. Whatever the order, a deleted file ends deleted on both PCs, a file the other PC changed meanwhile
// stays, and the same name made again after the deletion went through travels like any new file.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { SHARE_METHOD } from '../../../src/runtime/devices/sync/share.ts';
import { calm, sharePc, until, type SharePc } from './share-rig.ts';
import { Net, link } from './sync-net.ts';

async function pair(): Promise<{ net: Net; a: SharePc; b: SharePc }> {
  const net = new Net();
  const a = await sharePc(net, 'A', 'A', ['B']);
  const b = await sharePc(net, 'B', 'A', ['B']);
  link(a, b);
  return { net, a, b };
}

const linkUp = async (a: SharePc, b: SharePc) => { await a.share.catchUp(b.id); await b.share.catchUp(a.id); };
const files = async (pc: SharePc) => (await readdir(pc.root, { recursive: true, withFileTypes: true }).catch(() => [])).filter((entry) => entry.isFile())
  .map((entry) => path.relative(pc.root, path.join(entry.parentPath, entry.name)).split(path.sep).join('/')).sort();

/** What `pc` tells the other PC about its files (the 'have' posts) waits here until `release`; its file pulls go on. */
function hold(pc: SharePc): { release(): Promise<void>; held(): number } {
  const devices = pc.h.services.devices as unknown as { call: (peer: string, method: string, params: unknown) => Promise<unknown> };
  const send = devices.call.bind(devices);
  const waiting: Array<() => Promise<unknown>> = [];
  let on = true;
  devices.call = async (peer, method, params) => {
    if (!on || method !== SHARE_METHOD || (params as { op?: string }).op !== 'have') return send(peer, method, params);
    waiting.push(() => send(peer, method, params));
    return { ok: true };
  };
  return { release: async () => { on = false; for (const go of waiting.splice(0)) await go(); }, held: () => waiting.length };
}

/** A and B hold gone.txt; B's lists and confirmation wait, and A deletes the file and its deletion waits too. */
async function deletedBeforeConfirmed() {
  const rig = await pair();
  const { a, b } = rig;
  const fromB = hold(b);
  await a.write('a.txt', 'one');
  await a.write('gone.txt', 'soon gone');
  await linkUp(a, b);
  await until(async () => (await b.read('gone.txt')) === 'soon gone', 'gone.txt on B');
  await calm();
  assert.ok(fromB.held() > 0, 'B has told A nothing yet');
  const fromA = hold(a);
  await rm(path.join(a.root, 'gone.txt'));
  await a.changed('gone.txt');
  assert.ok(fromA.held() > 0, 'the deletion waits');
  return { ...rig, fromA, fromB };
}

test('B confirms a file only after A deleted it: the deletion still ends on both PCs', async () => {
  const { a, b, fromA, fromB } = await deletedBeforeConfirmed();
  await fromB.release();
  await calm();
  await fromA.release();
  await calm();
  assert.equal(existsSync(path.join(a.root, 'gone.txt')), false, 'gone on A');
  assert.equal(existsSync(path.join(b.root, 'gone.txt')), false, 'gone on B');
  assert.deepEqual(await files(a), ['a.txt']);
  assert.deepEqual(await files(b), ['a.txt']);
});

test('the other PC changed the file before it heard of the deletion: the change stays on both PCs', async () => {
  const { a, b, fromA, fromB } = await deletedBeforeConfirmed();
  await b.write('gone.txt', 'changed on B');
  await b.changed('gone.txt');
  await fromB.release();
  await calm();
  await fromA.release();
  await calm();
  assert.equal(await a.read('gone.txt'), 'changed on B');
  assert.equal(await b.read('gone.txt'), 'changed on B');
  assert.deepEqual(await files(a), ['a.txt', 'gone.txt']);
  assert.deepEqual(await files(b), ['a.txt', 'gone.txt']);
});

test('a name made again after the deletion went through travels – with the old content and with a new one', async () => {
  const { a, b } = await pair();
  await a.write('a.txt', 'one');
  await a.write('gone.txt', 'soon gone');
  await linkUp(a, b);
  await until(async () => (await b.read('gone.txt')) === 'soon gone');
  await calm();
  await rm(path.join(a.root, 'gone.txt'));
  await a.changed('gone.txt');
  await until(async () => !existsSync(path.join(b.root, 'gone.txt')), 'the deletion on B');
  await calm();
  await b.write('gone.txt', 'soon gone');
  await b.changed('gone.txt');
  await until(async () => (await a.read('gone.txt')) === 'soon gone', 'the same content made again, on A');
  await calm();
  await rm(path.join(a.root, 'gone.txt'));
  await a.changed('gone.txt');
  await until(async () => !existsSync(path.join(b.root, 'gone.txt')), 'the second deletion on B');
  await calm();
  await b.write('gone.txt', 'a new content');
  await b.changed('gone.txt');
  await until(async () => (await a.read('gone.txt')) === 'a new content', 'the new content on A');
  await calm();
  assert.deepEqual(await files(a), ['a.txt', 'gone.txt']);
  assert.deepEqual(await files(b), ['a.txt', 'gone.txt']);
});

test('a late copy of an old message does not bring a deleted file back', async () => {
  const { net, a, b } = await pair();
  await a.write('a.txt', 'one');
  await a.write('gone.txt', 'soon gone');
  await linkUp(a, b);
  await until(async () => (await b.read('gone.txt')) === 'soon gone');
  await calm();
  await rm(path.join(a.root, 'gone.txt'));
  await a.changed('gone.txt');
  await until(async () => !existsSync(path.join(b.root, 'gone.txt')), 'the deletion on B');
  await calm();
  const old = net.calls.filter((call) => call.from === 'A' && call.method === SHARE_METHOD && JSON.stringify(call.params).includes('"rel":"gone.txt","sha":"'));
  assert.ok(old.length >= 2, 'A told B about the file more than once');
  for (const call of old) await b.share.receive(JSON.parse(JSON.stringify(call.params)), 'A');
  await calm();
  assert.deepEqual(await files(a), ['a.txt']);
  assert.deepEqual(await files(b), ['a.txt']);
});
