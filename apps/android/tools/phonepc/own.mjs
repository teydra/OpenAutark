// The proof of "Start without a PC" (docs/PHONE_RUNTIME.md, stage 2): a phone alone, with no PC anywhere, holds a company, and an
// agent in it does a real job there.
//   --apk <apk>   the app in a running emulator (emulator-phone.mjs), used by touch: its own start screen, then the first questions on
//                 the page. The stand-in for the model is entered there as a person enters a server of their own: Local server, vLLM,
//                 its address, Add
//   --process     the runtime alone, started the way the app starts it (--attended --own --key-in --peer self, the key and the phone
//                 over stdin): the company without Android, for a quick look on any Linux; there the first questions go over its door,
//                 all but the terms, which only a person accepts
// What it goes through: the size is asked before anything is fetched, the phone's Linux, the first questions, the Manager works
// (shell: a file, a git commit, read back), the app ended and opened again, the app's process ended by Android and nobody opening it,
// a to-do that comes due while the phone sleeps and no agent works, the same as the first with no network at all, what must not be there (a key file, or a key or the company's keys in a log), and with
// --apk the end of it: Delete and Cancel change nothing, Delete and yes leave nothing of the company on the phone.
// A turn counts only when each of its steps gave what it should and its own file and commit lie on the phone.
// The app knows the public meeting server alone. Before it is opened for the first time, the emulator is kept from finding that one.
// Owns: the order of the steps and what must hold after each. Never: a real company, account, model or meeting server; never prints a
// key, a token or the company's keys – it compares them here and says where one stands.
// Run: node own.mjs --out <empty folder> (--apk <apk> [--minutes <until that to-do is due, 3>] | --process --runtime <folder with app/>)

import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { arg, proof, until } from './company.mjs';
import { APP, look, quoted, run as adbRun, shell } from './emulator-page.mjs';
import { EmulatorPhone, PRIVATE, TITLE } from './emulator-phone.mjs';
import { clip, rpcTo, sleep, standIn, startRuntime, useStandIn } from './stand-in.mjs';

const appRoot = arg('runtime') && path.resolve(arg('runtime'));
const out = arg('out') && path.resolve(arg('out'));
const apk = arg('apk') && path.resolve(arg('apk'));
if (!out || Boolean(apk) === process.argv.includes('--process') || (!apk && !appRoot)) {
  console.error('usage: node own.mjs --out <folder> (--apk <apk> | --process --runtime <folder>)');
  process.exit(2);
}
const MINUTES = Number(arg('minutes') ?? 3); // how long the phone sleeps before its work is due
const { log, fact, step, cleanup, run } = proof(out);
const need = (ok, what) => { if (!ok) throw new Error(what); };
const seconds = (since) => Math.round((Date.now() - since) / 1000);

/** What the app itself says before there is a page, and before it deletes (OwnWords.java, OwnStart.java). */
const WORDS = { start: 'Start without a PC', size: /text="([^"]*\d+ MB to download now[^"]*)"/, yes: 'Start', only: /text="([^"]*exists only on this phone[^"]*)"/ };
const MEETING = 'telecoding-relay.onrender.com'; // ConnectionAddress.DEFAULT_RELAY

// ---- the app on the emulator ----------------------------------------------------------------------------------------------

/** The phone has no company of its own and nothing of its Linux, as on the first day. */
const holdsNone = (state) => state.available && state.own === undefined && !state.joined && !state.installed;

class OnAndroid {
  constructor() { this.phone = new EmulatorPhone({ apk, out, log, fact, until }); this.dir = this.phone.dir; }
  failed(title) { return this.phone.failed(title); }
  readFile(name) { return this.phone.readFile(name); }
  close() { return this.phone.close(); }
  get page() { return this.phone.page; }

  async begin(part, model) {
    const { phone } = this;
    await part('a phone with no company, and no PC anywhere', async () => {
      await phone.install(apk, model.port);
      await phone.browser('everything is tapped on Autark’s page', 'too old for Autark’s page');
      need(phone.withPage, 'this proof needs an Android whose browser can draw the page');
      await this.withoutMeetingServer();
      await phone.launch();
      const state = await phone.state();
      need(holdsNone(state), `the app does not begin empty: ${JSON.stringify(state)}`);
    }, true);
    await part('Start without a PC', () => this.setUp(), true);
    await part('the first questions, on the company’s page', () => this.firstQuestions(model), true);
  }

  /** Every question for the meeting server's address is refused in the emulator, whoever asks: the app, or the Linux inside it. */
  async withoutMeetingServer() {
    await shell('settings put global private_dns_mode off');
    for (const tool of ['iptables', 'ip6tables']) for (const way of ['udp', 'tcp']) await shell(`${tool} -w -I OUTPUT -p ${way} --dport 53 -m string --string ${MEETING.split('.')[0]} --algo bm -j REJECT`);
    await until(() => this.finds('dl-cdn.alpinelinux.org'), (found) => found === true, 'the emulator’s network', 60_000, 2000);
    need(!(await this.finds(MEETING)), 'the emulator still finds the public meeting server');
    fact('the emulator has a network, and cannot find the public meeting server');
  }
  async finds(host) { return /^ping \S+?\s?\(/im.test(await look(`ping -c 1 -W 2 ${host} 2>&1`)); }

  async setUp() {
    const { phone } = this;
    await phone.pressText(WORDS.start);
    const asked = await until(async () => WORDS.size.exec(await phone.onScreen())?.[1], (text) => typeof text === 'string', 'the question with the size', 20_000, 1000);
    await phone.picture('asks-first');
    need(!(await look(`ls ${PRIVATE} 2>/dev/null`)), 'something was put on the phone before the person said yes');
    fact(`it asks first: ${clip(asked, 300)}`);
    const before = await phone.received(), began = Date.now(), seen = [];
    await phone.pressText(WORDS.yes);
    let shot = false;
    await this.running(15 * 60_000, async (state) => {
      const now = `${state.state}${state.step ? ` ${state.step}` : ''}`;
      if (seen.at(-1) !== now) { seen.push(now); log(`   the phone: ${now}`); }
      if (!shot && state.state === 'setup') { shot = true; await phone.picture('sets-up'); }
    });
    await phone.battery();
    const got = await phone.received();
    fact(`from "Start" to running ${seconds(began)} s, ${((got.app - before.app) / 1e6).toFixed(1)} MB received, ${await shell(`du -sm ${PRIVATE} | cut -f1`)} MB on the disk; on the way: ${seen.join(' | ')}`);
    await phone.open();
    fact(`Android's notice: ${await phone.notice()}`);
    fact(`listens on the phone: ${await phone.listens()}`);
    await phone.commandLines(); // throws when a code stands there
  }
  /** The runtime inside the phone runs and the app holds its company (own is that company's id, there once the phone has its place in it); what stops it for good is said at once. */
  async running(ms, each = () => undefined) {
    const state = await until(async () => { const now = await this.phone.state(); await each(now); return now; }, (now) => (now?.state === 'on' && now.own) || now?.state === 'failed', 'the phone’s own company to be open', ms, 1500);
    need(state.state === 'on', `it stopped: ${JSON.stringify(state)}`);
  }

  async firstQuestions(model) {
    const { phone, page } = this;
    const card = () => page.eval(`['terms', 'first-run-ai', 'first-run-about'].find((id) => document.querySelector('[data-card="' + id + '"]')) ?? null`);
    const comes = (id, ms = 90_000) => until(card, (now) => now === id, `the card "${id}"`, ms);
    if (await until(card, (now) => typeof now === 'string', 'the first card', 120_000) === 'terms') { await phone.picture('terms'); await phone.tap('button', 'Accept and continue'); }
    await comes('first-run-ai');
    await sleep(1500); await phone.picture('which-ai');
    await phone.touch(() => page.spot('button.tile-local'), 'Local server');
    await phone.tap('combobox', 'Provider');
    await phone.touch(() => page.spot('[role="option"] .select-option-label', 'vLLM'), 'the provider vLLM');
    await phone.write('#add-local-url', `http://127.0.0.1:${model.port}/v1`);
    await phone.picture('own-server');
    await phone.tap('button', 'Add');
    await until(() => page.eval(`document.getElementById('add-local-url') === null`), (gone) => gone === true, 'the server to be added', 60_000);
    await phone.tap('button', 'Continue', 120_000);
    await comes('first-run-about');
    await phone.touch(() => page.spot('label:has(input[name="first-run-mode"][value="trust"])'), 'Trust AI');
    if (await page.eval(`document.querySelector('.first-run-share input').checked`)) await phone.touch(() => page.spot('.first-run-share .first-run-access-title'), 'the tick of the public library');
    await phone.write('input[autocomplete="name"]', 'Test Person');
    await phone.write('#first-run-company', 'Phone Company');
    need(await page.eval(`document.querySelector('input[name="first-run-mode"][value="trust"]').checked && !document.querySelector('.first-run-share input').checked`), 'the choices on the card are not the tapped ones');
    await phone.picture('about-you');
    await phone.tap('button', 'Start');
    const hash = await until(() => page.eval('location.hash'), (now) => /^#\/chat\/[^/?]+/.test(now), 'the Manager’s chat', 90_000);
    this.chat = decodeURIComponent(/^#\/chat\/([^/?]+)/.exec(hash)[1]);
    fact('the first questions answered by touch, a model server of one’s own among them; the Manager’s chat is open');
  }

  async call(...asked) { this.rpc ??= await this.phone.rpc(); return this.rpc(...asked); }
  /** Written and sent on the page; while nobody has opened the app, over the runtime's door. */
  async say(text) {
    if (!this.page) return this.call('messages.send', { conversationId: this.chat, body: text });
    await this.page.go(`#/chat/${encodeURIComponent(this.chat)}`);
    await this.phone.write('textarea.composer-input', text);
    await this.phone.tap('button', 'Send');
    await until(() => this.page.eval(`document.querySelector('textarea.composer-input')?.value`), (left) => left === '', 'the message to be sent', 20_000);
  }
  /** The person sees the answer in that chat. */
  async shows(tag) {
    if (!this.page) return;
    await until(() => this.page.text(), (text) => typeof text === 'string' && text.slice(text.lastIndexOf('DONE after')).includes(wrote(tag)), `the answer about ${tag} on the page`, 60_000);
    await sleep(1000); await this.phone.picture(`answer-${tag}`);
  }
  /** Its process ended as Android ends one, and back with nobody opening the app. */
  async endedByAndroid() { const took = await this.phone.endedBehind(); this.rpc = undefined; return took; }
  /** Ended for good, as "Force stop" does it: nothing of it runs any more, and Android lets nothing of it start before it is opened. */
  async end() {
    this.page?.close(); this.phone.page = undefined; this.rpc = undefined;
    await shell(`am force-stop ${APP}`);
    await this.phone.quiet();
  }
  async open() {
    await this.phone.launch();
    await this.running(240_000);
    await this.phone.open();
  }
  async network(on) {
    await shell(`svc wifi ${on ? 'enable' : 'disable'}; svc data ${on ? 'enable' : 'disable'}`);
    await until(() => this.finds('dl-cdn.alpinelinux.org'), (found) => found === on, `the network to be ${on ? 'back' : 'gone'}`, 90_000, 2000);
  }

  /** Every log a key could have come into, as [name, text, whether the app wrote it]. */
  async logs() {
    const read = async (...args) => String(await adbRun(args));
    const files = (await look(`find /data/data/${APP} -type f \\( -name '*.log' -o -name '*.log.*' -o -path '*/logs/*' \\) -not -path '*/autark-proof/*' 2>/dev/null`)).split('\n').filter(Boolean);
    need(files.includes(`${PRIVATE}/logs/runtime.log`), 'the runtime’s log was not found');
    const texts = [['logcat', await read('logcat', '-d'), false], ['the app’s lines in logcat', await read('logcat', '-d', `--uid=${await shell(`stat -c %u /data/data/${APP}`)}`), true], ['the command lines', await look('ps -A -o ARGS'), false]];
    for (const file of files) texts.push([file.replace(`/data/data/${APP}/`, ''), await read('exec-out', `cat ${quoted(file)}`), true]);
    return texts;
  }
  /** The phone's own key and its company's, as the app keeps them, and the code of the runtime's door. The runtime's key lies closed
   *  in the box; nobody but the app can read it, so for that one the logs are searched for its shape. */
  async secrets() {
    need(await look(`ls /data/data/${APP}/no_backup/phonepc-key/box 2>/dev/null`), 'the app’s box with the runtime’s key is not where it should be');
    const kept = [...(await shell(`cat /data/data/${APP}/shared_prefs/companies.xml`)).matchAll(/(seed|companyKey)(?:&quot;|\\?")\s*:\s*(?:&quot;|\\?")([\w+/=-]{20,})/g)];
    for (const name of ['seed', 'companyKey']) need(kept.some((match) => match[1] === name), `the app keeps no ${name} for its company`);
    return [...kept.map((match) => match[2]), JSON.parse(await shell(`cat ${PRIVATE}/home/.autark/runtime.json`)).token];
  }
  async keyFiles() { return look(`find /data/data/${APP} -name runtime.key 2>/dev/null`); }

  /** "Delete this company…" on its row in Settings › Devices, and the person's answer to the app's own question. What that one says. */
  async askedToDelete(answer) {
    const { phone } = this;
    await phone.openSettings();
    await phone.tap('button', `More for ${TITLE}`);
    await phone.tap('menuitem', 'Delete this company…');
    const asked = await until(async () => WORDS.only.exec(await phone.onScreen())?.[1], (text) => typeof text === 'string', 'the question before the company is deleted', 20_000, 1000);
    await phone.picture(`delete-${answer.toLowerCase()}`);
    await phone.pressText(answer);
    return asked;
  }
  /** The company that lives on this phone, by the name the app's own list gives it (not the company's ID). */
  async owns() { return (await this.phone.state()).own; }
  /** The person's yes, and what is left then; the same once more after the app ended and was opened again. */
  async deleted() {
    const { phone } = this;
    const secrets = await this.secrets();
    need((await this.where(secrets)).length, 'the search does not find the company’s keys while they are there');
    await phone.keepLog(); // it goes with the company
    await this.askedToDelete('Delete');
    const began = Date.now();
    phone.page?.close(); phone.page = undefined; this.rpc = undefined;
    await until(() => phone.state(), (state) => state?.state === 'off' && holdsNone(state), 'the phone to be as on the first day', 90_000, 1000);
    await phone.quiet();
    const took = seconds(began);
    for (const again of [false, true]) {
      const when = again ? ' after the app was opened again' : '';
      if (again) { await this.end(); await phone.launch(); }
      await phone.pressText(WORDS.start); // the way in is there again, and asks as on the first day
      await until(async () => WORDS.size.test(await phone.onScreen()), Boolean, `the question with the size${when}`, 20_000, 1000);
      await phone.picture(again ? 'deleted-opened-again' : 'deleted');
      await shell('input keyevent BACK');
      need(holdsNone(await phone.state()), `the company is back${when}`);
      const files = await look(`find ${PRIVATE} /data/data/${APP}/no_backup/phonepc-key -type f 2>/dev/null | head -5`);
      need(!files, `files of the company are still there${when}: ${files}`);
      const found = await this.where(secrets);
      need(!found.length, `a key of the deleted company is still on the phone${when}, in ${found.join(', ')}`);
    }
    return took;
  }
  /** The app's files outside its Linux that hold one of these: their names, never what it is. */
  async where(secrets) {
    const mark = '== file ';
    const all = String(await adbRun(['exec-out', `find /data/data/${APP} -type f -size -8192k -not -path '${PRIVATE}/*' -not -path '*/code_cache/*' -exec sh -c 'for f; do echo; echo "${mark}$f"; cat "$f"; done' sh {} +`]));
    const files = all.split(`\n${mark}`).slice(1);
    need(files.length, 'no file of the app could be read');
    return files.filter((file) => secrets.some((secret) => file.includes(secret))).map((file) => file.slice(0, file.indexOf('\n')).replace(`/data/data/${APP}/`, ''));
  }
}

// ---- the runtime without Android --------------------------------------------------------------------------------------------

/** What the app does with the runtime, done by this script: see PhonePc.java for the same command and PcRun.java for the lines. */
class OnProcess {
  constructor() {
    this.home = path.join(out, 'phone'); this.data = path.join(this.home, '.autark'); this.dir = path.join(this.home, 'autark-proof'); this.starts = 0; this.errors = '';
    mkdirSync(this.data, { recursive: true });
    writeFileSync(path.join(this.data, 'settings.json'), JSON.stringify({ devices: { peerPort: 0 } })); // never the port of an Autark that runs here
    this.key = randomBytes(32).toString('base64');
    this.identity = { id: 'dev_testphoneapp', name: 'Test phone', pub: generateKeyPairSync('ed25519').publicKey.export({ format: 'jwk' }).x };
  }
  async begin(part, model) {
    await part('the runtime starts as the app starts it, with no company and no PC', () => this.open(), true);
    await part('the first questions, over the runtime’s door', async () => {
      // The terms stay unaccepted here: that is the person's own step, and this runtime rightly takes it from no script. --apk taps the card.
      need((await useStandIn((...asked) => this.call(...asked), `http://127.0.0.1:${model.port}/v1`)).length, 'the stand-in is no usable model');
      this.chat = (await this.call('onboarding.start')).conversationId;
    }, true);
  }
  async open() {
    const said = [];
    // port 9 of this machine: a meeting server where nothing answers
    const running = startRuntime({ appRoot, data: this.data, cwd: this.home, stdin: 'pipe', env: { WORKFORCE_WORKSPACE: path.join(this.home, 'Workforce'), WORKFORCE_DISCOVERY_TARGETS: '127.0.0.2' },
      args: ['--peer', 'self', '--attended', '--key-in', '--name', 'Test phone (Linux)', '--own', '--phone', this.identity.id, '--relay', 'ws://127.0.0.1:9'],
      says: (line) => { said.push(line); log(`   the runtime says: ${Object.keys(line).join(', ')}`); } }); // the names alone: a line may hold the company's keys
    this.child = running.child; this.stderr = running.stderr; this.starts += 1;
    this.child.stdin.on('error', () => undefined);
    this.child.stdin.write(`${JSON.stringify({ key: this.key })}\n${JSON.stringify({ phone: this.identity })}\n`);
    await running.ready;
    const { grant, why } = await until(() => said.find((line) => 'grant' in line), Boolean, 'the phone’s place in the company', 60_000);
    need(grant, `no place for the phone: ${why}`);
    this.company = grant.company.key;
    const { port, token } = JSON.parse(readFileSync(path.join(this.data, 'runtime.json'), 'utf8'));
    this.token = token; this.rpc = rpcTo(port, token);
  }
  async end() {
    const gone = new Promise((resolve) => this.child.once('exit', resolve));
    this.child.stdin.end();
    const code = await Promise.race([gone, sleep(30_000).then(() => 'nothing')]);
    this.errors += this.stderr();
    need(code === 0, `the runtime ended with ${code} after its pipe closed`);
  }
  async call(...asked) { return this.rpc(...asked); }
  say(text) { return this.call('messages.send', { conversationId: this.chat, body: text }); }
  readFile(name) { const file = path.join(this.dir, name); return existsSync(file) ? readFileSync(file, 'utf8') : undefined; }
  files() { return readdirSync(this.home, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath, entry.name)); }
  async logs() {
    // the runtime's door is described in runtime.json, for programs on this machine: its code belongs there
    const files = this.files().filter((file) => file.startsWith(this.data) && !/\.db(?:-wal|-shm)?$|runtime\.json$/.test(file));
    return [['what the runtime printed', this.errors + this.stderr(), true], ...files.map((file) => [path.relative(this.home, file), readFileSync(file, 'latin1'), /\.log(?:\.|$)/.test(file)])];
  }
  async secrets() { return [this.key, this.token, ...Object.entries(this.company).filter(([name, value]) => name !== 'pub' && String(value).length >= 40).map(([, value]) => value)]; }
  async keyFiles() { return this.files().filter((file) => path.basename(file) === 'runtime.key').join(', '); }
  async close() { if (this.stderr) writeFileSync(path.join(out, 'phone.log'), this.errors + this.stderr()); if (this.child?.exitCode === null) this.child.kill('SIGKILL'); }
}

// ---- the agent's work -------------------------------------------------------------------------------------------------------

const wrote = (tag) => `written-by-an-agent-${tag}`;
/** Three commands in the phone's Linux, and what each must give: a file, a git commit (the newest stands first), the file read back. */
const plan = ({ dir, tag }) => [
  { args: { command: `mkdir -p ${dir} ; cd ${dir} ; echo ${wrote(tag)} > note-${tag}.txt` }, gives: /^exit 0\b/ },
  { args: { command: `git init -q . ; git add . ; git -c user.name=Agent -c user.email=agent@example.invalid commit -q -m ${tag} ; git log --oneline`, cwd: dir }, gives: new RegExp(`^exit 0\\s+[0-9a-f]{7,} ${tag}(?:\\r?\\n|$)`) },
  { args: { command: `cat note-${tag}.txt`, cwd: dir }, gives: new RegExp(`^exit 0\\s+${wrote(tag)}(?![\\w-])`) },
].map((one) => ({ tool: /shell.?.?exec$/, ...one }));

/** Where one of these stands in a log, never what it is. */
function leaks(texts, secrets) {
  const shapes = [['a line with a key', /"key"\s*:\s*"[A-Za-z0-9+/]{43}="/], ['a line with the company’s keys', /"grant"\s*:\s*\{/]];
  const bare = ['something with a key’s shape', /(?<![\w+/=-])[A-Za-z0-9+/]{43}=(?![\w+/=])/];
  return texts.flatMap(([name, text, own]) => [
    ...(secrets.some((secret) => text.includes(secret)) ? [`${name}: a secret of this company`] : []),
    ...[...shapes, ...(own ? [bare] : [])].filter(([, shape]) => shape.test(text)).map(([what]) => `${name}: ${what}`),
  ]);
}

// ---- the way ----------------------------------------------------------------------------------------------------------------

async function main() {
  const model = await standIn({ plan, log });
  cleanup.push(() => model.close());
  const phone = apk ? new OnAndroid() : new OnProcess();
  cleanup.push(() => phone.close());
  const part = (title, work, must) => step(title, async () => { try { await work(); } catch (error) { await phone.failed?.(title); throw error; } }, must);
  const messages = () => phone.call('messages.list', { conversationId: phone.chat, limit: 50 });
  let manager, company;
  const companyId = async () => (await phone.call('remote.state')).self.companyId;

  /** A message to the Manager and its whole turn: one turn, every step right, the answer in the chat, the file and the commit on the
   *  phone's disk, where there was none before. The seconds it took. */
  const turn = async (tag) => {
    const note = `note-${tag}.txt`, began = Date.now();
    need(phone.readFile(note) === undefined, `${note} is on the phone before anybody wrote it`);
    const before = new Set((await messages()).map((message) => message.id));
    await phone.say(`Write a note, commit it with git and read it back. CHAT=${phone.chat} WORKDIR=${phone.dir} TAG=${tag}`);
    const answer = (list) => Array.isArray(list) && list.findLast((message) => message.authorId === manager.id && message.state === 'final' && !before.has(message.id) && /^(?:DONE|FAILED|STOPPED)/.test(message.body ?? ''));
    const said = answer(await until(messages, answer, `the Manager’s answer about ${tag}`, 240_000, 1000)).body;
    need(/^DONE after 3 tool calls/.test(said), `no finished turn: ${clip(said, 400)}`);
    const turns = model.seen.turns.filter((one) => one.about === tag);
    need(turns.length === 1 && turns[0].ended && !turns[0].wrong.length, `${tag}: ${turns.length} turns, ended ${turns.map((one) => one.ended).join()}, wrong steps ${turns.map((one) => one.wrong.join('+') || 'none').join()}`);
    need(phone.readFile(note)?.trim() === wrote(tag), `${note} on the phone holds ${clip(JSON.stringify(phone.readFile(note)) ?? 'nothing', 200)}`);
    need(new RegExp(`\\tcommit(?: \\(initial\\))?: ${tag}$`, 'm').test(phone.readFile('.git/logs/HEAD') ?? ''), `the commit ${tag} is not in the folder's git`);
    await phone.shows?.(tag);
    return seconds(began);
  };
  /** The company as it was: the same ID, and the chat with what was said in it. */
  const theSame = async (tag) => {
    need(await companyId() === company, 'another company is open than before');
    need((await messages()).some((message) => message.authorId === manager.id && message.body?.includes(wrote(tag))), 'the chat does not hold what was said before');
  };

  await phone.begin(part, model);

  await part('the Manager works on the phone', async () => {
    manager = (await phone.call('agents.list')).find((agent) => agent.template === 'manager');
    company = await companyId();
    need(manager && company, 'the company has no Manager or no ID');
    const devices = (await phone.call('devices.list')).filter((device) => device.status !== 'revoked');
    fact(`the company's devices: ${devices.map((device) => `${device.name} (${device.kind}, ${device.status})`).join('; ')}`);
    need(devices.filter((device) => device.kind === 'pc').length === 1, 'the company has another PC than this phone');
    fact(`a message to the Manager, a file written, committed and read back in the phone's Linux (${await turn('first')} s); file and commit are on the phone's disk`);
  }, true);

  await part('ended and opened again', async () => {
    await phone.end();
    const began = Date.now();
    await phone.open();
    const took = seconds(began);
    await theSame('first');
    fact(`ended, then opened again: the same company and chat after ${took} s without a question; one more turn (${await turn('again')} s)`);
  });

  if (apk) await part('ended by Android, and nobody opens the app', async () => {
    const { gone, back } = await phone.endedByAndroid();
    await theSame('first');
    fact(`the app's process killed: its Linux gone after ${gone} s, the company open again after ${back} s with nobody opening the app; the Manager's whole turn meanwhile (${await turn('alone')} s)`);
    await phone.open();
  });

  if (apk) await part('work with a time, while the phone sleeps', async () => {
    const { phone: android } = phone, ahead = await android.clockAhead(), now = () => Date.now() + ahead; // the phone's clock, to a second
    const alarmFor = async (at) => { const text = await android.clockText(at); return until(() => android.alarm(), (alarm) => alarm.when === text, `Android's alarm at ${text}`, 20_000, 1000); };
    // The runtime gives the Manager timed work of its own (a photo and the logo, five minutes after the first answer), and the alarm holds the earliest: only this part's to-do may be due.
    const others = (await phone.call('tasks.list', { status: ['open', 'waiting'] })).filter((one) => one.at);
    for (const { id } of others) await phone.call('tasks.finish', { id, status: 'dropped' });
    if (others.length) fact(`dropped first, because it had a time too: ${others.map((one) => one.title).join('; ')}`);
    const minute = Math.ceil(now() / 1000) * 1000, later = minute + 3_600_000, at = minute + MINUTES * 60_000;
    const task = await phone.call('tasks.create', { title: 'Look through the morning list', at: later, to: manager.id });
    await alarmFor(later);
    await phone.call('tasks.update', { id: task.id, patch: { at } });
    const { why } = await alarmFor(at);
    const begun = () => model.seen.turns.filter((one) => one.about === `task ${task.id}`);
    need(!begun().length, 'the work began before its time');
    const { still, stood, said } = await android.asleep(async () => {
      await until(() => begun()[0]?.ended, Boolean, 'the work to begin on the sleeping phone, and its turn to end', at - now() + 120_000);
    });
    const late = (begun()[0].at + ahead - at) / 1000;
    need(begun().length === 1 && late > -2 && late < 60, `${begun().length} turns, the first ${late} s after its time`);
    const rang = [...said.matchAll(/^\s*(\d+\.\d+) .*work is due: (.*)$/gm)].map(([, when, what]) => ({ after: Number(when) - at / 1000, what })).filter(({ after }) => after > -2 && after < 60);
    need(rang.length === 1 && rang[0].what === 'the runtime hears it', `Android's alarm: ${JSON.stringify(rang)}; the app's lines: ${clip(said, 800)}`);
    const own = /the processor stood still for (\d+) of the \d+ s since it was set/.exec(said)?.[1];
    need(own, `the app does not say how long the processor stood still: ${clip(said, 800)}`);
    fact(`a to-do due in ${MINUTES} min, the phone off its charger, dark and in deep sleep (${still} to the end), no agent working: Android's alarm (exact by ${why}) moved with the to-do's time and went off ${rang[0].after.toFixed(1)} s after it, the agent's turn began ${late.toFixed(1)} s after it; the processor stood still for ${stood} s of that sleep, by the app's own word for ${own} s until the alarm`);
    await phone.open();
  });

  // Without any network there is no meeting server either; the emulator could not find the public one from the beginning.
  await part(apk ? 'opened with no network at all' : 'opened once more, the meeting server unreachable as before', async () => {
    await phone.end();
    await phone.network?.(false);
    try {
      const began = Date.now();
      await phone.open();
      const took = seconds(began);
      await theSame('first');
      const relay = (await phone.call('remote.relay')).status;
      need(relay !== 'connected', 'it reached a meeting server');
      fact(`${apk ? 'no network' : 'no meeting server'} (the runtime says "${relay}"): open after ${took} s, and a whole turn runs (${await turn('offline')} s)`);
    } finally { await phone.network?.(true); }
  });

  await part('no key where none belongs', async () => {
    const files = await phone.keyFiles();
    need(!files, `a key file lies in the data folder: ${files}`);
    const texts = await phone.logs(), found = leaks(texts, await phone.secrets());
    need(!found.length, `a secret in a log – ${found.join('; ')}`);
    fact(`no runtime.key; neither the runtime's key nor the company's keys in ${texts.length} places searched (${clip(texts.map(([name]) => name).join(', '), 500)})`);
  });

  if (!apk) { await part('it ends when the app closes its pipe', () => phone.end()); return; }

  await part('Delete, then Cancel: nothing changes', async () => {
    const before = await phone.owns();
    need(before, 'no company lives on this phone before it is asked');
    const asked = await phone.askedToDelete('Cancel');
    await sleep(3000);
    need(await phone.owns() === before, 'the company is not there any more after Cancel');
    await theSame('first');
    fact(`before it deletes it asks: ${clip(asked, 300)} After Cancel the company is there and the Manager works (${await turn('kept')} s)`);
  });

  await part('Delete, then yes: nothing of it stays', async () => {
    const { phone: android } = phone;
    await phone.call('tasks.create', { title: 'Look through the list of tomorrow', at: Date.now() + 86_400_000, to: manager.id });
    await until(() => android.alarm(), (alarm) => alarm.when, 'an alarm of Android\'s before the deletion', 20_000, 1000);
    const took = await phone.deleted(), { when } = await android.alarm();
    need(!when, `Android still holds an alarm for ${when}`);
    fact(`gone ${took} s after the yes: no file of its Linux, no key box, none of its keys in the app's files and no alarm; "${WORDS.start}" is offered again, also after the app was opened anew`);
  });
}

await run(main, 45);
