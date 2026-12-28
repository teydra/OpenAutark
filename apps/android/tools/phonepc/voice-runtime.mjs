// The company and the runtime of voice.mjs where no Android is needed: the phone's runtime on this machine, alone with a company or as the
// second PC of one, and the office PC that it joins. voice-phone.mjs has the same beginnings with the app in an emulator.
// Owns: how both come to be, the person's own door to a runtime, the page's calls. Never: what must hold after them (voice.mjs says that).

import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { meetingServer, Pc, until } from './company.mjs';
import { rpcTo, sleep, startRuntime, useStandIn } from './stand-in.mjs';
import { joined, RATE, room, wavOf } from './voice-stand-in.mjs';

const NAME = 'Test phone (Linux)';
const need = (ok, what) => { if (!ok) throw new Error(what); };
const doorOf = (data) => JSON.parse(readFileSync(path.join(data, 'runtime.json'), 'utf8'));

/** One standing connection, as the app's page holds one: a call ends with the connection that opened it (runtime/calls/realtime/session.ts). */
async function standing(WebSocket, port, token) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`, { handshakeTimeout: 10_000 }), waiting = new Map();
  let id = 0, gone;
  const over = (why) => { gone ??= new Error(why); for (const { reject } of waiting.values()) reject(gone); waiting.clear(); };
  socket.on('close', (code) => over(`the runtime closed the connection (${code})`));
  socket.on('message', (raw) => {
    const answer = JSON.parse(String(raw)), asked = waiting.get(answer.id);
    if (!asked) return; // an event
    waiting.delete(answer.id);
    if (answer.error) asked.reject(new Error(`${asked.method}: ${answer.error.code ?? ''} ${answer.error.message ?? JSON.stringify(answer.error)}`));
    else asked.resolve(answer.result);
  });
  await new Promise((resolve, reject) => { socket.once('open', resolve); socket.on('error', (error) => { over(error.message); reject(error); }); });
  socket.send(JSON.stringify({ protocol: 1, token, client: 'pwa' }));
  return (method, params = {}) => new Promise((resolve, reject) => {
    if (gone) { reject(gone); return; }
    const mine = ++id, late = setTimeout(() => { waiting.delete(mine); reject(new Error(`${method}: no answer within 60 s`)); }, 60_000);
    const done = (end) => (value) => { clearTimeout(late); end(value); };
    waiting.set(mine, { method, resolve: done(resolve), reject: done(reject) });
    socket.send(JSON.stringify({ id: mine, method, params }));
  });
}

/** What the person does, which a runtime's own door is not: over a connection with a token for their phone, as pairing leaves one. A phone
 *  that is no app here (--process, joined) is no device of the company yet: then its line is written too, as in plans.mjs. */
async function personAt(WebSocket, data, call) {
  let phone = (await call('devices.list')).find((device) => device.kind === 'phone' && device.status !== 'revoked')?.id;
  const token = randomBytes(32).toString('base64url'), now = Date.now(), db = new DatabaseSync(path.join(data, 'workforce.db'), { timeout: 10_000 });
  try {
    if (!phone) db.prepare("INSERT INTO devices (id, name, kind, role, fingerprint, public_key, paired_at) VALUES (?, 'Test phone', 'phone', 'client', 'fp_test', 'key_test', ?)").run(phone = 'phone_test', now);
    db.prepare("INSERT INTO tokens (id, device_id, kind, hash, scope, name, created_at) VALUES ('tok_test', ?, 'device', ?, ?, 'Test phone', ?)")
      .run(phone, createHash('sha256').update(token).digest('hex'), JSON.stringify(['todo', 'chat', 'tasks', 'settings', 'manage', 'permissions']), now);
  } finally { db.close(); }
  return standing(WebSocket, doorOf(data).port, token);
}

/** The runtime with a company of its own and no PC, over the pipe the app uses (own.mjs says more about each line). */
export class OnProcess {
  constructor({ WebSocket, out, appRoot }) { Object.assign(this, { WebSocket, out, appRoot }); }
  begin(part, model) { return part('a company on the phone alone', () => this.start(model), true); }
  async start(model) {
    const phone = { id: 'dev_testphoneapp', name: 'Test phone', pub: generateKeyPairSync('ed25519').publicKey.export({ format: 'jwk' }).x };
    const { said, stdin, ready } = this.launch({ peerPort: 0 }, ['--peer', 'self', '--key-in', '--own', '--phone', phone.id, '--relay', 'ws://127.0.0.1:9'], { WORKFORCE_DISCOVERY_TARGETS: '127.0.0.2' });
    stdin.write(`${JSON.stringify({ key: randomBytes(32).toString('base64') })}\n${JSON.stringify({ phone })}\n`);
    await ready;
    const { grant, why } = await until(() => said.find((line) => 'grant' in line), Boolean, 'the phone’s place in the company');
    need(grant, `no place for the phone: ${why}`);
    this.reach();
    need((await useStandIn(this.call, `http://127.0.0.1:${model.port}/v1`)).length, 'the stand-in is no usable model');
    this.chat = (await this.call('onboarding.start')).conversationId;
  }
  launch(devices, args, env) {
    const home = path.join(this.out, 'phone'), said = [];
    this.data = path.join(home, '.autark');
    mkdirSync(this.data, { recursive: true });
    writeFileSync(path.join(this.data, 'settings.json'), JSON.stringify({ devices }));
    this.running = startRuntime({ appRoot: this.appRoot, data: this.data, cwd: home, stdin: 'pipe', env: { WORKFORCE_WORKSPACE: path.join(home, 'Workforce'), ...env },
      args: ['--attended', '--name', NAME, ...args], says: (line) => said.push(line) });
    this.running.child.stdin.on('error', () => undefined);
    return { said, stdin: this.running.child.stdin, ready: this.running.ready };
  }
  reach() { const { port, token } = doorOf(this.data); this.call = rpcTo(port, token); }
  async asPerson(method, params) { this.person ??= await personAt(this.WebSocket, this.data, this.call); return this.person(method, params); }
  /** A recording sent as the page sends one, and the text that comes back, written into the chat. */
  async dictate(samples) {
    const file = await this.asPerson('files.upload', { name: 'dictation.wav', mime: 'audio/wav', dataBase64: wavOf(samples).toString('base64') });
    const { text } = await this.asPerson('voice.transcribe', { fileId: file.id, chatId: this.chat });
    if (text) await this.asPerson('messages.send', { conversationId: this.chat, body: text });
    return text;
  }
  /** One call: `samples` go in at the speed of speech, and what comes out is gathered until `ms` after the last of them. */
  async talk(samples, ms) {
    const { sessionId } = await this.asPerson('calls.realtimeOpen', { conversationId: this.chat });
    const heard = [], kinds = new Set();
    let open = true, closed;
    const pulling = (async () => {
      for (let after = 0; open;) {
        const got = await this.asPerson('calls.realtimePull', { sessionId, after });
        after = got.next;
        for (const event of got.events) { kinds.add(event.type); if (event.type === 'audio') { const bytes = Buffer.from(event.data, 'base64'); heard.push(new Int16Array(Uint8Array.from(bytes).buffer)); } }
        if (got.closed) { closed = got.closed; return; }
      }
    })();
    pulling.catch(() => undefined);
    const all = joined(samples, room(ms)), part = RATE / 10, began = Date.now();
    for (let at = 0; at < all.length && !closed; at += part) {
      const chunk = all.slice(at, at + part);
      await this.asPerson('calls.realtimeSend', { sessionId, audio: Buffer.from(chunk.buffer).toString('base64') });
      await sleep(Math.max(0, began + (at + part) / RATE * 1000 - Date.now()));
    }
    const live = !closed; open = false;
    await this.asPerson('calls.realtimeClose', { sessionId });
    await Promise.race([pulling, sleep(30_000)]);
    need(live, `the call ended by itself: ${closed}`);
    return { sound: joined(...heard), kinds: [...kinds] };
  }
  /** Ended as Android ends an app. */
  end() { this.running.child.kill('SIGKILL'); }
  async close() { if (!this.running) return; writeFileSync(path.join(this.out, 'phone.log'), this.running.stderr()); if (this.running.child.exitCode === null) this.running.child.kill('SIGKILL'); }
}

/** The company on a PC of its own, as in join.mjs, with an agent "Mobile" and a chat with it. */
export class Office {
  static async open({ relay, appRoot, out, WebSocket, cleanup }) {
    const office = new Office(), server = await meetingServer(relay);
    cleanup.push(() => server.child.kill());
    office.WebSocket = WebSocket; office.relayPort = server.port; office.relayUrl = `ws://127.0.0.1:${server.port}`;
    office.pc = new Pc({ relayUrl: office.relayUrl, appRoot, out });
    cleanup.push(() => office.pc.stop(true));
    return office;
  }
  async start(model) {
    const { pc } = this;
    await pc.start();
    need((await useStandIn(pc.call, `http://127.0.0.1:${model.port}/v1`)).length, 'the stand-in is no usable model');
    // The joined proof must check this person and company, not the standalone Android founder.
    this.profile = { name: 'Taylor Office', company: 'Voice Workshop' };
    await pc.call('settings.update', { profile: this.profile });
    const { self: { companyId, myId } } = await until(() => pc.call('remote.state'), (state) => Boolean(state?.self?.myId && state.self.companyId), 'the company to have its key and IDs');
    this.joinIdentity = { companyId, myId };
    this.self = (await pc.devices()).find((device) => device.self);
    await pc.call('devices.rename', { id: this.self.id, name: 'Office PC' });
    const manager = (await pc.call('agents.list')).find((agent) => agent.template === 'manager');
    this.mobile = await pc.call('agents.create', { name: 'Mobile', managerId: manager.id, mode: 'general' });
    this.chat = (await pc.call('chats.create', { title: 'Mobile', agentIds: [this.mobile.id] })).id;
  }
  call(...asked) { return this.pc.call(...asked); }
  async asPerson(method, params) { this.person ??= await personAt(this.WebSocket, this.pc.data, this.pc.call); return this.person(method, params); }
  /** The phone's PC is there, and the agent works on it from now on. */
  async hasPhone() {
    const row = await until(() => this.pc.phonePc(), (device) => device?.status === 'online', 'the phone’s PC online in the devices list', 120_000);
    await this.pc.call('agents.update', { id: this.mobile.id, patch: { deviceId: row.id } });
    return row.id;
  }
  /** Switched off, and the phone knows it. */
  async off(phone) {
    await this.pc.stop();
    await until(() => phone.call('devices.list'), (devices) => devices.some?.((device) => device.id === this.self.id && device.status === 'offline'), 'the phone to see the PC offline', 120_000);
    return (await phone.call('devices.list')).filter((device) => device.status !== 'revoked').map((device) => `${device.name} (${device.status})`).join('; ');
  }
}

/** The same runtime as the second PC of that company. */
export class OnProcessJoined extends OnProcess {
  constructor({ office, ...rest }) { super(rest); this.office = office; }
  begin(part) {
    return part('the phone joins the company of that PC, and an agent works on it', async () => {
      const { said, stdin } = this.launch({ relay: this.office.relayUrl }, ['--peer', 'off', '--phone', 'phone_test']);
      await until(() => said.find((line) => 'company' in line), Boolean, 'the phone’s runtime', 180_000);
      stdin.write(`${JSON.stringify({ join: (await this.office.call('remote.invite', { role: 'own', name: NAME })).code })}\n`);
      const answer = await until(() => said.find((line) => line.join), Boolean, 'the join', 180_000);
      need(answer.join === 'joined', `the phone did not join: ${JSON.stringify(answer)}`);
      this.reach(); this.chat = this.office.chat;
      await this.office.hasPhone();
    }, true);
  }
}
