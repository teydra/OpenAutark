// The runtime's real sockets to a relay (29.12.2026): giving up ends them, whatever the other end does.
import assert from 'node:assert/strict';
import net from 'node:net';
import { test } from 'node:test';
import { nodeWorld } from '../../../src/runtime/devices/lines.ts';

const wait = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });

test('a dial that is given up closes its socket although the other end keeps dripping', async () => {
  const taken: net.Socket[] = [];
  const server = net.createServer((socket) => {
    taken.push(socket);
    socket.on('error', () => {});
    // The head of a long TLS record, and then a byte at a time.
    socket.write(Buffer.from([0x16, 0x03, 0x03, 0x3f, 0xff, 0x02]));
    const drip = setInterval(() => { socket.write(Buffer.from([0])); }, 20);
    socket.on('close', () => clearInterval(drip));
  });
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  const { port } = server.address() as net.AddressInfo;
  let closed = 0;
  let opened = false;
  const socket = nodeWorld({ warn: () => {} }).dial(`127.0.0.1:${port}`, { open: () => { opened = true; }, text: () => {}, pong: () => {}, close: () => { closed++; } });
  await wait(300);
  assert.equal(taken[0]?.destroyed, false);
  assert.equal(closed, 0);
  socket.close();
  await wait(300);
  assert.equal(taken[0]!.destroyed, true);
  assert.equal(closed, 1);
  assert.equal(opened, false);
  server.close();
});
