// Owns: how many places local My ID connections take, from arrival through proof and close. Never: opens a socket.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { NearDoor } from '../../../src/runtime/person/near-door.ts';

function street() {
  const door = new NearDoor();
  let port = 5_000;
  function arrive(address: string) {
    const socket = new EventEmitter();
    return {
      heard: door.arrive(socket, { address, port: ++port }),
      line: (ask = false, take: (source: string) => boolean = () => true) => door.upgrade(socket, ask ? take : undefined),
      prove: () => door.free(socket),
      close: () => socket.emit('close'),
    };
  }
  return arrive;
}

const first = '192.168.1.2';
const next = '192.168.1.3';

test('even while the request is being read, one address has eight places and another has its own', () => {
  const arrive = street();
  const waiting = Array.from({ length: 8 }, () => arrive(first));
  assert.ok(waiting.every((one) => one.heard));
  assert.equal(arrive(first).heard, false);
  assert.equal(arrive('::ffff:' + first).heard, false);
  assert.equal(arrive(next).line(), next);
  waiting[0]!.close();
  assert.equal(arrive(first).line(), first);
  assert.equal(arrive(first).heard, false);
});

test('one place comes back on proof or close, not twice, in either order', () => {
  for (const proofFirst of [true, false]) {
    const arrive = street();
    const firstLine = arrive(first);
    assert.equal(firstLine.line(), first);
    for (let i = 0; i < 7; i++) assert.equal(arrive(first).line(true), first);
    assert.equal(arrive(first).heard, false);
    if (proofFirst) firstLine.prove(); else firstLine.close();
    assert.equal(arrive(first).line(), first);
    if (proofFirst) firstLine.close(); else firstLine.prove();
    assert.equal(arrive(first).heard, false);
    assert.equal(arrive(next).line(), next);
  }
});

test('requests and other lines share 32 places, with at most eight requests altogether', () => {
  const arrive = street();
  const spent: string[] = [];
  const take = (source: string) => { spent.push(source); return true; };
  const quiet = arrive(next);
  assert.equal(quiet.line(true, () => false), undefined);
  quiet.close();
  const asks = Array.from({ length: 8 }, () => arrive(first));
  for (const ask of asks) assert.equal(ask.line(true, take), first);
  const extra = arrive(next);
  assert.equal(extra.line(true, take), undefined);
  assert.deepEqual(spent, Array(8).fill(first), 'only the eight requests with a place counted');
  extra.close();
  for (const address of [next, '192.168.1.4', '192.168.1.5']) {
    for (let i = 0; i < 8; i++) assert.equal(arrive(address).line(), address);
  }
  const another = '192.168.1.6';
  const full = arrive(another);
  assert.equal(full.line(), undefined);
  full.close();
  assert.equal(arrive(another).line(), undefined, 'no extra place came back');
  asks[0]!.close();
  assert.equal(arrive(another).line(true), another);
  assert.equal(arrive(first).line(), undefined, 'all 32 are taken again');
});
