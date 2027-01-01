// Can people outside reach a meeting relay on this PC? Starts the relay alone, the way the app starts it for a meeting
// (src/runtime/calls/relay), with two test logins; no app, no company data. It writes a page; opened on a phone on mobile
// data, that page connects to itself through this PC and shows every way that works. Here a line says who came in from where
// (outside or this network, never an address). Everything closes at the first proof plus ten seconds, at Ctrl+C or after the
// minutes given: the port, the process and the router's mapping, which would also end by itself after ten minutes.
//   <node 24> scripts/meeting-relay-check.mjs [--minutes 5] [--page relay-check.html] [--address 127.0.0.1]
// --address: a dry run at this address, without asking the router or the firewall.
// Ends with 0 reachable from outside, 1 nobody came in from outside, 2 not opened (it says why).
// Where Windows would ask whether this program may listen, it does not open anything and says so.

import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { firewallAsksNobody } from '../src/runtime/calls/relay/firewall.ts';
import { RELAY_LEASE_S, RelayHost } from '../src/runtime/calls/relay/relay-host.ts';
import { RelayProcess } from '../src/runtime/calls/relay/relay-process.ts';
import { Pinhole } from '../src/runtime/http/pinhole.ts';
import { PortMap } from '../src/runtime/http/portmap.ts';

const args = process.argv.slice(2);
const option = (name, otherwise) => { const at = args.indexOf(`--${name}`); return at < 0 ? otherwise : args[at + 1]; };
const minutes = Math.min(30, Math.max(1, Number(option('minutes', '5')) || 5));
const address = option('address');
const page = path.resolve(option('page', 'relay-check.html'));
const say = (line) => console.log(`${new Date().toLocaleTimeString('de-AT')}  ${line}`);
const log = () => ({ info: (line, data) => say(`${line} ${JSON.stringify(data ?? {})}`), warn: (line, data) => say(`${line} ${JSON.stringify(data ?? {})}`), error() {}, debug() {} });

/** What runs in the browser: two connections in the same page that may use nothing but the relay, once per way in. */
async function check(ways, words) {
  const list = document.querySelector('ul');
  const one = async ({ name, url }) => {
    const line = list.appendChild(document.createElement('li'));
    line.textContent = `${name}: trying …`;
    const peers = words.map(({ name: username, word: credential }) => new RTCPeerConnection({ iceServers: [{ urls: [url], username, credential }], iceTransportPolicy: 'relay' }));
    try {
      const [a, b] = peers;
      const gathered = (peer) => new Promise((done) => { peer.onicegatheringstatechange = () => peer.iceGatheringState === 'complete' && done(); setTimeout(done, 9000); peer.onicecandidate = ({ candidate }) => candidate && done(); });
      const channel = a.createDataChannel('check');
      b.ondatachannel = ({ channel: far }) => { far.onmessage = ({ data }) => far.send(data); };
      await a.setLocalDescription(); await gathered(a);
      await b.setRemoteDescription(a.localDescription); await b.setLocalDescription(); await gathered(b);
      await a.setRemoteDescription(b.localDescription);
      await new Promise((done, fail) => { channel.onopen = done; setTimeout(() => fail(new Error('no way in')), 15000); });
      const times = [];
      for (let i = 0; i < 20; i++) { const from = performance.now(); await new Promise((done, fail) => { channel.onmessage = done; channel.send('x'.repeat(1000)); setTimeout(() => fail(new Error('it broke off')), 5000); }); times.push(performance.now() - from); }
      times.sort((x, y) => x - y);
      line.textContent = `${name}: works, ${Math.round(times[10])} ms there and back twice`;
      line.className = 'good';
    } catch (error) { line.textContent = `${name}: ${error.message}`; line.className = 'bad'; }
    for (const peer of peers) peer.close();
  };
  await Promise.all(ways.map(one));
  document.querySelector('p').textContent = document.querySelector('.good') ? 'This phone reaches the PC.' : 'This phone does not reach the PC.';
}

const words = ['a', 'b'].map((who) => ({ name: `check-${who}-${randomBytes(6).toString('hex')}`, word: randomBytes(18).toString('base64url') }));
const proofs = new Set();
let proven;
const outside = new Promise((resolve) => { proven = resolve; });
let outsideNow = false;
const asks = firewallAsksNobody();
const host = new RelayHost({
  log,
  enabled: () => true,
  wanted: () => true,
  firewall: () => (address ? Promise.resolve(true) : asks()),
  start: (events) => new RelayProcess({ ...events, used(login, from, tcp) {
    outsideNow = Boolean(address);
    events.used?.(login, from, tcp); // the relay's own rule for "from outside" answers through `proof`
    const way = `${from.includes(':') ? 'IPv6' : 'IPv4'} over ${tcp ? 'TCP' : 'UDP'}, ${outsideNow ? 'from outside' : 'from this network'}`;
    if (!proofs.has(way)) { proofs.add(way); say(`somebody logged in: ${way}`); }
    if (outsideNow) proven(true);
  } }),
  portmap: (protocol) => new PortMap({ log, lease: RELAY_LEASE_S, protocol, title: 'Autark meeting', spare: 4 }),
  pinhole: (protocol) => new Pinhole({ log, lease: RELAY_LEASE_S, protocol }),
  mapped: () => false,
  proof: { get: () => undefined, set: () => { outsideNow = true; } },
  ...(address ? { testAddress: address } : {}),
});

say('opening the relay …');
const place = await host.hold('check', 'relay-check', words);
if ('no' in place) {
  say({ firewall: 'NOT OPENED: Windows would ask whether this program may listen. Start it with a program that has a firewall rule (Autark.exe with ELECTRON_RUN_AS_NODE=1).', unreachable: 'NOT REACHABLE: no router lets anybody in (UPnP, NAT-PMP and PCP are off, or the provider shares one address among many).' }[place.no] ?? `NOT OPENED: ${place.no}`);
  await host.stop();
  process.exit(2);
}
const ways = place.outside.map((url) => ({ url, name: `${url.includes('[') ? 'IPv6' : 'IPv4'} ${url.endsWith('tcp') ? 'TCP' : 'UDP'}` }));
writeFileSync(page, `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Relay check</title><style>body{font:18px system-ui;margin:24px}.good{color:#080}.bad{color:#b00}</style><p>Checking …</p><ul></ul><script>(${check})(${JSON.stringify(ways)}, ${JSON.stringify(words)})</script>`);
say(`the relay is open: ${ways.map(({ name }) => name).join(', ')}`);
say(`open this page on a phone on mobile data (Wi-Fi off) within ${minutes} minutes: ${page}`);
const renew = setInterval(() => { void host.hold('check', 'relay-check', words); }, 60_000);
const stopped = new Promise((resolve) => { process.once('SIGINT', () => resolve(false)); process.once('SIGTERM', () => resolve(false)); });
const reached = await Promise.race([outside, stopped, new Promise((resolve) => { setTimeout(() => resolve(false), minutes * 60_000); })]);
if (reached) await Promise.race([stopped, new Promise((resolve) => { setTimeout(resolve, 10_000); })]); // the page's other ways
clearInterval(renew);
await host.stop();
say(reached ? `REACHABLE${address ? ' (dry run)' : ' FROM OUTSIDE'}: ${[...proofs].join('; ')}` : 'NOT REACHED: nobody came in from outside');
say('closed: the port, the process and the router\'s mapping');
process.exit(reached ? 0 : 1);
