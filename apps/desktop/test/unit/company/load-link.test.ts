// Through RemoteService and real company numbers, not a second implementation of how admission works.
import assert from 'node:assert/strict';
import { createPrivateKey, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { Entries } from '../../../src/shared/person/index.ts';
import { signLoad, type Load } from '../../../src/runtime/person/companies/ask.ts';
import { finishTie, halfTie } from '../../../src/runtime/person/companies/ties.ts';
import { Tickets } from '../../../src/runtime/person/companies/tickets.ts';
import type { AtHome } from '../../../src/runtime/remote/give-load.ts';
import { World } from './rig.ts';

const examples = JSON.parse(readFileSync(new URL('../../link-vectors/person-load-v1.json', import.meta.url), 'utf8'));
const signer = (key: string) => {
  const seed = Buffer.from(examples.keys[key].seed, 'hex');
  const priv = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]), format: 'der', type: 'pkcs8' });
  return (data: Uint8Array) => sign(null, data, priv);
};

for (const { body } of examples.loads as { body: Load }[]) {
  for (const late of [false, true]) test(body.kind + (late ? ': revoked just after the write' : ': one place before the grant, the same place on retry, revoked before the write or removed afterwards'), async () => {
    const world = new World({ realNumbers: true });
    const desk = await world.add('Desk', 'http://127.0.0.1:7011');
    const company = desk.company.keys.pub()!;
    const { person, holder, device, ref, n } = body;
    const signPerson = (bytes: Uint8Array) => signer('person')(bytes).toString('base64url');
    const half = halfTie({ publicKey: Buffer.from(device, 'base64url'), sign: signer('device') }, company, person, ref);
    const tie = finishTie(half, signPerson)!;
    const ask = signLoad({ ...body, company, tie }, signPerson);
    const list: Entries = [
      { t: 'open', root: 'test', key: holder, yes: '', sig: '' },
      { t: 'add', root: 'test', key: person, by: holder, join: '', yes: '', sig: '' },
    ];
    let claim = false;
    let undo: (() => void) | undefined;
    const here: AtHome = {
      request: { ask, n, peer: person },
      read: () => ({ company, me: holder, list, claim: claim || (late && !!desk.numbers.deviceByKey(device)), ties: [] }),
      undoIfRemoved: (row, remove) => {
        assert.equal(desk.numbers.deviceByKey(device)?.n, row.n);
        assert.equal(row.ref, ref);
        undo = remove;
        return 'test';
      },
    };
    desk.findable = false;
    desk.off = true;
    const notNow = await desk.remote.handOver(here);
    assert.ok('reason' in notNow && notNow.reason === 'rights');
    desk.off = false;
    const noRoom = await desk.remote.handOver({ ...here, request: { ...here.request, full: true } });
    assert.ok('reason' in noRoom && noRoom.reason === 'accept' && noRoom.code, 'the ordinary join stays open');
    assert.ok(!desk.numbers.deviceByKey(device), 'no place that nobody could remember');
    const stopped = desk.remote.handOver(here);
    claim = true; // acceptDevice awaits the open key
    await assert.rejects(stopped);
    assert.ok(!desk.numbers.deviceByKey(device));
    claim = false;
    if (late) {
      await assert.rejects(desk.remote.handOver(here), /ended after adding/);
      assert.ok(desk.numbers.deviceByKey(device)?.removedAt !== undefined);
      return;
    }
    const first = await desk.remote.handOver(here);
    assert.ok('grant' in first && first.undo && undo);
    const again = await desk.remote.handOver(here);
    assert.ok('grant' in again && !again.undo);
    assert.equal(desk.numbers.devices().filter((d) => d.key === device).length, 1);
    undo();
    const removed = await desk.remote.handOver(here);
    assert.ok('reason' in removed && removed.reason === 'removed');
  });
}

test('the ticket fits just this company, once, and only while wanted', () => {
  const one = new Tickets<number>();
  const { ticket, taken } = one.offer('company-2', 2, () => true);
  assert.equal(taken(), false);
  assert.throws(() => one.take(ticket, 'company-3'));
  assert.equal(taken(), false);
  assert.equal(one.take(ticket, 'company-2'), 2);
  assert.equal(taken(), true);
  assert.throws(() => one.take(ticket, 'company-2'));
  const gone = one.offer('company-2', 3, () => false);
  assert.throws(() => one.take(gone.ticket, 'company-2'));
  assert.equal(gone.taken(), false);
  const stale = one.keep('company-2', 4, () => true);
  one.clear();
  assert.throws(() => one.take(stale, 'company-2'));
});

test('a ticket to undo is used up only once it is done: a refusal, a wrong company or a failure leaves it', () => {
  const one = new Tickets<number>();
  const ran: number[] = [];
  let allowed = false;
  const ticket = one.keep('company-2', 5, () => allowed);
  const use = (folder = 'company-2') => one.use(ticket, folder, (value) => { ran.push(value); });
  assert.throws(() => use());
  allowed = true;
  assert.throws(() => use('company-3'));
  assert.throws(() => one.use(ticket, 'company-2', () => { throw new Error('busy'); }), /busy/);
  assert.deepEqual(ran, []);
  use();
  assert.throws(() => use());
  assert.deepEqual(ran, [5]);
});
