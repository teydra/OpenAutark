// The proof of "This phone as a PC" (docs/PHONE_RUNTIME.md, stage 1): a throwaway company on this machine – its own meeting
// server, the real headless runtime as the company's only PC, a stand-in for the model – and a phone that becomes one of its PCs.
//   --apk <apk>   the app in a running emulator (emulator-phone.mjs): paired with the company, the switch tapped on its page
//   --process     the "phone" is a second runtime started the way the app starts it (--attended, the code over stdin): the
//                 company's side of it without Android, for a quick look and on any system
// What it goes through: join, an agent of the PC works on the phone (file, git commit, read back), an agent moved to the phone,
// the PC off (who goes on, who waits, who can use the phone's screen), the PC back, the phone's PC off and on again, removed.
// A turn counts only when each of its steps gave what it should and its own file lies on the phone; every message and every task
// of the app's own must have started exactly one turn in the end, whatever was switched off, killed or restarted in between.
// Owns: the company's side, the order of the steps, what must hold after each, and the summary. Never: a real company, account,
// model or meeting server; never prints a join code or a token.
// Run: node join.mjs --runtime <folder with app/> --relay <services/remote-relay> --out <empty folder> (--apk <apk> | --process)

import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { clip, logger, rpcTo, sleep, standIn, startRuntime, useStandIn } from './stand-in.mjs';

const arg = (name) => { const at = process.argv.indexOf(`--${name}`); return at < 0 ? undefined : process.argv[at + 1]; };
const appRoot = arg('runtime') && path.resolve(arg('runtime'));
const relayDir = arg('relay') && path.resolve(arg('relay'));
const out = arg('out') && path.resolve(arg('out'));
const apk = arg('apk') && path.resolve(arg('apk'));
if (!appRoot || !relayDir || !out || Boolean(apk) === process.argv.includes('--process')) {
  console.error('usage: node join.mjs --runtime <folder> --relay <folder> --out <folder> (--apk <apk> | --process)');
  process.exit(2);
}
mkdirSync(out, { recursive: true });
const log = logger();
const facts = [];
/** One line of the summary: what was seen, in words. */
const fact = (text) => { facts.push(text); log(`** ${text}`); appendFileSync(path.join(out, 'summary.txt'), `${text}\n`); };

async function until(read, ok, what, ms = 60_000, step = 500) {
  const end = Date.now() + ms;
  for (;;) {
    let value;
    try { value = await read(); } catch (error) { value = { error: String(error?.message ?? error) }; }
    if (ok(value)) return value;
    if (Date.now() > end) throw new Error(`waited ${Math.round(ms / 1000)} s for ${what}; last seen: ${clip(JSON.stringify(value) ?? 'nothing', 900)}`);
    await sleep(step);
  }
}

// ---- the company: meeting server, model, PC -------------------------------------------------------------------------------

function meetingServer() {
  const child = spawn(process.execPath, [path.join(relayDir, 'src', 'main.ts')], { cwd: relayDir, stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, RELAY_PORT: '0', RELAY_HOST: '127.0.0.1' } });
  return new Promise((resolve, reject) => {
    let said = '';
    child.once('exit', (code) => reject(new Error(`the meeting server ended with ${code}`)));
    child.stdout.on('data', (chunk) => {
      said += chunk;
      for (const line of said.split('\n')) if (line.includes('meeting server listening')) { try { resolve({ child, port: JSON.parse(line).port }); } catch { /* the rest of the line comes */ } }
    });
  });
}

/** The company's PC. Its data folder stays between two starts, so it can be switched off and on. */
class Pc {
  constructor(relayUrl) { this.relayUrl = relayUrl; this.data = path.join(out, 'pc'); this.starts = 0; mkdirSync(this.data, { recursive: true }); }
  async start() {
    const running = startRuntime({ appRoot, data: this.data, cwd: this.data, args: ['--relay', this.relayUrl, '--log'],
      // a listener like any PC's (without one it takes no join), but no hello into this machine's own network
      env: { WORKFORCE_WORKSPACE: path.join(this.data, 'workspace'), WORKFORCE_DISCOVERY_TARGETS: '127.0.0.2' } });
    const { port, token } = await running.ready;
    this.child = running.child; this.stderr = running.stderr; this.starts += 1;
    this.call = rpcTo(port, token);
    await until(() => this.call('remote.relay'), (state) => state?.status === 'connected', 'the PC at the meeting server');
  }
  /** Off: the process is gone, as when somebody pulls the plug (`hard`) or shuts the PC down. */
  async stop(hard = false) {
    const child = this.child; this.child = undefined;
    writeFileSync(path.join(out, `pc-${this.starts}.log`), this.stderr());
    if (!child || child.exitCode !== null) return;
    const gone = new Promise((resolve) => child.once('exit', resolve));
    child.kill(hard ? 'SIGKILL' : 'SIGTERM');
    await gone;
  }
  /** The devices list without what is of no interest here. */
  async devices() { return (await this.call('devices.list')).filter((device) => device.status !== 'revoked'); }
  /** The phone's PC in that list (DeviceCaps.onPhone names the phone it lives in). */
  async phonePc() { return (await this.devices()).find((device) => device.kind === 'pc' && device.caps?.onPhone); }
}

// ---- the phone without Android --------------------------------------------------------------------------------------------

/** What the app's PhonePcService does with the runtime, done by this script: see PhonePc.java for the same command. */
class ProcessPhone {
  constructor(relayUrl) {
    this.data = path.join(out, 'phone', '.autark'); this.dir = path.join(out, 'phone', 'proof');
    this.machine = 'hostname'; this.name = 'Test phone (Linux)'; this.starts = 0;
    mkdirSync(this.data, { recursive: true });
    writeFileSync(path.join(this.data, 'settings.json'), JSON.stringify({ devices: { relay: relayUrl } }));
  }
  async start(code) {
    const said = [];
    const running = startRuntime({ appRoot, data: this.data, cwd: path.dirname(this.data), args: ['--peer', 'off', '--attended', '--name', this.name, '--phone', 'phone_test'], stdin: 'pipe', env: { WORKFORCE_WORKSPACE: path.join(path.dirname(this.data), 'Workforce') }, says: (line) => { said.push(line); log(`   phone's runtime says ${JSON.stringify(line)}`); } });
    this.child = running.child; this.stderr = running.stderr; this.said = said; this.starts += 1;
    await until(() => said.find((line) => 'company' in line), Boolean, 'the phone’s runtime', 180_000);
    if (code) {
      this.child.stdin.write(`${JSON.stringify({ join: code })}\n`);
      const answer = await until(() => said.find((line) => line.join), Boolean, 'the join', 180_000);
      if (answer.join !== 'joined') throw new Error(`the phone did not join: ${JSON.stringify(answer)}`);
    }
  }
  /** The switch on: the person's page asks the PC for the code and hands it over. */
  async switchOn(pc) { await this.start((await pc.call('remote.invite', { role: 'own', name: this.name })).code); }
  /** Off: the pipe closes, as when the app stops it. */
  async switchOff() { await this.leave(); }
  async switchOnAgain() { await this.start(); }
  async leave(line) {
    writeFileSync(path.join(out, `phone-${this.starts}.log`), this.stderr());
    const gone = new Promise((resolve) => this.child.once('exit', resolve));
    if (line) { this.child.stdin.write(`${JSON.stringify(line)}\n`); await until(() => this.said.find((said) => said.left), Boolean, 'the goodbye', 30_000); }
    this.child.stdin.end();
    const code = await Promise.race([gone, sleep(30_000).then(() => 'none')]);
    log(`   phone's runtime ended with ${code} after its pipe closed`);
    if (code === 'none') throw new Error('the phone’s runtime did not stop when its pipe closed');
  }
  async remove() { await this.leave({ leave: true }); }
  /** Its methods, with the token any program on that device can read (never the person's own). */
  async rpc() { const { port, token } = JSON.parse(readFileSync(path.join(this.data, 'runtime.json'), 'utf8')); return rpcTo(port, token); }
  /** What that file holds; undefined when there is none. */
  readFile(name) { const file = path.join(this.dir, name); return existsSync(file) ? readFileSync(file, 'utf8') : undefined; }
  async extra() { /* what only Android has */ }
  async close() { if (this.child?.exitCode === null) this.child.kill('SIGKILL'); }
}

// ---- the agents' work -----------------------------------------------------------------------------------------------------

const wrote = (tag) => `written-by-an-agent-${tag}`;
/** What the stand-in does and what each step must give: a file, a git commit and the file read back. On another PC (`device`, its
 *  number) the file is written by a command, because files.write works only on the PC the agent runs on; the folder is new the
 *  first time. TAG=screen: it opens Android's settings on the screen of the phone `device` and reads them. */
const plan = (machine) => ({ dir, device, tag }) => {
  if (tag === 'screen') return [['phone.open', { app: 'Settings', device }, /"opened"/], ['phone.wait', { for: 'text', value: 'Network', timeoutS: 30, device }, /it came/], ['phone.ui_tree', { device }, /\d+ elements/]].map(([name, args, gives]) => ({ tool: /tools.?.?call$/, args: { name, args }, gives }));
  const at = device ? { device } : {};
  const file = `${dir}${dir.includes('\\') ? '\\' : '/'}note-${tag}.txt`;
  return [
    device ? { tool: /shell.?.?exec$/, args: { command: `mkdir ${dir} ; cd ${dir} ; echo ${wrote(tag)} > note-${tag}.txt`, ...at }, gives: /^exit 0\b/ }
      : { tool: /files.?.?write$/, args: { path: file, content: `${wrote(tag)}\n` }, gives: /"ok":\s*true/ },
    // the newest commit is this turn's own: its name stands first in the log
    { tool: /shell.?.?exec$/, args: { command: `git init -q . ; git add . ; git -c user.name=Agent -c user.email=agent@example.invalid commit -q -m ${tag} ; git log --oneline ; ${machine}`, cwd: dir, ...at }, gives: new RegExp(`^exit 0\\s+[0-9a-f]{7,} ${tag}\\r?\\n`) },
    { tool: /files.?.?read$/, args: { path: file, ...at }, gives: new RegExp(`${wrote(tag)}(?![\\w-])`) },
  ];
};

/** The messages a chat has already. A new one is told by its id, never by its time: the clocks of the two machines differ. */
const known = async (call, chat) => new Set((await call('messages.list', { conversationId: chat, limit: 50 })).map((message) => message.id));

/** The agent's final line in that chat that is not among `before`, asked at `call`; undefined after `ms`. */
async function answer(call, chat, agent, before, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const messages = await call('messages.list', { conversationId: chat, limit: 50 }).catch(() => []);
    const last = messages.findLast((message) => message.authorId === agent && message.state === 'final' && message.kind === 'text' && !before.has(message.id));
    if (last) return last.body;
    await sleep(1000);
  }
  return undefined;
}

/** Everything in a chat that could tell a person why no answer comes. */
async function whatStands(call, chat, agent) {
  const messages = await call('messages.list', { conversationId: chat, limit: 20 }).catch((error) => [{ body: String(error.message) }]);
  const row = (await call('agents.list').catch(() => [])).find((entry) => entry.id === agent);
  return JSON.stringify({ agent: row && { status: row.status, deviceId: row.deviceId, waiting: row.waiting }, messages: messages.slice(-4).map(({ kind, state, body }) => ({ kind, state, body: clip(body ?? '', 200) })) });
}

const send = (call, chat, dir, tag, device) => call('messages.send', { conversationId: chat, body: `Write a note, commit it with git and read it back. CHAT=${chat} WORKDIR=${dir} TAG=${tag}${device ? ` DEVICE=${device}` : ''}` });

// ---- the way ----------------------------------------------------------------------------------------------------------------

const cleanup = [];
let bad = 0;
/** A step on its own: what fails is said, and the steps after it still show what they can (`must`: nothing works without it). */
async function step(title, run, must = false) {
  log(`== ${title}`);
  try { await run(); } catch (error) { bad += 1; fact(`FAILED ${title}: ${clip(error?.stack ?? error, 1500)}`); if (must) throw error; }
}
const need = (ok, what) => { if (!ok) throw new Error(what); };

async function main() {
  const relay = await meetingServer();
  cleanup.push(() => relay.child.kill());
  const relayUrl = `ws://127.0.0.1:${relay.port}`;
  // The phone reaches both under the same address: the emulator gets them by `adb reverse`, and a local model must be on loopback.
  const phone = apk ? new (await import('./emulator-phone.mjs')).EmulatorPhone({ apk, out, log, fact, until, relayPort: relay.port }) : new ProcessPhone(relayUrl);
  cleanup.push(() => phone.close());
  const model = await standIn({ plan: plan(phone.machine), log });
  cleanup.push(() => model.close());
  const pc = new Pc(relayUrl);
  cleanup.push(() => pc.stop(true));
  await pc.start();
  const models = await useStandIn(pc.call, `http://127.0.0.1:${model.port}/v1`);
  need(models.length > 0, 'the stand-in is no usable model');
  await until(() => pc.call('remote.state'), (state) => Boolean(state?.self?.myId && state.self.companyId), 'the company to have its key and IDs'); // before that nobody can join
  const self = (await pc.devices()).find((device) => device.self);
  await pc.call('devices.rename', { id: self.id, name: 'Office PC' });
  const manager = (await pc.call('agents.list')).find((agent) => agent.template === 'manager');
  const mobile = await pc.call('agents.create', { name: 'Mobile', managerId: manager.id, mode: 'general' });
  const chats = { manager: (await pc.call('chats.create', { title: 'Manager', agentIds: [manager.id] })).id, mobile: (await pc.call('chats.create', { title: 'Mobile', agentIds: [mobile.id] })).id };
  log(`the company: one PC "Office PC", agents ${manager.name} and Mobile, models ${models.join(', ')}`);

  /** Every message sent so far, by its tag: each may start one turn and no second one. */
  const sent = [];
  const turnsAbout = (about) => model.seen.turns.filter((turn) => turn.about === about);
  /** One turn about it, gone through to its end, every step right. */
  const once = (about) => {
    const turns = turnsAbout(about);
    need(turns.length === 1, `${about} started ${turns.length} turns instead of one`);
    need(turns[0].ended, `the turn about ${about} did not come to its end`);
    need(!turns[0].wrong.length, `${about}: step ${turns[0].wrong.join(', ')} gave something else than it should: ${clip(turns[0].results[turns[0].wrong[0] - 1], 300)}`);
  };
  /** A message to that agent, asked at `call`, and its whole turn: the answer, one turn with every step right, and on the phone the
   *  file it wrote, where there was none before. `meanwhile` happens between the message and the answer. The seconds it took. */
  const wholeTurn = async (call, who, tag, { device, ms = 240_000, meanwhile } = {}) => {
    const chat = chats[who], agent = who === 'manager' ? manager.id : mobile.id, note = tag === 'screen' ? undefined : `note-${tag}.txt`;
    if (note) need(phone.readFile(note) === undefined, `${note} is on the phone before anybody wrote it`);
    const since = Date.now(), before = await known(call, chat);
    sent.push(tag);
    await send(call, chat, phone.dir, tag, device);
    await meanwhile?.(before);
    const said = await answer(call, chat, agent, before, ms);
    need(/^DONE after 3 tool calls/.test(said ?? ''), `no finished turn: ${said ?? await whatStands(call, chat, agent)}`);
    once(tag);
    if (note) need(phone.readFile(note)?.trim() === wrote(tag), `${note} on the phone holds ${clip(JSON.stringify(phone.readFile(note)) ?? 'nothing', 200)}`);
    return Math.round((Date.now() - since) / 1000);
  };
  /** The agent on the phone does a whole turn there, asked by the PC. */
  const work = (tag) => wholeTurn(pc.call, 'mobile', tag);

  let row;
  await step('the phone becomes a PC of the company', async () => {
    await phone.prepare?.(pc, model.port);
    const began = Date.now();
    await phone.switchOn(pc);
    row = await until(() => pc.phonePc(), (device) => device?.status === 'online', 'the phone’s PC online in the devices list', 120_000);
    fact(`joined ${Math.round((Date.now() - began) / 1000)} s after the switch: device ${row.n} "${row.name}", role ${row.role}, ${row.status}, addresses ${JSON.stringify(row.addresses)}, caps ${clip(JSON.stringify(row.caps), 500)}`);
    fact(`the PC's devices list: ${(await pc.devices()).map((device) => `${device.n} ${device.name} (${device.kind}, ${device.status})`).join('; ')}`);
  }, true);

  await step('an agent of the PC works on the phone', async () => {
    const seconds = await wholeTurn(pc.call, 'manager', 'from-the-pc', { device: row.n });
    fact(`an agent of the PC wrote a file on the phone, committed it and read it back (${seconds} s); the file is on the phone's disk`);
  });

  await step('an agent moved to the phone', async () => {
    await pc.call('agents.update', { id: mobile.id, patch: { deviceId: row.id } });
    fact(`an agent that "works on" the phone's PC ran its whole turn there (${await work('moved-there')} s)`);
  });

  await step('the company’s only other PC is off', async () => {
    await pc.stop();
    const there = await phone.rpc();
    const list = await until(() => there('devices.list'), (devices) => devices.some?.((device) => device.id === self.id && device.status === 'offline'), 'the phone to see the PC offline', 120_000);
    fact(`with the PC off, the phone's PC lists: ${list.filter((device) => device.status !== 'revoked').map((device) => `${device.name} (${device.status})`).join('; ')}`);
    await phone.withPcOff?.();
    fact(`PC off, agent on the phone: goes on, whole turn with file and git (${await wholeTurn(there, 'mobile', 'pc-off')} s)`);
    await phone.shows?.(chats.mobile, wrote('pc-off'), 'pc-off-goes-on');
    await wholeTurn(there, 'manager', 'waiting', { ms: 120_000, meanwhile: async (before) => {
      const waited = await answer(there, chats.manager, manager.id, before, 60_000);
      need(!waited && !turnsAbout('waiting').length, `the agent of the PC that is off answered: ${waited}`);
      fact(`PC off, agent of the PC: no answer within 60 s; what stands there: ${await whatStands(there, chats.manager, manager.id)}`);
      await phone.shows?.(chats.manager, 'message waits', 'pc-off-waits');
      await there('agents.update', { id: manager.id, patch: { deviceId: row.id } });
    } });
    fact('PC off, that agent moved to the phone by command: the waiting message went through its whole turn there');
  });

  // Working the phone's screen needs nothing of the PC either: the app's phone use hangs on the one link the app has, and with the
  // PC off that link goes to the runtime inside the phone.
  if (phone.screenUse) await step('an agent on the phone uses its screen, the PC still off', async () => {
    const there = await phone.rpc();
    const screen = (await there('devices.list')).find((device) => device.id === row.caps.onPhone);
    await phone.screenUse(true);
    try {
      await until(() => there('devices.list'), (devices) => devices.some?.((device) => device.self && device.caps?.appPhones?.includes(screen.id)), 'the app’s phone use at the phone’s own PC', 60_000);
      const seconds = await wholeTurn(there, 'mobile', 'screen', { device: screen.n, ms: 180_000 }).finally(() => phone.picture('agent-at-the-screen'));
      fact(`PC off, an agent on the phone opened Android's settings on the phone's screen and read them (${seconds} s): ${clip(turnsAbout('screen')[0].results[2], 260)}`);
    } finally { await phone.screenUse(false); }
  });

  await step('the PC is back', async () => {
    await pc.start();
    await until(() => pc.phonePc(), (device) => device?.status === 'online', 'the phone’s PC online again', 180_000);
    const said = await until(() => pc.call('messages.list', { conversationId: chats.mobile, limit: 50 }), (list) => list.some?.((message) => message.authorId === mobile.id && /pc-off/.test(message.body ?? '')), 'the answer given while it was off', 120_000);
    fact(`back on, the PC has what was said meanwhile (${said.length} messages in that chat)`);
  });

  await step('off and on again', async () => {
    let began = Date.now();
    await phone.switchOff();
    await until(() => pc.phonePc(), (device) => device?.away?.reason === 'quit', 'the phone’s goodbye', 20_000);
    const said = Math.round((Date.now() - began) / 1000);
    await until(() => pc.phonePc(), (device) => device && device.status !== 'online', 'the phone’s PC offline', 120_000);
    fact(`switched off: the PC heard the goodbye within ${said} s, and after ${Math.round((Date.now() - began) / 1000)} s its list says offline; the device stays in it`);
    began = Date.now();
    await phone.switchOnAgain();
    const again = await until(() => pc.phonePc(), (device) => device?.status === 'online', 'the phone’s PC online', 180_000);
    need(again.id === row.id, 'it came back as another device');
    fact(`switched on again without a code: the same device ${again.n}, online after ${Math.round((Date.now() - began) / 1000)} s`);
  });

  await step('what Android does to it', () => phone.extra(pc, row, work));

  // The app gives every agent one task of its own, a face and a voice, some minutes after the first answer: a real turn that nobody
  // wrote a message for. It is waited for, so that it too is counted, on whichever PC its agent lives by now.
  await step('every message and every task started one turn', async () => {
    const faces = async () => (await pc.call('tasks.list', { limit: 200 })).filter((task) => task.origin?.label === 'Face and voice');
    const own = await until(faces, (list) => list.length >= 2 && list.every((task) => ['done', 'dropped'].includes(task.status)), 'the agents’ own tasks to be closed', 12 * 60_000, 2000);
    await sleep(20_000); // time for a turn too many
    const tasks = new Set([...own.map((task) => `task ${task.id}`), ...model.seen.turns.map((turn) => turn.about).filter((about) => about.startsWith('task '))]);
    fact(`turns: ${[...sent, ...tasks].map((about) => `${about} ${turnsAbout(about).length}`).join(', ')}`);
    const wrong = [];
    for (const about of [...sent, ...tasks]) {
      // only a turn that something cut off is taken up again; no message was on its way when that happened, a task may have been
      const cut = tasks.has(about) ? turnsAbout(about).filter((turn) => !turn.ended).length : 0;
      if (cut) fact(`${about}: cut off ${cut} time(s) and taken up again`);
      if (turnsAbout(about).length - cut !== 1) wrong.push(`${about} started ${turnsAbout(about).length} turns, ${cut} of them cut off`);
    }
    for (const agent of [manager, mobile]) { const got = own.filter((task) => task.assigneeId === agent.id).length; if (got !== 1) wrong.push(`${agent.name} got ${got} tasks for a face and a voice`); }
    need(!wrong.length, wrong.join('; '));
    fact(`exactly one turn for each of ${sent.length} messages and ${tasks.size} tasks of the app's own`);
  });

  await step('removed', async () => {
    await phone.remove();
    const left = await until(() => pc.call('devices.list'), (list) => Array.isArray(list) && !list.some((device) => device.id === row.id && device.status !== 'revoked'), 'the phone’s PC gone from the devices list', 120_000);
    fact(`removed: the PC's devices list is ${left.filter((device) => device.status !== 'revoked').map((device) => `${device.name} (${device.kind})`).join('; ')}`);
  });
}

const limit = setTimeout(() => { fact('FAILED: the whole took longer than 45 minutes'); void end(1); }, 45 * 60_000);
async function end(code) {
  clearTimeout(limit);
  for (const run of cleanup.reverse()) await Promise.resolve().then(run).catch(() => undefined);
  if (code && existsSync(path.join(out, 'pc', 'logs', 'runtime.log'))) log(`the PC's log: ${path.join(out, 'pc', 'logs', 'runtime.log')}`);
  console.log(`\n${facts.map((line) => ` - ${line}`).join('\n')}\n\n${code ? 'FAILED' : 'PASSED'}`);
  process.exit(code);
}
try { await main(); } catch (error) { bad += 1; log(`stopped: ${clip(error?.message ?? error, 1500)}`); }
await end(bad ? 1 : 0);
