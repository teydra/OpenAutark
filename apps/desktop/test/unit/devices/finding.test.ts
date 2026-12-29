// The runtime's one Finder (29.12.2026): off means nothing is dialed, and a way that never stands leaves one line in the log.

import test from 'node:test';
import assert from 'node:assert/strict';
import { AppFinder } from '../../../src/runtime/devices/finding.ts';
import type { WaySpec } from '../../../src/shared/link/find/way.ts';
import { ALL, Net, SECOND, bytes } from '../link/find-net.ts';

const spec = (): WaySpec => ({ root: bytes(32), mine: bytes(32), theirs: bytes(32), takes: ALL, read: () => undefined });

function app(net: Net, on: { is: boolean }): { finding: AppFinder; lines: Record<string, unknown>[]; opened(): number } {
  const lines: Record<string, unknown>[] = [];
  let opened = 0;
  const finding = new AppFinder({
    on: () => on.is,
    open: () => { opened++; return net.finder('pc'); },
    log: { warn: (_message, facts) => { lines.push(facts ?? {}); } },
  });
  return { finding, lines, opened: () => opened };
}

test('off: no way and no line to any relay; on: ways stand; off again: all of them end', async () => {
  const net = new Net();
  const on = { is: false };
  const { finding, opened } = app(net, on);
  let changes = 0;
  finding.onChange(() => { changes++; });
  assert.equal(finding.way(spec()), undefined);
  await net.time.advance(60 * SECOND);
  assert.equal(opened(), 0);
  assert.ok(net.relays.every((relay) => !relay.conns.size && !relay.asked.length));

  on.is = true;
  finding.look();
  finding.look(); // nothing new: nothing happens
  const way = finding.way(spec())!;
  await net.time.advance(5 * SECOND);
  assert.ok(way.stands());
  assert.deepEqual([opened(), changes], [1, 1]);

  let ended = 0;
  way.onEnd(() => { ended++; });
  on.is = false;
  finding.look();
  assert.deepEqual([ended, changes], [1, 2]);
  assert.equal(finding.way(spec()), undefined);
  await net.time.advance(60 * SECOND);
  assert.ok(net.relays.every((relay) => !relay.conns.size));
  finding.stop();
});

test('no relay to be found at: one line after 30 s, the next only after another network', async () => {
  const net = new Net();
  for (const relay of net.relays) relay.down = true;
  const { finding, lines } = app(net, { is: true });
  finding.way(spec());
  finding.way(spec());
  await net.time.advance(29 * SECOND);
  assert.equal(lines.length, 0);
  await net.time.advance(2 * SECOND);
  assert.equal(lines.length, 1);
  assert.ok('open' in lines[0]!);
  finding.renew();
  finding.way(spec());
  await net.time.advance(31 * SECOND);
  assert.equal(lines.length, 2);
  finding.stop();
});