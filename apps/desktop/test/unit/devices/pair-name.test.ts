// The name a PC sends when it pairs (devices/pair-proof.ts, identity.ts, mesh.ts): the other side refuses one over 60 characters
// with "Update Autark on the device that asks.", and trims it before both hash the same info. So what a PC sends must come
// back from parseJoiner unchanged – however long its host name is, also when the long name was stored by an earlier version.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DeviceIdentity, defaultPcName } from '../../../src/runtime/devices/identity.ts';
import { parseJoiner } from '../../../src/runtime/devices/pair-proof.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { ManualClock, fakeHost, memoryDb } from './fakes.ts';
import { makeNode, type Node } from './mesh-nodes.ts';

const LONG = 'build-machine-' + '0123456789'.repeat(6); // 74 characters
/** What the other side reads of this PC's info after the wire. */
const read = (node: Node) => parseJoiner(JSON.parse(JSON.stringify({ ...node.mesh.selfInfo(), kind: 'pc' })));
const never = () => { throw new Error('called'); };

test('a PC with a host name over 60 characters names itself with at most 60, on every system', () => {
  assert.equal(defaultPcName({ platform: 'win32', hostname: () => LONG, scutil: never }), LONG.slice(0, 60));
  assert.equal(defaultPcName({ platform: 'linux', hostname: () => LONG, scutil: never }), LONG.slice(0, 60));
  assert.equal(defaultPcName({ platform: 'darwin', hostname: () => 'Mac.local', scutil: () => `${LONG}\n` }), LONG.slice(0, 60));
  assert.equal(defaultPcName({ platform: 'darwin', hostname: () => `${LONG}.local`, scutil: () => '' }), LONG.slice(0, 60));
});

test('a long name stored by an earlier version is cut at the next start', async () => {
  const db = memoryDb(), host = fakeHost(), clock = new ManualClock();
  const { deviceId } = await DeviceIdentity.load({ db, host, clock, name: 'Desk' });
  new DevicesRepo(db).patch(deviceId, { name: LONG });
  await DeviceIdentity.load({ db, host, clock });
  assert.equal(new DevicesRepo(db).get(deviceId)?.name, LONG.slice(0, 60));
});

test('what a PC sends of itself comes back unchanged: long, cut behind a space, cut inside an emoji', async () => {
  for (const name of [LONG, `${'a'.repeat(59)} and more`, `${'a'.repeat(59)}😀 desk`]) {
    const node = await makeNode(name, 'http://10.0.0.1:1');
    assert.equal(read(node)?.name, node.mesh.selfInfo().name, `as named at the first start: ${name}`);
    node.mesh.rename(node.identity.deviceId, name);
    assert.equal(read(node)?.name, node.mesh.selfInfo().name, `as renamed: ${name}`);
    assert.doesNotMatch(node.mesh.selfInfo().name, /[\uD800-\uDBFF]$/);
  }
});
