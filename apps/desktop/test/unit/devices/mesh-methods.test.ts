// Which peer methods wait until the two PCs agree whose they are and with what role (devices/mesh-methods.ts `agree`): those
// only a person's own PCs reach. Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EVERY_LINK, MeshMethods, type LinkKind } from '../../../src/runtime/devices/mesh-methods.ts';

test('while two PCs disagree whose they are, only what every link or an old PC reaches runs', async () => {
  const methods = new MeshMethods();
  const ran: string[] = [];
  const add = (name: string, kinds?: readonly LinkKind[], options?: { floor?: boolean }) => methods.register(name, async () => { ran.push(name); return name; }, kinds, options);
  add('tools.call');
  add('feed.pull', EVERY_LINK);
  add('device.bye', ['ceo', 'employer'], { floor: true });
  const call = async (name: string) => methods.resolve(name, () => 'ceo', false, () => new Error('too old'))!({}, 'dev_other', new AbortController().signal);

  let agreed = false;
  methods.agree = async (from) => { assert.equal(from, 'dev_other'); if (!agreed) throw new Error('not agreed'); };
  await assert.rejects(call('tools.call'), /not agreed/);
  await call('feed.pull');
  await call('device.bye');
  assert.deepEqual(ran, ['feed.pull', 'device.bye']);
  agreed = true;
  await call('tools.call');
  assert.deepEqual(ran, ['feed.pull', 'device.bye', 'tools.call']);
});
