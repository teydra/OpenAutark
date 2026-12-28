// A device already on hold stays so until confirmed, whichever PC answers the request.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { heldDevice, setHolds } from '../../../src/runtime/company/rules.ts';
import { grantFor } from '../../../src/runtime/remote/accept.ts';
import { acceptOn, settle, World } from './rig.ts';
import { companyOf } from './outsiders.ts';

for (const relay of [false, true]) {
  test(`a held PC waits after the code is typed ${relay ? 'on another PC' : 'on the holder'}`, async () => {
    const world = new World({ realNumbers: true });
    const holder = await world.add('Desk', 'http://10.0.0.1:47812');
    await settle();
    let answer = holder;
    if (relay) {
      answer = await world.add('Laptop', 'http://10.0.0.2:47812', { setUp: false });
      await world.ask(answer, holder.company.ids().myId!);
      await acceptOn(holder, holder.remote.state().incoming[0].id);
      await settle(20);
      answer.findable = false;
      answer.remote.refresh();
    }
    const pc = await world.add('Office', 'http://10.0.0.3:47812', { setUp: false });
    await world.ask(pc, holder.company.ids().myId!);
    await settle();
    const row = answer.remote.state().incoming[0];
    assert.equal(Boolean(row.via), relay);
    const key = pc.company.selfKey, ref = pc.identity.deviceId;
    holder.numbers.put({ list: 'devices', entry: {
      key, ref, n: 3, user: holder.numbers.self()!.user, name: pc.name, kind: 'pc', commOnly: false, addedAt: holder.clock.now(),
    } });
    setHolds(holder.numbers, new Map([[key, { ref }]]));
    assert.ok(heldDevice(holder.numbers, key));
    await acceptOn(answer, row.id);
    await settle(24);
    assert.equal(pc.remote.state().outgoing?.status, 'declined');
    assert.match(pc.remote.state().outgoing?.reason ?? '', /on hold/);
    assert.equal(pc.company.keys.pub(), undefined);
    assert.ok(heldDevice(holder.numbers, key));
  });
}

test('a second copy of an answer waits too; no new grant until the hold ends', async () => {
  const [a, b] = await companyOf('Laptop');
  const key = b.company.selfKey, ref = b.identity.deviceId;
  const again = () => grantFor({ db: a.db, company: a.company, numbers: () => a.numbers, companyName: () => 'Shop' }, key, ref);
  assert.ok(again());
  setHolds(a.numbers, new Map([[key, { ref }]]));
  assert.throws(again, /on hold/);
  setHolds(a.numbers, new Map());
  assert.ok(again());
});
