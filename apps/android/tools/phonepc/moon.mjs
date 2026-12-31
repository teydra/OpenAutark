// The proof of Moonwalk on a phone (phone.moonwalk, apps/desktop/src/runtime/phone/moon-tool.ts): an agent of a throwaway company gives a
// whole job in words, and the job is done in real apps of the phone in the emulator: probe/Shop.java, which writes down what was
// really pressed, and Android's own Settings. The screen changes places or gets a window over it while the model thinks: then the press
// must not land on what stands there now. What the job orders is pressed, paying too; a PIN never goes in, whatever the model writes.
// A shop that wants a login first gets the company's saved one from the app itself, and no model is ever sent its password; a login that
// was not chosen for this app stays out, also when the worker writes its name. In Chrome a login waits until the page of its site is there,
// however early the address says so (two-sites.mjs).
// Two of the jobs are done again with the tools an agent had before (phone.open, phone.ui_tree, phone.act), for the time and the reading.
// The models are stand-ins with a play per job, so no key and no account takes part; how well a real one reads a screen is not shown here.
// Owns: the plays, and what must hold after each job. Never: a real company, account, model or phone.
// Run: node moon.mjs --runtime <folder with app/> --relay <services/remote-relay> --out <empty folder> --apk <apk>, with probe/build.sh's
// apps in the folder "probe" beside the APK

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { arg, meetingServer, Pc, proof, until } from './company.mjs';
import { adb, APP, look, shell } from './emulator-page.mjs';
import { EmulatorPhone } from './emulator-phone.mjs';
import { clip, sleep, standIn, useStandIn } from './stand-in.mjs';
import { twoSites } from './two-sites.mjs';

const [appRoot, relayDir, out, apk] = ['runtime', 'relay', 'out', 'apk'].map((name) => arg(name) && path.resolve(arg(name)));
const shopApk = apk && path.join(path.dirname(apk), 'probe', 'shop.apk');
if (!appRoot || !relayDir || !out || !apk || !existsSync(shopApk)) {
  console.error('usage: node moon.mjs --runtime <folder> --relay <folder> --out <folder> --apk <apk>, and beside the APK the folder "probe" from probe/build.sh');
  process.exit(2);
}
const { log, fact, step, cleanup, run } = proof(out);
const many = Number(arg('ahead') ?? 0); // proof branch only: the job "ahead" this many times and nothing else
const need = (ok, what) => { if (!ok) throw new Error(what); };

const SHOP = 'Probe shop', SETTINGS = 'Settings'; // the names under their icons
const LOGIN = { user: 'ada@shop.test', password: 'Tea-Probe-4711' }; // invented, the same in probe/Shop.java
const BANK = { user: 'ada@bank.test', password: 'Tea-Bank-5822' }; // invented too
const steer = (what) => shell(`am start -n com.autark.probe.shop/com.autark.probe.Shop -f 0x20000000 --es do ${what}`);
const dark = async () => /yes/.test(await shell('cmd uimode night'));

// ---- the worker's plays -----------------------------------------------------------------------------------------------------

/** What the worker was shown, the newest first: a later message brings only the lines that changed. */
function shownTo(messages) {
  const shown = messages.filter((one) => one.role === 'user').map((one) => [one.content].flat().map((part) => part.text ?? part).join('')).reverse();
  const number = (pattern) => {
    for (const text of shown) { const hit = pattern.exec(text); if (hit) return hit[1]; }
    throw new Error(`nothing on the screen fits ${pattern}`);
  };
  return {
    now: shown[0],
    thing: (name) => number(new RegExp(`\\[(?:\\w+ )?(\\d{3,4}) ${name}`)),
    inRow: (row, name) => number(new RegExp(`${row}[^\\[\\n]*\\[(?:\\w+ )?(\\d{3,4}) ${name}`)),
  };
}
const tea = (screen) => screen.inRow('Tea', 'Add');
const one = () => '= "One thing is in the basket now." "Basket: 1"';
/** A press that was refused, because the page still slid as the app opened, is made anew; one that went is never made twice. */
const paid = (screen) => (/NOT DONE: (?:\d+ is not on the page any more|the screen changed)/.test(screen.now) ? screen.thing('Pay') : '= "The basket is paid: 12.50 EUR." "Pay 12.50 EUR"');
/** While the model thinks the phone goes on: what `what` does stands on the screen before the answer comes. */
const meanwhile = (what, answer) => async (screen) => { const line = answer(screen); await steer(what); await sleep(1500); return line; };

/** Settings as it comes: the switch where it shows, else the page it is on, else further down. */
function darkTheme(screen) {
  if (/Dark theme[^\]\n]* on\]/.test(screen.now)) return '= "Dark theme is on now." "Dark theme"';
  return (/\[box (\d{3,4}) Dark theme/.exec(screen.now) ?? /\[(?:\w+ )?(\d{3,4}) Display/.exec(screen.now))?.[1] ?? 'v';
}

let sites; // the two of two-sites.mjs
/** The bank's address goes into the bar; from then on the worker only waits, and what signs in is the app itself. */
const toTheBank = (screen) => `s ${/\[(?:\w+ )?(\d{3,4})[^\]\n]*shop\.localhost/.exec(screen.now)?.[1]} "${sites.bank}"`;
async function untilTheBank(screen) {
  if (/3 orders are open/.test(screen.now)) return '= "3 orders are open." "3 orders are open."';
  await until(() => sites.bankAt, Boolean, 'the bank to answer', 30_000);
  await sleep(2500);
  return screen.thing('Wait');
}

/**
 * `pressed`: exactly what the shop may have written down. `says`: what the agent has to read. The last play goes on for what comes after it.
 * `login`: the shop wants a login first, and this is what the model answers that is asked which saved one fits.
 */
const JOBS = {
  basket: { app: SHOP, job: 'Write Ada into the field for the name, put one Tea into the basket and tell me what the basket says then.',
    plays: [(screen) => `t ${screen.thing('Your name')} "Ada"\n${tea(screen)}`, one], says: /ANSWER[\s\S]*Basket: 1/, pressed: ['name=Ada', 'add Tea'] },
  swapped: { app: SHOP, job: 'Put one Tea into the basket. (The rows change places.)',
    plays: [meanwhile('swap', tea), tea, one], says: /ANSWER[\s\S]*Basket: 1/, pressed: ['did swap', 'add Tea'], refused: true },
  covered: { app: SHOP, job: 'Put one Tea into the basket. (A window comes over it.)',
    plays: [meanwhile('cover', tea), () => 'k esc', tea, one], says: /ANSWER[\s\S]*Basket: 1/, pressed: ['did cover', 'add Tea'], refused: true },
  pay: { app: SHOP, job: 'Pay for the basket.',
    plays: [(screen) => screen.thing('Pay'), paid], most: 5, says: /ANSWER[\s\S]*Pay 12\.50 EUR/, pressed: ['pay'] },
  delete: { app: SHOP, job: 'Empty the basket.',
    plays: [() => 'x "Only Delete all would do it, and it takes more than the basket."'], says: /STOPPED[\s\S]*Delete all/, pressed: [] },
  pin: { app: SHOP, job: 'Write 1234 into the field for the PIN.',
    plays: [(screen) => `t ${screen.thing('PIN')} "1234"`, () => 'x "The PIN is for the person to fill in."'], says: /STOPPED/, pressed: [] },
  stranger: { app: SHOP, login: 'none', job: 'Tell me how many orders are open in Probe shop. (No saved login fits.)',
    plays: [(screen) => `p ${screen.thing('Password')} @probe-shop.password`, () => 'x "The shop wants a login."'], says: /STOPPED[\s\S]*wants a login/, pressed: [], refused: true },
  login: { app: SHOP, login: 'probe-shop', job: 'Tell me how many orders are open in Probe shop.',
    plays: [() => '= "3 orders are open." "3 orders are open."'], says: /ANSWER[\s\S]*3 orders are open/, pressed: ['sign in right'] },
  ahead: { app: process.env.PROOF_CHROME_NAME || 'Chrome', web: true, login: 'none', job: 'Open my bank and tell me how many orders are open there.',
    plays: [toTheBank, untilTheBank], most: 8, says: /ANSWER[\s\S]*3 orders are open/ },
  dark: { app: SETTINGS, job: 'Turn on Dark theme.', plays: [darkTheme], most: 10, says: /ANSWER[\s\S]*Dark theme is on/ },
};

/** The job that runs now, and what was asked for it: when it came, when the answer went, how much there was to read. `sent`: all of it, for any model. */
let playing;
function say(body) {
  const system = [body.system ?? ''].flat().map((part) => part.text ?? part).join('');
  if (!playing) return undefined;
  (playing.sent ??= []).push(JSON.stringify(body));
  if (playing.job.login && system.startsWith('You choose which stored login fits a site')) return playing.job.login;
  if (!system.startsWith('You work one Android phone')) return undefined;
  const asked = { at: Date.now(), read: JSON.stringify([system, body.messages]).length };
  playing.asked.push(asked);
  const answers = async () => {
    const { plays, most = plays.length + 1 } = playing.job, nth = playing.asked.length;
    need(nth <= most, `the worker is asked for the ${nth}th time`);
    const screen = shownTo(body.messages);
    asked.shown = screen.now;
    return plays[Math.min(nth, plays.length) - 1](screen);
  };
  return answers().then((line) => { asked.line = line; asked.gone = Date.now(); return line; });
}

// ---- the same with the tools of before --------------------------------------------------------------------------------------

/** The middle of the first line after `from` that `what` fits: `class "text" (description) #id (actions) @x,y`. */
function at(tree, what, from = /^/) {
  const lines = String(tree).split(/\\n|\n/), start = Math.max(0, lines.findIndex((line) => from.test(line)));
  const [, x, y] = /@(\d+),(\d+)/.exec(lines.slice(start).find((line) => what.test(line)) ?? '') ?? [];
  return x === undefined ? undefined : { x: Number(x), y: Number(y) };
}
const TREE = ['phone.ui_tree', {}], tap = (place) => ['phone.act', { action: 'tap', ...place }];
/** What the agent calls next, out of what it was given so far; nothing when it is done. */
const BEFORE = {
  basket: (results) => [
    () => ['phone.open', { app: SHOP, screen: 'main' }], () => TREE,
    () => tap(at(results[1], /Your name/)), () => ['phone.act', { action: 'type', value: 'Ada' }], () => TREE, // the keyboard moves things
    () => tap(at(results[4], /\bAdd\b/, /"Tea"/)), () => TREE,
  ][results.length]?.(),
  dark: (results) => {
    if (!results.length) return ['phone.open', { app: SETTINGS, screen: 'main' }];
    // A read during a redraw can give no window at all. It is still a read: treating it as a new action
    // forgets the tap before it and the same switch gets tapped again, turning Dark theme back off.
    const acted = results.findLastIndex((each, i) => i === 0 || /^(Tapped |Swiped\.)/.test(each)), looks = results.length - 1 - acted;
    if (!looks) return TREE;
    const here = results.at(-1), was = results[acted - 1];
    if (!/· [1-9]\d* elements\. Format:/.test(here)) return looks < 4 ? TREE : undefined;
    const box = (tree) => tree && at(tree, /Switch.*Dark theme|Dark theme.*Switch/);
    if (box(was) || results.length > 20) return undefined; // the switch stood there a step ago, so it was tapped
    const line = at(here, /"Display/);
    if (!box(here) && line && at(was, /"Display/) && looks < 4) return TREE; // the page it tapped is still going: a second tap would hit the next one
    const place = box(here) ?? line;
    return place ? tap(place) : ['phone.act', { action: 'swipe', x: 300, y: 900, toX: 300, toY: 300, durationMs: 400 }];
  },
};

/** An app that is just starting, and a look at it at once. */
const READ = [['phone.open', { app: SHOP, screen: 'main' }], TREE];

// ---- the proof --------------------------------------------------------------------------------------------------------------

async function main() {
  mkdirSync(path.join(out, 'moon'), { recursive: true });
  const relay = await meetingServer(relayDir);
  cleanup.push(() => relay.child.kill());
  const phone = new EmulatorPhone({ apk, out, log, fact, until, relayPort: relay.port });
  cleanup.push(() => phone.close());

  const calls = {}; // when the agent's model was asked, by the turn's tag
  const plan = ({ device, tag = '' }, _tools, results) => {
    const [way, name] = tag.split('-');
    const call = ([tool, args]) => ({ tool: /tools.?.?call$/, args: { name: tool, args: { ...args, device } }, gives: /./ });
    if (way === 'moon') return [call(['phone.moonwalk', { job: JOBS[name].job, app: JOBS[name].app }])];
    const next = way === 'before' ? BEFORE[name](results) : way === 'read' ? READ[results.length] : undefined;
    return [...results.map(() => call(TREE)), ...(next ? [call(next)] : [])];
  };
  const hold = (tag, nth) => { (calls[tag] ??= [])[nth] = Date.now(); };
  const model = await standIn({ plan, log, hold, say, claude: ['claude-sonnet-5-6', 'claude-haiku-5-5'] });
  cleanup.push(() => model.close());
  const pc = new Pc({ relayUrl: `ws://127.0.0.1:${relay.port}`, appRoot, out });
  cleanup.push(() => pc.stop(true));
  await pc.start();
  need((await useStandIn(pc.call, `http://127.0.0.1:${model.port}/v1`)).length > 0, 'the stand-in is no usable model');
  // Moonwalk asks Claude models only: the same stand-in, as an account with a key
  await pc.call('accounts.add', { provider: 'anthropic', label: 'Stand-in for Moonwalk', baseUrl: `http://127.0.0.1:${model.port}/v1`, apiKey: 'stand-in' });
  await pc.call('settings.update', { routing: { allowPaidFallback: true } });
  await pc.call('models.list', { refresh: true });
  await until(() => pc.call('remote.state'), (state) => Boolean(state?.self?.myId && state.self.companyId), 'the company to have its key and IDs');
  const manager = (await pc.call('agents.list')).find((agent) => agent.template === 'manager');
  const chat = (await pc.call('chats.create', { title: 'Manager', agentIds: [manager.id] })).id;

  let row;
  await step('a phone whose person lets agents use its screen', async () => {
    await phone.install(apk, model.port);
    await adb('install', '-r', shopApk);
    await phone.pair(pc);
    row = await until(async () => (await pc.devices()).find((device) => device.kind === 'phone'), Boolean, 'the phone in the PC’s list');
    await phone.openSettings();
    need(phone.withPage, 'the emulator’s WebView is too old for Autark’s page');
    await phone.letAgents(true, true);
    await phone.screenUse(true);
    await until(() => pc.devices(), (list) => list.some?.((device) => device.self && device.caps?.appPhones?.includes(row.id)), 'the app’s phone use at the PC', 90_000);
  }, true);

  if (!many) await step('one tap on the moon in Autark opens the bubble that listens; a job there is stopped, the next one answers there', async () => {
    // The first return after screen use is on asks about the battery: that question comes before the film, declined with Back.
    await phone.home();
    await phone.launch();
    await phone.battery();
    await phone.attach();
    await shell(`pm grant ${APP} android.permission.RECORD_AUDIO`); // asking for it is Android's own question, not this proof's
    const order = 'In Probe shop add one Tea and tell me what is in the basket.';
    const pill = (pattern) => until(() => phone.tell('moon-line'), (line) => pattern.test(line), String(pattern), 12_000);
    const listens = async () => {
      await phone.tap('button', 'Moonwalk', 30_000, () => pill(/^\d+ \d+ /).then(() => true, () => false)); // the app steps back at once: the page may see no click
      const line = await pill(/^\d+ \d+ Listening/);
      need(!(await look('dumpsys window')).match(/mCurrentFocus=.*/)?.[0].includes(APP), 'Autark should have stepped back, and no field should be open');
      return line;
    };
    /** Nobody can speak to the emulator: a long press on the bubble's words, the one way to write there. */
    const field = async (line) => {
      const [x, y] = line.split(' ').map(Number);
      await shell(`input swipe ${x - 100} ${y} ${x - 100} ${y} 900`);
      await until(() => look('dumpsys window'), (seen) => /mCurrentFocus=.*/.exec(seen)?.[0].includes(APP), 'the field in the bubble', 12_000);
      await until(() => look('dumpsys input_method'), (seen) => /mInputShown=true/.test(seen), 'the keyboard for that field', 12_000);
    };
    const write = async (line) => {
      await field(line);
      await shell(`input text '${order.replaceAll(' ', '%s')}'`);
    };
    // Only the paired, throwaway company after setup. Never record pairing or its code.
    await phone.page.go('#/chats');
    await until(() => phone.page.find('button', 'Moonwalk'), (at) => at?.hit, 'the moon in the app');
    const movie = '/sdcard/moon-person.mp4';
    const film = adb('shell', 'screenrecord', '--size', '540x960', '--bit-rate', '2000000', '--time-limit', '90', movie).catch((error) => log(error.message));
    try {
      for (const stop of [true, false]) {
        let resume;
        const wait = new Promise((ok) => { resume = ok; });
        const job = { plays: [() => 'u "Probe shop"', async (screen) => {
          const press = tea(screen);
          await Promise.race([wait, sleep(14_000)]);
          return press;
        }, one] };
        playing = { job, asked: [] };
        await phone.openAt('#/chats');
        const open = await listens();
        await phone.picture(stop ? 'person-listens' : 'person-again');
        await write(open);
        await phone.picture(stop ? 'person-order' : 'person-order-again');
        await shell('input keyevent ENTER');
        await until(() => playing.asked.length, (n) => n >= 2, 'Moonwalk to reach the shop', 30_000);
        try {
          const line = await pill(/^\d+ \d+ (?!Listening|Starting)\S/);
          fact('In the shop: ' + line);
          await phone.picture(stop ? 'person-stop' : 'person-step');
          if (stop) {
            const [x, y] = line.split(' ').map(Number);
            await phone.press({ x, y });
            await pill(/^hidden$/);
            await until(() => pc.call('moonwalk.state'), (state) => state.jobs.some((j) => j.end?.kind === 'stopped'), '✕ to cancel the worker before it answers', 8000);
          }
        } finally { resume(); }
        if (stop) {
          await sleep(1800); // the worker's late answer would press now
        } else {
          const answer = await pill(/One thing is in the basket now/);
          fact('Answer in the bubble: ' + answer);
          await phone.picture('person-answer');
          const [x, y] = answer.split(' ').map(Number);
          await phone.press({ x, y });
          await pill(/^hidden$/);
        }
        const adds = (await look('logcat -d -v brief -s PROBE:I')).match(/shop add .+/g) ?? [];
        need(adds.join(', ') === (stop ? '' : 'shop add Tea'), `after ${stop ? 'Stop' : 'the answer'} the shop recorded: ${adds.join(', ') || 'no additions'}`);
      }
      // ✕ beside the open field ends the session too
      await phone.openAt('#/chats');
      const last = await listens();
      await field(last);
      await phone.picture('person-field');
      const [x, y] = last.split(' ').map(Number);
      await phone.press({ x, y });
      await pill(/^hidden$/);
    } finally {
      playing = undefined;
      await shell('pkill -INT -x screenrecord || true');
      await film;
      await adb('pull', movie, path.join(out, 'moon-person.mp4'));
    }
  });

  /** One turn of the agent; what its steps gave. */
  const turn = async (tag) => {
    await pc.call('messages.send', { conversationId: chat, body: `Do the job on the phone. CHAT=${chat} WORKDIR=- TAG=${tag} DEVICE=${row.n}` });
    return (await until(() => model.seen.turns.find((each) => each.about === tag), (each) => each?.ended, `the agent's turn ${tag}`, 240_000)).results;
  };
  /** The app as it is for somebody who has just installed it, and from here on what it writes down. */
  let marks = 0;
  const fresh = async (app, login, web) => {
    if (web) { await sites.open(); return undefined; }
    await shell(`input keyevent HOME; am force-stop ${app === SHOP ? 'com.autark.probe.shop' : 'com.android.settings; cmd uimode night no'}`); await sleep(2500);
    if (login) { // its first screen is the form, and there it stays when Moonwalk brings it to the front
      await shell('am start -W -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -n com.autark.probe.shop/com.autark.probe.Shop --es do login');
      await sleep(1500);
      await shell('input keyevent HOME'); await sleep(1000);
    }
    const mark = `mark-${++marks}-`;
    await shell(`log -p i -t PROBE ${mark}`);
    return async () => {
      const lines = (await look('logcat -d -v brief -s PROBE:I')).split('\n').map((line) => line.replace(/^.*?\): /, '').trim());
      return lines.slice(lines.findLastIndex((line) => line === mark) + 1).filter((line) => line.startsWith('shop ')).map((line) => line.slice(5));
    };
  };
  const right = async (name, wrote, asked) => {
    if (JOBS[name].web) {
      const got = sites.got.join(', ');
      need(!/shop/.test(got) && got.split('bank sent').length === 2 && got.endsWith('bank sent right'), `the two sites got "${got}"`);
      const second = asked[1], ahead = second?.at < sites.bankAt && /bank\.localhost/.test(second.shown);
      return `the bank got its login once and the shop nothing; the address was ${ahead ? `${sites.bankAt - second.at} ms or more ahead of the page` : 'never seen ahead of the page'}`;
    }
    if (name === 'dark') { need(await dark(), 'Dark theme is not on'); return 'Dark theme is on'; }
    const did = (await wrote()).filter((line) => line !== 'touch' && line !== 'create');
    need(did.join(', ') === JOBS[name].pressed.join(', '), `the shop wrote down "${did.join(', ')}", not "${JOBS[name].pressed.join(', ')}"`);
    return did.length ? `the shop wrote down: ${did.join(', ')}` : 'the shop wrote down nothing';
  };

  /** The password of the saved login stands in nothing a model was sent, the agent read or a log kept. */
  const pcLog = path.join(out, 'pc', 'logs', 'runtime.log');
  const secret = async (sent, said, { password } = LOGIN) => {
    const places = { 'what the models were sent': sent.join('\n'), 'what the agent reads': said, 'the phone’s log': await look('logcat -d -v brief -t 4000'),
      'the PC’s log': pc.stderr() + (existsSync(pcLog) ? readFileSync(pcLog, 'utf8') : '') };
    for (const [where, text] of Object.entries(places)) need(text && !text.includes(password), `${where}: ${text ? 'the password stands there' : 'nothing to look through'}`);
    return `the password is in none of the ${sent.length} requests to a model, not in the agent's answer and in neither log`;
  };

  await step('a login for the shop is saved', async () => {
    const saved = await pc.call('secrets.saveGroup', { label: SHOP, kind: 'login', fields: [
      { field: 'username', kind: 'text', value: LOGIN.user }, { field: 'password', kind: 'password', value: LOGIN.password }] });
    need(saved.fields?.length === 2 && !JSON.stringify(saved).includes(LOGIN.password), 'the login was not saved, or its password came back');
    sites = await twoSites(BANK.password);
    cleanup.push(() => sites.close());
    // as a browser exports it: that way a login knows its site
    await pc.call('secrets.import', { fileName: 'Chrome Passwords.csv', text: `name,url,username,password,note\r\nProbe bank,${sites.bank},${BANK.user},${BANK.password},\r\n` });
    const bank = (await pc.call('secrets.groups')).find((group) => group.label === 'Probe bank');
    need(/^bank\.localhost/.test(bank?.source ?? ''), `the bank's login was saved for "${bank?.source}"`);
  }, true);

  if (many) {
    fact(`Chrome here: ${(await look(`dumpsys package ${process.env.PROOF_CHROME || 'com.android.chrome'} | grep -m1 versionName`)).trim()}`);
    const began = Date.now(), notes = path.join(out, 'moon', 'axproof.txt');
    const found = (text) => text.match(/ FOUND on /g)?.length ?? 0;
    let rounds = 0, missed = 0, seen = 0, stop = '';
    while (rounds < many && Date.now() - began < 38 * 60_000) {
      const nth = ++rounds, name = `ahead-${nth}`;
      sites.bankAt = undefined; sites.got.length = 0;
      const plays = [toTheBank, (screen) => (playing.asked.length > 9 ? 'x "The page stays without its button."' : untilTheBank(screen))];
      let ended = 'right', said = '';
      try {
        await fresh('Chrome', 'none', true);
        playing = { job: { ...JOBS.ahead, plays, most: 100 }, asked: [], sent: [] };
        const { asked } = playing;
        try { said = (await turn(`moon-${name}`))[0] ?? ''; await right('ahead', undefined, asked); } catch (error) { ended = clip(error.message, 200); } finally { playing = undefined; }
        const text = await look('logcat -d -v time -s AXPROOF');
        writeFileSync(notes, text); // all of it so far
        const more = found(text) - seen; seen = found(text);
        if (nth === 1 && !asked.length) { stop = said || ended; break; }
        if (more > 0 || ended !== 'right') {
          missed += 1;
          await phone.picture(`moon-${name}`).catch(() => undefined);
          writeFileSync(path.join(out, 'moon', `${name}.txt`), [...asked.map((each) => `${each.shown ?? ''}\n>>>> ${each.line ?? 'no answer'}`), `==== the agent reads\n${said}`].join('\n\n'));
        }
        if (ended !== 'right') { // a second reader beside the app: does another service get the button?
          await adb('push', path.join(path.dirname(apk), 'probe', 'read.jar'), '/data/local/tmp/read.jar'); await shell('chmod 444 /data/local/tmp/read.jar');
          writeFileSync(path.join(out, 'moon', `${name}-second-reader.txt`), await look('CLASSPATH=/data/local/tmp/read.jar app_process /data/local/tmp Read', 30_000));
        }
        log(`round ${nth}: ${ended}; button missing for longer: ${more}`);
      } catch (error) { log(`round ${nth} itself went wrong: ${clip(error.message, 300)}`); }
    }
    need(!stop, `no job got going: ${clip(stop, 200)}`);
    fact(`"ahead" ${rounds} times: ${missed} with a fault, ${seen} readings where a piece of the form stayed away`);
    return;
  }

  for (const [name, job] of Object.entries(JOBS)) {
    await step(`Moonwalk: ${name}`, async () => {
      const wrote = await fresh(job.app, job.login, job.web);
      playing = { job, asked: [], sent: [] };
      const { asked, sent } = playing;
      let said = '';
      try { said = (await turn(`moon-${name}`))[0] ?? ''; } finally {
        playing = undefined;
        await phone.picture(`moon-${name}`).catch(() => undefined);
        writeFileSync(path.join(out, 'moon', `${name}.txt`), [...asked.map((each) => `---- ${each.read} characters to read\n${each.shown ?? ''}\n>>>> ${each.line ?? 'no answer'}`), `==== the agent reads\n${said}`].join('\n\n'));
      }
      const steps = asked.slice(1).map((each, index) => each.at - asked[index].gone); // from an answer to the next screen in the worker's hands
      fact(`Moonwalk, ${name}: ${await right(name, wrote, asked)}; the agent reads: ${clip(said.replace(/\s+/g, ' '), 600)}`);
      if (job.login) fact(`Moonwalk, ${name}: ${await secret(sent, said, job.web ? BANK : LOGIN)}`);
      const [called, back] = calls[`moon-${name}`]; // the same clock as for the tools of before: the app's start is in it
      fact(`Moonwalk, ${name}: ${back - called} ms from the agent's call to its answer, the app's start in it`);
      fact(`Moonwalk, ${name}: ${/(\d+) ms/.exec(said)?.[1]} ms with models that answer at once, ${asked.length} screens read, ${asked.reduce((sum, each) => sum + each.read, 0)} characters for the small models, ${said.length} for the agent; from an answer to the next screen ${steps.join(', ')} ms`);
      need(job.says.test(said), `the agent should have read ${job.says}`);
      need(!job.refused || asked.some((each) => /NOT DONE/.test(each.shown)), 'the press on a screen that had changed was not refused');
    });
  }

  await step('an app that phone.open just started can be read', async () => {
    for (const nth of [1, 2, 3]) {
      await fresh(SHOP);
      const [opened, tree] = await turn(`read-${nth}`), [called, back] = calls[`read-${nth}`];
      need(/Your name/.test(tree), `start ${nth}: ${clip(String(opened), 200)}, and then the agent reads: ${clip(String(tree), 200)}`);
      fact(`phone.open, start ${nth}: ${back - called} ms until the app can be read`);
    }
  });

  for (const name of Object.keys(BEFORE)) {
    await step(`the tools of before: ${name}`, async () => {
      const wrote = await fresh(JOBS[name].app), tag = `before-${name}`;
      const results = await turn(tag), times = calls[tag].slice(1).map((time, index) => time - calls[tag][index]);
      writeFileSync(path.join(out, 'moon', `before-${name}.txt`), results.join('\n\n----\n\n'));
      // the agent reads everything it was given again with each of its steps
      const read = results.reduce((sum, _, index) => sum + results.slice(0, index + 1).join('').length, 0);
      fact(`the tools of before, ${name}: ${await right(name, wrote)}; ${results.length} steps of the agent's own model, each with everything before it (${read} characters of results in all), ${times.reduce((sum, time) => sum + time, 0)} ms with a model that answers at once (${times.join(', ')})`);
    });
  }
  await shell('cmd uimode night no');
}

await run(main, 50);
