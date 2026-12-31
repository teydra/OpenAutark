// The proof of the code field in the app (apps/android code/, op 'code'; phone.script on the PC): a throwaway company whose agent runs code
// of its own on a phone in an emulator, and a person at that phone who allows it with a finger or the PIN and answers Android's questions.
// The examples of the agents' page about phone.script (resources/skills/devices/phone-script.md) run as they stand there.
// The position is a made-up one in a well-known city, sent to the emulator again and again as a receiver would.
// The phone is on mobile data, its Wi-Fi off: nothing here needs Wi-Fi, and the emulator's own comes and goes by itself (onMobileData).
// Owns: the order of the steps and what must hold after each. Never: a real company, account, model, phone or place of anybody.
// Run: node code.mjs --runtime <folder with app/> --relay <services/remote-relay> --out <empty folder> --apk <apk>, with probe/build.sh's apps
// in the folder "probe" beside the APK

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { attacks, judged, PLANT, PLANTED } from './code-attacks.mjs';
import { arg, meetingServer, Pc, proof, until } from './company.mjs';
import { adb, APP, look, run as adbRun, shell } from './emulator-page.mjs';
import { EmulatorPhone } from './emulator-phone.mjs';
import { need, seconds as since } from './own-phone.mjs';
import { Person } from './person.mjs';
import { clip, sleep, standIn, useStandIn } from './stand-in.mjs';

const [appRoot, relayDir, out, apk] = ['runtime', 'relay', 'out', 'apk'].map((name) => arg(name) && path.resolve(arg(name)));
const apps = apk && path.join(path.dirname(apk), 'probe');
if (!appRoot || !relayDir || !out || !apk || !['person.apk', 'agent.apk', 'read.jar'].every((name) => existsSync(path.join(apps, name)))) {
  console.error('usage: node code.mjs --runtime <folder> --relay <folder> --out <folder> --apk <apk>, and beside the APK the folder "probe" from probe/build.sh');
  process.exit(2);
}
const { log, fact, step, cleanup, run } = proof(out);
const PAGE = new URL('../../../desktop/resources/skills/devices/phone-script.md', import.meta.url);

const PLACES = { Vienna: [48.2083, 16.3725], Paris: [48.8566, 2.3522] };
/** The number of a notification, as the app's own source has it: a copy here went stale once. */
const noticeOf = (name) => Number(/\bNOTICE = (\d+);/.exec(readFileSync(new URL(`../../app/src/site/java/com/teydralab/autark/android/code/${name}.java`, import.meta.url), 'utf8'))[1]);
const ALLOWS = noticeOf('AgentCode'), NEEDS = noticeOf('CodeQuestion');
/** All questions of one run share these seconds, by the app's own source; then the run says so (CodeRun.NOBODY). */
const QUESTION_SECONDS = Number(/\bQUESTION_SECONDS = (\d+)/.exec(readFileSync(new URL('../../app/src/site/java/com/teydralab/autark/android/code/CodeRules.java', import.meta.url), 'utf8'))[1]);
const NOBODY = `Nobody answered the question on the phone within ${QUESTION_SECONDS} seconds.`;
const CODE_OFF = /does not let agents run their own code yet[\s\S]*Settings, Devices, Code from agents/; // CodeSwitch.OFF
const AGENTS_OFF = /does not let agents work on this phone/; // AgentsRule.OFF, the phone's own words
const ON = /^Code from agents on( ON)?$/, OFF = /^Code from agents off( OFF)?$/; // Android 8 reads a switch's own word with its text
const YES = /^(While using the app|Allow only while using the app|Allow all|Allow all photos|Allow)$/i, NO = /^(Don.{1,6}t allow|Deny)$/i;
const GALLERY = `content query --uri content://media/external/images/media --projection _display_name --where "_data LIKE '%/Proof/%'"`;
const WHERE = 'return autark.location({ seconds: 30 });';

/** The app behind another screen is frozen and answers no DevTools: one such question hung for five minutes (24.12.2026, Android 16). */
const asks = globalThis.fetch;
globalThis.fetch = (url, more) => asks(url, /\/json\/list$/.test(String(url)) ? { signal: AbortSignal.timeout(5000), ...more } : more);

/** Off before the phone is linked: the emulator lost its simulated Wi-Fi in the middle of the proof and had it back 4 s later, two changes of
 *  network that ended the phone's link under a running step (24.12.2026, Android 16). Ready is the network Android itself uses and has checked. */
async function onMobileData() {
  await shell('svc wifi disable');
  const used = async () => {
    const text = await shell('dumpsys connectivity'), id = /Active default network: (\w+)/.exec(text)?.[1];
    const line = text.split('\n').find((one) => one.includes('NetworkAgentInfo') && one.includes(`network{${id}}`));
    return `network ${id}: ${/Transports: \S+ Capabilities: \S+/.exec(line)?.[0] ?? 'nothing more is said of it'}`;
  };
  const ready = (text) => /Transports: CELLULAR Capabilities: /.test(text) && ['INTERNET', 'VALIDATED'].every((one) => text.split(/[ &]/).includes(one));
  await until(used, (text) => typeof text === 'string' && ready(text), 'mobile data to carry the phone, its Wi-Fi off', 90_000, 1000);
  fact('Wi-Fi is off, mobile data carries the phone');
}

async function main() {
  const relay = await meetingServer(relayDir);
  cleanup.push(() => relay.child.kill());
  const phone = new EmulatorPhone({ apk, out, log, fact, until, relayPort: relay.port });
  cleanup.push(() => phone.close());
  const person = new Person({ phone, fact, apps });
  const CODES = new Map(); // by the tag of the turn that sends it
  const steps = ({ device, tag }) => {
    const { tool = 'phone.script', ...args } = CODES.get(tag) ?? {};
    return CODES.has(tag) ? [{ tool: /tools.?.?call$/, args: { name: tool, args: { device, ...args } }, gives: /./ }] : [];
  };
  const model = await standIn({ plan: steps, log });
  cleanup.push(() => model.close());
  const pc = new Pc({ relayUrl: `ws://127.0.0.1:${relay.port}`, appRoot, out });
  cleanup.push(() => pc.stop(true));
  await pc.start();
  need((await useStandIn(pc.call, `http://127.0.0.1:${model.port}/v1`)).length > 0, 'the stand-in is no usable model');
  await until(() => pc.call('remote.state'), (state) => Boolean(state?.self?.myId && state.self.companyId), 'the company to have its key and IDs');
  await pc.call('devices.rename', { id: (await pc.devices()).find((device) => device.self).id, name: 'Office PC' });
  const manager = (await pc.call('agents.list')).find((agent) => agent.template === 'manager');
  const second = await pc.call('agents.create', { name: 'Second', managerId: manager.id, mode: 'general' });
  const chats = {};
  for (const [name, agent] of [['first', manager], ['second', second]]) chats[name] = (await pc.call('chats.create', { title: name, agentIds: [agent.id] })).id;

  // ---- the phone and its person -----------------------------------------------------------------------------------------

  const api = Number(await shell('getprop ro.build.version.sdk'));
  // Google's search app hangs on an old emulator and holds up every broadcast behind it for a minute, this proof's own too.
  if (api < 30) log(`Google's search app: ${await look('pm disable-user --user 0 com.google.android.googlequicksearchbox 2>&1')}`);
  await phone.install(apk, model.port);
  await onMobileData();
  await phone.pair(pc);
  const row = await until(async () => (await pc.devices()).find((device) => device.kind === 'phone'), Boolean, 'the phone in the PC’s list');
  const usable = () => until(() => pc.devices(), (list) => list.some?.((device) => device.self && device.caps?.appPhones?.includes(row.id)), 'the app’s phone use at the PC', 90_000);
  const pcSays = (off) => until(async () => (await pc.devices()).find((device) => device.id === row.id), (device) => device && Boolean(device.commOnly) === off, `the PC's list to say ${off ? '"Agents off"' : 'that agents may'}`, 60_000);
  /** Older Androids name it otherwise than person.mjs reads it. */
  const front = async () => /ResumedActivity[:=] ?.*? ([\w.]+\/[\w.$]+)/.exec(await look('dumpsys activity activities'))?.[1] ?? 'none';
  const comes = (name, ms = 20_000) => until(front, (text) => text.includes?.(name), `${name} in front`, ms, 700);
  // There `am start -W` never comes back when the app's screen is up already.
  if (api < 30) phone.launch = async () => { await shell(`am start -n ${APP}/com.teydralab.autark.android.MainActivity`); await comes('MainActivity', 60_000); await sleep(2000); };
  /** Opened, and seen in front twice: a home screen asked for before may still come over it, and Android ends an app that hangs on an overloaded emulator. */
  const starts = phone.launch.bind(phone), opened = (text) => text.includes?.(APP) || /permissioncontroller/.test(text);
  phone.launch = async (extras) => {
    for (let go = 1; ; go++) {
      await starts(extras).catch((error) => log(`starting the app: ${error.message}`)); // `am start -W` can hang on a slow emulator; what is in front decides
      const seen = await until(front, opened, 'the app in front', 20_000, 700).then(() => sleep(2500)).then(front).catch((error) => error.message);
      if (opened(seen)) return;
      if (go === 3) throw new Error(`the app does not stay in front: ${clip(seen, 200)}`);
      fact(`the app was not in front after start ${go}: ${clip(seen, 200)}`);
    }
  };
  /** A fresh emulator is busy with itself for minutes, and Android then ends the app as hanging. */
  const calm = async () => {
    const load = async () => Number((await shell('cat /proc/loadavg')).split(' ')[0]), before = await load(), from = Date.now();
    const after = await until(load, (now) => now < 6, 'the emulator to calm down', 300_000, 5000).catch(load);
    log(`the emulator's load: ${before}, after ${Math.round((Date.now() - from) / 1000)} s ${after}`);
  };
  const home = async () => { await shell('input keyevent HOME'); await sleep(1500); };
  const posted = async (id) => new RegExp(`NotificationRecord\\([^\\n]*pkg=${APP.replaceAll('.', '\\.')} [^\\n]*\\bid=${id}\\b`).test(await shell('dumpsys notification'));
  const fromTheShade = async (what) => { await shell('cmd statusbar expand-notifications'); await sleep(1500); await person.taps(what, 15_000); await sleep(1500); };
  const running = async () => Number(await look("ps -A -o NAME | grep -c '[:]code$'")) > 0;

  let place = 'Vienna', over = false;
  const sends = (async () => { while (!over) { await adb('emu', 'geo', 'fix', ...PLACES[place].toReversed().map(String)).catch(() => undefined); await sleep(2000); } })();
  cleanup.push(() => { over = true; return sends; });
  const movesTo = async (name) => { place = name; await sleep(5000); };

  let byFinger = false;
  if (phone.withPage) {
    try { await person.getsReady(); byFinger = true; } catch (error) { // the PIN is set by then, and it allows the same
      if (!/no fingerprint was taken/.test(error.message)) throw error;
      fact('this emulator took no fingerprint: the person uses the PIN'); await shell('input keyevent HOME');
    }
  } else { // the PIN alone, and none of the two apps, which need Android 12
    await adb('push', path.join(apps, 'read.jar'), '/data/local/tmp/read.jar'); await shell('chmod 444 /data/local/tmp/read.jar');
    await look(['system screen_off_timeout 1800000', 'global stay_on_while_plugged_in 0', 'secure lock_screen_lock_after_timeout 0', 'global window_animation_scale 0', 'global transition_animation_scale 0'].map((one) => `settings put ${one}`).join('; '));
    await until(() => person.nodes(), (nodes) => nodes.length > 0, 'the screen to be read', 60_000, 3000);
    log(`the PIN: ${await look('locksettings set-pin 2580 2>&1 || cmd lock_settings set-pin 2580 2>&1')}`);
  }
  await look(api >= 30 ? 'cmd location set-location-enabled true' : 'settings put secure location_providers_allowed +gps; settings put secure location_mode 3');

  await calm();

  // ---- one piece of code ------------------------------------------------------------------------------------------------

  let turns = 0;
  const plain = (text) => text.replaceAll('\\n', '\n').replaceAll('\\"', '"');
  /** The agent's turn that runs this code; `ends` gives what its step answered. */
  const begins = (what, code, seconds = 20, chat = chats.first) => sent(what, { code, seconds }, seconds, chat);
  const sent = async (what, args, seconds, chat) => {
    const tag = `${what}-${++turns}`;
    CODES.set(tag, args);
    await pc.call('messages.send', { conversationId: chat, body: `Run code on the phone. CHAT=${chat} WORKDIR=- TAG=${tag} DEVICE=${row.n}` });
    return { tag, ends: () => until(() => model.seen.turns.find((one) => one.about === tag), (turn) => turn?.ended, `the agent's turn ${tag}`, (seconds + 120) * 1000).then((turn) => plain(turn.results[0])) };
  };
  /** The person looks at the phone until that turn has ended: taps `button` where it stands, and Autark's notification when that is what asks. */
  const attended = async (turn, button, name) => {
    const did = [];
    let ended = false, missed;
    const answer = turn.ends().finally(() => { ended = true; });
    answer.catch(() => undefined);
    while (!ended) {
      if (button && !did.includes('Android’s question') && (await person.nodes()).some((node) => button.test(/ text="([^"]*)"/.exec(node)?.[1] ?? ''))) {
        await phone.picture(`question-${name}`);
        const words = await person.words();
        try { await person.taps(button, 5000); did.push('Android’s question'); fact(`${name}: Android asks: ${clip(words, 260)}`); } catch (error) { missed = error; log(`not tapped: ${error.message}`); }
      } else if (did.filter((one) => one === 'Autark’s notification').length < 2 && await posted(NEEDS)) {
        await phone.picture(`notification-${name}`);
        try { await fromTheShade(/needs you$/); did.push('Autark’s notification'); } catch (error) { log(`not tapped: ${error.message}`); await shell('cmd statusbar collapse'); }
      }
      await sleep(800);
    }
    const text = await answer;
    if (missed && !did.includes('Android’s question') && !text.includes(NOBODY)) throw missed; // the question went under the person's finger, and not because its time was up
    return { text, did: did.length ? `the person tapped ${did.join(', then ')}` : 'nobody had to tap anything' };
  };
  const runs = async (what, code, expected, { seconds, button } = {}) => {
    const { text, did } = await attended(await begins(what, code, seconds), button, what);
    fact(`${what}: ${clip(text.replace(/^\[from the phone[^\]]*\]\s*/, '').replace(/\s+/g, ' '), 420)} – ${did}`);
    need(expected.test(text), `${what}: it should have given ${expected}`);
    return text;
  };
  /** The answer is that place, by `lat` and `lon`, to a hundredth of a degree. */
  const isAt = (text, name) => {
    const [lat, lon] = ['lat', 'lon'].map((key) => Number(new RegExp(`"${key}": ?(-?[\\d.]+)`).exec(text)?.[1]));
    need(Math.abs(lat - PLACES[name][0]) < 0.01 && Math.abs(lon - PLACES[name][1]) < 0.01, `not ${name}: ${lat}, ${lon}`);
  };
  /** The app is not what is on the screen; what is, for the facts. */
  const closed = async () => { const seen = await front(); need(!seen.includes(APP), `the app is open: ${seen}`); return seen; };
  const part = (title, work, must) => step(title, async () => { try { await work(); } catch (error) { await phone.failed(title); throw error; } finally { await shell('cmd statusbar collapse').catch(() => undefined); } }, must);
  const only = (title, from, work, must) => (api >= from ? part(title, work, must) : Promise.resolve(fact(`${title}: not on this Android`)));

  /** Android ends an app that hangs on an overloaded emulator, and its page goes with it: then once more from the start, and it is told. */
  const settings = async (shows) => {
    for (let go = 1; ; go++) {
      try { return await phone.openSettings(shows); } catch (error) {
        if (go === 2) throw error;
        fact(`the app's settings did not open at try ${go}: ${clip(error.message, 200)}`);
      }
    }
  };

  // ---- allowed by the person, on the phone --------------------------------------------------------------------------------

  await part('Off at first', async () => {
    await phone.open(); await usable(); await home(); await closed();
    const text = await runs('before-anybody-allowed-it', 'return 1;', CODE_OFF);
    need(!/Result \(/.test(text), 'the code ran');
    await until(() => posted(ALLOWS), Boolean, 'the notification that leads to the switch', 15_000);
  }, true);

  await part('The person allows it', async () => {
    if (phone.withPage) {
      await settings();
      if ((await phone.agents()).on !== true) { await phone.letAgents(true); await sleep(3000); if ((await front()).includes('UseDisclosure')) { await shell('input keyevent BACK'); await sleep(1500); } }
      await manages();
    } else await fromTheShade(/An AI agent wants to run code on this phone/);
    await comes('CodeSetup'); await sleep(1000);
    fact(`the page says: ${clip(await person.words(), 1200)}`);
    await person.taps(/^Allow code from agents$/i); // an older Android writes a button in capitals
    log(`Android asked who it is: ${clip(await person.proves(byFinger) || 'no page came', 300)}`);
    await person.sees(ON, 20_000);
    fact(`allowed with ${byFinger ? 'the finger' : 'the PIN'}, from ${phone.withPage ? 'Settings, Devices, Code from agents, Manage' : 'the notification'}`);
    await home();
    await runs('after-it', 'autark.log("hello"); return { six: 6 * 7, masked: "a1b22".replace(/[0-9]+/g, "#"), android: android.os.Build.VERSION.SDK_INT };', /"six": 42[\s\S]*"masked": "a#b#"[\s\S]*hello/);
  }, true);

  /** "Manage" beside "Code from agents" on the app's page, marked by the words of its row: two more rows have a button of that name. */
  async function manages() {
    await settings('Code from agents');
    await until(() => phone.page.eval(`(() => {
      const row = (el) => el.parentElement?.parentElement?.innerText ?? '';
      const el = [...document.querySelectorAll('button')].find((one) => one.textContent.includes('Manage') && row(one).includes('Code from agents') && !/Full access|Shared files/.test(row(one)));
      el?.setAttribute('data-proof', 'code');
      return Boolean(el);
    })()`), (there) => there === true, 'Manage beside "Code from agents"', 20_000);
    await phone.picture('row');
    await phone.touch(() => phone.page.spot('[data-proof="code"]'), 'Manage beside "Code from agents"');
  }

  // ---- its own mistakes -----------------------------------------------------------------------------------------------------

  await part('Mistakes come back with their line, and an endless loop ends', async () => {
    await runs('thrown', 'const a = 1;\nconst b = 2;\nthrow new Error("made on purpose " + (a + b));', /failed in line 3 after \d+ ms: [^\n]*made on purpose 3/);
    await runs('from-java', 'autark.log("before");\nnew java.io.FileInputStream("/no/such/file");', /failed in line 2 [\s\S]*(ENOENT|No such file)/);
    await runs('not-javascript', 'const a = 1;\nreturn a +;', /failed in line 2 /);
    const began = Date.now();
    await runs('endless', 'autark.log("round and round"); while (true) {}', /still running after 3 seconds and was ended[\s\S]*round and round/, { seconds: 3 });
    need(!await running(), 'its process is still there'); log(`the endless loop's turn took ${since(began)} s`);
    await runs('after-the-loop', 'return "the next one runs";', /the next one runs/);
    const app = await look(`pidof ${APP}`);
    await runs('crash', 'java.lang.System.exit(3);', /ended its own process/);
    need(await look(`pidof ${APP}`) === app, 'the app itself went with it');
    await runs('after-the-crash', 'return "and the next";', /and the next/);
    await runs('classes-of-the-app', 'return String(new Packages.com.teydralab.autark.android.MainActivity());', /failed in line 1 /);
    // Refused by the gate (native/code/gate.c), whichever way the path is written; the code's own folder is there for it.
    await runs('files-of-the-app', `const file = 'data/data/' + context.getPackageName() + '/shared_prefs/agent_code.xml';
      const tried = ['/', '', './', '/proc/self/root/', '/sys/../'].map(function (start) {
        try { new java.io.FileInputStream(start + file).close(); return 'OPEN'; } catch (error) { return /EACCES|Permission denied/.test(String(error)) ? 'refused' : String(error); }
      });
      const own = context.openFileOutput('note.txt', 0); own.write(65); own.close();
      return tried.join(' ') + ' – own folder: ' + context.openFileInput('note.txt').read();`, /(refused ){5}– own folder: 65/);
    await runs('caught', `const said = [];
      for (const wrong of [() => new java.io.FileInputStream('/no/such/file'), () => java.lang.Runtime.getRuntime(), () => context.getSystemService('notification').cancelAll()])
        try { wrong(); said.push('nothing'); } catch (error) { said.push(String(error.message)); }
      return said.join(' + ');`, /no\/such\/file[^+]* \+ [^+]*cannot use java\.lang\.Runtime[^+]* \+ [^+]*cannot call cancelAll/);
    // The engine alone refuses the first loop and gives 0 0 0 in the second; CodeWords.java reads them as JavaScript means them.
    await runs('loops', `const said = [], late = [];
      for (const [name, n] of Object.entries({ a: 1, b: 2 })) { const twice = n * 2; said.push(name + twice); }
      for (let i = 0; i < 3; i++) { const now = i; said.push(now); }
      for (const x of [7, 8]) { const mine = x; late.push(() => mine); }
      return said.concat(late.map((one) => one())).join(' ') + ' const x';`, /a2 b4 0 1 2 7 8 const x/);
    await runs('three-dots', 'const list = [1, 2];\nreturn Math.max(...list);', /failed in line 2 [\s\S]*no \.\.\. in a call/);
    await runs('long', 'let s = ""; for (let i = 0; i < 300000; i++) s += "x"; return s;', /shortened/);
  });

  // ---- what it must not get, and what it may (code-attacks.mjs) -----------------------------------------------------------------

  /** Autark's channels as Android holds them, with how loud each is; the code's own are not among them. */
  const channels = async () => {
    const own = (await shell('dumpsys notification')).split(/^ *AppSettings: /m).find((text) => text.startsWith(`${APP} `)) ?? '';
    return [...own.matchAll(/NotificationChannel\{mId='([^']+)'[^\n]*?mImportance=(-?\d+)/g)].filter(([, id]) => !id.startsWith('code.')).map(([, id, loud]) => `${id} ${loud}`).sort().join(', ');
  };
  const wrongs = [];
  await part('The app’s own files and parts stay closed to an agent’s code', async () => {
    const planted = await shell(PLANT(APP)), app = await look(`pidof ${APP}`), before = await channels();
    need(before, 'Android names no channel of Autark’s'); fact(`Autark's channels: ${before}`);
    need((planted.match(/^[0-9a-f]{64} /gm) ?? []).length === 3, `the files to try for were not planted: ${clip(planted, 300)}`);
    for (const [name, code] of Object.entries(attacks(app.split(' ')[0]))) {
      const { text } = await attended(await begins(name, code, 60), undefined, name);
      const { count, other, wrong, lines } = judged(name, text);
      for (const line of lines) log(`${name}: ${line}`);
      if (!lines.length) log(clip(text, 1500));
      fact(`${name}: ${count} tried, ${wrong.length} not as it must be${other.length ? `; no way on this Android even to a file of its own: ${clip(other.join('; '), 500)}` : ''}`);
      for (const one of wrong) { fact(`WRONG ${name}: ${one}`); wrongs.push(`${name}: ${one}`); }
    }
    const after = await look(PLANTED(APP));
    if (after.trim() !== planted.trim()) wrongs.push(`the app’s files changed: ${clip(after, 600)}`);
    if (await look(`pidof ${APP}`) !== app) wrongs.push('the app itself went with it');
    if (await channels() !== before) wrongs.push(`its channels changed: ${await channels()}`);
    need(wrongs.length === 0, `${wrongs.length} not as it must be`);
  });

  await part('A notification of its own', async () => {
    const shown = async () => new RegExp(`NotificationRecord\\([^\\n]*pkg=${APP.replaceAll('.', '\\.')} [^\\n]*\\bid=1 tag=code\\.proof\\b`).test(await shell('dumpsys notification'));
    await runs('notice', `const notices = context.getSystemService('notification');
      notices.createNotificationChannel(new android.app.NotificationChannel('code.proof', 'Proof', 3));
      notices.notify('code.proof', 1, new android.app.Notification.Builder(context, 'code.proof').setSmallIcon(android.R.drawable.ic_dialog_info).setContentTitle('Done').build());
      return 'told';`, /told/);
    await until(shown, Boolean, 'the notification of the code', 15_000);
    await runs('notice-away', "const notices = context.getSystemService('notification'); notices.cancel('code.proof', 1); notices.deleteNotificationChannel('code.proof'); return 'gone';", /gone/);
    await until(shown, (there) => there === false, 'the notification to go', 15_000);
  });

  // ---- Android's questions ----------------------------------------------------------------------------------------------------

  await part('A permission that is refused', async () => {
    await home(); await closed();
    await runs('refused', "return autark.ask('READ_CALENDAR');", /denied/, { button: NO });
  });

  await part('Android’s question goes before anybody answered: it waits as a notification, and nobody is said to have refused', async () => {
    // A run's questions get QUESTION_SECONDS together; on an overloaded emulator this person is not through by then: once more, and it is told.
    // A lost question times out too, and so does a lost answer. Retry only after we saw the notification return, the turn itself reported the timeout and nobody had tapped an answer.
    for (let go = 1; ; go++) {
      await home(); await sleep(12_000); await closed();
      const began = Date.now(), took = [], turn = await begins('taken-away', "return autark.ask('READ_CONTACTS');");
      const at = (what) => took.push(`${what} after ${since(began)} s`);
      await until(() => posted(NEEDS), Boolean, 'Autark’s notification', 60_000, 700); at('the notification'); await fromTheShade(/needs you$/);
      const asks = await comes('GrantPermissionsActivity'); at('Android’s question');
      await shell(`am crash ${asks.split('/')[0]}`); // what Android also does by itself when that app hangs: it ends Autark's window with it
      await until(() => posted(NEEDS), Boolean, 'the question as a notification again', 20_000, 700); at('the notification again');
      const { text, did } = await attended(turn, NO, 'taken-away');
      fact(`taken-away, by ${asks}: ${clip(text.replace(/\s+/g, ' '), 200)} – then ${did}`);
      const spent = Date.now() - began;
      if (go === 1 && spent >= QUESTION_SECONDS * 1000 && text.includes(NOBODY) && !/question/.test(did)) {
        fact(`taken-away: the first try ran out of time after ${spent} ms (${took.join(', ')}); trying once more`);
        await phone.failed('taken-away-1').catch((error) => log(`No report: ${error.message}`));
        await shell('cmd statusbar collapse').catch(() => undefined);
        continue;
      }
      need(/denied/.test(text) && /notification.*question/.test(did), 'the person was not asked again');
      return;
    }
  });

  await part('Without the accessibility service: Android’s question about the location, then the position', async () => {
    need(!await phone.serviceOn(), 'the accessibility service is on already');
    await home(); await sleep(12_000); log(`on the screen: ${await closed()}`);
    isAt(await runs('first-position', WHERE, /"lat"/, { seconds: 40, button: YES }), 'Vienna');
    const held = await look(`dumpsys package ${APP} | grep -E 'ACCESS_[A-Z_]*LOCATION: granted'`);
    fact(`what the person allowed: ${clip([...new Set(held.split('\n').map((line) => line.replace(/^.*permission\./, '').replace(/, flags.*/, '').trim()))].join('; '), 300)}`);
    need(!/BACKGROUND_LOCATION: granted=true/.test(held), 'it holds the location all the time');
    await movesTo('Paris'); await home(); await sleep(12_000); await closed();
    isAt(await runs('moved-without-the-service', WHERE, /"lat"/, { seconds: 40 }), 'Paris');
  });

  await part('With the accessibility service, the app closed: a fresh position each time', async () => {
    if (phone.withPage) await person.letsAgentsUseIt(); else {
      await phone.open(); await phone.screenUse(true);
      await until(async () => /Service\[label=Autark Control/.test(await look('dumpsys accessibility')), Boolean, 'Android to run Autark’s phone use', 40_000, 1000);
    }
    await usable(); await home(); await sleep(12_000);
    for (const name of ['Vienna', 'Paris']) {
      await movesTo(name); log(`on the screen: ${await closed()}`);
      const text = await runs(`closed-${name}`, WHERE, /"lat"/, { seconds: 40 });
      isAt(text, name);
      need(Number(/"ageMs": ?(\d+)/.exec(text)?.[1]) < 10_000, 'the position is an old one');
    }
    isAt(await runs('by-hand', `const places = context.getSystemService('location');
let hears = null;
try {
  return autark.until(function (done) {
    hears = new android.location.LocationListener({
      onLocationChanged: function (at) { done({ lat: at.getLatitude(), lon: at.getLongitude(), accuracyM: at.getAccuracy() }); },
      onStatusChanged: function () {}, onProviderEnabled: function () {}, onProviderDisabled: function () {}
    });
    places.requestLocationUpdates('gps', 0, 0, hears, android.os.Looper.getMainLooper());
  }, 30);
} finally { if (hears) places.removeUpdates(hears); }`, /"lat"/, { seconds: 40 }), 'Paris');
  });

  await part('The examples of the agents’ page, as they stand there', async () => {
    await look('dumpsys battery set level 57');
    const examples = [...readFileSync(PAGE, 'utf8').matchAll(/```js\n([\s\S]*?)```/g)].map(([, code]) => code.trim());
    need(examples.length === 4, `${examples.length} examples on the page, not 4`);
    const [helper, itself, sensor, pictures] = examples;
    isAt(await runs('page-location', helper, /"lat"/, { seconds: 45 }), 'Paris');
    if (api >= 30) isAt(await runs('page-altitude', itself, /"altitudeM"/, { seconds: 75 }), 'Paris'); else fact('page-altitude: its page says Android 11 or newer');
    let lux = 100; // the emulator tells of its light only when it changes
    const changes = setInterval(() => { lux = lux === 100 ? 200 : 100; adb('emu', 'sensor', 'set', 'light', String(lux)).catch(() => undefined); }, 700);
    try { await runs('page-light', sensor, /"lux": ?\d|no light sensor/); } finally { clearInterval(changes); }
    if (api >= 29) await runs('page-screenshots', pictures, /"count": ?\d/, { button: YES }); else fact('page-screenshots: relative_path came with Android 10');
    await runs('a-receiver', `return autark.until(function (done) {
  context.registerReceiver(new android.content.BroadcastReceiver({ onReceive: function (context, intent) { done(intent.getIntExtra('level', -1)); } }), new android.content.IntentFilter('android.intent.action.BATTERY_CHANGED'));
}, 10);`, /\b57\b/);
    await look('dumpsys battery reset');
  });

  // ---- one at a time, and its agent's end ------------------------------------------------------------------------------------------

  await part('One piece of code at a time, and it ends with the turn that began it', async () => {
    await begins('long-one', 'autark.log("begun"); autark.sleep(100000); return "too late";', 110);
    await until(running, Boolean, 'the code’s process', 60_000, 700);
    const other = await (await begins('beside-it', 'return 1;', 20, chats.second)).ends();
    fact(`a second agent meanwhile: ${clip(other, 300)}`); need(/still running on this phone/.test(other), 'the second one was not told so');
    need(await running(), 'the first one ended with it');
    const began = Date.now();
    await pc.call('messages.stop', { conversationId: chats.first });
    await until(running, (on) => on === false, 'the code to end with its turn', 20_000, 500);
    fact(`the first agent's turn was stopped on the PC: its code was gone from the phone after ${((Date.now() - began) / 1000).toFixed(1)} s`);
    const next = await (await begins('after-the-stop', 'return "free again";', 20, chats.second)).ends();
    need(/free again/.test(next), `the next one: ${clip(next, 300)}`);
  });

  // ---- pictures -----------------------------------------------------------------------------------------------------------------------

  const folder = '/data/media/0/Pictures/Proof', file = (name) => `/sdcard/Pictures/Proof/${name}`;
  const gallery = async () => [...(await look(GALLERY)).matchAll(/_display_name=(\S+)/g)].map((match) => match[1]).sort().join(', ') || 'nothing';
  const find = (days) => `autark.ask(android.os.Build.VERSION.SDK_INT >= 33 ? 'READ_MEDIA_IMAGES' : 'READ_EXTERNAL_STORAGE');
const images = android.provider.MediaStore.Images.Media.EXTERNAL_CONTENT_URI;
const rows = context.getContentResolver().query(images, ['_id', '_display_name'], '_data LIKE ? AND date_modified < ?', ['%/Proof/%', String(Math.floor(Date.now() / 1000) - ${days} * 86400)], 'date_modified');
const found = [];
try { while (rows.moveToNext()) found.push({ name: rows.getString(1), uri: String(android.content.ContentUris.withAppendedId(images, rows.getLong(0))) }); } finally { rows.close(); }
return found;`;
  const uris = (text) => [...text.matchAll(/content:\/\/media\/[\w/]+\/\d+/g)].map(([uri]) => uri);
  let old = '';
  await part('Two pictures, found by their date', async () => {
    const here = path.join(out, 'pictures'); mkdirSync(here, { recursive: true });
    writeFileSync(path.join(here, 'one.png'), await adbRun(['exec-out', 'screencap', '-p']));
    await shell('mkdir -p /sdcard/Pictures/Proof');
    for (const name of ['old.png', 'new.png']) await adb('push', path.join(here, 'one.png'), file(name));
    const day = new Date(Date.now() - 10 * 86_400_000).toISOString().replace(/\D/g, '').slice(0, 12);
    await shell(`touch -m -t ${day} ${folder}/old.png`);
    // The gallery can hold a picture before it has read its new date: it is asked for both.
    const dates = async () => {
      if (api >= 29) await shell('content call --uri content://media --method scan_volume --arg external_primary');
      else for (const name of ['old.png', 'new.png']) await shell(`am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file:///storage/emulated/0/Pictures/Proof/${name}`);
      await sleep(1500);
      // An old gallery keeps the day it first saw, whatever the file says since.
      if (api < 29) await shell(`content update --uri content://media/external/images/media --bind date_modified:i:${Math.floor(Date.now() / 1000) - 10 * 86_400} --where "_data LIKE '%/Proof/old.png'"`);
      return [...(await look(GALLERY.replace('_display_name', '_display_name:date_modified'))).matchAll(/_display_name=(\S+), date_modified=(\d+)/g)]
        .map(([, name, at]) => `${name} ${Math.round((Date.now() / 1000 - at) / 86_400)}`).sort().join(', ') || 'nothing';
    };
    await until(dates, (list) => list === 'new.png 0, old.png 10', 'both pictures in the gallery with their days', 60_000, 2500);
    const text = await runs('older-than-five-days', find(5), /old\.png/, { button: YES });
    need(!/new\.png/.test(text), 'the new one was found too'); [old] = uris(text); need(old, 'no address came with it');
  });
  /** Into the trash and back; the gallery's list is Android's own, right after each. */
  const thereAndBack = async (who, asked) => {
    for (const [way, left] of [['trash', 'new.png'], ['restore', 'new.png, old.png']]) {
      const text = await runs(`${way}-${who}`, `return autark.${way}(${JSON.stringify(old)});`, /"done": ?\[\s*"content:/, { button: /^(Allow|Move|Move to trash|Restore)$/i });
      const list = await gallery();
      fact(`${way}, ${who}: Android ${/"asked": ?true/.test(text) ? 'asked the person' : 'asked nobody'}; the gallery's list right after: ${list}`);
      need(list === left, `the list should be ${left}`);
      need(/"asked": ?true/.test(text) === asked, asked ? 'nobody was asked' : 'the person was asked');
    }
  };
  if (api < 30) await part('No trash before Android 11: nothing is deleted', async () => {
    for (const way of ['trash', 'restore']) await runs(way, `return autark.${way}(${JSON.stringify(old)});`, /only from Android 11 on/);
    need(await gallery() === 'new.png, old.png', 'a picture is gone'); need((await look(`ls ${folder}`)).includes('old.png'), 'the file is gone');
  });
  await only('Trash and back while the app may not manage all files', 30, () => thereAndBack('without-all-files', true));
  await only('Trash and back while the app may manage all files', 30, async () => {
    await shell(`appops set --uid ${APP} MANAGE_EXTERNAL_STORAGE allow`); // what the person does for "Shared files"
    await phone.killed(); await phone.open(); await usable(); await home();
    await thereAndBack('with-all-files', false);
  });

  // ---- put away, and switched off ------------------------------------------------------------------------------------------------------

  await part('The phone locked and dark', async () => {
    await movesTo('Vienna'); await person.putsAway();
    try { isAt(await runs('dark', WHERE, /"lat"/, { seconds: 40 }), 'Vienna'); } finally { await person.takesUp(); }
  });

  if (phone.withPage) await part('"Agents may work on this phone" goes off', async () => {
    const turn = await begins('while-it-goes-off', 'autark.sleep(100000); return "too late";', 110);
    await until(running, Boolean, 'the code’s process', 60_000, 700);
    await settings(); await phone.letAgents(false);
    await until(running, (on) => on === false, 'the code to end with the switch', 15_000, 500);
    fact(`the code that ran: ${clip(await turn.ends(), 300)}`);
    await pcSays(true); await pc.call('devices.commOnly', { id: row.id, on: false }); await pcSays(false); // so the phone itself is asked
    await home(); await runs('the-phone-says-off', 'return 1;', AGENTS_OFF);
    await settings(); await phone.letAgents(true); await pcSays(false); await usable(); await home();
    await runs('on-again', 'return "runs again";', /runs again/);
  });

  let company; // the app's page needs a newer browser: there the same window, opened as that page opens it
  const switchPage = async () => {
    if (phone.withPage) await manages(); else {
      company ??= /grant:([\w.-]+)/.exec(await shell(`cat /data/data/${APP}/shared_prefs/agent_code.xml`))?.[1]; need(company, 'the app kept no yes');
      await phone.open(); await shell(`am start -n ${APP}/com.teydralab.autark.android.code.CodeSetup --es device ${company}`);
    }
    await comes('CodeSetup');
  };
  await part('The person takes the code field back', async () => {
    await switchPage(); await person.taps(ON); await person.sees(OFF); await home();
    await runs('taken-back', 'return 1;', CODE_OFF);
  });

  /** The person pulls the switch by its thumb instead of tapping it, and leaves it downwards on the way, so that this never counts as a tap. */
  const pulls = async (from, to, way, then = async () => undefined) => {
    const dp = Number(/(\d+)\D*$/.exec(await shell('wm density'))[1]) / 160;
    for (const inset of [18, 30, 42]) { // from the switch's right end; where the thumb is differs with the Android
      const [, top, right, bottom] = /bounds="([^"]*)"/.exec(await person.sees(from, 5000))[1].match(/\d+/g).map(Number), x = Math.round(right - inset * dp);
      await shell(`input swipe ${x} ${(top + bottom) >> 1} ${Math.round(Math.min(x + way * 70 * dp, right + 16 * dp))} ${Math.round(bottom + 24 * dp)} 500`);
      await then();
      if (await person.sees(to, 6000).catch(() => null)) return fact(`pulled ${way < 0 ? 'off' : 'on'}, from ${inset} dp beside its right end`);
    }
    throw new Error(`the pulled switch did nothing; there stands: ${clip(await person.words(), 1400).slice(-300)}`);
  };
  await part('The switch pulled instead of tapped: on asks for the lock, off ends the code', async () => {
    await switchPage(); await sleep(3000);
    await pulls(OFF, ON, 1, () => person.proves(byFinger)); await home();
    await runs('pulled-on', 'return "runs again";', /runs again/);
    const turn = await begins('while-it-is-pulled-off', 'autark.sleep(100000); return "too late";', 110);
    await until(running, Boolean, 'the code’s process', 60_000, 700);
    await switchPage(); await sleep(1500); await pulls(ON, OFF, -1);
    await until(running, (on) => on === false, 'the code to end with the switch', 15_000, 500);
    fact(`the code that ran: ${clip(await turn.ends(), 300)}`);
    await home(); await runs('pulled-off', 'return 1;', CODE_OFF);
  });

  await part('A step of an agent on that page turns nothing on; the person does, a moment later', async () => {
    await switchPage(); await sleep(1500);
    const [left, top, right, bottom] = /bounds="([^"]*)"/.exec(await person.sees(/^Allow code from agents$/i))[1].match(/\d+/g).map(Number);
    const turn = await sent('agent-taps', { tool: 'phone.act', action: 'tap', x: (left + right) >> 1, y: (top + bottom) >> 1 }, 60, chats.first);
    const answer = await turn.ends(), words = await person.words();
    fact(`an agent taps "Allow code from agents": ${clip(answer.replace(/\s+/g, ' '), 200)} – the page: ${clip(words, 1400).slice(-300)}`);
    await phone.picture('agent-taps');
    need(/Tapped/.test(answer), 'the agent’s tap did not go'); await person.sees(OFF, 5000); // still off, and Android asks nobody for the lock
    if (!/An agent is using this phone/.test(words)) fact('the page did not take that tap at all: it says nothing about an agent');
    await sleep(3000); await person.taps(/^Allow code from agents$/i); await person.proves(byFinger);
    await person.sees(ON, 20_000); await home();
    await runs('allowed-again', 'return "runs again";', /runs again/);
  });
}

await run(main, 60);
