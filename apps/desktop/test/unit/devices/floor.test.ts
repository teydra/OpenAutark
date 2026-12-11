// identity-sync P2 (30.11.2026): the version floor – hello and welcome carry the link protocol `p` (and `app`), a side
// without it is protocol 1; a linked PC below the floor keeps an update-only link: it is not online, only the methods
// registered with `floor` pass in either direction, every other call is refused with words that name the PC and its
// version (devices/floor.ts); STATUS.md, Settings › Devices and its Update button say the same. After its update the
// next link is a full one again. The rig is mesh-nodes.ts (`old`: a PC whose handshake carries no `p`).
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LINK_PROTOCOL, clientHello, peerVersionOf, serverWelcome } from '../../../src/shared/link/handshake.ts';
import { generateEd25519, rawPublic, signEd25519 } from '../../../src/runtime/devices/keys.ts';
import { LINK_FLOOR, belowFloor, outdatedText } from '../../../src/runtime/devices/floor.ts';
import { statusLines } from '../../../src/runtime/root/status.ts';
import { deviceHint } from '../../../src/ui/settings/connect-text.ts';
import { rowAction, updateOffered } from '../../../src/ui/settings/device-version.ts';
import type { Device } from '../../../src/shared/model/devices.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { idOf, linkedPair, settle, type Node } from './mesh-nodes.ts';

const signer = (app?: string) => {
  const keys = generateEd25519();
  return { deviceId: 'dev_floor000001', publicKey: rawPublic(keys.publicKey), sign: (data: Uint8Array) => signEd25519(keys.privateKey, data), ...(app ? { app } : {}) };
};

test('the hello and the welcome name the link protocol and the app version; a side that names none is protocol 1', async () => {
  assert.equal(LINK_PROTOCOL, 4, '23.1.110: a synced change carries the picture it was made on');
  assert.equal(LINK_FLOOR, 4, 'this release links fully only with this release or newer');
  const hello = (await clientHello(signer('0.3.24'))).message;
  assert.equal(hello.v, 1, 'the handshake format stays 1: a PC from before still answers it');
  assert.equal(hello.p, LINK_PROTOCOL);
  assert.equal(hello.app, '0.3.24');
  const server = await serverWelcome(signer('0.3.24'), hello);
  assert.deepEqual(server.peer, { p: LINK_PROTOCOL, app: '0.3.24' });
  assert.equal(server.message.p, LINK_PROTOCOL);
  const { p: _p, app: _app, ...old } = (await clientHello(signer())).message;
  assert.deepEqual((await serverWelcome(signer(), old as typeof hello)).peer, { p: 1 }, 'a hello from before');
  assert.deepEqual(peerVersionOf({ p: 3, app: '0.4.0-local.2' }), { p: 3, app: '0.4.0-local.2' });
  assert.deepEqual(peerVersionOf({ p: 'x', app: '<b>' }), { p: 1 }, 'anything else in them is not read');
  assert.equal(belowFloor({ p: 1 }), true);
  assert.equal(belowFloor({ p: 3 }), true, 'a PC before 23.1.110 links only for its update');
  assert.equal(belowFloor({ p: 4 }), false);
  assert.equal(belowFloor(undefined), true);
});

/** Laptop (this release) and Tower – `towerOld`: a PC from before the floor, which Laptop learns from Tower's handshake. */
async function pair(towerOld: boolean): Promise<{ laptop: Node; tower: Node }> {
  const { a: laptop, b: tower } = await linkedPair({ connectOnPair: false });
  tower.old = towerOld;
  laptop.mesh.updateSelf({ caps: { version: '0.3.24' } });
  tower.mesh.updateSelf({ caps: { version: towerOld ? '0.3.21' : '0.3.24' } });
  for (const node of [laptop, tower]) {
    node.mesh.register('echo', async (params) => params, ['ceo']);
    node.mesh.register('system.update', async () => ({ ok: true, status: 'downloading' }), ['ceo'], { floor: true });
  }
  await laptop.mesh.connect(idOf(tower));
  await settle();
  return { laptop, tower };
}

test('a PC below the floor keeps an update-only link: not online, its version named, only the update-only methods pass either way', async () => {
  const { laptop, tower } = await pair(true);
  assert.equal(laptop.mesh.online(idOf(tower)), false, 'not online: no sync, no tools, no takeover through it');
  const row = laptop.mesh.list().find((device) => device.id === idOf(tower))!;
  assert.equal(row.status, 'offline');
  assert.deepEqual(row.outdated, { version: '0.3.21' }, 'its version from its caps (pulled over the update-only link)');
  assert.equal(tower.mesh.online(idOf(laptop)), true, 'the PC from before sees an ordinary link – its own updater hears this PC');
  assert.equal((tower.mesh.list().find((device) => device.id === idOf(laptop))!.caps.version), '0.3.24', 'it learned the newer version: its updater checks now');

  await assert.rejects(laptop.mesh.call(idOf(tower), 'echo', { x: 1 }), (error: WorkforceError) =>
    error.code === 'unavailable' && /Tower runs Autark 0\.3\.21, older than this PC links with/.test(error.message) && error.details?.outdated === '0.3.21');
  await assert.rejects(tower.mesh.call(idOf(laptop), 'echo', { x: 1 }), (error: WorkforceError) =>
    error.code === 'unavailable' && /Laptop \(Autark 0\.3\.24\) links only with an Autark of its release or newer: update Autark on this PC/.test(error.message),
  'what the PC from before hears (its sync, its tools, its agents)');
  await assert.rejects(tower.mesh.call(idOf(laptop), 'nobody.has.this', {}), /update Autark on this PC/, 'an unknown method too');
  assert.deepEqual(await laptop.mesh.call(idOf(tower), 'system.update', {}), { ok: true, status: 'downloading' }, 'Settings › Devices › Update still reaches it');
  assert.equal((await laptop.mesh.call(idOf(tower), 'ping', {}) as { ok?: boolean }).ok, true);
});

test('after its update the next link is a full one again', async () => {
  const { laptop, tower } = await pair(true);
  tower.old = false;
  tower.mesh.updateSelf({ caps: { version: '0.3.24' } });
  laptop.silence?.(); // its update restarts it: the link goes (both ends hear it)
  await settle();
  await laptop.mesh.connect(idOf(tower));
  await settle();
  assert.equal(laptop.mesh.online(idOf(tower)), true);
  assert.equal(laptop.mesh.list().find((device) => device.id === idOf(tower))!.outdated, undefined);
  assert.deepEqual(await laptop.mesh.call(idOf(tower), 'echo', { x: 2 }), { x: 2 });
});

test('two PCs of this release: a full link, nothing outdated', async () => {
  const { laptop, tower } = await pair(false);
  assert.equal(laptop.mesh.online(idOf(tower)), true);
  assert.equal(tower.mesh.online(idOf(laptop)), true);
  assert.deepEqual(await tower.mesh.call(idOf(laptop), 'echo', { y: 1 }), { y: 1 });
});

test('the words: STATUS.md needs you, Settings › Devices names the version and offers Update, devices.list says why', () => {
  const [line] = statusLines({ devices: [{ n: 2, name: 'Tower', kind: 'pc', state: 'outdated', version: '0.3.21' }], problems: [] });
  assert.equal(line.word, 'needs you');
  assert.match(line.reason, /^2 Tower: outdated – runs Autark 0\.3\.21, below the version floor, and links only for its update; update it/);
  assert.match(statusLines({ devices: [{ n: 2, name: 'Tower', kind: 'pc', state: 'outdated', version: '' }], problems: [] })[0].reason, /runs an older Autark/);
  const tower = { id: 'dev_tower', name: 'Tower', kind: 'pc', role: 'home', fingerprint: 'f', addresses: [], caps: { version: '0.3.21' }, status: 'offline', self: false, outdated: { version: '0.3.21' } } as Device;
  assert.equal(deviceHint(tower, () => undefined, () => '12:00'), 'PC · Older Autark 0.3.21 – update it to link');
  const list = [tower, { ...tower, id: 'dev_self', name: 'Laptop', self: true, status: 'online', caps: { version: '0.3.24' }, outdated: undefined } as Device];
  assert.equal(updateOffered(tower, list), true, 'its Update goes over the update-only link');
  assert.equal(rowAction({ ...tower, caps: { ...tower.caps, wakeKey: 'k' } }, list), 'update', 'Update, not Wake: it is running');
  assert.equal(updateOffered({ ...tower, personId: 'pe_1' }, list), false, 'an employee\'s PC updates itself');
  assert.match(outdatedText('Tower', undefined), /^Tower runs an older Autark, older than this PC links with – it links only for its update\. Update Autark on Tower/);
});
