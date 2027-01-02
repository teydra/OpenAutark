// The PC of the Simulator run (.github/workflows/ios-e2e.yml): the REAL headless runtime of apps/desktop (app/runtime-cli.mjs with the
// deterministic fake engine – a chat gets an "Echo: …" answer without a real model) and the REAL meeting server (services/remote-relay).
// Nothing under apps/desktop is changed: the harness only imports its test helper and talks to the runtime over its RPC (the person token printed by runtime-cli).
//
// usage: node e2e-pc.mjs <checkout-root> <out-dir>
//   <checkout-root> holds apps/desktop (built: `node scripts/build.mjs --only cli,ui`, npm ci) and services/remote-relay.
//   <out-dir>/pc.json   is written once the PC is ready: {relay, rtc, code, link, companyId, chatId, chatTitle, runtimePort, home} – rtc: the port of the Linux test phone's data channels, code: the person's My ID, link: what its QR code holds
//   <out-dir>/pc.log    gets one JSON line per event (request accepted, phone listed, new chat messages, …)
//   <out-dir>/typed-code the test writes the digits the phone shows into it: the harness types them on the PC, as the person would, and removes the file
//   <out-dir>/send.txt  when it appears, its text is sent into the chat as the person (a fallback when the phone does not type itself)
//   <out-dir>/stop      when it appears (or on SIGTERM), everything is stopped and the data folder removed.
// AUTARK_E2E_HOME=phone: there is no PC. The company lives only on an Android phone, whose runtime is started the way its app starts it
// (phone-home.mjs), and everything here goes over that app's own link. There also:
//   <out-dir>/restart   when it appears, that runtime ends (home-away) and starts again with the same key 10 s later (home-back)
// AUTARK_E2E_NO_SERVER=1: there is no meeting server at all. PC and phone find each other over the public relays only. pc.json then holds no
// relay and no My ID: link is the company's QR code, companyId its number, owner the name of its person.
// The PC accepts every pairing request whose code was typed (the person's Accept, identity-sync P5) – this is a throw-away PC of one CI run.
import { createServer } from 'node:net';
import { createInterface } from 'node:readline';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(process.argv[2] ?? '');
const out = path.resolve(process.argv[3] ?? '');
if (!process.argv[2] || !process.argv[3]) { console.error('usage: node e2e-pc.mjs <checkout-root> <out-dir>'); process.exit(2); }
mkdirSync(out, { recursive: true });
const logFile = path.join(out, 'pc.log');
const typedFile = path.join(out, 'typed-code');
rmSync(typedFile, { force: true });
const store = process.env.AUTARK_E2E_STORE === '1';
const noServer = process.env.AUTARK_E2E_NO_SERVER === '1';
const say = (event, data = {}) => {
  const entry = { at: new Date().toISOString().slice(11, 23), event, ...data };
  appendFileSync(logFile, JSON.stringify(entry) + '\n');
  // The UI test reads local pc.log. Stdout can be printed if startup fails, before masks are registered.
  console.log(JSON.stringify({ ...entry, ...(typeof entry.code === 'string' ? { code: '…' } : {}),
    ...(typeof entry.companyId === 'string' ? { companyId: '…' } : {}) }));
};

const desktop = path.join(root, 'apps', 'desktop');
const { startRuntime } = await import(pathToFileURL(path.join(desktop, 'test', 'e2e', 'lib', 'runtime-client.mjs')).href);

// ---- the meeting server (real), with its number store in memory: a company made today is found only once the server reserved its Company ID
const { meetingServer } = await import(pathToFileURL(path.join(desktop, 'test', 'unit', 'person', 'meeting-server.ts')).href);
const relay = noServer ? { url: '', close: async () => undefined } : await meetingServer({ after() {} }); // closed below
// The registration's steps at the meeting server, as pc.relay.log (Konrad 03.12.2026, run 47128866125: the phone's registration timed
// out and the server says nothing about registrations). Nothing in services/remote-relay changes: PC and phone reach it through this
// pass-through on the same runner, which writes per connection (numbered in the order they came; the PC is first) only when it opened,
// the type of its frames until 'ready', an error frame's code and how it closed – never a key, code, address or frame content.
const { WebSocket, WebSocketServer } = createRequire(path.join(desktop, 'package.json'))('ws');
const relayLog = path.join(out, 'pc.relay.log');
const steps = new Set(['challenge', 'hello', 'ready', 'error']);
let connections = 0;
const passThrough = new WebSocketServer({ host: '127.0.0.1', port: 0 });
await new Promise((resolve) => passThrough.once('listening', resolve));
passThrough.on('connection', (client, request) => {
  const n = ++connections;
  let lines = 0;
  let ready = false;
  const note = (ev) => { if (lines++ < 40) appendFileSync(relayLog, JSON.stringify({ at: new Date().toISOString().slice(11, 23), conn: n, ev }) + '\n'); };
  const frameType = (data, isBinary) => {
    if (isBinary) return undefined;
    if (ready && !String(data).startsWith('{"t":"error"')) return undefined; // after 'ready' only refusals (beats and requests stay out)
    try {
      const frame = JSON.parse(String(data));
      if (!steps.has(frame.t)) return undefined;
      return frame.t === 'error' ? `error ${/^[a-z_-]{1,24}$/.test(frame.code) ? frame.code : '?'}` : frame.t;
    } catch { return undefined; }
  };
  note('open');
  // The server's ping goes on to the phone/PC and only its own pong comes back: answered here, a phone that went silent would look alive for ever.
  const server = new WebSocket(relay.url + (request.url ?? '/'), { autoPong: false });
  server.on('ping', (data) => { if (client.readyState === WebSocket.OPEN) client.ping(data); });
  client.on('pong', (data) => { if (server.readyState === WebSocket.OPEN) server.pong(data); });
  const queue = [];
  server.on('open', () => { note('up'); for (const [data, isBinary] of queue.splice(0)) server.send(data, { binary: isBinary }); });
  client.on('message', (data, isBinary) => {
    const t = frameType(data, isBinary); if (t) note(`phone/pc → ${t}`);
    if (server.readyState === WebSocket.OPEN) server.send(data, { binary: isBinary }); else queue.push([data, isBinary]);
  });
  server.on('message', (data, isBinary) => {
    const t = frameType(data, isBinary); if (t) { note(`server → ${t}`); if (t === 'ready') ready = true; }
    if (client.readyState === WebSocket.OPEN) client.send(data, { binary: isBinary });
  });
  const code = (value) => (value === 1000 || (value >= 3000 && value <= 4999) || [1001, 1002, 1003, 1007, 1008, 1009, 1010, 1011, 1013].includes(value) ? value : 1000);
  client.on('close', (value) => { note(`closed by phone/pc ${value}`); if (server.readyState <= WebSocket.OPEN) server.close(code(value)); });
  server.on('close', (value) => { note(`closed by server ${value}`); if (client.readyState <= WebSocket.OPEN) client.close(code(value)); });
  client.on('error', () => note('phone/pc socket error'));
  server.on('error', () => note('server socket error'));
});
const relayUrl = `ws://127.0.0.1:${passThrough.address().port}`;
if (!noServer) say('relay', { url: relayUrl, passThrough: true });

// The meeting server only introduces; the bytes go over a WebRTC data channel. The iPhone app brings its own (RTCLink.swift). The Swift
// core on Linux has none: each connection here is one channel, as lines of JSON (Tests/CoreTests/BridgeLink.swift), with the same node
// side as the JDK phone of the Android tests.
const { phoneRtc } = await import(pathToFileURL(path.join(root, 'apps', 'android', 'test', 'person', 'with-pc-rtc.mjs')).href);
const rtcFor = await phoneRtc((file) => import(pathToFileURL(path.join(desktop, file)).href));
const channels = createServer((socket) => {
  socket.on('error', () => undefined); // 'close' follows
  const { receive } = rtcFor({ stdin: socket, once: (_exit, gone) => socket.once('close', gone) });
  createInterface({ input: socket }).on('line', (line) => receive(JSON.parse(line)));
});
await new Promise((resolve) => channels.listen(0, '127.0.0.1', resolve));

// ---- the PC (real headless runtime, fake engine), or the phone that is the company's only computer
const pcName = process.env.AUTARK_E2E_PC_NAME ?? 'Studio-PC';
const runtime = process.env.AUTARK_E2E_HOME === 'phone'
  ? await (await import('./phone-home.mjs')).startPhoneHome({ appRoot: desktop, relay: relayUrl, name: pcName })
  : await startRuntime({ appRoot: desktop, env: { AUTARK_E2E_LISTS_TRACE: process.env.AUTARK_E2E_LISTS_TRACE === '1' ? '1' : '0',
    ...(noServer ? { WORKFORCE_TEST_FIND: 'wss://' } : {}) } }); // a test profile uses the real public relays only when it is told to
const owner = runtime.client;
say('runtime', { port: runtime.port, home: runtime.phoneId ? 'phone' : 'pc' });
if (noServer) await owner.call('settings.update', { devices: { peerPort: Number(process.env.AUTARK_E2E_PEER_PORT) } }); // the run closes this port
else if (!runtime.phoneId) await owner.call('settings.update', { devices: { relay: relayUrl } }); // the phone's app names it at the start
// Konrad #123 (24.11.2026): the phone names the PC by the name it carries in Autark (Settings › Devices), which is what
// remote1 sends (mesh.selfInfo → the device row). A fresh PC's row falls back to os.hostname() – on a macOS runner a raw
// "iad20-gt1022-….local" – so this throw-away PC gets a name the way the person gives one, through devices.rename.
try {
  const selfDevice = (await owner.call('devices.list')).find((device) => device.self);
  if (selfDevice) { await owner.call('devices.rename', { id: selfDevice.id, name: pcName }); say('named', { name: pcName, was: selfDevice.name }); }
  else say('named', { error: 'no self row in devices.list' });
} catch (error) { say('named', { error: String(error?.message ?? error) }); } // a run without the name still proves pairing
const until = async (read, what, timeoutMs = 60_000) => {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
};
const atMeetingServer = () => until(async () => (await owner.call('remote.relay')).status === 'connected', 'the PC at the meeting server');
if (!noServer) await atMeetingServer();
// identity-sync P5: the phone joins with the person's My ID (Enter a code); the Company ID would make a new person's device
const code = noServer ? undefined : await until(async () => (await owner.call('remote.state')).self.myId, "the person's My ID");
const companyId = await until(async () => (await owner.call('remote.state')).self.companyId, 'the Company ID'); // from the server's yes on: nobody finds the company before
const readLink = async () => (await owner.call('remote.qr'))[noServer ? 'companyId' : 'myId']?.url;
const scanLink = () => until(async () => { const url = await readLink(); return url?.includes('#id2.') ? url : undefined; }, 'the QR code that names this PC');
const links = [noServer ? await scanLink() : await readLink()]; // with the company's key: the phone shows the 4 digits at once, as after a scan
const agent = (await owner.call('agents.list'))[0];
const chat = await owner.call('chats.create', { title: 'Vom iPhone', agentIds: [agent.id] });
const ready = { ...(noServer ? { owner: (await owner.call('people.list')).find((person) => person.owner).name } : { relay: relayUrl }), rtc: channels.address().port, code, companyId, chatId: chat.id, chatTitle: 'Vom iPhone', runtimePort: runtime.port, store, home: runtime.phoneId ? 'phone' : 'pc' };
const writeReady = () => writeFileSync(path.join(out, 'pc.json'), JSON.stringify({ ...ready, link: links.at(-1) }));
writeReady();
say('ready', { code, companyId, chat: chat.id, chatId: chat.id, agent: agent.name ?? agent.id }); // chatId: what RealPcInteropTests reads

let stopping = false;
const finish = async (why) => {
  if (stopping) return;
  stopping = true;
  say('stopping', { why });
  // Only the sync/link lines of the runtime's own log go along, as pc.runtime-sync.log, before the data folder is removed: run
  // 47092691168 lost the agent's answer on the phone and nothing showed whether the sync link held. The repo is public, so its
  // artifacts are (Konrad 03.12.2026): a line holding this run's runtime token, pairing code, company key or Company ID withholds the whole
  // file; the workflow scans it once more before anything is printed or uploaded.
  try {
    const logs = path.join(runtime.dataDir, 'logs');
    const lines = [];
    for (const name of existsSync(logs) ? readdirSync(logs) : []) {
      if (!name.endsWith('.log')) continue;
      for (const line of readFileSync(path.join(logs, name), 'utf8').split('\n')) if (/\bsync\b|link-up|linked device|link broke/i.test(line)) lines.push(line);
    }
    const exact = [...(runtime.secrets?.() ?? [runtime.token]), code, companyId, ...links.map((link) => link.split('#')[1])].filter((value) => typeof value === 'string' && value.length >= 6);
    if (lines.some((line) => exact.some((value) => line.includes(value)))) say('runtime-log-withheld', { lines: lines.length });
    else { writeFileSync(path.join(out, 'pc.runtime-sync.log'), lines.slice(-400).join('\n') + '\n'); say('runtime-log-kept', { lines: lines.length }); }
  } catch (error) { say('runtime-log-not-kept', { error: String(error?.message ?? error) }); }
  try { await runtime.stop(); } catch { /* gone */ }
  try { passThrough.close(); for (const socket of passThrough.clients) socket.terminate(); } catch { /* gone */ }
  await relay.close();
  setTimeout(() => process.exit(0), 1500).unref();
};
process.on('SIGTERM', () => void finish('SIGTERM'));
process.on('SIGINT', () => void finish('SIGINT'));
const minutes = Number(process.env.AUTARK_E2E_MINUTES) || 25; // the whole life of this PC; longer where several phones join in turn
const deadline = Date.now() + minutes * 60_000;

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

const seen = new Set();
const answered = new Set();
let sent = false;
let restarted = false;
let serverOff = false;
while (!stopping) {
  if (existsSync(path.join(out, 'stop'))) { await finish('stop file'); break; }
  if (Date.now() > deadline) { await finish(`${minutes} minutes are over`); break; }
  if (runtime.phoneId && !restarted && existsSync(path.join(out, 'restart'))) {
    try {
      await runtime.away();
      say('home-away');
      await new Promise((resolve) => setTimeout(resolve, 10_000));
      await runtime.back();
      await atMeetingServer();
      restarted = true;
      say('home-back');
    } catch {
      await finish('phone restart failed');
      break;
    }
  }
  // <out-dir>/server-off: the meeting server goes away for good, the PC stays. A phone in the same network must still reach it.
  if (!serverOff && existsSync(path.join(out, 'server-off'))) {
    serverOff = true;
    const closed = new Promise((resolve) => passThrough.close(resolve));
    for (const socket of passThrough.clients) socket.terminate();
    await Promise.all([closed, relay.close()]); // the only meeting address given to the test devices no longer accepts or carries traffic
    say('server-off');
  }
  try {
    const now = await owner.call('remote.state');
    for (const request of now.incoming ?? []) {
      const step = request.id + (request.typed ?? ''); // over the public relays: first the digits, then the same request says who asks
      if (answered.has(step)) continue;
      answered.add(step);
      say('request', { id: request.id, kind: request.kind, deviceKind: request.deviceKind, name: request.name, named: !!request.proposedName, typed: request.typed ?? 'with-accept' });
      if (request.typed === 'accept') {
        await owner.call('remote.decide', { id: request.id, accept: true });
        if (noServer) { // a QR code lets one device in: the next phone scans what the screen shows then
          links.push(await scanLink());
          writeReady();
        }
        say('accepted', { id: request.id });
      } else {
        const code = await typedCode();
        // AUTARK_E2E_ACCEPT_AFTER_MS: the phone's wait level ("Type this code on …") stays up long enough to be photographed
        await new Promise((resolve) => setTimeout(resolve, Number(process.env.AUTARK_E2E_ACCEPT_AFTER_MS ?? 0)));
        await owner.call('remote.decide', { id: request.id, accept: true, code });
        say(request.typed === 'digits' ? 'digits-typed' : 'accepted', { id: request.id });
      }
    }
    const phones = (await owner.call('devices.list')).filter((device) => device.kind === 'phone' && device.id !== runtime.phoneId);
    const listed = 'phones:' + phones.length;
    if (phones.length && !seen.has(listed)) { seen.add(listed); say('phone-listed', { count: phones.length, names: phones.map((device) => device.name) }); }
    // The way the phone's bytes took, by the runtime's own count (it begins anew with every start): straight, or through the meeting server.
    if (runtime.phoneId || noServer) {
      try {
        for (const phone of (await owner.call('remote.relay')).phones ?? []) {
          if (phone.deviceId === runtime.phoneId) continue;
          const way = { now: phone.via ?? 'none', direct: phone.direct > 0, relay: phone.relay > 0, afterRestart: restarted };
          if (!seen.has(JSON.stringify(way))) { seen.add(JSON.stringify(way)); say('phone-way', way); }
        }
      } catch { say('poll-error', { error: 'phone route unavailable' }); }
    }
    const messages = await owner.call('messages.list', { conversationId: chat.id, limit: 30 });
    for (const message of messages) {
      // once more when its text or state changed: an answer that is still being written holds only its first words
      const words = JSON.stringify([message.id, message.state, message.body]);
      if (seen.has(words)) continue;
      seen.add(words);
      const first = !seen.has(message.id);
      seen.add(message.id);
      say('message', { id: message.id, author: message.authorId === agent.id ? 'agent' : message.authorKind ?? message.authorId, state: message.state, body: String(message.body).slice(0, 400) }); // an answer can name earlier lines before the newest one
      if (first && store && message.body === 'Hallo') {
        const photo = (message.attachments ?? []).find(a => a.name === 'e2e-synthetic.png' && a.mime === 'image/png');
        if (photo) {
          const read = await owner.call('files.read', { id: photo.fileId });
          const expected = 'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAbUlEQVR4nA3JQQEAMAgDMSQgoRIqAQlIqAQkndQt31QVXahwMcUWKa6oarpR42aabdJc/xAtJCxGrIg4/TBtZGzGrIk5/xh60OBhhh0y3PxYetHiZZZdstz+CB0UHCZsSLj8OPrQ4WOOPXLc8QAsMEQBIcmKGgAAAABJRU5ErkJggg==';
          say('photo-received', { valid: read.mime === 'image/png' && Buffer.from(read.dataBase64, 'base64').equals(Buffer.from(expected, 'base64')) });
        }
      }
    }
    const sendFile = path.join(out, 'send.txt');
    if (!sent && existsSync(sendFile)) {
      sent = true;
      const body = readFileSync(sendFile, 'utf8').trim();
      await owner.call('messages.send', { conversationId: chat.id, body, clientId: 'e2e-send' });
      say('sent', { body });
    }
  } catch (error) { say('poll-error', { error: String(error?.message ?? error) }); }
  await new Promise((resolve) => setTimeout(resolve, 400));
}
try { rmSync(runtime.dataDir, { recursive: true, force: true }); } catch { /* the runtime's stop() does it too */ }
