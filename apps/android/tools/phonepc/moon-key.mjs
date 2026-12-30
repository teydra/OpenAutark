// The proof that a phone uses the company's OpenAI key by itself: a PC holds the entry, the phone joins and never gets a key by hand, the
// PC is switched off, and Moonwalk's quick press (runtime/moonwalk/ask-quick.ts) still goes out from the phone with that key. The entry is
// written as a person's may be: a voice model with its use and gpt-6-luna without one, the key as a secret's handle.
// Two ways, each with its counter-check, the same with that account off on the phone, so that a yes means the key:
//   --process   the phone's runtime on this machine, no Android: how soon after joining the key can be used, and that it is with the PC off
//   --apk       the app in the emulator, its own runtime turned on by the person's taps (what they see is in the pictures): a whole job in
//               the moon's bubble, the press lands in probe/Shop.java, which writes down what was really pressed
// OpenAI is a stand-in here (quick-runtime.mjs makes the copies that ask it), the worker's model too. The key is made up in this run; what
// is written down is only whether the right one came. How well the real Luna chooses is not shown here.
// Owns: the two stand-ins' plays, and what must hold. Never: a real key, account, company, model or phone.
// Run: node moon-key.mjs --runtime <copy with app/> --relay <services/remote-relay> --out <empty folder> (--process | --apk <copy>), with
// probe/build.sh's apps in the folder "probe" beside the APK

import { randomBytes } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';

import { arg, proof, until } from './company.mjs';
import { QUICK_PORT } from './quick-runtime.mjs';
import { clip, sleep, standIn } from './stand-in.mjs';
import { Office, OnProcessJoined } from './voice-runtime.mjs';

const [appRoot, relay, out, apk] = ['runtime', 'relay', 'out', 'apk'].map((name) => arg(name) && path.resolve(arg(name)));
const shopApk = apk && path.join(path.dirname(apk), 'probe', 'shop.apk');
const onProcess = process.argv.includes('--process');
if (!appRoot || !relay || !out || !onProcess && !(apk && existsSync(shopApk))) {
  console.error('usage: node moon-key.mjs --runtime <folder> --relay <folder> --out <folder> (--process | --apk <apk>), and beside the APK the folder "probe" from probe/build.sh');
  process.exit(2);
}
const { log, fact, step, cleanup, run } = proof(out);
const need = (ok, what) => { if (!ok) throw new Error(what); };
const WebSocket = createRequire(path.join(relay, 'package.json'))('ws');

const LUNA = 'gpt-6-luna', KEY = `sk-proof-${randomBytes(24).toString('hex')}`;
const OPEN_MS = 100_000; // ask-quick.ts: an open line is not opened again within it
const ORDER = 'In Probe shop put one Tea into the basket and tell me what the basket says.';

// ---- OpenAI, on this machine ------------------------------------------------------------------------------------------------

/** What Luna says to a screen: the Add in Tea's row while the basket is empty, "finished" after it, and nothing it is sure of elsewhere. */
function choose(body) {
  const { choices } = body.questions.find((question) => question.type === 'choice');
  const now = body.input.slice(body.input.lastIndexOf('THE SCREEN NOW'));
  if (/Basket: [1-9]/.test(now)) return 'finished';
  return choices.find(({ value, description }) => /^\d+$/.test(value) && /^Add\b.*\bTea\b/s.test(description))?.value ?? 'unclear';
}
const answered = (choice) => ({ answers: [
  { type: 'choice', choice, confidence: 0.97, probabilities: [{ probability: 0.97 }, { probability: 0.01 }] },
  ...[0.01, 0.01, 0.98].map((probability) => ({ type: 'predicate', probability })), // is it final, are there several, is the screen ready
], usage: { input_tokens: 900 } });

/** `seen`: every request with its time, what it was and whether the key was the right one, never the key itself. */
async function openAi() {
  const seen = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const what = `${req.method} ${req.url.replace(/^\/v1/, '').replace(/\?.*/, '')}`, one = { at: Date.now(), what, right: req.headers.authorization === `Bearer ${KEY}` };
      const say = (status, value) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
      seen.push(one);
      const model = (id) => ({ id, object: 'model', created: 1, owned_by: 'openai' });
      if (!one.right) say(401, { error: { message: 'Incorrect API key provided.', code: 'invalid_api_key' } });
      else if (what === 'GET /models') say(200, { object: 'list', data: ['gpt-live-1.2', LUNA].map(model) });
      else if (what === `GET /models/${LUNA}`) say(200, model(LUNA));
      else if (what === 'POST /decisions') {
        try { const body = JSON.parse(Buffer.concat(chunks).toString('utf8')); one.choice = choose(body); say(200, answered(one.choice)); log(`Luna sees: ${clip(body.input.slice(body.input.indexOf('DONE SO FAR')).replace(/\s*\n\s*/g, ' / '), 1500)}`); } catch (error) { one.choice = `not understood: ${error.message}`; say(400, { error: { message: 'not understood' } }); }
      } else say(404, { error: { message: 'no such path here' } });
      log(`OpenAI's stand-in: ${what}, the key is ${one.right ? 'right' : 'WRONG'}${one.choice ? `, it says ${one.choice}` : ''}`);
    });
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(QUICK_PORT, '127.0.0.1', resolve); });
  cleanup.push(() => { server.close(); server.closeAllConnections(); });
  return { seen, of: (what, since = 0) => seen.filter((one) => one.what === what && one.at >= since) };
}
const LINE = `GET /models/${LUNA}`, PRESS = 'POST /decisions';

// ---- the worker (Haiku's place) ---------------------------------------------------------------------------------------------

/** Luna and the worker are asked at the same moment, the first presses. The real worker takes about a second, so this one is no instant either. */
const THINKS_MS = 2000;
const worker = { asked: 0 };
function say(body) {
  const system = [body.system ?? ''].flat().map((part) => part.text ?? part).join('');
  if (!system.startsWith('You work one Android phone')) return undefined;
  const shown = body.messages.filter((one) => one.role === 'user').map((one) => [one.content].flat().map((part) => part.text ?? part).join('')).reverse();
  const add = shown.map((text) => /Tea[^[\n]*\[(?:\w+ )?(\d{3,4}) Add/.exec(text)?.[1]).find(Boolean); // a later message brings only what changed
  worker.asked += 1;
  if (/Basket: [1-9]/.test(shown[0])) return '= "One thing is in the basket now." "Basket: 1"';
  if (!add) return 'u "Probe shop"';
  return sleep(THINKS_MS).then(() => add);
}

// ---- the company ------------------------------------------------------------------------------------------------------------

/** The entry as company-8's: accounts.add makes the account and puts the key among the secrets, the rest is written over it. */
async function withKey(pc, model) {
  await pc.call('accounts.add', { provider: 'anthropic', label: 'Stand-in for Moonwalk', baseUrl: `http://127.0.0.1:${model.port}/v1`, apiKey: 'stand-in' }); // Moonwalk's worker is a Claude model
  await pc.call('accounts.add', { provider: 'openai', label: 'OpenAI', apiKey: KEY });
  const made = (await pc.call('settings.get')).providers.openai;
  need(/^secret:\/\//.test(made?.key ?? ''), `the entry openai holds no handle: ${JSON.stringify(made)?.replaceAll(KEY, 'THE KEY')}`);
  await pc.call('settings.update', { providers: { openai: { ...made, models: [{ id: 'gpt-live-1.2', uses: ['voice'] }, LUNA] } }, routing: { allowPaidFallback: true } });
  const { providers: { openai }, routing } = await until(() => pc.call('settings.get'), (now) => now.providers?.openai?.models?.length === 2, 'the entry with its two models', 20_000);
  await pc.call('models.list', { refresh: true });
  fact(`on the PC, before the phone joins: ${JSON.stringify(openai)}, allowPaidFallback ${routing.allowPaidFallback}`);
}
const accountOn = async (phone) => (await phone.call('accounts.list')).find((account) => account.provider === 'openai');
const told = (account) => (account ? `state ${account.state}, enabled ${account.enabled}` : 'no account');
/** On this phone alone, by its own runtime. */
async function turn(phone, on) {
  const { id } = await accountOn(phone);
  await phone.call('accounts.update', { id, enabled: on });
  await until(() => accountOn(phone), (account) => Boolean(account?.enabled) === on, `the OpenAI account to be ${on ? 'on' : 'off'} on the phone`, 15_000);
}
/** Neither log may hold the key. */
function keptSecret() {
  const files = readdirSync(out, { recursive: true, withFileTypes: true }).filter((one) => one.isFile() && /\.(log|txt)$/.test(one.name)).map((one) => path.join(one.parentPath, one.name));
  const holds = files.filter((file) => readFileSync(file, 'utf8').includes(KEY));
  need(!holds.length, `the key stands in ${holds.join(', ')}`);
  fact(`the key stands in none of the ${files.length} logs`);
}

// ---- without Android --------------------------------------------------------------------------------------------------------

async function inProcess(office, service) {
  /** `moonwalk.warm` is what the open moon calls: with a usable key it opens Luna's line, and the stand-in sees with what. */
  class Joining extends OnProcessJoined {
    reach() { super.reach(); this.joinedAt = Date.now(); }
  }
  const phone = new Joining({ office, WebSocket, out, appRoot });
  cleanup.push(() => phone.close());
  await office.asPerson('accounts.list'); // writes the phone's line, which the phone then brings along
  await phone.begin(step);
  await step('how soon after joining the key can be used, the PC still on', async () => {
    await until(() => phone.call('devices.list'), (devices) => devices.some?.((device) => device.id === 'phone_test'), 'the phone’s own line', 60_000, 200);
    const seen = new Set();
    await until(async () => { const now = told(await accountOn(phone)); if (!seen.has(now)) { seen.add(now); fact(`${since(phone)} s after joining the phone has: ${now}`); } await phone.asPerson('moonwalk.warm'); return service.of(LINE, phone.joinedAt); }, (all) => all.length > 0, 'Luna’s line opened from the phone', 120_000, 300);
    const [first] = service.of(LINE, phone.joinedAt);
    fact(`${Math.round((first.at - phone.joinedAt) / 100) / 10} s after joining the phone opens Luna’s line (looked at from ${since(phone)} s on at the latest), the key is ${first.right ? 'right' : 'WRONG'}`);
    need(first.right, 'the phone came with another key');
  });
  await step('the PC is switched off', async () => { fact(`the PC is off; the phone lists: ${await office.off(phone)}`); }, true);
  await step('the PC off: Luna’s line opens from the phone with the company’s key, and with that account off it does not', async () => {
    const last = service.of(LINE).at(-1)?.at ?? 0, warm = () => phone.asPerson('moonwalk.warm');
    await sleep(Math.max(0, last + OPEN_MS + 5000 - Date.now()));
    const off = Date.now();
    await turn(phone, false); await warm(); await sleep(8000);
    need(!service.of(LINE, off).length, 'the line was opened although the account is off');
    fact('counter-check, the account off on the phone: nothing goes to OpenAI');
    const on = Date.now();
    await turn(phone, true); await warm();
    const [again] = await until(() => service.of(LINE, on), (all) => all.length > 0, 'Luna’s line with the PC off', 15_000);
    need(again.right, 'the key is another one');
    fact(`the PC off, the account on: Luna’s line opens ${again.at - on} ms later, the key is right`);
  });
}
const since = (phone) => Math.round((Date.now() - phone.joinedAt) / 100) / 10;

// ---- in the emulator --------------------------------------------------------------------------------------------------------

async function inEmulator(office, service, model) {
  const { adb, APP, look, shell } = await import('./emulator-page.mjs');
  const { EmulatorPhone, PRIVATE } = await import('./emulator-phone.mjs');
  const phone = new EmulatorPhone({ apk, out, log, fact, until, relayPort: office.relayPort });
  cleanup.push(() => phone.close());
  const mine = {}; // the phone's runtime

  await step('a linked phone whose person turns its own runtime on', async () => {
    try {
      await phone.prepare(office.pc, model.port);
      need(phone.withPage, 'this proof needs an Android whose browser can draw the page');
      await adb('reverse', `tcp:${QUICK_PORT}`, `tcp:${QUICK_PORT}`);
      await phone.switchOn(office.pc);
      const on = Date.now();
      await office.hasPhone();
      mine.call = await phone.rpc(0);
      const account = await until(() => accountOn(mine), (one) => one?.enabled && one.state !== 'needs_login', 'the OpenAI account on the phone', 120_000);
      fact(`${Math.round((Date.now() - on) / 1000)} s after its row says "On" the phone has the OpenAI account: ${told(account)}; nobody typed a key there`);
    } catch (error) { await phone.failed('turning it on').catch(() => undefined); throw error; }
  }, true);
  await step('the person lets agents use its screen, and the PC is switched off', async () => {
    await adb('install', '-r', shopApk);
    await phone.screenUse(true);
    fact(`the PC is off; the phone lists: ${await office.off(mine)}`);
    await phone.withPcOff();
    await phone.home(); await phone.launch(); await phone.attach();
    await shell(`pm grant ${APP} android.permission.RECORD_AUDIO`);
  }, true);

  const pill = (pattern, ms = 12_000) => until(() => phone.tell('moon-line'), (line) => pattern.test(line), String(pattern), ms);
  let marks = 0;
  /** The order written into the moon's bubble, up to its answer there; what the shop wrote down, and when it began. */
  const job = async (name) => {
    const mark = `mark-${++marks}-`, began = Date.now(), before = { ...worker };
    await shell('input keyevent HOME; am force-stop com.autark.probe.shop'); await sleep(2500);
    // An empty PIN field on the screen counts as a sign-in, and Luna is never asked there (job-next.ts `quickly`): this shop has none.
    await shell('am start -W -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -n com.autark.probe.shop/com.autark.probe.Shop --es do nopin'); await sleep(1500);
    await shell('input keyevent HOME'); await sleep(1500);
    await shell(`log -p i -t PROBE ${mark}`);
    await phone.openAt('#/chats');
    await phone.tap('button', 'Moonwalk', 60_000, () => pill(/^\d+ \d+ /).then(() => true, () => false)); // the app steps back at once
    const [x, y] = (await pill(/^\d+ \d+ Listening/)).split(' ').map(Number);
    await shell(`input swipe ${x - 100} ${y} ${x - 100} ${y} 900`); // nobody can speak to the emulator: a long press on the words opens the field
    await until(() => look('dumpsys window'), (seen) => /mCurrentFocus=.*/.exec(seen)?.[0].includes(APP), 'the field in the bubble');
    await until(() => look('dumpsys input_method'), (seen) => /mInputShown=true/.test(seen), 'the keyboard for that field');
    await shell(`input text '${ORDER.replaceAll(' ', '%s')}'`);
    await phone.picture(`${name}-order`);
    await shell('input keyevent ENTER');
    const answer = await pill(/One thing is in the basket now/, 90_000);
    await phone.picture(`${name}-answer`);
    const [closeX, closeY] = answer.split(' ').map(Number);
    await phone.press({ x: closeX, y: closeY });
    await pill(/^hidden$/);
    const lines = (await look('logcat -d -v brief -s PROBE:I')).split('\n').map((line) => line.replace(/^.*?\): /, '').trim());
    const adds = lines.slice(lines.lastIndexOf(mark) + 1).filter((line) => /^shop add /.test(line));
    need(adds.join(', ') === 'shop add Tea', `the shop wrote down: ${adds.join(', ') || 'no additions'}`);
    // Whose press went stands in the phone's own log: an answer of the worker that Luna overtook presses nothing.
    const ends = await until(async () => (await itsLog()).split('\n').filter((line) => line.includes('"moonwalk end"')), (all) => all.length >= marks, 'the end of the job in the phone’s log', 15_000);
    const { presses } = JSON.parse(ends.at(-1)).data;
    return { began, asked: worker.asked - before.asked, presses, byLuna: presses[LUNA] ?? 0, luna: service.of(PRESS, began) };
  };
  const itsLog = () => look(`cat ${PRIVATE}/home/.autark/logs/runtime.log 2>/dev/null`).catch(() => '');
  const shows = async (name, work) => { try { await work(); } catch (error) { await phone.failed(name).catch(() => undefined); throw error; } finally { await phone.keepLog(); writeFileSync(path.join(out, 'phone-runtime.log'), await itsLog()); } };

  await step('the PC off, a job in the bubble: Luna presses, with the company’s key', () => shows('luna presses', async () => {
    const did = await job('luna');
    fact(`the shop wrote down "add Tea" once; Luna’s stand-in was asked ${did.luna.length} times (${did.luna.map((one) => one.choice).join(', ')}), the worker ${did.asked} times; who pressed: ${JSON.stringify(did.presses)}`);
    need(did.luna.length && did.luna.every((one) => one.right), 'Luna was not asked with the right key');
    need(did.byLuna === 1, 'the press on Tea was not Luna’s');
    const wrote = (await itsLog()).split('\n').filter((line) => line.includes('moonwalk quick'));
    fact(`the PC off, the key is right in every request; the phone’s own log: ${clip(wrote.join(' | ') || 'read it in runtime.log', 900)}`);
  }));
  await step('counter-check, the account off on the phone: the worker presses instead, the job ends right', () => shows('worker presses', async () => {
    await turn(mine, false);
    const did = await job('worker');
    fact(`the account off: the shop wrote down "add Tea" once; Luna’s stand-in was asked ${did.luna.length} times, the worker ${did.asked} times; who pressed: ${JSON.stringify(did.presses)}`);
    need(!did.luna.length && did.byLuna === 0, 'the press on Tea was not the worker’s');
  }));
}

// ---- the proof --------------------------------------------------------------------------------------------------------------

async function main() {
  const service = await openAi();
  const model = await standIn({ plan: () => [], log, say, claude: ['claude-sonnet-5-6', 'claude-haiku-5-5'] });
  cleanup.push(() => model.close());
  const office = await Office.open({ relay, appRoot, out, WebSocket, cleanup });
  await step('a company on a PC, with an OpenAI key', async () => { await office.start(model); await withKey(office.pc, model); }, true);
  await (onProcess ? inProcess(office, service) : inEmulator(office, service, model));
  await step('the key stays out of the logs', keptSecret);
}

await run(main, onProcess ? 15 : 45);
