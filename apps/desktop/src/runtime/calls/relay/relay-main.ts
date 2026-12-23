// The meeting relay's own process (bundled as app/relay.mjs; relay-process.ts starts it as `ELECTRON_RUN_AS_NODE=1
// <Autark.exe> relay.mjs` when a meeting needs this PC). It is a process of its own for two reasons: a busy runtime must not
// make a meeting's sound stutter, and what strangers send to an open port must not reach the process that holds the
// company's data. This one knows no file, no database and no key but the logins of the running meetings.
// It speaks JSON lines with its parent (protocol.ts) and ends when the parent does, because its input closes then.
// Owns: the process – its orders, its news, its end. Never: a file, a call to another address, or a line in a log.

import { createInterface } from 'node:readline';
import { listen, type Listening } from './sockets.ts';
import { Relay } from './turn.ts';
import type { RelayNews, RelayOrder } from './protocol.ts';

const say = (news: RelayNews) => { process.stdout.write(`${JSON.stringify(news)}\n`); };
const relay = new Relay({ used: (login, client) => say({ at: 'used', login, address: client.address, tcp: client.tcp }) });
/** The first open port; a later order adds an address this PC got meanwhile, on the same port. */
const open: Listening[] = [];

async function follow(order: RelayOrder): Promise<void> {
  if (order.op === 'hold') { relay.hold(order.meeting, order.words); say({ at: 'held', meeting: order.meeting }); return; }
  if (order.op === 'use') { say({ at: 'use', ...relay.use(), lines: open.reduce((sum, each) => sum + each.lines(), 0), cpu: process.cpuUsage().user + process.cpuUsage().system, memory: process.memoryUsage().rss }); return; }
  const known = new Set(open.flatMap((each) => each.addresses));
  const addresses = order.addresses.filter((address) => !known.has(address));
  try {
    if (addresses.length || !open.length) open.push(await listen(relay, { addresses, port: open[0]?.port ?? order.port, tries: open.length ? 1 : undefined, log: (line) => say({ at: 'log', line }) }));
    say({ at: 'open', port: open[0].port, addresses: open.flatMap((each) => each.addresses) });
  } catch (error) {
    say({ at: 'failed', code: (error as NodeJS.ErrnoException)?.code ?? 'error' });
  }
}

process.on('uncaughtException', (error) => { say({ at: 'log', line: `ended by ${error.name}` }); process.exitCode = 1; setImmediate(() => process.exit(1)); });
process.stdout.on('error', () => process.exit(0));
let last = Promise.resolve();
const input = createInterface({ input: process.stdin });
input.on('line', (line) => { const order = JSON.parse(line) as RelayOrder; last = last.then(() => follow(order)); });
input.on('close', () => { for (const each of open) each.stop(); process.exit(0); });
