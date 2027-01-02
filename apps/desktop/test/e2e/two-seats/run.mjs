// Two people of one company, each in their own whole Autark, join the same meeting outside by its link alone; a third browser is the
// person outside. Linux only, with xvfb, pulseaudio, ffmpeg and a Chrome whose start script sends meet.google.com to the port in /tmp/room-port:
//   node run.mjs <apps/desktop, built> <out folder> <key.pem> <cert.pem>
// Asked: does each stand there once, under their own name, with their own voice and camera; does each hear the others exactly once
// and never themselves; does no window open; what happens as one leaves. Writes report.json, log.txt and pictures.
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { roomServer } from './room-page.mjs';

const [root, out, key, cert] = process.argv.slice(2).map((one) => path.resolve(one));
const load = (file) => import(pathToFileURL(path.join(root, file)).href);
const { _electron, chromium } = await load('node_modules/playwright-core/index.mjs');
const { testNetworkEnv } = await load('scripts/test-network-env.mjs');
const { localRelays } = await load('test/e2e/lib/local-relays.mjs');
const { connect, acceptOn } = await load('test/e2e/lib/runtime-client.mjs');
const { runtimeInfo } = await load('test/ui/lib/runtime-info.mjs');
const CHROME = '/opt/google/chrome/chrome';
const LINK = 'https://meet.google.com/abc-defg-hij';
const TONES = { 'Kim Test': 440, 'Momo Test': 660, 'Person outside': 1000 };
const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });
mkdirSync(out, { recursive: true });
const begin = Date.now();
const say = (what, more = '') => {
  const line = `${Math.round((Date.now() - begin) / 1000)} s  ${what}  ${typeof more === 'string' ? more : JSON.stringify(more)}`;
  console.log(line.slice(0, 1500));
  appendFileSync(path.join(out, 'log.txt'), `${line}\n`);
};
async function until(what, read, good, ms = 60_000) {
  let value, error;
  for (const end = Date.now() + ms; ; await wait(300)) {
    try { value = await read(); error = undefined; if (good(value)) return value; } catch (caught) { error = caught; }
    if (Date.now() > end) throw new Error(`${what}: ${error?.message ?? JSON.stringify(value)}`);
  }
}

/** A beep of 300 ms every 2 s, as somebody's microphone. */
function voice(file, tone) {
  const rate = 48_000, seconds = 20, pcm = Buffer.alloc(rate * seconds * 2);
  for (let i = 0; i < rate * seconds; i++) {
    const t = (i / rate) % 2;
    const edge = Math.min(1, t / 0.01, Math.max(0, 0.3 - t) / 0.01);
    if (t < 0.3) pcm.writeInt16LE(Math.round(edge * 9000 * (Math.sin(2 * Math.PI * tone * t) + 0.4 * Math.sin(4 * Math.PI * tone * t))), i * 2);
  }
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + pcm.length, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(pcm.length, 40);
  writeFileSync(file, Buffer.concat([head, pcm]));
}
const camera = (file, colour) => execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${colour}:s=1280x720:r=30:d=2`, '-pix_fmt', 'yuv420p', file]);

/** One person's loudspeaker: a sound server of its own, whose output can be recorded. */
async function speaker(name) {
  const home = mkdtempSync(path.join(os.tmpdir(), 'ear-'));
  const { DISPLAY: _, ...base } = process.env; // no screen and no bus: a second sound server then meets nothing of the first
  const env = { ...base, HOME: home, XDG_RUNTIME_DIR: home, PULSE_RUNTIME_PATH: home, PULSE_STATE_PATH: home, DBUS_SESSION_BUS_ADDRESS: `unix:path=${home}/no-bus` };
  const server = spawn('pulseaudio', ['-n', '--daemonize=no', '--exit-idle-time=-1', '--use-pid-file=no', '--disable-shm=yes', '--log-target=stderr',
    '-L', `module-native-protocol-unix socket=${home}/native auth-anonymous=1`, '-L', 'module-null-sink sink_name=ear rate=48000 channels=2'], { env, stdio: ['ignore', 'ignore', openSync(path.join(out, `ear-${name.split(' ')[0]}.txt`), 'w')] });
  server.on('exit', (code, signal) => say(`the sound server of ${name} ended: ${code} ${signal}`));
  env.PULSE_SERVER = `unix:${home}/native`;
  await until(`${name}'s loudspeaker`, async () => { const asked = spawnSync('pactl', ['info'], { env, encoding: 'utf8', timeout: 5_000 }); return asked.status === 0 ? '' : `${asked.status} ${asked.stderr}`; }, (wrong) => wrong === '', 40_000);
  return {
    address: env.PULSE_SERVER,
    streams: () => (spawnSync('pactl', ['list', 'sink-inputs'], { env, encoding: 'utf8' }).stdout.match(/application\.process\.binary = "[^"]+"/g) ?? []),
    /** How often and how long each tone is heard in `seconds`. */
    hear: async (seconds) => {
      const tape = spawn('parec', ['-d', 'ear.monitor', '--format=s16le', '--rate=16000', '--channels=1'], { env, stdio: ['ignore', 'pipe', 'ignore'] });
      const parts = [];
      tape.stdout.on('data', (part) => parts.push(part));
      await wait(seconds * 1000);
      tape.kill();
      const raw = Buffer.concat(parts), pcm = new Float64Array(raw.length >> 1);
      for (let i = 0; i < pcm.length; i++) pcm[i] = raw.readInt16LE(i * 2) / 32768;
      return Object.fromEntries(Object.entries(TONES).map(([who, tone]) => [who, bursts(pcm, tone)]));
    },
    stop: () => server.kill(),
  };
}
/** The stretches in which a tone sounds: a beep of 300 ms every 2 s is heard once per 2 s; through two ways it comes twice or longer. */
function bursts(pcm, tone) {
  const step = 320, size = 640, loud = []; // 20 ms steps
  for (let at = 0; at + size <= pcm.length; at += step) {
    let re = 0, im = 0;
    for (let i = 0; i < size; i++) { const hann = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / size), turn = 2 * Math.PI * tone * i / 16_000; re += pcm[at + i] * hann * Math.cos(turn); im += pcm[at + i] * hann * Math.sin(turn); }
    loud.push(Math.hypot(re, im) * 4 / size);
  }
  const top = Math.max(0, ...loud);
  if (top < 0.003) return { db: Math.round(20 * Math.log10(top || 1e-6)), times: 0 };
  const starts = [], lengths = [];
  let from = -1, quiet = 0;
  for (const [at, value] of [...loud, ...Array(5).fill(0)].entries()) {
    if (value > top * 0.25) { if (from < 0) { from = at; starts.push(at * 20); } quiet = 0; } else if (from >= 0 && ++quiet > 2) { lengths.push((at - quiet + 1 - from) * 20); from = -1; quiet = 0; }
  }
  return { db: Math.round(20 * Math.log10(top)), times: starts.length, every: starts.slice(1).map((one, at) => one - starts[at]), lengths };
}

const report = { checks: {} };
const check = (what, good, seen) => { report.checks[what] = { good: good === true, seen }; say(good === true ? 'PASS' : 'FAIL', `${what}: ${JSON.stringify(seen)}`); };
const room = await roomServer({ key: readFileSync(key), cert: readFileSync(cert) });
writeFileSync('/tmp/room-port', String(room.port)); // the start script of Chrome reads it
const relays = await localRelays();
const people = [];
let outside, failed;

async function start(name, at, colour, ear) {
  const data = mkdtempSync(path.join(os.tmpdir(), `person-${at}-`));
  voice(path.join(out, `voice-${at}.wav`), TONES[name]);
  camera(path.join(data, 'camera.y4m'), colour);
  const token = randomBytes(24).toString('hex'); // the person's own: only they let another PC in
  const app = await _electron.launch({
    executablePath: path.join(root, 'node_modules/electron/dist/electron'), cwd: root, timeout: 90_000,
    args: [root, '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-video-capture=${path.join(data, 'camera.y4m')}`, `--use-file-for-fake-audio-capture=${path.join(out, `voice-${at}.wav`)}`],
    env: testNetworkEnv(data, { WORKFORCE_PERSON_TOKEN: token, WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0', WORKFORCE_TEST_FIND: relays.side().at(''), PULSE_SERVER: ear.address }, { discovery: at ? '127.0.0.3,127.0.0.2' : '127.0.0.2,127.0.0.3' }),
  });
  const person = { name, data, app, ear };
  people.push(person);
  person.page = await app.firstWindow();
  await person.page.waitForSelector('.shell', { timeout: 90_000 });
  const info = await runtimeInfo(data);
  person.rpc = await connect(info.port, token, 'cli');
  await person.rpc.call('settings.update', { onboarding: { step: 'done' }, profile: { name, ...(at ? {} : { company: 'Test Dojo' }) } });
  say(`${name}: app runs`);
  return person;
}
const shot = (person, name) => person.page.screenshot({ path: path.join(out, `${name}-${person.name.split(' ')[0]}.png`) }).catch((error) => say('no picture', error.message.slice(0, 120)));
const text = (person) => person.page.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').slice(0, 700));
const windows = (person) => person.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((one) => ({ shown: one.isVisible(), title: one.getTitle().slice(0, 30), url: one.webContents.getURL().split('?')[0].slice(0, 50) })));
const look = (ms = 5_000) => outside.evaluate(([tones, time]) => room.look(tones, time), [Object.values(TONES), ms]);
/** Somebody outside sees this person: connected, and a voice and a picture of their own. */
const loudest = (one) => Object.keys(TONES)[one.loud.indexOf(Math.max(...one.loud))];
const alone = (one, tone) => one.loud[tone] > -60 && one.loud.every((value, at) => at === tone || value < one.loud[tone] - 15);
async function join(person) {
  await person.page.locator('.meeting-join').click({ timeout: 40_000 });
  await person.page.getByRole('button', { name: 'Turn camera on' }).first().click({ timeout: 30_000 }).catch((error) => say('camera button', error.message.slice(0, 160)));
  say(`${person.name}: pressed Join`);
}
/** What each PC knows of the call: its row and the lines about it, and its log. */
async function dump(when) {
  for (const person of people) {
    const who = person.name.split(' ')[0];
    const all = [];
    for (let beforeSeq; person.chat && all.length < 2000;) { // each beep is a line of its own: the call's row lies far back
      const page = await person.rpc.call('messages.list', { conversationId: person.chat, limit: 100, ...(beforeSeq ? { beforeSeq } : {}) }).catch((error) => { all.push(error.message); return []; });
      const list = Array.isArray(page) ? page : page.messages ?? page.items ?? [];
      if (!list.length) break;
      all.push(...list);
      const first = Math.min(...list.map((one) => one.seq));
      if (!(first < (beforeSeq ?? Infinity))) break;
      beforeSeq = first;
    }
    writeFileSync(path.join(out, `${when}-${who}.json`), JSON.stringify(all.filter((one) => one?.meta?.via !== 'voice'), null, 1));
    if (existsSync(path.join(person.data, 'logs'))) cpSync(path.join(person.data, 'logs'), path.join(out, `logs-${who}`), { recursive: true });
  }
}
const names = () => room.inside().filter((name) => name !== 'Person outside').sort();

try {
  const ears = [await speaker('Kim Test'), await speaker('Momo Test')]; // both before an app takes the processor
  const kim = await start('Kim Test', 0, 'blue', ears[0]);
  const momo = await start('Momo Test', 1, 'red', ears[1]);
  await until('Kim can be reached', () => kim.rpc.call('remote.state').then(() => kim.rpc.call('system.info')).then((info) => info.peer), (peer) => peer?.status === 'open');
  const { companyId } = (await kim.rpc.call('remote.state')).self;
  const { deviceId } = (await momo.rpc.call('remote.state')).self;
  await momo.rpc.call('remote.connect', { code: companyId, name: momo.name });
  const [ask] = await until('Momo asks', () => kim.rpc.call('remote.state').then((state) => state.incoming), (list) => list.length === 1);
  await acceptOn(kim.rpc, momo.rpc, ask.id);
  await until('Momo is online', () => kim.rpc.call('devices.list').then((list) => list.find((one) => one.id === deviceId)?.status), (status) => status === 'online');
  await until('Momo has the company', () => momo.rpc.call('settings.get').then((settings) => settings.profile.company), (name) => name === 'Test Dojo');
  const guest = (await kim.rpc.call('people.list')).find((one) => one.name === momo.name).id;
  say('two PCs of one company');
  const chat = await kim.rpc.call('chats.create', { title: 'Design sync', agentIds: [], room: true, people: [guest] });
  await kim.rpc.call('chats.update', { id: chat.id, settings: { outsideLink: LINK } });
  for (const person of people) {
    await until(`${person.name} has the meeting`, () => person.rpc.call('chats.get', { id: chat.id }).then((one) => JSON.stringify(one), (error) => error.message), (one) => one.includes(LINK)); // rooms are not in the chat list
    person.chat = chat.id;
    await person.page.reload();
    await person.page.waitForSelector('.shell', { timeout: 60_000 });
    await person.page.evaluate((id) => { location.hash = `#/meeting/${id}`; }, chat.id);
  }

  const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
  outside = await browser.newPage({ ignoreHTTPSErrors: true });
  outside.on('pageerror', (error) => say('the person outside', error.message.slice(0, 200)));
  await outside.goto(`${LINK}#host`);
  await until('the person outside is in', async () => room.inside(), (all) => all.length === 1);
  say('the person outside is in');

  await join(kim);
  await until('Kim stands in the meeting outside', async () => names(), (all) => all.length === 1, 120_000).catch(async (error) => { say('Kim reads', await text(kim)); throw error; });
  await wait(12_000);
  const first = await look();
  check('1 Kim alone: own name, own voice', first.length === 1 && first[0].name === 'Kim Test' && alone(first[0], 0), first);
  await shot(kim, '1-alone');

  await join(momo);
  const was = room.log.length;
  await until('both stand in the meeting outside', async () => names(), (all) => all.length === 2, 120_000).catch(async (error) => { for (const person of people) say(`${person.name} reads`, await text(person)); say('room', room.log); throw error; });
  say('both are in', room.log.slice(was));
  await wait(15_000);
  const both = await look();
  check('2 outside: two people, each under their own name', JSON.stringify(both.map((one) => one.name).sort()) === JSON.stringify(['Kim Test', 'Momo Test']), both.map((one) => one.name));
  check('3 outside: each has only their own voice', both.length === 2 && both.every((one) => alone(one, Object.keys(TONES).indexOf(one.name))), both.map((one) => ({ name: one.name, loud: one.loud, most: loudest(one) })));
  check('4 outside: each has their own camera', both.length === 2 && both.every(({ name, colour }) => colour && (name.startsWith('Kim') ? colour[2] > 150 && colour[0] < 100 : colour[0] > 150 && colour[2] < 100)), both.map((one) => ({ name: one.name, size: one.size, colour: one.colour })));
  for (const person of people) {
    const heard = await person.ear.hear(20);
    const once = (one) => one.times >= 8 && one.times <= 11 && one.lengths.every((length) => length < 480);
    for (const who of Object.keys(TONES)) {
      if (who === person.name) check(`5 ${person.name} does not hear themselves`, heard[who].times === 0 || heard[who].lengths.every((length) => length < 100), heard[who]);
      else check(`5 ${person.name} hears ${who} once`, once(heard[who]), heard[who]);
    }
    say(`${person.name}: who plays sound`, person.ear.streams());
    const open = await windows(person);
    check(`6 ${person.name}: only Autark's own window shows`, open.filter((one) => one.shown).length === 1, open);
    say(`${person.name} reads`, await text(person));
    await shot(person, '2-both');
  }
  await outside.screenshot({ path: path.join(out, '2-outside.png') });
  await dump('2-both');

  const joined = room.log.length;
  await momo.page.getByRole('button', { name: 'Leave', exact: true }).first().click({ timeout: 20_000 });
  await until('Momo is gone outside', async () => names(), (all) => all.join() === 'Kim Test', 30_000);
  await wait(6_000);
  const stays = await look();
  check('7 Momo left: Kim stays, once, with the own voice', stays.length === 1 && stays[0].name === 'Kim Test' && alone(stays[0], 0), { stays, log: room.log.slice(joined) });

  await momo.page.evaluate((id) => { location.hash = `#/meeting/${id}`; }, chat.id);
  await join(momo);
  await until('Momo is back', async () => names(), (all) => all.length === 2, 120_000);
  await wait(10_000);
  const before = room.log.length;
  await kim.page.getByRole('button', { name: 'Leave', exact: true }).first().click({ timeout: 20_000 });
  await until('Kim is gone outside', async () => names(), (all) => all.join() === 'Momo Test', 60_000);
  await wait(12_000);
  const other = await look();
  check('8 Kim, who came first, left: Momo stays, once, with the own voice', other.length === 1 && other[0].name === 'Momo Test' && alone(other[0], 1), { other, log: room.log.slice(before) });
  const last = await momo.ear.hear(20);
  check('9 Momo still hears the person outside once', last['Person outside'].times >= 8 && last['Person outside'].times <= 11, last);
  await shot(momo, '3-last');
  await dump('3-last');
  for (const person of people) {
    await person.page.evaluate((id) => { location.hash = `#/chat/${id}`; }, chat.id);
    await wait(2_500);
    await shot(person, '4-chat');
  }
} catch (error) {
  failed = error;
  say('failed', String(error.stack ?? error).slice(0, 1200));
  say('room', room.log);
  await dump('failed').catch((caught) => say('no dump', caught.message));
  for (const person of people) if (person.page) { await shot(person, 'failed'); say(`${person.name} reads`, await text(person).catch((caught) => caught.message)); }
}
report.room = room.log;
report.failed = failed ? String(failed.message) : null;
writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 1));
for (const person of people) { await Promise.race([person.app.close().catch(() => undefined), wait(15_000)]); person.ear.stop(); }
const bad = Object.values(report.checks).filter((one) => !one.good).length;
say('end', `${Object.keys(report.checks).length - bad} good, ${bad} bad${failed ? ', stopped early' : ''}`);
process.exit(failed || bad ? 1 : 0);
