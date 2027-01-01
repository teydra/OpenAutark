// The phone of join.mjs, switch.mjs, own.mjs, screen.mjs, calls.mjs, asks.mjs, my-id.mjs and bubble.mjs as a person has it: the app in a running emulator, its own page, the switch tapped there, Android around it.
// The page is reached over the WebView's DevTools (TestPhoneReceiver opens them, build type phonepc only) and used by touch at the
// place where the thing is drawn. An emulator's WebView can be too old for Autark's page (PAGE_FROM; a real phone's comes from the
// store): there the same receiver flips the switch, and what is shown is what Android itself shows.
// The meeting server and the model lie on the same loopback address in the emulator as outside it (adb reverse); the meeting server
// goes through a pipe of its own, so that the network can be cut in the middle of a connection.
// Owns: installing, pairing, tapping, the pictures, reading the phone's Linux as root. Never: what must hold (they say that).

import { execFileSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { adb, APP, asRoot, Cable, look, Page, quoted, root, run, screenSize, shell } from './emulator-page.mjs';
import { lastHang, mainThread, ownThreads } from './emulator-anr.mjs';
import { scroller } from './emulator-list.mjs';
import { clip, rpcTo, sleep } from './stand-in.mjs';

const ACTIVITY = `${APP}/com.teydralab.autark.android.MainActivity`;
const RECEIVER = `${APP}/com.teydralab.autark.android.TestPhoneReceiver`;
export const PRIVATE = `/data/data/${APP}/no_backup/phonepc`;
const hosted = (id) => {
  if (!Number.isSafeInteger(id) || id < 0) throw new Error('invalid phone host ID');
  return id === 0 ? PRIVATE : `${PRIVATE}-${id}`;
};
const PAGE_FROM = 111; // the page is built for chrome140; its style sheets need nesting and layers, the scripts class blocks
const MAIN = 'Agents may work on this phone'; // the phone's own switch, and one that stands beneath it:
export const TITLE = 'Use this phone as a PC';
const NOTICE = 'Agents on this phone'; // the title of Android's notice while they run
export const FRONT = 'dumpsys activity activities | grep -E "ResumedActivity" | head -1';
export const HAND = 'com.teydralab.autark.hand.phonepc'; // Autark Control, the add-on that holds Android's switch; its file lies beside the app's
const SERVICE = `${HAND}/com.teydralab.autark.hand.Hand`;

export class EmulatorPhone {
  constructor({ apk, out, log, fact, until, relayPort }) {
    Object.assign(this, { apk, out, log, fact, until, relayPort });
    this.dir = '/root/autark-proof'; this.machine = 'tail -n 2 /etc/os-release'; this.pictures = 0; this.told = 0;
    this.ends = []; // when the app was ended without a word to it: from, to (cutOff in stand-in.mjs)
    this.cable = new Cable(relayPort);
  }

  // ---- the app ----------------------------------------------------------------------------------------------------------

  /** Root's word to TestPhoneReceiver; the answer is its line in the log. */
  async tell(what, extras = {}, done = () => true, ms = 30_000) {
    const no = ++this.told;
    await shell(`am broadcast -n ${RECEIVER} --ei no ${no} --es do ${what}${Object.entries(extras).map(([key, value]) => ` --es ${key} ${quoted(value)}`).join('')}`);
    const line = new RegExp(`TestPhone: ${no} (.*)$`, 'gm');
    const answer = await this.until(async () => [...(await shell('logcat -d -s TestPhone')).matchAll(line)].map((match) => match[1]).at(-1), (said) => typeof said === 'string' && done(said), `the app’s answer to "${what}"`, ms, 1000);
    if (answer.startsWith('failed')) throw new Error(`${what}: ${answer}`);
    return answer;
  }
  /** What the app tells its page about the phone's own PC, and about the switch above it (null: an app without that switch). */
  async state() { return JSON.parse(await this.tell('state')); }
  async agents() { return JSON.parse(await this.tell('agents')); }

  launch(extras = {}) { return shell(`am start -W -n ${ACTIVITY}${Object.entries(extras).map(([key, value]) => ` --es ${key} ${quoted(value)}`).join('')}`); }
  async open(extras) {
    await this.launch(extras);
    await this.attach();
  }
  /** To the page of the app as it stands, without opening it. */
  async attach() {
    if (!this.withPage) return;
    await this.tell('devtools');
    this.page?.close();
    this.page = await Page.open(this.until);
  }
  /** The app opened at that place of its page. */
  openAt(route, more = {}) { return this.open({ route, ...more }); }
  async openSettings(shows = MAIN, page = 'devices') {
    await this.open();
    if (!this.withPage) return;
    await this.until(() => this.page.text(), (text) => typeof text === 'string' && text.trim().length > 20, 'Autark’s page to show something', 90_000);
    await this.page.go(`#/settings/${page}`);
    await this.until(() => this.page.text(), (text) => text?.includes?.(shows), `the row "${shows}"`, 60_000);
  }
  async picture(name) {
    const file = path.join(this.out, `${String(++this.pictures).padStart(2, '0')}-${name}.png`);
    const over = /Application (?:Not Responding|Error): (\S+?)\}/.exec(await shell('dumpsys window windows').catch(() => ''));
    if (over) this.log(`over the picture ${name}: Android says ${over[1]} does not respond`);
    try { writeFileSync(file, await run(['exec-out', 'screencap', '-p'], 30_000)); } catch (error) { this.log(`no picture ${name}: ${error.message}`); }
  }
  /** Taps what a person would tap, once it is there and nothing lies over it. `did`: for a button that already acts on the press and is
   *  another one when the finger leaves, so that no click comes (the microphone, 29.12.2026): whether the page shows that it acted. */
  tap(role, name, ms, did) { return this.touch(() => this.page.find(role, name), `${role} "${name}"`, ms, did); }
  async touch(find, what, ms = 30_000, did = () => false) {
    for (let go = 1; ; go += 1) {
      await this.until(find, (at) => at?.hit, `${what} to tap`, ms);
      await sleep(400); // a sheet that slides in is somewhere else a moment later
      const missed = await this.page.tapAimed(await find());
      if (!missed || await did()) return;
      this.log(`the tap missed ${what}: ${missed > 1 ? `it had moved by ${missed} px` : 'the page got no click'}`); // a person sees that and taps again
      if (go === 3) throw new Error(`three taps did not come to ${what}`);
    }
  }
  /** The keyboard has come and the page has its new height. Where none comes, that is logged and the test goes on. */
  async keyboardStands() {
    for (let look = 0, last = null; look < 20; look += 1) {
      const height = await this.page.eval('innerHeight < screen.height * 0.8 ? innerHeight : null');
      if (height !== null && height === last) return;
      last = height;
      await sleep(250);
    }
    this.log('no keyboard made the page shorter within 5 s');
  }
  /** A field of the page: tapped, then written into once the keyboard stands. On a slow emulator it came 1.5 s after the tap, the page
   *  got shorter, and the tap for the next field went to the bar at the foot (28.12.2026). */
  async write(selector, text) {
    await this.touch(() => this.page.spot(selector), `the field ${selector}`);
    await this.until(() => this.page.eval(`document.activeElement?.matches(${JSON.stringify(selector)}) ?? false`), (on) => on === true, `the field ${selector} to take the keyboard`, 10_000);
    await this.keyboardStands();
    const holds = await this.page.type(text);
    if (holds !== text) throw new Error(`the field ${selector} holds ${clip(JSON.stringify(holds), 200)} after typing`);
  }
  /** What Android itself has on the screen, the app's own windows among it; `middles`: where that stands. A screen that does not come to
   *  rest gives no dump: then this is empty, never the screen before it. */
  onScreen() { return shell('rm -f /sdcard/ui.xml; uiautomator dump /sdcard/ui.xml >/dev/null 2>&1; cat /sdcard/ui.xml 2>/dev/null || true'); }
  middles(seen, what) { return [...seen.matchAll(new RegExp(`${what}[^>]*bounds="\\[(\\d+),(\\d+)\\]\\[(\\d+),(\\d+)\\]"`, 'gi'))].map(([, ...edges]) => { const [left, top, right, bottom] = edges.map(Number); return { x: (left + right) / 2, y: (top + bottom) / 2 }; }); }
  /** The words on that screen, for a proof that misses one. */
  words(seen) { return [...seen.matchAll(/(?:text|content-desc)="([^"]+)"/g)].map(([, word]) => word).join(' | '); }
  press(at) { return shell(`input tap ${Math.round(at.x)} ${Math.round(at.y)}`); }
  /** A button outside the page, by its text, once it stands still: Android's list of services still moved, and the tap opened its neighbour
   *  (31.12.2026). One that is not on the screen is scrolled to, as a finger would. */
  async pressText(text, ms = 40_000) {
    const [width, height] = await screenSize(), further = scroller();
    let last;
    await this.press(await this.until(async () => {
      const seen = await this.onScreen(), [at] = this.middles(seen, `text="${text}"`);
      const way = seen && !at ? further(this.words(seen)) : 0;
      if (way) await shell(`input swipe ${width >> 1} ${Math.round(height * (way > 0 ? 0.7 : 0.4))} ${width >> 1} ${Math.round(height * (way > 0 ? 0.4 : 0.7))} 300`);
      const still = at && last?.x === at.x && last.y === at.y;
      last = at;
      return still ? at : at && 'still moving';
    }, (at) => at?.x > 0, `"${text}" on the screen`, ms, 300));
  }
  /** The same page in the phone's light and dark look; Android starts the app's window anew for each. */
  async bothLooks(name, shows) {
    for (const look of ['dark', 'light']) { await shell(`cmd uimode night ${look === 'dark' ? 'yes' : 'no'}`); await sleep(2500); await this.openSettings(shows); await sleep(2500); await this.picture(`${name}-${look}`); }
  }
  /** Every switch on the page with how it stands. */
  switches() { return this.page.eval(`[...document.querySelectorAll('[role="switch"]')].map((el) => el.getAttribute('aria-label') + ': ' + (el.getAttribute('aria-checked') === 'true' ? 'on' : 'off')).join(', ')`); }
  /** The row's own lines, without the rest of the page. */
  row() { return this.page.eval(`(() => { const el = document.querySelector('[role="switch"][aria-label="${TITLE}"]') ?? [...document.querySelectorAll('button')].find((one) => one.getAttribute('aria-label') === 'More for ${TITLE}'); let box = el; while (box && !box.innerText.includes('${TITLE}')) box = box.parentElement; return box?.innerText.replace(/\\s+/g, ' ').trim() ?? null; })()`); }
  async failed(title, report) {
    await this.picture(`failed-${title.replace(/[^a-z]+/gi, '-').toLowerCase()}`);
    const kept = [];
    try { kept.push(`page: ${this.page ? await this.page.text() : 'none'}`, `errors on the page: ${JSON.stringify(this.page?.errors ?? [])}`); } catch (error) { kept.push(`page: ${error.message}`); }
    kept.push(await look(`dumpsys activity services ${APP} | head -60; ps -A -o USER,PID,PPID,ARGS | grep -E 'proot|runtime-cli|${APP}' | grep -v grep; tail -n 60 ${PRIVATE}/logs/runtime.log 2>/dev/null; logcat -d -t 150 -s PhonePc AndroidRuntime ActivityManager`).catch((error) => error.message));
    kept.push(`Android's report of Autark giving no answer, its main thread: ${report ?? await this.whereItStood().catch((error) => error.message)}`);
    writeFileSync(path.join(this.out, `failed-${this.pictures}.txt`), kept.join('\n\n'));
    // Which window got the last touches, and what lay over it: a tap that does nothing leaves no other trace. Chosen lines only: Android's
    // whole list also holds the keys that were typed, a pairing code among them, and its events the links that were opened.
    writeFileSync(path.join(this.out, `failed-${this.pictures}-windows.txt`), await look(`logcat -d -b events | grep -E 'input_interaction|input_focus|wm_on_(resume|top_resumed)' | tail -n 40; dumpsys input | grep -E '^ *[0-9]+: name=|Focused|MotionEvent\\('`).catch((error) => error.message));
    this.log(clip(kept.join('\n'), 6000));
  }

  // ---- join.mjs's steps -------------------------------------------------------------------------------------------------

  /** That app on the phone: over the one before it, as an update comes, or as the first. */
  async install(apk, modelPort) {
    if (this.cablePort === undefined) {
      this.modelPort = modelPort; this.cablePort = await this.cable.listen();
      await adb('logcat', '-G', '8M');
      await this.asRoot();
      await this.smallerScreen();
      await this.noForeignDialogs();
      await this.settled();
    }
    this.page?.close(); this.page = undefined;
    await adb('install', '-r', apk);
    await shell(`pm grant ${APP} android.permission.POST_NOTIFICATIONS`).catch(() => undefined);
  }
  async uninstall() { this.page?.close(); this.page = undefined; await shell('settings delete secure enabled_accessibility_services'); await adb('uninstall', HAND).catch(() => undefined); await adb('uninstall', APP); }
  /** Its app ends as when Android needs the memory; Android brings the app's phone use back by itself. `then`: shell words that run before it is back. */
  async killed(then = '') { this.page?.close(); this.page = undefined; await shell(`kill -9 $(pidof ${APP})${then && `; ${then}`}`); await sleep(3000); }
  /** How often this Android has drawn the app's own window, by its own count. Unchanged: nobody opened the app, and Android did not either. */
  async drawn() { return Number(await look("logcat -d -b events | grep -c 'on_create_called.*autark.android.MainActivity'")); }
  /** Android's last report of this app not answering for 5 s; undefined: none. */
  async frozen() {
    return lastHang(await look("logcat -d -v threadtime -s ActivityManager | grep -E 'Dumping to /data/anr/|ANR in |PID:'", 15_000), APP);
  }
  /** What the main thread did in this hang, not in the newest file of /data/anr (which may be the launcher's); all threads of the app go to a file. */
  async whereItStood(hang) {
    hang ??= await this.frozen();
    if (!hang) return 'none';
    if (!hang.file || !hang.pid) return 'hang logged without its file or pid';
    const report = await look(`cat ${quoted(hang.file)}`, 15_000).catch(() => '');
    const own = ownThreads(report, APP, hang.pid), stack = mainThread(report, APP, hang.pid);
    const name = path.basename(hang.file);
    if (own) writeFileSync(path.join(this.out, `${name}.txt`), `${hang.line}\n${own}\n`);
    return stack ? `${name}\n${clip(stack, 3000)}` : `${name}: no matching main thread for pid ${hang.pid}`;
  }
  /** The process numbers of the phone's Linux. */
  async linux() { return (await look("ps -A -o PID,ARGS | grep -E '[p]root|[r]untime-cli'")).split('\n').map((line) => /^\s*(\d+)/.exec(line)?.[1]).filter(Boolean); }
  /** Its runtime is on again, and the app was not opened for it: its window was not drawn since `drawn`, and is not in front. */
  async backAlone(drawn, ms) {
    await this.until(() => look("ps -A -o ARGS | grep -c '[r]untime-cli'"), (count) => Number(count) > 0, 'the runtime to start with nobody opening the app', ms, 1000);
    await this.isOn(ms);
    const now = await this.drawn(), front = await look(FRONT);
    if (now > drawn || front.includes(APP)) throw new Error(`the app was opened: its window was drawn ${now} times, ${drawn} before; in front: ${front}`);
  }
  /** Android ends the app's process while its person is elsewhere, and nobody opens it. The seconds until the old Linux was gone, and until a new runtime was on. */
  async endedBehind() {
    await shell('input keyevent HOME'); await sleep(2000); // Android would draw a window again that was in front
    const drawn = await this.drawn(), old = await this.linux();
    if (!old.length) throw new Error('no runtime runs that could end with the app');
    this.page?.close(); this.page = undefined;
    const began = Date.now(), since = () => Math.round((Date.now() - began) / 1000);
    await shell(`kill -9 $(pidof ${APP})`); this.ends.push({ from: began, to: Date.now() });
    await this.until(async () => (await this.linux()).filter((pid) => old.includes(pid)).length, (left) => left === 0, 'the old runtime to end with the app', 60_000);
    const gone = since();
    await this.backAlone(drawn, 120_000);
    return { gone, back: since() };
  }
  /** What Android holds for the next work that is due (DueAlarm): its time by the phone's own clock, and by which right it is exact. */
  async alarm() {
    const [, when, why] = /origWhen=(\S+ [\d:]+)(?:.* exactAllowReason=(\S+))?/.exec(await look("dumpsys alarm | grep -A 1 '^ *tag=.*DueAlarm'")) ?? [];
    return { when, why };
  }
  /** The phone's own clock: how far it is ahead of this machine's, and a moment as it writes it. */
  async clockAhead() { return Number(await shell('date +%s')) * 1000 - Date.now(); }
  clockText(at) { return shell(`date -d @${Math.round(at / 1000)} '+%Y-%m-%d %H:%M:%S'`); }
  /** The phone lies there, off the charger, dark and in Android's deep sleep, while `work` runs. That one asks the phone nothing: a
   *  question wakes it. Gives how long its processor stood still meanwhile, and what the app wrote into Android's log. */
  async asleep(work) {
    const clocks = async () => { // the first goes on while the processor sleeps, the second does not
      const [up, awake] = (await look("cut -d' ' -f1 /proc/uptime; grep -m 1 'now at' /proc/timer_list")).split('\n');
      return Number(up) - Number(/now at (\d+)/.exec(awake)?.[1]) / 1e9;
    };
    this.page?.close(); this.page = undefined;
    await shell('input keyevent HOME'); await sleep(2000); await shell('input keyevent SLEEP');
    try {
      await shell('dumpsys battery unplug; dumpsys deviceidle force-idle deep');
      await this.until(() => look("dumpsys power | grep -c \"PARTIAL_WAKE_LOCK.*'autark:\""), (count) => count === '0', 'the app to let the processor sleep', 60_000, 2000);
      const deep = () => shell('dumpsys deviceidle get deep'), before = await clocks();
      if (await deep() !== 'IDLE') throw new Error(`no deep sleep, Android says ${await deep()}`);
      await work();
      const still = await deep(), stood = Math.round(await clocks() - before);
      return { still, stood: Number.isNaN(stood) ? 'an unknown number of' : stood, said: await look('logcat -d -v epoch -s PhonePc') };
    } finally { await shell('dumpsys deviceidle unforce; dumpsys battery reset; input keyevent WAKEUP; wm dismiss-keyguard'); }
  }
  /** The phone off and on again. Nobody opens anything; when it returns, Android has told the app of the start. */
  async restart() {
    this.page?.close(); this.page = undefined;
    const from = Date.now();
    await adb('reboot'); await sleep(8000); this.ends.push({ from, to: Date.now() });
    await run(['wait-for-device', 'shell', 'while [ "$(getprop sys.boot_completed)" != 1 ]; do sleep 2; done'], 420_000);
    await this.asRoot();
    await this.until(() => look(`dumpsys activity broadcasts history | grep -c 'act=android.intent.action.BOOT_COMPLETED'; pidof ${APP}`), (text) => /^[1-9]\d*\n\d/.test(text), 'Android to tell the app that the phone started', 180_000, 2000);
  }
  /** Android's own question about the battery, asked once as soon as what the person wanted has begun: seen, then closed with Back. Not allowed
   *  here on purpose: Android lets an app that is may start from behind at any time, and the proof that ours needs no such leave would be none. */
  async battery() {
    const asks = 'RequestIgnoreBatteryOptimizations';
    await this.until(() => look(FRONT), (text) => text.includes(asks), 'Android’s question about the battery', 30_000);
    await sleep(1000); await this.picture('battery');
    await shell('input keyevent BACK');
    await this.until(() => look(FRONT), (text) => text.includes(APP) && !text.includes(asks), 'the app again after Back', 20_000);
    if ((await look('dumpsys deviceidle whitelist')).includes(APP)) throw new Error('the app is exempt although nobody allowed it');
    this.fact('Android asks once whether the app may run in the background without limits; left with Back, everything goes on');
  }
  /** Whether this Android can draw Autark's page (`withPage`). */
  async browser(drawn, old) {
    const webview = /Current WebView package.*\(([^,]+), (\d+)\.([\d.]+)/.exec(await shell('dumpsys webviewupdate'));
    this.withPage = Number(webview?.[2]) >= PAGE_FROM;
    this.fact(`Android ${await shell('getprop ro.build.version.release')} (API ${await shell('getprop ro.build.version.sdk')}), WebView ${webview?.[2] ?? 'unknown'}: ${this.withPage ? drawn : old}`);
  }
  /** Paired with the company, accepted on its PC, and closed. */
  async pair(pc, drawn = 'the switch is tapped on Autark’s page') {
    await this.browser(drawn, 'too old for Autark’s page, the switch is flipped behind it');
    const relay = `ws://127.0.0.1:${this.relayPort}`;
    await this.launch();
    // the QR code's link; the phone then shows its code, and it is typed on the PC as its person would
    const paired = this.tell('pair', { relay, code: (await pc.call('remote.qr')).myId.url }, (said) => said !== 'waits', 120_000);
    let accepted = false;
    paired.then(() => { accepted = true; }, () => { accepted = true; });
    while (!accepted) {
      for (const asks of (await pc.call('remote.state')).incoming ?? []) {
        await this.tell('code', {}, (said) => said !== 'none').then((code) => pc.call('remote.decide', { id: asks.id, accept: true, code })).catch((error) => this.log(`not accepted yet: ${error.message}`));
      }
      await sleep(1000);
    }
    await paired;
    await shell(`am force-stop ${APP}`);
  }

  async prepare(pc, modelPort) {
    await this.install(this.apk, modelPort);
    await this.pair(pc);
    await this.openSettings();
    await sleep(5000); // time for anything that would start by itself
    const untouched = (await look(`ls ${PRIVATE} 2>/dev/null; dumpsys activity services ${APP} | grep -c 'ServiceRecord.*PhonePcService'; ps -A -o ARGS | grep -c '[p]root'`)).split('\n').join(', ');
    this.fact(`paired, the switch not touched: the app's folder for it, its service and its processes: ${untouched === '0, 0' ? 'none of them exists' : untouched}`);
    if (untouched !== '0, 0') throw new Error('something of the phone’s PC is there before anybody turned it on');
    this.name = (await this.state()).name;
    if (this.withPage) {
      await this.letAgents(true, true);
      await this.picture('switch-off');
      this.fact(`the row says: ${await this.row()}`);
      await this.tap('button', `More for ${TITLE}`); await this.tap('menuitem', 'Licences');
      const shown = await this.until(() => shell('dumpsys activity activities | grep -E "ResumedActivity" | head -1'), (text) => text.includes('LicencesActivity'), 'the licences on the screen', 20_000).catch((error) => { throw new Error(`Licences: ${error.message}`); });
      await sleep(1500); await this.picture('licences'); this.log(shown);
      await shell('input keyevent BACK');
      this.fact('Licences opens before anything is downloaded');
    }
    await this.tell('relay', { relay: `ws://127.0.0.1:${this.relayPort}` });
    if (await look(`if [ -e ${PRIVATE} ]; then echo taken; fi`)) throw new Error('test meeting server setup took host zero before the switch');
  }
  /** The phone's own switch, tapped. The first time, with nothing beneath it to use, it leads to the notice about phone use at once (`asks`). */
  async letAgents(on, asks = false) {
    await this.tap('switch', MAIN);
    await this.until(() => this.agents(), (state) => state?.on === on, `"${MAIN}" to say ${on ? 'on' : 'off'}`, 15_000);
    if (asks) {
      const front = () => shell('dumpsys activity activities | grep -E "ResumedActivity" | head -1');
      await this.until(front, (text) => text.includes('UseDisclosure'), 'the notice about phone use on the screen', 20_000);
      await sleep(1500); await this.picture('asks-first'); await shell('input keyevent BACK');
      await this.until(front, (text) => text.includes(APP) && !text.includes('UseDisclosure'), 'the page again after Back', 20_000); await sleep(1500);
    }
  }
  /** Whether the phone shows its person the request "Let the AI use this phone" (EnablePrompt's notification). */
  async asked() { return new RegExp(`NotificationRecord\\([^\\n]*pkg=${APP.replaceAll('.', '\\.')} [^\\n]*\\bid=4107\\b`).test(await shell('dumpsys notification')); }
  /** Whether Android shows the app's notification with this tag, behind its company's (NoticeTag); only their number leaves the phone, never what one says. */
  async notified(tag) { return Number(await look(`dumpsys notification --noredact | grep -cE 'NotificationRecord[(].*pkg=${APP.replaceAll('.', '[.]')} .* tag=[^ ]*${tag} '`)) > 0; }
  /** How often the app gave Android the notification with this tag, and how often Android sounded, buzzed or lit for it (its event log). */
  async rang(tag) {
    const lines = async (pattern) => Number(await look(`logcat -b events -d | grep -cE '${pattern}'`));
    return { given: await lines(`notification_enqueue.*,[^,]*${tag},`), alerts: await lines(`notification_alert.*[|][^|]*${tag}[|]`) };
  }
  /** How many notices of the PC the app has given Android so far, under whatever tag (AppNotices.ID). */
  async notices() { return Number(await look(`logcat -b events -d | grep -cE 'notification_enqueue.*,${APP.replaceAll('.', '[.]')},4120,'`)); }
  /** The home screen in front, the app behind it; `still`: it has to be so already. */
  async home(still = false) {
    if (!still) await shell('input keyevent HOME');
    await this.until(() => look(FRONT), (text) => /launcher/i.test(text), 'the home screen in front', still ? 1000 : 60_000);
  }
  /** The same request as a card over the open page: seen, then closed with Back, which leaves the notification. */
  async askedOnThePage(name) { await sleep(1500); await this.picture(name); await shell('input keyevent BACK'); await sleep(1000); await this.openSettings(); }
  /** A phone that says it has started goes on telling its apps so, and noForeignDialogs has just ended its home screen. An app opened
   *  while that one came back stayed black, and the tap on it hit no window (24.12.2026, own). So Android gets through with both first:
   *  at most 90 s and 40 s; a phone that takes longer is gone on with, and the log says so. */
  async settled() {
    const began = Date.now();
    await look('timeout 90 am wait-for-broadcast-idle >/dev/null 2>&1', 110_000);
    const told = Date.now();
    let front, same = 0;
    while (same < 3 && Date.now() - told < 40_000) {
      await sleep(1500);
      const now = await look('dumpsys window | grep mCurrentFocus');
      same = now === front && now.includes('/') ? same + 1 : 0; front = now;
    }
    this.log(`   Android is through with its start: ${Math.round((told - began) / 1000)} s until its apps were told, ${Math.round((Date.now() - told) / 1000)} s until ${same < 3 ? 'nothing was waited for any more, in front' : 'one window stayed in front'}: ${clip(front, 160)}`);
  }
  /** A quarter of the dots, and everything on it as large as before. The emulator draws with the processor: at 1080x2400 one frame of
   *  the app took up to 5.3 s as it stepped back behind the home screen, and after 5 s Android closes an app (25.12.2026, calls). */
  async smallerScreen() {
    const [width, height] = await screenSize(), density = Number(/(\d+)\D*$/.exec(await shell('wm density'))[1]);
    if (width < 1000) return;
    await shell(`wm size ${width >> 1}x${height >> 1}; wm density ${density >> 1}`);
    this.log(`   the screen: ${(await screenSize()).join('x')} instead of ${width}x${height}`);
  }
  /** Android's own "Pixel Launcher isn't responding" lay over the app on a slow emulator: such an app ends without a word
   *  instead. Android reads the setting when the look changes, and what is shown already goes with its app. */
  async noForeignDialogs() {
    await shell('settings put global hide_error_dialogs 1');
    // API 36: Gboard took a tap in the second name field for a pen and covered Create user with “Try out your stylus”.
    await shell('settings put secure stylus_handwriting_enabled 0');
    for (const night of ['yes', 'no']) { await shell(`cmd uimode night ${night}`); await sleep(1000); }
    const home = (await shell('cmd package resolve-activity --brief -c android.intent.category.HOME -a android.intent.action.MAIN | tail -n 1')).trim().split('/')[0];
    if (/^[\w.]+$/.test(home)) await shell(`am force-stop ${home}`);
  }
  async asRoot() {
    for (let tries = 1; ; tries++) { // a device just started may drop the connection once ('unable to connect for root: closed')
      try { await adb('root'); break; } catch (error) { if (tries === 10) throw error; await sleep(3000); await adb('wait-for-device'); }
    }
    await sleep(3000); await adb('wait-for-device'); await this.ways();
  }
  /** What the phone reaches out here at its own loopback address; gone whenever adbd starts anew. */
  async ways() {
    const way = (there, here) => adb('reverse', `tcp:${there}`, `tcp:${here}`).catch(async (error) => { throw new Error(`${error.message}; on the phone that port is held by: ${await look(`netstat -tanp | grep ':${there} '`) || 'nothing now'}`); });
    if (this.relayPort) await way(this.relayPort, this.cablePort); // own.mjs has no meeting server
    if (this.modelPort) await way(this.modelPort, this.modelPort); // asks.mjs has no model
  }
  /** adbd without root, as on a phone one buys: what an app of ours starts through it is the user shell then, and no more than that.
   *  The proof's own looks as root go through su from here on. */
  async unroot() {
    this.page?.close(); this.page = undefined;
    const user = async (asShell) => String(await run(['shell', 'id -u'], undefined, { asShell })).trim();
    // adbd starts anew on this very line, and its answer is lost when it is quicker than that: whoever its shell is afterwards tells
    for (let tries = 1, lost = ''; ; tries++) {
      await adb('unroot').catch((error) => { lost = `; ${error.message}`; }); await sleep(3000); await adb('wait-for-device');
      const theirs = await user(true).catch((error) => error.message);
      if (theirs === '2000') break;
      if (tries === 5) throw new Error(`adb's shell is user ${theirs}, not 2000${lost}`);
    }
    root.su = true;
    const ours = await user(false);
    if (ours !== '0') throw new Error(`su is user ${ours}, not 0`);
    await this.ways();
  }
  /** Bytes the app and its Linux received, by Android's own count, and the whole device over its networks (loopback left out). */
  async received() { return { app: Number(await this.tell('received')), device: await this.deviceReceived() }; }
  async deviceReceived() { return (await shell('cat /proc/net/dev')).split('\n').map((line) => /^\s*([^:\s]+):\s*(\d+)/.exec(line)).filter((match) => match && match[1] !== 'lo').reduce((sum, match) => sum + Number(match[2]), 0); }

  async switchOn(pc) {
    const before = await this.received(), began = Date.now();
    if (this.withPage) {
      await this.tap('switch', TITLE);
      await this.until(() => this.page.text(), (text) => text?.includes?.(`${TITLE}?`), 'the question', 15_000);
      await this.picture('question');
      const asked = await this.page.text();
      this.fact(`it asks first: ${clip(asked.slice(asked.indexOf(`${TITLE}?`)).split('\n').filter(Boolean).slice(0, 2).join(' – '), 400)}`);
      await this.tap('button', 'Turn on');
    } else {
      await this.tell('on', { code: (await pc.call('remote.invite', { role: 'own', name: this.name })).code });
      await shell('input keyevent HOME'); await this.until(() => look(FRONT), (text) => /launcher/i.test(text), 'the home screen in front', 60_000); // see Person.home
      await this.launch(); // no page that asks: the app does when it is opened
    }
    await this.battery();
    const seen = [];
    let shot = false;
    await this.until(async () => {
      const state = await this.state(), says = this.withPage ? await this.row() : `${state.state}${state.step ? ` ${state.step}` : ''}`;
      const plain = String(says).replace(/ · \d+ %/, '');
      if (seen.at(-1) !== plain) { seen.push(plain); this.log(`   the switch: ${says}`); }
      if (!shot && state.state === 'setup') { shot = true; await this.picture('sets-up'); }
      return state;
    }, (state) => state?.state === 'failed' || state?.state === 'on', 'the switch to say it is on', 600_000, 1500).then((state) => { if (state.state === 'failed') throw new Error(`the switch failed: ${JSON.stringify(state)}`); });
    const meeting = await (await this.rpc(0))('remote.relay');
    if (!meeting.url || new URL(meeting.url).origin !== `ws://127.0.0.1:${this.relayPort}`) throw new Error('host zero joined without the test meeting server');
    const size = (await shell(`du -sm ${PRIVATE} ${PRIVATE}/* ${PRIVATE}/root/* ${PRIVATE}/home/.autark/* | sort -rn | head -16`)).replaceAll(`${PRIVATE}/`, '').split('\n').map((line) => line.split(/\s+/).reverse().join(' ')).slice(1);
    const got = await this.received();
    this.fact(`from the tap to "on" ${Math.round((Date.now() - began) / 1000)} s; the app received ${((got.app - before.app) / 1e6).toFixed(1)} MB meanwhile (the whole device ${((got.device - before.device) / 1e6).toFixed(1)}); on the phone's disk ${await shell(`du -sm ${PRIVATE} | cut -f1`)} MB: ${size.join(', ')}`);
    // the public library's catalogue is fetched by the first search for it, not by the switch (runtime/main.ts)
    const catalogue = await look(`ls ${PRIVATE}/home/.autark/library 2>/dev/null`);
    if (catalogue) throw new Error(`the start fetched the library's catalogue: ${catalogue}`);
    this.fact(`on the way the row said: ${seen.map((line) => line.replace(TITLE, '').trim()).join(' | ')}`);
    await sleep(1500); await this.picture('on');
    this.fact(`Android's notice: ${await this.notice()}`);
    this.fact(`listens on the phone: ${await this.listens()}`);
    this.fact(`processes a neighbour could read the code from: ${await this.commandLines()}`);
  }
  async notice() {
    const text = await look(`dumpsys notification --noredact | grep -A 60 'pkg=${APP}' | grep -E 'android.title=|android.text=|actions=|\\[[0-9]\\] "' | head -8`).catch(() => '');
    return clip(text.replace(/\s+/g, ' ').trim() || 'none', 400);
  }
  /** Every port the app's user listens on, from the kernel's tables. */
  async listens() {
    const uid = await shell(`stat -c %u /data/data/${APP}`);
    const rows = (await shell('cat /proc/net/tcp /proc/net/tcp6')).split('\n').map((line) => line.trim().split(/\s+/)).filter((cells) => cells[3] === '0A' && cells[7] === uid);
    const on = (address) => (/^(0100007F|0{24}0100007F|0000000000000000FFFF00000100007F|0{31}1)$/i.test(address) || address === '00000000000000000000000001000000' ? 'loopback' : address);
    return rows.map((cells) => { const [address, port] = cells[1].split(':'); return `${on(address)}:${parseInt(port, 16)}`; }).join(', ') || 'nothing';
  }
  async commandLines() {
    const lines = await look("ps -A -o ARGS | grep '[r]untime-cli'");
    if (/join|code/i.test(lines.replaceAll('--attended', ''))) throw new Error('a code stands in a command line');
    return clip(lines.split('\n').at(-1).replace(/^.*?runtime-cli/, '… runtime-cli'), 200);
  }

  async whileOff() { await this.until(() => this.state(), (state) => state.state === 'off', 'the switch to say it is off', 40_000); }
  async switchOff() {
    if (this.withPage) await this.tap('switch', TITLE); else await this.tell('off');
    await this.whileOff();
    await this.quiet();
    await this.picture('off-again');
    if (this.withPage) this.fact(`off, the row says: ${await this.row()}`);
  }
  /** Nothing of it runs any more. */
  async quiet() {
    await this.until(() => look(`ps -A -o ARGS | grep -cE '[p]root|[r]untime-cli'; dumpsys activity services ${APP} | grep -c 'ServiceRecord.*PhonePcService'`), (text) => text === '0\n0', 'its processes and its service to end', 30_000);
  }
  async switchOnAgain() {
    if (this.withPage) await this.tap('switch', TITLE); else await this.tell('on');
    await this.isOn();
  }
  async isOn(ms = 120_000) { await this.until(() => this.state(), (state) => state.state === 'on', 'the switch to say it is on', ms, 1000); }

  async rpc(host = 0) {
    const raw = await adb('exec-out', `cat ${hosted(host)}/home/.autark/runtime.json`);
    let door;
    try { door = JSON.parse(raw); } catch { throw new Error(`no runtime endpoint for phone host ${host}`); }
    const { port, token } = door;
    return rpcTo(Number(await adb('forward', 'tcp:0', `tcp:${port}`)), token);
  }
  /** What that file holds; undefined when there is none: `exec-out` hands over an error's words like a file's, so the shell says first. */
  readFile(name, host = 0) {
    const said = String(execFileSync('adb', asRoot(['exec-out', `f=${hosted(host)}/home/autark-proof/${name}; if [ -f "$f" ]; then echo there; cat "$f"; else echo none; fi`])));
    if (!/^(?:there|none)\r?\n/.test(said)) throw new Error(`reading ${name} on the phone: ${clip(said, 200)}`);
    return said.startsWith('there') ? said.slice(said.indexOf('\n') + 1) : undefined;
  }

  /** Claude Code onto this phone, by the person's taps: the question with the size first, then every step on its row until it is there. */
  async programs() {
    if (!this.withPage) { this.fact("not tried here: the emulator's browser is too old for the app's page; the newer Android taps it, and plans.mjs fetches both here"); return; }
    await this.openSettings('Not on this phone yet');
    await this.picture('programs-missing');
    const before = await this.received(), began = Date.now(), seen = [];
    await this.tap('button', 'Get Claude Code');
    const asked = await this.until(() => this.page.text(), (text) => text?.includes?.('Get Claude Code?'), 'the question with the size', 15_000);
    await this.picture('programs-question');
    this.fact(`it asks first: ${clip(asked.slice(asked.indexOf('Get Claude Code?')).split('\n')[0], 300)}`);
    if ((await this.received()).app - before.app > 20e6) throw new Error('something was fetched before the person said yes');
    await this.tap('button', 'Get it');
    let shot = false;
    const end = await this.until(async () => {
      const line = /(?:Getting|Unpacking) Claude Code[^\n]*/.exec(await this.page.text().catch(() => '') ?? '')?.[0];
      const plain = line?.replace(/: \d+ of/, ': … of');
      if (plain && seen.at(-1) !== plain) seen.push(plain);
      if (line && / of /.test(line) && !shot) { shot = true; await this.picture('programs-getting'); }
      return (await this.state()).programs?.claude;
    }, (one) => one?.state === 'there' || one?.state === 'failed', 'Claude Code to be on the phone', 15 * 60_000, 1500);
    if (end.state !== 'there') throw new Error(`it was not fetched: ${JSON.stringify(end)}`);
    await this.until(() => this.page.text(), (text) => text?.includes?.('On this phone. Agents'), 'its row to say so', 20_000);
    await this.picture('programs-there');
    const got = await this.received();
    this.fact(`Claude Code from the tap to "On this phone" ${Math.round((Date.now() - began) / 1000)} s, ${((got.app - before.app) / 1e6).toFixed(0)} MB received, ${await shell(`du -sm ${PRIVATE}/home/.autark/programs 2>/dev/null | cut -f1`)} MB on the disk; on the way the row said: ${seen.join(' | ')}`);
  }

  /** The company's only other PC is off: what Devices shows then. Whether the page still gets through is told by `shows`, with a
   *  message that was written meanwhile. */
  async withPcOff() {
    if (!this.withPage) return;
    await this.page.go('#/settings/devices'); await sleep(5000);
    await this.picture('pc-off-devices');
    this.fact(`with the PC off for a few seconds the app's page shows under Devices: ${clip((await this.page.text().catch((error) => error.message)).replace(/\s+/g, ' '), 600)}`);
  }
  /** The switch above it, off and on again, with no other PC of the company there: off ends what runs here, on brings it back. */
  async mainOffAndOn() {
    if (!this.withPage) return;
    await this.openSettings();
    await this.letAgents(false); await this.quiet(); await sleep(1500);
    await this.picture('agents-off-pc-off');
    this.fact(`the PC off, "${MAIN}" off: the phone's own agents end, no process of theirs is left; the switches on the page: ${await this.switches()}`);
    await this.openSettings(); await sleep(5000); await this.quiet();
    await this.letAgents(true); await this.isOn();
    this.fact('on again: the phone’s own agents come back without a question or a code');
  }
  /** Android's own switch for the app's phone use. */
  async serviceOn() { return (await shell('settings get secure enabled_accessibility_services')).includes(SERVICE); }
  /** The app's phone use, as a person has it who agreed to its notice, got Autark Control and switched it on under Accessibility – and off again. */
  async screenUse(on) {
    if (on) {
      const hand = path.join(path.dirname(this.apk), 'hand.apk');
      if (!(await shell(`pm list packages ${HAND}`)).includes(HAND)) {
        if (!existsSync(hand)) throw new Error(`${hand} is missing: Autark Control belongs beside the app's file`);
        await adb('install', hand);
        await shell(`pm grant ${HAND} android.permission.RECORD_AUDIO; appops set ${APP} SYSTEM_ALERT_WINDOW allow`);
      }
      await this.tell('agree');
    }
    await shell(on ? `settings put secure enabled_accessibility_services ${SERVICE}; settings put secure accessibility_enabled 1`
      : 'settings delete secure enabled_accessibility_services; settings put secure accessibility_enabled 0');
    if (!on) await this.openSettings();
  }
  /** What a person sees in that chat; it is told, not judged. */
  async shows(chat, text, name) {
    if (!this.withPage) return;
    try {
      await this.page.go(`#/chat/${chat}`);
      const shown = await this.until(() => this.page.text(), (all) => all?.includes?.(text), `"${text}" in the chat on the phone`, 60_000);
      await sleep(1500);
      this.fact(`that chat on the phone's page (${name}): … ${clip(shown.slice(Math.max(0, shown.indexOf(text) - 60)).replace(/\s+/g, ' '), 300)}`);
    } catch (error) { this.fact(`that chat on the phone's page (${name}): ${error.message}`); }
    await this.picture(name);
    await this.page.go('#/settings/devices').catch(() => undefined);
  }

  /** What Android and the world do to it: `work(tag)` lets the agent on the phone do a whole turn, asked by the PC. */
  async extra(pc, row, work) {
    const online = (what, ms = 120_000) => this.until(() => pc.phonePc(), (device) => device?.id === row.id && device.status === 'online', what, ms);
    const offline = (what, ms = 120_000) => this.until(() => pc.phonePc(), (device) => device && device.status !== 'online', what, ms);
    const since = (began) => Math.round((Date.now() - began) / 1000);
    /** The PC may not have noticed yet that the one before is gone: the new runtime says itself when it stands at the meeting server. */
    const onlineAgain = async (what, ms = 240_000) => {
      const rpc = await this.rpc();
      await this.until(async () => (await rpc('remote.relay')).status, (status) => status === 'connected', `${what}: at the meeting server`, ms);
      await online(what, ms);
    };
    const stopInTheNotice = async () => {
      const shade = async () => { await shell('cmd statusbar expand-notifications'); await sleep(2500); };
      await shell('input keyevent WAKEUP; wm dismiss-keyguard'); await shade(); await this.picture('notice');
      // among several notices Android shows ours folded, its Stop behind the arrow (22.12.2026, Android 11)
      const find = async () => {
        const seen = await this.onScreen();
        const [stop] = this.middles(seen, 'text="Stop"'); if (stop) return stop;
        const [title] = this.middles(seen, `text="${NOTICE}"`); const away = (at) => Math.abs(at.y - title.y);
        const [arrow] = title ? this.middles(seen, 'resource-id="android:id/expand_button"').sort((a, b) => away(a) - away(b)) : [];
        // right after a deep sleep Android let the word to open the shade fall (22.12.2026, Android 16): said again
        if (arrow) { await this.press(arrow); await sleep(1500); } else if (!title) await shade();
      };
      // A press beside Stop is not the app's silence (24.12.2026, Android 16): Android counts the ones that hit. Only one it did not
      // count is made again; after one it counted, the app has to be off.
      const counted = () => look(`logcat -d -b events | grep 'notification_action_clicked.*${APP}' | tail -n 1`);
      for (let tries = 1; ; tries++) {
        const before = await counted();
        await this.press(await this.until(find, (at) => Number.isFinite(at?.x), 'the notice’s Stop', 40_000));
        const hit = await this.until(async () => { const last = await counted(); return (last !== '' && last !== before) || (await this.state()).state === 'off'; },
          (value) => value === true, 'Android to count the press on Stop', 8000).catch(() => false);
        if (hit) break;
        await this.picture('stop-missed');
        if (tries === 3) throw new Error('Android counted none of three presses on the notice’s Stop');
        this.fact(`press ${tries} on the notice’s Stop: Android counted no press; pressed again`);
      }
      await this.whileOff(); await this.quiet(); await offline('the PC to see it stopped', 60_000);
      await shell('cmd statusbar collapse');
    };
    const trials = [
      ['app in the background, screen off', async () => {
        await shell('input keyevent HOME'); await sleep(2000); await shell('input keyevent SLEEP'); await sleep(90_000);
        await online('the phone’s PC still online behind a dark screen', 5000);
        this.fact(`app in the background and the screen dark for 90 s: still online; an agent's whole turn there took ${await work('dark')} s`);
      }],
      ['Android’s deep sleep', async () => {
        await shell('dumpsys battery unplug; dumpsys deviceidle force-idle deep');
        const idle = await shell('dumpsys deviceidle get deep');
        await sleep(60_000);
        const status = (await pc.phonePc())?.status;
        try { this.fact(`deep sleep forced (${idle}) for 60 s: the PC sees it ${status}; a whole turn took ${await work('doze')} s`); }
        finally { await shell('dumpsys deviceidle unforce; dumpsys battery reset; input keyevent WAKEUP; wm dismiss-keyguard'); }
        await online('the phone’s PC online after the deep sleep');
      }],
      ['Stop in the notice', async () => {
        await stopInTheNotice();
        this.fact('Stop in Android’s notice turns it off: its processes and service end, the PC sees it offline');
        await this.openSettings(); await this.switchOnAgain(); await online('the phone’s PC online after Stop and on again');
      }],
      ['app killed', async () => {
        const { gone, back } = await this.endedBehind();
        await onlineAgain('the phone’s PC online again by itself');
        this.fact(`the app's process killed behind the home screen: its Linux was gone after ${gone} s, a new runtime on after ${back} s, and nobody opened the app; a whole turn then took ${await work('killed')} s`);
        await this.openSettings();
      }],
      ['network gone', async () => {
        let began = Date.now();
        this.cable.cut(true); await shell('svc wifi disable; svc data disable');
        await offline('the PC to see it gone');
        const seen = since(began);
        await sleep(45_000);
        const state = await this.state();
        await this.picture('no-network');
        began = Date.now();
        this.cable.cut(false); await shell('svc wifi enable; svc data enable');
        await online('the phone’s PC online with the network back', 240_000);
        this.fact(`network gone: offline on the PC after ${seen} s, the switch meanwhile says "${state.state}"${state.why ? ` (${state.why})` : ''}; network back: online after ${since(began)} s; a whole turn then took ${await work('network')} s`);
      }],
      ['phone restarted', async () => {
        await this.restart();
        const began = Date.now();
        await this.backAlone(0, 180_000);
        const back = since(began);
        await onlineAgain('the phone’s PC online after the restart');
        await shell('input keyevent WAKEUP; wm dismiss-keyguard; cmd statusbar expand-notifications'); await sleep(2500);
        await this.picture('restarted'); await shell('cmd statusbar collapse');
        this.fact(`phone restarted, Autark not opened: its runtime was on ${back} s after Android told the app, online after ${since(began)} s, no code; a whole turn then took ${await work('restarted')} s`);
        await this.openSettings();
      }],
      ['stopped, then the phone restarted', async () => {
        await stopInTheNotice();
        await this.restart();
        await sleep(45_000); // the start before took less
        await this.quiet();
        const { state } = await this.state(), status = (await pc.phonePc())?.status;
        if (state !== 'off' || status === 'online') throw new Error(`after Stop and a restart it is "${state}", and ${status} for the PC`);
        await this.openSettings(); await sleep(5000); await this.quiet();
        this.fact('Stop in the notice, then the phone restarted: nothing of it runs, the PC sees it offline, and opening Autark does not start it either');
        await this.switchOnAgain(); await online('the phone’s PC online once it is switched on again');
      }],
    ];
    const wrong = [];
    for (const [name, trial] of trials) {
      this.log(`-- ${name}`);
      try { await trial(); } catch (error) {
        wrong.push(name); this.fact(`FAILED ${name}: ${clip(error.message, 900)}`); await this.failed(name);
        // the next trial begins from a phone that is as it should be, or says that it cannot
        this.cable.cut(false); await shell('svc wifi enable; svc data enable; dumpsys deviceidle unforce; dumpsys battery reset; input keyevent WAKEUP; wm dismiss-keyguard; cmd statusbar collapse').catch(() => undefined);
        await this.openSettings().catch(() => undefined);
        if ((await this.state().catch(() => ({}))).state !== 'on') await this.switchOnAgain().catch((again) => this.log(`not on again: ${again.message}`));
      }
    }
    if (wrong.length) throw new Error(wrong.join('; '));
  }

  async remove() {
    await this.keepLog();
    if (this.withPage) {
      await this.page.go('#/settings/devices');
      await this.tap('button', `More for ${TITLE}`); await this.tap('menuitem', 'Remove');
      await this.until(() => this.page.text(), (text) => text?.includes?.('Remove it from this phone?'), 'the question', 15_000);
      await this.picture('remove'); await this.tap('button', 'Remove');
    } else await this.tell('remove');
    await this.until(() => this.state(), (state) => state.state === 'off' && !state.joined && !state.installed, 'the switch to be as on the first day', 90_000, 1000);
    await this.quiet();
    const left = await look(`find ${PRIVATE} -type f 2>/dev/null | head -5`);
    this.fact(`removed: files left of it on the phone: ${left || 'none'}`);
    if (/home\//.test(left)) throw new Error('something of the agents’ folder stayed');
    await this.picture('removed');
  }

  /** The log of the phone's runtime; removing takes it with the rest. */
  async keepLog() { const text = await look(`cat ${PRIVATE}/logs/runtime.log 2>/dev/null`).catch(() => ''); if (text) writeFileSync(path.join(this.out, 'runtime.log'), text); }
  async close() {
    await this.keepLog();
    writeFileSync(path.join(this.out, 'logcat.txt'), await run(['logcat', '-d']).catch((error) => Buffer.from(error.message)));
    if (this.page?.errors.length) this.log(`errors on the page: ${this.page.errors.join(' | ')}`);
    this.page?.close(); this.cable.close();
  }
}
