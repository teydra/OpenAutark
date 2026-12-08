// One info line per port-mapping outcome (task 3.1.115, 08.12.2026): an evening on the tunnel left no trace in runtime.log,
// because a try that found no router was silent. The first try and every changed outcome say their result; a renewal with
// the same outcome is counted quietly; never an address or an error text.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loggedPortMap } from '../../../src/runtime/http/portmap-log.ts';
import { PortKeeper, type Mapped } from '../../../src/runtime/http/portmap.ts';
import type { Logger } from '../../../src/runtime/contracts.ts';
import { silentLog } from '../devices/fakes.ts';

const upnp: Mapped = { url: 'http://198.51.100.7:47812', via: 'upnp', lease: 3600, remove: async () => {} };

test('port-mapping lines: first try and each changed outcome; same-outcome renewals counted quietly; no address, no error text', async () => {
  const lines: Array<{ message: string; data?: Record<string, unknown> }> = [];
  const log: Logger = { ...silentLog, info: (message, data) => { lines.push({ message, data }); } };
  let now = 1_000;
  const answers: Array<Mapped | undefined | Error> = [upnp, upnp, upnp, undefined, undefined, new Error('connect EHOSTUNREACH 10.0.0.1:5351')];
  const map = loggedPortMap({ map: async () => { now += 40; const next = answers.shift(); if (next instanceof Error) throw next; return next; } }, () => log, () => now);

  assert.equal((await map.map(47812))?.via, 'upnp', 'what the router answered is passed on');
  await map.map(47812);
  await map.map(47812);
  assert.equal(await map.map(47812), undefined);
  await map.map(47812);
  await assert.rejects(map.map(47812), /EHOSTUNREACH/, 'what it throws is passed on');
  assert.deepEqual(lines.map((line) => line.data), [
    { port: 47812, try: 1, result: 'mapped', via: 'upnp', lease: 3600, ms: 40 },
    { port: 47812, try: 4, result: 'none', ms: 40, renewal: true, quiet: 2 },
    { port: 47812, try: 6, result: 'failed', ms: 40, quiet: 1 },
  ]);
  assert.ok(lines.every((line) => line.message === 'port mapping try'));
  const text = JSON.stringify(lines);
  assert.ok(!text.includes('198.51.100.7') && !text.includes('10.0.0.1') && !text.includes('EHOSTUNREACH'), 'no address and no error text in the log');
});

test('the keeper\'s first try leaves its line even when no router maps the port', async () => {
  const lines: string[] = [];
  const log: Logger = { ...silentLog, info: (message, data) => { lines.push(`${message} ${String(data?.result)}`); } };
  const keeper = new PortKeeper(loggedPortMap({ map: async () => undefined }, () => log), () => {});
  await keeper.start(47812);
  await keeper.stop();
  assert.deepEqual(lines, ['port mapping try none'], 'a PC whose router maps nothing says so once, then waits');
});
