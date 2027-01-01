// The proof of the first start on a phone without a company (HomePage, MainActivity.showStart, and the page's ui/onboarding/PhoneHome) as its
// person meets it: the app fresh from its install, in an emulator, and later a PC of the same person with a company.
// 1 the app's own page stands within ten seconds with the terms and keeps nothing; 2 who uses the phone, the name, and Back out of each;
// 3 the menu without a company, its settings, a new name; 4 the pairing screen and back; 5 the app ended and opened again; 6 the same while
// another program holds the home's port; 7 a page whose process ends comes back; 8 a page that says nothing gives way to the pairing
// screen, which stays until the app ends; 9 on a phone where nobody is yet, a company's link waits for the name; 10 the second user
// connects to the person's PC by its number and the two digits, also when the app ended in between and the number is typed again;
// 11 a company of that PC comes onto the phone with one tap and opens with its chat; 12 the app starts in that company; 13 + resumes an unfinished user without starting a company.
// What only the person may do is a finger on the glass (emulator-glass.mjs).
// Owns: the order of the steps and what must hold after each. Never: a real company, account, phone or meeting server; prints a number or
// a digit, or keeps a picture while a request is open.
// The app has to be built with the first start and My ID on, for the meeting server of this machine. An Android whose WebView cannot draw
// the page gets the app's screen about that.
// Run: node first-start.mjs --runtime <folder with app/> --out <empty folder> --apk <apk>   (after npm ci in apps/desktop)

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { arg, Pc, proof, until } from './company.mjs';
import { Glass } from './emulator-glass.mjs';
import { APP, look, quoted, shell } from './emulator-page.mjs';
import { EmulatorPhone, FRONT } from './emulator-phone.mjs';
import { desktop, furnished, hush, LOCAL, ownServer, personOn, PORT, seeChat, yes } from './my-id-rig.mjs';
import { NEW_USER, OTHER_DEVICE, picker, secondUserOwnsCompany, user } from './phone-users.mjs';
import { sleep } from './stand-in.mjs';

const [appRoot, out, apk] = ['runtime', 'out', 'apk'].map((name) => arg(name) && path.resolve(arg(name)));
if (!appRoot || !out || !apk) { console.error('usage: node first-start.mjs --runtime <folder> --out <folder> --apk <apk>'); process.exit(2); }
const { log, fact, step, cleanup, run } = proof(out);
const { LIMITS } = await desktop('test/unit/person/joining-homes.ts');
const { meetingServer } = await desktop('test/unit/person/meeting-server.ts');

const ACTIVITY = `${APP}/com.teydralab.autark.android.MainActivity`;
const HOME = '[data-phone-home]', PAIRING = 'Connect to Autark', HOME_PORT = 47919;
const RENDERERS = "ps -A -o PID,ARGS | grep '[s]andboxed_process' | awk '{print $1}'";
const OVER = '/data/local/tmp/stopping-is-over'; // once it exists, step 8 stops no more page processes
const ASKS = 60_000;
const LOCAL_USER = 'Casey West', LINKED = 'Robin';
const NAME = 'Robin Sample', LATER = 'Robin Q. Sample', INN = 'Harbour Inn', CHAT = 'Summer rooms', DESK = 'Harbour PC';
/** Empty beginnings the page's own modules write when they load; whatever else stands there was kept by the home. */
const BEGINNINGS = ['wf.callsSeenAt', 'wf.workspaceAppTabs', 'feedback-draft'];
const masked = (words) => words.replace(/\d/g, '·');

async function main() {
  await ownServer(apk);
  // What the desktop's test helpers want to end, in the order they said it.
  const ends = [], t = { after: (end) => ends.push(end) };
  cleanup.push(async () => { for (const end of ends) await Promise.resolve().then(end).catch(() => undefined); });
  const server = await meetingServer(t, { port: PORT, limits: LIMITS });
  cleanup.push(() => hush(out, [...server.records.keys()]));
  const phone = new EmulatorPhone({ apk, out, log, fact, until, relayPort: PORT });
  cleanup.push(() => phone.close());
  await phone.install(apk);
  // 360 dp wide: the narrow phones people have
  const width = Number(/(\d+)x\d+\s*$/.exec(await shell('wm size'))[1]);
  await shell(`wm density ${Math.round((width / 360) * 160)}`);
  await shell('cmd uimode night no');
  await phone.browser('its page is read', 'too old for Autark’s page');
  if (!phone.withPage) {
    await step('An Android that cannot draw the page says so', async () => {
      await phone.launch();
      await sleep(15_000);
      await phone.picture('old-web-view');
      const words = phone.words(await phone.onScreen());
      if (!/WebView/.test(words)) throw new Error(`no word about the WebView; on the screen: ${words}`);
      fact('an Android whose WebView is too old shows the app’s screen about it');
    });
    return;
  }

  // ---- what the person sees and does -------------------------------------------------------------------------------------
  const page = (expression) => phone.page.eval(expression);
  const has = (selector) => page(`[...document.querySelectorAll(${JSON.stringify(selector)})].some((el) => el.getClientRects().length > 0)`);
  const text = (selector) => page(`document.querySelector(${JSON.stringify(selector)})?.innerText ?? ''`);
  const { screen, at: waitFor, choose, newCompany, accept, submitUser, create, companyFor, leaving } = picker(phone);
  const stands = async (name, ms) => { await waitFor(name, ms); return new URL(await page('location.href')); };
  const select = async (name, number) => {
    await stands('who');
    await choose(user(name, number));
    await stands('home');
    await yes(async () => (await text('.home-menu .profile-name')) === name, 'the menu for ' + name, 20_000);
  };
  const plus = async () => { await leaving(() => phone.tap('button', 'Add a company')); await stands('who'); };
  const opened = async (at) => { const from = Date.now(); await phone.open(); const url = await stands(at); return { at: url, ms: Date.now() - from }; };
  const ended = async () => { phone.page?.close(); phone.page = undefined; await shell(`am force-stop ${APP}`); await sleep(1000); };
  const pairing = (ms = 40_000) => until(async () => phone.words(await phone.onScreen()), (words) => typeof words === 'string' && words.includes(PAIRING), 'the pairing screen', ms, 1000);
  /** The phone's Back; an open keyboard takes the first one. */
  const back = async () => {
    // A field that just got the cursor brings its keyboard a moment later, and Android gives that keyboard the first Back.
    const writing = await Promise.resolve(phone.page?.eval('Boolean(document.activeElement?.matches("input, textarea"))')).catch(() => false);
    if (writing) await until(() => look('dumpsys input_method | grep mInputShown'), (line) => /mInputShown=true/.test(line), 'the keyboard', 4000).catch(() => undefined);
    if (/mInputShown=true/.test(await look('dumpsys input_method | grep mInputShown'))) { await shell('input keyevent BACK'); await sleep(1500); }
    await shell('input keyevent BACK');
    await sleep(1500);
  };
  /** Back where nothing is left to go back to: the app rests behind the home screen, and opened again it stands where it was. */
  const leaves = async (at) => {
    await back();
    await until(() => look(FRONT), (line) => /launcher/i.test(line), `Back at "${at}" to lead out of the app`, 20_000);
    await phone.launch();
    await phone.attach();
    await stands(at);
  };
  /** The screen in the phone's dark and light look. Android may start the window anew for each; `reach` then leads there again. */
  const looks = async (name, at, reach, there = async () => await screen() === at) => {
    for (const night of ['yes', 'no']) {
      await shell(`cmd uimode night ${night}`);
      await sleep(3000);
      await phone.attach();
      await stands();
      if (reach && !await there()) await reach();
      await stands(at);
      await sleep(1500);
      await phone.picture(`${name}-${night === 'yes' ? 'dark' : 'light'}`);
    }
  };
  /** The app as it is after its install: nobody, nothing accepted. */
  const fresh = async () => {
    await ended();
    await shell(`pm clear ${APP}`);
    await shell(`pm grant ${APP} android.permission.POST_NOTIFICATIONS`).catch(() => undefined);
    await opened('terms');
  };
  const settings = async () => { await phone.tap('button', 'Your account'); await yes(() => has('.home-settings'), 'the settings', 15_000); };
  const kept = async () => JSON.parse(await page(`(async () => JSON.stringify({
    stored: Object.keys(localStorage), session: Object.keys(sessionStorage), bases: (await indexedDB.databases?.() ?? []).map((one) => one.name),
    workers: (await navigator.serviceWorker?.getRegistrations?.() ?? []).map(() => 'worker'), caches: (await globalThis.caches?.keys?.() ?? []) }))()`));
  const keepsNothing = async (where) => {
    const all = await kept(), more = Object.values(all).flat().filter((name) => !BEGINNINGS.includes(name));
    if (more.length) throw new Error(`${where} the page keeps ${JSON.stringify(all)}`);
    if (await page(`JSON.stringify([{ ...localStorage }, { ...sessionStorage }]).includes('Robin')`)) throw new Error(`${where} the page keeps the name`);
  };

  await step('1 Fresh from its install the app stands with the terms', async () => {
    const { at, ms } = await opened('terms');
    if (at.search !== '?home' || Number(at.port) !== HOME_PORT) throw new Error(`the page is ${at.pathname}${at.search} on port ${at.port}`);
    fact(`1: the terms stand ${ms} ms after the tap on the app, ${Math.round(await page('performance.now()'))} ms at most after the page began`);
    if (ms > 10_000) throw new Error(`the home took ${ms} ms`);
    await sleep(12_000); // longer than the app waits for the page's word: a home that gave it stays
    await stands('terms', 1000);
    await keepsNothing('before anybody touched it,');
    if (phone.page.errors.length) throw new Error(`errors on the page: ${phone.page.errors.join(' | ')}`);
    await looks('terms', 'terms');
    await leaves('terms');
    await ended();
    await shell(`pm revoke ${APP} android.permission.POST_NOTIFICATIONS`); // the setup allowed it; step 2 sees the question
    await opened('terms');
    fact('1: Back leads out of the app, and ended without a yes it asks for the terms again');
  }, true);

  await step('2 The basic rights, who uses the phone, and the name', async () => {
    await accept('who', async () => {
      const allowed = (right) => look(`dumpsys package ${APP} | grep "android.permission.${right}: granted=true" || true`);
      const asked = async (title, yes, answer, right, name) => {
        await until(async () => phone.words(await phone.onScreen()), (words) => typeof words === 'string' && words.includes(title), `the screen "${title}"`, 40_000, 1000);
        await phone.picture(`right-${name}`);
        await phone.pressText(yes);
        await phone.pressText(answer);
        await yesAllowed(() => allowed(right), right);
      };
      const yesAllowed = (read, right) => until(read, (line) => /granted=true/.test(line), `${right} to be allowed`, 15_000);
      await asked('Hear when something happens', 'Allow notifications', 'Allow', 'POST_NOTIFICATIONS', 'notifications');
      await asked('Talk instead of typing', 'Allow the microphone', 'While using the app', 'RECORD_AUDIO', 'microphone');
      fact('2: after the terms the app asks for notifications and the microphone, one after another, and both are allowed');
      // The bubble, on an app Android locks as one from a browser: refused, unlocked in the app info, then switched on.
      const inFront = () => look('dumpsys activity activities | grep -E "ResumedActivity" || true');
      const says = (title) => until(async () => phone.words(await phone.onScreen()), (words) => typeof words === 'string' && words.includes(title), `the screen "${title}"`, 40_000, 1000);
      const over = () => look(`appops get ${APP} SYSTEM_ALERT_WINDOW`);
      // One Back too many would leave the app, whose screens for the rights end by themselves.
      const backToApp = async () => { for (let n = 0; n < 5 && !(await inFront()).includes(APP); n++) { await shell('input keyevent BACK'); await sleep(2000); } };
      const flip = async (name) => {
        await phone.pressText('Open the list');
        await phone.pressText('Autark');
        await phone.pressText('Allow display over other apps');
        await sleep(2000);
        await phone.picture(`right-${name}`);
        await backToApp();
      };
      await shell(`appops set ${APP} ACCESS_RESTRICTED_SETTINGS deny`);
      await says('Autark in every app');
      await phone.picture('right-bubble');
      await flip('bubble-refused');
      await says('Did Android block the switch?');
      await phone.picture('right-bubble-locked');
      await phone.pressText('Open app info');
      await phone.press(await until(async () => phone.middles(await phone.onScreen(), 'content-desc="More options"')[0], (at) => at?.x > 0, 'the three dots of the app info', 40_000, 1000));
      await sleep(1500);
      await phone.picture('right-app-info');
      await phone.pressText('Allow restricted settings');
      await sleep(2000);
      await backToApp();
      await flip('bubble-on');
      await until(over, (line) => /allow/.test(line), 'the bubble to be allowed', 15_000);
      await until(inFront, (line) => line.includes(`${APP}/`) && line.includes('MainActivity'), 'the app itself after the last right', 15_000);
      await sleep(3000);
      await phone.picture('right-all-done');
      fact('2: Android refuses the bubble, the app shows the way to unlock it, and with the switch on it stands at its own page');
      await shell(`appops set ${APP} SYSTEM_ALERT_WINDOW default`); // the bubble would lie over the next steps' buttons
    });
    await looks('who', 'who');
    await leaves('who');
    await ended();
    await opened('who');
    fact('2: the terms are asked once; ended at "Who uses this device?" the app stands there again');
    await choose(NEW_USER);
    await looks('new-user', 'create', () => choose(NEW_USER));
    await back();
    await stands('who');
    await choose(NEW_USER);
    await stands('create');
    await phone.write('.first-run-field input', NAME);
    await phone.picture('new-user-with-the-name');
    await back();
    await stands('who');
    await choose(NEW_USER);
    await stands('create');
    if (await page('document.querySelector(".first-run-field input").value') !== NAME) throw new Error('the typed name is gone after Back');
    await ended();
    const { at } = await opened('create');
    fact(`2: Back leads from the name to the question and keeps what was typed; ended before "Create user" the app stands at "${await screen()}" (port ${at.port})`);
    await create(NAME);
    fact('2: "Create user" leads to the menu without a company');
  }, true);

  await step('3 The menu without a company, and its settings', async () => {
    await yes(async () => (await text('.home-menu')).includes(NAME), 'the menu to show the name', 20_000);
    // Until the person's other devices are looked through, the menu says that instead.
    try { await yes(async () => (await text('.home-menu')).includes('No company yet'), 'the menu to say that there is no company yet', ASKS); } catch (error) { throw new Error(`${error.message}; it says ${masked(await text('.home-menu')).slice(0, 300)}`); }
    fact(`3: the menu shows: ${masked((await text('.home-menu')).replace(/\s*\n\s*/g, ' | '))}`);
    const reopenMenu = () => select(NAME, 1);
    await looks('menu', 'home', reopenMenu);
    await settings();
    await looks('settings', 'home', async () => { if (await screen() === 'who') await reopenMenu(); await settings(); }, () => has('.home-settings'));
    await phone.write('.home-settings .first-run-field input', LATER);
    await back();
    await yes(async () => !(await has('.home-settings')), 'Back to lead from the settings to the menu', 15_000);
    await yes(async () => (await text('.home-menu')).includes(LATER), 'the menu to show the new name', 20_000);
    await leaves('home');
    await ended();
    await opened('who');
    await select(LATER, 1);
    await keepsNothing('with a person,');
    fact('3: a new name is kept by the app, none of it by the page; Back leads from the settings to the menu, and from there out of the app');
  });

  await step('4 To the pairing screen and back', async () => {
    await phone.touch(() => phone.page.spot('.home-menu .menu-item', 'Connect to an existing companyEnter its Company ID'), 'the way to an existing company');
    await pairing();
    await phone.picture('pairing-from-the-menu');
    await back();
    await phone.attach();
    await stands('home');
    fact('4: "Connect to an existing company" opens the pairing screen, Back leads to the menu');
  });

  await step('5 Ended and opened again', async () => {
    await ended();
    const { at, ms } = await opened('who');
    await select(LATER, 1);
    fact(`5: at the picker after ${ms} ms, port ${at.port}; the saved user opens without another consent`);
  });

  await step('6 Another program holds the port', async () => {
    await ended();
    await shell(`nohup nc -s 127.0.0.1 -p ${HOME_PORT} -L sleep 1 >/dev/null 2>&1 &`);
    await sleep(1000);
    try {
      if (!(await look(`netstat -tln | grep ':${HOME_PORT} '`))) throw new Error('nothing holds the port');
      const { at, ms } = await opened('who');
      if (Number(at.port) === HOME_PORT) throw new Error('the home stands on a port that was taken');
      fact(`6: the home takes another port and stands after ${ms} ms`);
    } finally { await look(`kill $(ps -A -o PID,ARGS | grep '[n]c -s 127.0.0.1 -p ${HOME_PORT}' | awk '{print $1}')`); }
  });

  await step('7 The page’s process ends', async () => {
    await ended();
    await opened('who');
    await select(LATER, 1);
    phone.page.close();
    await shell(`kill -9 $(${RENDERERS})`);
    await sleep(4000);
    await phone.attach();
    await stands('home');
    await phone.picture('menu-after-its-process-ended');
    fact('7: the menu comes back when its page’s process has ended');
  });

  await step('8 A page that says nothing', async () => {
    await ended();
    // Every page process is stopped once its main thread runs: Android's WebView has set it up, the page has not said a word.
    // Stopped earlier, while the WebView still waits for the answer to that setup, the whole app stands still, whatever its page does.
    await shell(`rm -f ${OVER}`);
    await shell(`nohup sh -c 'n=0; while [ $n -lt 600 ] && [ ! -e ${OVER} ]; do ps -A -o PID,ARGS | grep "[s]andboxed_process" | while read p rest; do grep -q CrRendererMain /proc/$p/task/*/comm && kill -STOP $p; done; sleep 0.05; n=$((n+1)); done' >/dev/null 2>&1 &`);
    try {
      const from = Date.now();
      await phone.launch();
      const words = await pairing(60_000);
      fact(`8: the pairing screen stands ${Date.now() - from} ms after the tap on the app: ${masked(words).slice(0, 120)}`);
      await phone.picture('silent-page');
      await phone.home();
      await sleep(2000);
      await phone.launch();
      await pairing();
      fact('8: it stays after leaving the app and coming back');
      await ended();
    } finally {
      await shell(`touch ${OVER}`);
      await sleep(2000); // the last round of stopping is through
    }
    const { ms } = await opened('who');
    fact(`8: opened anew with a page that speaks, the app stands at the picker after ${ms} ms`);
  });

  // ---- the person's PC ---------------------------------------------------------------------------------------------------
  const place = mkdtempSync(path.join(tmpdir(), 'harbour-')); // its keys lie outside what the run keeps
  const data = path.join(place, 'pc'), pcs = path.join(place, 'pcs');
  cleanup.push(() => rmSync(place, { recursive: true, force: true }));
  const owns = personOn(pcs, '0b0b0b0b-2222-4222-8222-0b0b0b0b0b0b');
  const harbour = new Pc({ relayUrl: LOCAL, appRoot, out, name: 'harbour-pc', data, many: { first: data, companies: pcs, myId: true } });
  cleanup.push(() => harbour.stop(true));
  owns(harbour);
  await harbour.start();
  await furnished(harbour, INN, CHAT);
  const self = (await harbour.call('devices.list')).find((one) => one.kind === 'pc');
  await harbour.window('devices.rename', { id: self.id, name: DESK });

  await step('9 A company’s link where nobody is yet', async () => {
    await yes(async () => (await harbour.call('remote.qr')).companyId?.url, 'the PC to have a link to its company', ASKS);
    const { url } = (await harbour.call('remote.qr')).companyId;
    await fresh();
    await accept();
    await phone.home();
    // printed nowhere: the link holds the company's number
    await shell(`am start -W -a android.intent.action.VIEW -d ${quoted(url)} -n ${ACTIVITY} >/dev/null 2>&1`).catch(() => { throw new Error('Android did not open the link'); });
    await yes(async () => { await phone.attach(); return (await screen()) === 'create'; }, 'the place for the name', ASKS); // the link opens the page anew
    if (!(await text(HOME)).includes('First your name, then the company.')) throw new Error('the screen does not say that the company comes after the name');
    await sleep(1000);
    await phone.picture('a-link-waits-for-the-name');
    await back();
    await stands('who');
    await sleep(2000);
    await stands('who', 1000); // the link leads there once
    await choose(NEW_USER);
    await leaving(() => submitUser(NAME));
    await yes(async () => {
      const words = phone.words(await phone.onScreen());
      return words.includes('Join this company?') && words.includes('Connect');
    }, 'the question whether to join the company of the link', ASKS);
    fact('9: a link waits for the name, Back stays Back, and Create user leads to "Join this company?" with "Connect"');
    for (let go = 0; go < 4 && !await phone.attach().then(screen, () => ''); go += 1) await back();
    await stands('home');
    fact('9: Back leads from there to the menu');
  });

  // ---- the phone joins the My ID of the PC ---------------------------------------------------------------------------------
  const glass = new Glass(phone, ACTIVITY);
  await glass.ready();
  const pad = () => until(() => glass.keys(), (keys) => Boolean(keys?.['1']), 'the phone’s own number pad', 20_000);
  const enter = async (digits) => { const keys = await pad(); for (const digit of digits) { await glass.touch(keys[digit]); await sleep(250); } };
  const get = () => harbour.window('myId.get');
  const digits = async () => (await page(`(document.querySelector('.my-id-digits')?.getAttribute('aria-label') ?? '').replace(/\\D/g, '')`));
  /** From the open connection to the digits on the phone: four, or two where only the older way is there. */
  const typed = async (number) => {
    await enter(number);
    // the key under the pad is Connect once the number is whole
    await sleep(1000);
    if (!await digits()) { const { action } = await glass.keys() ?? {}; if (action) await glass.touch(action); }
    let error = '';
    try { await yes(async () => { error = await text('.my-id-error'); return /^\d{2}(\d\d)?$/.test(await digits()); }, 'the phone to show its numbers', ASKS); } catch (failed) { throw new Error(`${failed.message}; the phone says "${masked(error)}"`); }
  };
  /** The same from the question on. */
  const asked = async (number) => {
    await choose(OTHER_DEVICE);
    await stands('connect');
    await typed(number);
  };

  await step('10 A second user connects with My ID for a new company', async () => {
    if ((await get()).is !== 'in') await harbour.window('myId.first', {});
    let number;
    await yes(async () => { const state = await get(); number = state.number; return state.is === 'in' && /^\d{9}$/.test(number ?? ''); }, 'the PC to have a My ID', ASKS);
    await fresh();
    await accept();
    await choose(OTHER_DEVICE);
    await looks('connect', 'connect', () => choose(OTHER_DEVICE));
    await pad();
    await back();
    await stands('who');
    await choose(OTHER_DEVICE);
    await stands('connect');
    await ended();
    await opened('connect');
    await back();
    await stands('who');
    fact('10: Connect with My ID resumes after restart, and Back returns to the picker');

    await asked(number);
    await yes(async () => (await get()).asking, 'the PC to say that a device wants to join', ASKS);
    await ended();
    await opened('connect');
    fact('10: ended while its numbers stood there, the app opens at the connection again');
    await back();
    await stands('who');
    await yes(async () => !(await get()).asking, 'the PC to hear that the request has ended', 90_000);
    fact('10: Back ends the request on the PC as well');

    // Add only: cancelling consent and then cancelling after consent must not create a ghost user.
    await choose(NEW_USER);
    await create(LOCAL_USER);
    await plus();
    await choose(NEW_USER);
    await stands('terms');
    await back();
    await stands('who');
    await ended();
    await opened('who');
    await select(LOCAL_USER, 1);
    await plus();
    await choose(NEW_USER);
    await accept('create');
    await back();
    await stands('who');
    await ended();
    await opened('who');
    if ((await text('[data-card="phone-users"]')).includes('User 2 on this phone')) throw new Error('an abandoned draft became a user');
    await select(LOCAL_USER, 1);
    await plus();
    await newCompany();
    // The same unfinished slot already accepted. Resume its company intent even while proof is pending.
    await asked(number);
    await yes(async () => (await get()).asking, 'the PC to say that a device wants to join', ASKS);
    await ended();
    await opened('connect');
    // A request whose digits nobody typed ends with the app. The PC forgets it 30 s after its last word (ASK_GONE); until then digits typed there are for that one.
    await yes(async () => !(await get()).asking, 'the PC to forget the request of the app that ended', 90_000);
    await typed(number);
    await yes(async () => (await get()).asking, 'the PC to say that a device wants to join', ASKS);
    await sleep(3000); // both ways ask at once; the PC says how many it takes, the first two of the four where it heard through the server alone
    const places = (await get()).asking?.digits ?? 2;
    const said = await harbour.window('myId.enter', { digits: (await digits()).slice(0, places) });
    if (!said.ok) throw new Error(`the PC does not take the numbers: ${masked(JSON.stringify(said)).slice(0, 200)}`);
    await yes(async () => (await get()).devices.some((one) => one.kind === 'phone'), 'the PC to show the phone', ASKS);
    await ended();
    await opened('company');
    await companyFor(LINKED);
    await back();
    await stands('home');
    fact('10: ended while its numbers stood there, the app takes the number again and the PC takes the new ones; the linked user 2 survives a restart; New company opens directly for the linked user');
    await yes(() => has(`button.company-tile[title="${INN}"]`), `${INN} to stand on the phone`, 90_000);
    await sleep(3000);
    await looks('menu-with-the-company-of-the-pc', 'home', () => select(LINKED, 2));
    fact(`10: the number and the digits on the PC let the phone in; its menu shows: ${masked((await text('.home-menu')).replace(/\s*\n\s*/g, ' | '))}`);
    await settings();
    await yes(async () => (await text('.home-settings')).includes(DESK), `the settings to list ${DESK}`, 30_000);
    await sleep(1000);
    await phone.picture('settings-with-both-devices');
    await back();
    await ended();
    await opened('who');
    await select(LOCAL_USER, 1);
    await yes(async () => (await text('.home-menu')).includes('No company yet'), 'no company for user 1', ASKS);
    if (await has('button.company-tile')) throw new Error('another user’s company reached the first menu');
    await settings();
    if ((await text('.home-settings')).includes(DESK)) throw new Error('another user’s PC reached the first account');
    await back();
    await plus();
    await select(LINKED, 2);
    await yes(() => has(`button.company-tile[title="${INN}"]`), `${INN} after switching back`, 90_000);
    fact('10: the settings list both devices; ended and opened again the menu offers the company as before');
  }, true);

  await step('11 The company comes onto the phone with one tap', async () => {
    const strip = () => text('#company-strip [role=status]');
    await glass.measure();
    await glass.tap(`button.company-tile[title="${INN}"]`);
    await yes(() => has('#company-strip'), 'the line under the tile', 15_000);
    await sleep(1000);
    await phone.picture('one-tap-away');
    await glass.tap('#company-strip button', 'Add to this device');
    try { await yes(async () => await strip() === `${INN} is on this device now.`, `${INN} to be added without another question`, 120_000); } catch (error) {
      await phone.picture('not-added');
      throw new Error(`${error.message}; the line says "${masked(await strip())}"`);
    }
    await phone.picture('added');
    await glass.tap('#company-strip button', 'Open');
    await seeChat(phone, CHAT, `the chat "${CHAT}" of ${INN}`);
    await sleep(2000);
    await phone.picture('the-company-is-open');
    if ((await harbour.window('myId.loads')).waiting.length) throw new Error('the PC still asks whether the phone is the person’s own');
    fact(`11: "Add to this device" under the finger adds ${INN}, the PC asks nothing, and "Open" shows it with its chat "${CHAT}"`);
  }, true);

  await step('12 With a company the app starts in it', async () => {
    await ended();
    await phone.open();
    const seen = new Set();
    await seeChat(phone, CHAT, `the app to start in ${INN}`, async () => { seen.add(await screen()); });
    if (await screen() || [...seen].some(Boolean)) throw new Error(`the home stood there as well: ${[...seen].join(', ')}`);
    await secondUserOwnsCompany();
    await phone.picture('started-in-the-company');
    fact(`12: opened again the app starts in ${INN}, with nothing of the home`);
  });

  await step('13 Add a user without a company from the paired phone', async () => {
    await phone.tap('button', 'Profile menu');
    await plus();
    await choose(NEW_USER);
    await accept('create');
    await ended();
    await phone.open();
    await seeChat(phone, CHAT, 'the paired company despite unfinished setup');
    await phone.tap('button', 'Profile menu');
    await leaving(() => phone.tap('button', 'Add a company'));
    await create(NAME);
    await leaving(() => phone.tap('menuitem', 'Done'));
    await seeChat(phone, CHAT, 'Done to return to the paired company');
    await phone.tap('button', 'Profile menu');
    await plus();
    await select(NAME, 3);
    await yes(async () => (await text('.home-menu')).includes('No company yet'), 'no company for user 3', ASKS);
    if (await has('button.company-tile') || (await text('.home-menu')).includes(INN)) throw new Error('the paired company reached the added account');
    await secondUserOwnsCompany();
    fact('13: + resumes the add-only user, Done returns to the same company, and + offers the saved user separately');
  });
}
await run(main, 45);
