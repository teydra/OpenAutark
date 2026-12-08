// One info line per port-mapping try (task 3.1.115, 08.12.2026): an evening on the tunnel left no trace in runtime.log,
// because a try that found no router was silent. Every try – first and renewal – says its result, never an address.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loggedPortMap } from '../../../src/runtime/http/portmap-log.ts';
import { PortKeeper, type Mapped } from '../../../src/runtime/http/portmap.ts';
import type { Logger } from '../../../src/runtime/contracts.ts';
import { silentLog } from '../devices/fakes.ts';

test('every port-mapping try is one info line: mapped (way, lease), none or failed, with its time and no address', async () => {
  const lines: Array<{ message: string; data?: Record<string, unknown> }> = [];
  const log: Logger = { ...silentLog, info: (message, data) => { lines.push({ message, data }); } };
  let now = 1_000;
  const answers: Array<Mapped | undefined | Error> = [
    { url: 'http://198.51.100.7:47812', via: 'upnp', lease: 3600, remove: async () => {} },
    undefined,
    new Error('socket closed'),
  ];
  const map = loggedPortMap({ map: async () => { now += 40; const next = answers.shift(); if (next instanceof Error) throw next; return next; } }, () => log, () => now);

  assert.equal((await map.map(47812))?.via, 'upnp', 'what the router answered is passed on');
  assert.equal(await map.map(47812), undefined);
  await assert.rejects(map.map(47812), /socket closed/);
  assert.deepEqual(lines, [
    { message: 'port mapping try', data: { port: 47812, try: 1, result: 'mapped', via: 'upnp', lease: 3600, ms: 40 } },
    { message: 'port mapping try', data: { port: 47812, try: 2, result: 'none', ms: 40 } },
    { message: 'port mapping try', data: { port: 47812, try: 3, result: 'failed', error: 'socket closed', ms: 40 } },
  ]);
  assert.ok(!JSON.stringify(lines).includes('198.51.100.7'), 'no outside address in the log');
});

test('the keeper\'s renewals are tries too: each one leaves its line', async () => {
  const lines: string[] = [];
  const log: Logger = { ...silentLog, info: (message, data) => { lines.push(`${message} ${String(data?.result)}`); } };
  const keeper = new PortKeeper(loggedPortMap({ map: async () => undefined }, () => log), () => {});
  await keeper.start(47812);
  await keeper.stop();
  assert.deepEqual(lines, ['port mapping try none'], 'a PC whose router maps nothing says so once, then waits');
});
