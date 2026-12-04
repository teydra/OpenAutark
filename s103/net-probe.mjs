// Outbound reachability probe. Run by the exact executable that gets the block rule (Autark.exe with ELECTRON_RUN_AS_NODE=1)
// and, as the control, by node.exe. It opens TCP connections only; it sends no data and prints no addresses.
// Usage: <node> net-probe.mjs <ip:port | [ipv6]:port> ...
// Prints one JSON line: { loopback: 'ok'|'fail', targets: [{ index, result }] } with result 'connected' | 'blocked:<code>' | 'timeout'.
import net from 'node:net';

const TIMEOUT_MS = 5000;

function connect(host, port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    const done = (result) => { socket.destroy(); resolve(result); };
    socket.setTimeout(TIMEOUT_MS, () => done('timeout'));
    socket.once('connect', () => done('connected'));
    socket.once('error', (error) => done(`blocked:${error.code ?? 'error'}`));
  });
}

function parse(text) {
  const match = /^\[(.+)\]:(\d+)$/.exec(text) ?? /^([^:]+):(\d+)$/.exec(text);
  if (!match) throw new Error('bad target');
  return { host: match[1], port: Number(match[2]) };
}

const server = net.createServer((socket) => socket.end());
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const loopback = (await connect('127.0.0.1', server.address().port)) === 'connected' ? 'ok' : 'fail';
server.close();

const targets = [];
let index = 0;
for (const text of process.argv.slice(2)) {
  const { host, port } = parse(text);
  targets.push({ index: index++, result: await connect(host, port) });
}
process.stdout.write(`${JSON.stringify({ loopback, targets })}\n`);
process.exit(0);
