// The company of the interop test (RealPcInteropTests.swift, Tools/interop-linux.sh): the REAL meeting server (services/remote-relay)
// and the REAL headless runtime of apps/desktop (app/runtime-cli.mjs with the fake engine), started the way
// apps/desktop/test/e2e/hosted-iphone.test.mjs starts them for the iPhone web app. It prints the person's My ID (the code the Swift phone
// enters; AUTARK_LINK_CODE=company: the Company ID), accepts the phone's request the way the person does (remote.decide with the code the
// phone shows) and logs what the runtime sees (the request, the phone listed among the devices, messages in its chat). Nothing under apps/desktop
// is changed: the harness only imports its test helpers and talks to the runtime over its RPC (the owner token runtime-cli printed).
// --bridge <port>: the Swift phone runs in WSL, which may not reach the Windows host (NAT and its firewall) while the host reaches WSL
// (localhost forwarding) – the harness then keeps a few idle connections to 127.0.0.1:<port> (interop-linux.sh's forwarder in WSL);
// the first byte on one means "a phone connected there": it is joined to the meeting server and both ways are piped.
//
// usage: node link-pc.mjs <checkout-root> <out-dir> [--bridge <port>]
//   <checkout-root> holds apps/desktop (built: `node scripts/build.mjs --only cli,ui`) and services/remote-relay.
//   <out-dir>/pc.log   one JSON line per event: ready {relay, code, companyId, myId, chatId}, request, accepted, phone-listed, message …
//   <out-dir>/typed-code the test writes the digits the phone shows into it: the harness types them on the PC and removes the file
//   <out-dir>/stop     when it appears (or on SIGTERM), everything stops and the runtime's data folder goes.
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = path.resolve(process.argv[2] ?? '');
const out = path.resolve(process.argv[3] ?? '');
if (!process.argv[2] || !process.argv[3]) { console.error('usage: node link-pc.mjs <checkout-root> <out-dir> [--bridge <port>]'); process.exit(2); }
const bridgeAt = process.argv.indexOf('--bridge');
const bridgePort = bridgeAt > 0 ? Number(process.argv[bridgeAt + 1]) : 0;
mkdirSync(out, { recursive: true });
const logFile = path.join(out, 'pc.log');
rmSync(logFile, { force: true });
rmSync(path.join(out, 'stop'), { force: true });
const typedFile = path.join(out, 'typed-code');
rmSync(typedFile, { force: true });
const say = (event, data = {}) => { const line = JSON.stringify({ at: new Date().toISOString().slice(11, 23), event, ...data }); appendFileSync(logFile, line + '\n'); console.log(line); };

const desktop = path.join(root, 'apps', 'desktop');
const lib = (name) => import(pathToFileURL(path.join(desktop, 'test', 'e2e', 'lib', name)).href);
const { startRuntime } = await lib('runtime-client.mjs');
const { startMeeting, useMeeting, until } = await lib('hosted-phone.mjs');

const meeting = await startMeeting();
const meetingPort = Number(new URL(meeting.url).port);
say('relay', { url: meeting.url });
const runtime = await startRuntime({ appRoot: desktop });
const owner = runtime.client;
say('runtime', { port: runtime.port });
await useMeeting(owner, meeting.url);
const self = await until(async () => { const s = (await owner.call('remote.state')).self; return s.myId && s.companyId ? s : undefined; }, 'the Company ID and My ID', 60_000);
const agent = (await owner.call('agents.list'))[0];
const chat = await owner.call('chats.create', { title: 'Vom Linux-Telefon', agentIds: [agent.id] });
const code = process.env.AUTARK_LINK_CODE === 'company' ? self.companyId : self.myId;

// the reverse bridge for a phone in WSL (see the header)
let stopping = false;
if (bridgePort) {
  let idle = 0;
  const open = () => {
    if (stopping) return;
    idle += 1;
    const side = net.connect(bridgePort, '127.0.0.1');
    let joined = false;
    side.on('data', (chunk) => {
      if (joined) return;
      joined = true;
      idle -= 1;
      side.pause();
      const relay = net.connect(meetingPort, '127.0.0.1', () => {
        if (chunk.length > 1) relay.write(chunk.subarray(1)); // the first byte is the bridge's "go"
        side.pipe(relay); relay.pipe(side); side.resume();
      });
      relay.on('error', () => side.destroy());
      relay.on('close', () => side.destroy());
      side.on('close', () => relay.destroy());
      open();
    });
    side.on('error', () => { /* 'close' follows */ });
    side.on('close', () => { if (!joined) { idle -= 1; setTimeout(open, 500); } }); // the forwarder is not up yet, or went: again
  };
  for (let i = 0; i < 4; i++) open();
  say('bridge', { port: bridgePort, meetingPort });
}

say('ready', { relay: meeting.url, code, companyId: self.companyId, myId: self.myId, chatId: chat.id });

const finish = async (why) => {
  if (stopping) return;
  stopping = true;
  say('stopping', { why });
  try { await runtime.stop(); } catch { /* gone */ }
  await meeting.stop();
  setTimeout(() => process.exit(0), 500).unref();
};
process.on('SIGTERM', () => void finish('SIGTERM'));
process.on('SIGINT', () => void finish('SIGINT'));
const deadline = Date.now() + 20 * 60_000;
/** The digits the phone shows, once the test has written them; in no log line. */
const typedCode = async () => {
  for (const until = Date.now() + 60_000; Date.now() < until && !existsSync(path.join(out, 'stop')); await new Promise((resolve) => setTimeout(resolve, 200))) {
    if (!existsSync(typedFile)) continue;
    const code = readFileSync(typedFile, 'utf8').trim();
    rmSync(typedFile, { force: true });
    return code;
  }
  throw new Error('nobody wrote the code the phone shows into typed-code');
};
const answered = new Set();
const seen = new Set();
while (!stopping) {
  if (existsSync(path.join(out, 'stop'))) { await finish('stop file'); break; }
  if (Date.now() > deadline) { await finish('20 minutes are over'); break; }
  try {
    for (const request of (await owner.call('remote.state')).incoming ?? []) {
      if (answered.has(request.id)) continue;
      answered.add(request.id);
      say('request', { id: request.id, kind: request.kind, deviceKind: request.deviceKind, name: request.name, named: !!request.proposedName });
      await owner.call('remote.decide', { id: request.id, accept: true, code: await typedCode() });
      say('accepted', { id: request.id });
    }
    const phones = (await owner.call('devices.list')).filter((device) => device.kind === 'phone');
    if (phones.length && !seen.has('phones')) { seen.add('phones'); say('phone-listed', { names: phones.map((device) => device.name) }); }
    for (const message of await owner.call('messages.list', { conversationId: chat.id, limit: 30 })) {
      if (seen.has(message.id)) continue;
      seen.add(message.id);
      say('message', { id: message.id, author: message.authorId === agent.id ? 'agent' : message.authorKind ?? message.authorId, body: String(message.body).slice(0, 120) });
    }
  } catch (error) { say('poll-error', { error: String(error?.message ?? error) }); }
  await new Promise((resolve) => setTimeout(resolve, 300));
}
