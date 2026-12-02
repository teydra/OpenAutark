// The egress gate seen from a child process, as the CLI is one: the public address the gate proved reachable before it
// blocked must not answer, its loopback listener must.
// Owns: these two connection attempts. Never: sends anything over them.

import assert from 'node:assert/strict';
import net from 'node:net';

const external = process.env.AUTARK_FIXTURE_PROBE_IP;
const port = Number(process.env.AUTARK_FIXTURE_PROBE_LOCAL_PORT);
assert.ok(net.isIPv4(external ?? ''), 'no external probe address');
assert.ok(Number.isInteger(port) && port >= 1024 && port <= 65535, 'no loopback probe port');

const reachable = (host, at) => new Promise((resolve) => {
  const socket = net.createConnection({ host, port: at });
  const finish = (ok) => { socket.destroy(); resolve(ok); };
  socket.once('connect', () => finish(true));
  socket.once('error', () => finish(false));
  socket.setTimeout(3500, () => finish(false));
});

assert.equal(await reachable(external, 443), false, 'a child process could reach the external control');
assert.equal(await reachable('127.0.0.1', port), true, 'a child process cannot reach the loopback control');
console.log('Child process: external TCP denied; TCP loopback reachable.');
