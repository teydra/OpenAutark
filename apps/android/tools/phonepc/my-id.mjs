// The proof of My ID on the phone (MyIdScreen, MyIdPad, person/, and the page's ui/shell/my-id) as its person meets it: a throwaway
// company, the app in an emulator, and PCs that want to join, each the desktop's own My ID service (test/unit/person/joining-homes.ts).
// 1 the profile menu shows the phone's number and its QR code; 2 a PC asks with the typed number: Android says so behind the home screen,
// the page says so in front, and only the right two digits under the person's own finger let it in; 3 the same by the code on the phone's
// screen; 4 the person removes the first PC, and it is out on both sides; 5 a PC gets in by the scanned code over the phone's own
// network while neither of them has a meeting server (a typed number needs one). While the source has the QR code off (MY_ID_QR_ON), 1
// wants none on the screen, the second PC types the number too, and 5 is left out: only the code names the phone's places.
// Every step only the person may do is a finger on the glass (emulator-glass.mjs). The app has to be built with My ID on and with a
// meeting server on this machine as its own; an app that knows another one is not installed.
// Owns: the order of the steps and what must hold after each. Never: a real company, account, phone or meeting server; prints a number,
// a digit or a code, or keeps a picture while a request is open.
// Run: node my-id.mjs --runtime <folder with app/> --out <empty folder> --apk <apk>   (after npm ci in apps/desktop)

import { spawn } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { arg, Pc, proof, until, withoutCodes } from './company.mjs';
import { Glass } from './emulator-glass.mjs';
import { APP, look, run as adbRun, shell } from './emulator-page.mjs';
import { EmulatorPhone, FRONT } from './emulator-phone.mjs';
import { sleep } from './stand-in.mjs';

const [appRoot, out, apk] = ['runtime', 'out', 'apk'].map((name) => arg(name) && path.resolve(arg(name)));
if (!appRoot || !out || !apk) { console.error('usage: node my-id.mjs --runtime <folder> --out <folder> --apk <apk>'); process.exit(2); }
const { log, fact, step, cleanup, run } = proof(out);

const desktop = (file) => import(new URL(`../../../desktop/${file}`, import.meta.url).href);
const { press } = await desktop('test/unit/person/homes.ts');
const { joiningOf, LIMITS, newcomer } = await desktop('test/unit/person/joining-homes.ts');
const { others } = await desktop('test/unit/person/join-rig.ts');
const { nearFor } = await desktop('src/runtime/person/join/near-ask.ts');
const { NEAR_PORT } = await desktop('src/runtime/person/near.ts');
const { meetingServer } = await desktop('test/unit/person/meeting-server.ts');
const { readScan } = await desktop('src/shared/person/index.ts');
const { MY_ID_QR_ON: CODE } = await desktop('src/shared/model/my-id.ts');
const jsQR = createRequire(new URL('../../../desktop/package.json', import.meta.url))('jsqr');

/** The meeting server of this build, by the port the app was built with; low enough that nothing else gets it by chance. */
const PORT = 23417, LOCAL = `ws://127.0.0.1:${PORT}`, LIVE = 'telecoding-relay';
/** The port of this machine that leads to the phone's port for questions; the company's PC here may have that one itself. */
const QUESTIONS = 23418, HEARD = '/data/local/tmp/near.txt';
const ASKS = 60_000; // from the PC's request to the phone, and from the phone's answer to the PC
const [ONE, TWO, THREE] = ['Desk PC', 'Studio PC', 'Hall PC'];
/** Waits for a yes; what a failure prints is "false", never what was read. */
const yes = (read, what, ms) => until(async () => Boolean(await read()), (is) => is === true, what, ms);

/** Whether the app was built for this machine's meeting server and its code knows no other; the page beside it asks none itself. */
async function ownServer() {
  const found = { [LIVE]: false, [LOCAL]: false };
  await new Promise((resolve, reject) => {
    const child = spawn('unzip', ['-p', apk, 'classes*.dex'], { stdio: ['ignore', 'pipe', 'inherit'] });
    let rest = '';
    child.on('error', reject);
    child.on('close', (code) => (code ? reject(new Error(`unzip ended with ${code}`)) : resolve()));
    child.stdout.on('data', (chunk) => { const text = rest + chunk.toString('latin1'); for (const word of Object.keys(found)) found[word] ||= text.includes(word); rest = text.slice(-64); });
  });
  if (found[LIVE] || !found[LOCAL]) throw new Error('this app was not built for the meeting server of this machine, so it is not started');
}

/** What the run keeps names no number: every file of it once more, when all have ended. */
function hush(numbers) {
  for (const name of readdirSync(out).filter((one) => /\.(log|txt)$/.test(one))) {
    let text = withoutCodes(readFileSync(path.join(out, name), 'utf8')).replace(/(?<!\d)\d{3}[\s\u00a0\u202f]\d{3}[\s\u00a0\u202f]\d{3}(?!\d)/g, '··· ··· ···');
    for (const number of numbers) text = text.replaceAll(number, '·········');
    writeFileSync(path.join(out, name), text);
  }
}

/** The emulator's console hands a port of this machine on to the phone. It says "KO" without a failing exit. */
async function handOn(kind, from, to) {
  const said = String(await adbRun(['emu', 'redir', 'add', `${kind}:${from}:${to}`])).trim();
  if (!/^OK/m.test(said)) throw new Error(`the emulator hands no ${kind} port on: ${said.slice(0, 200)}`);
  cleanup.push(() => adbRun(['emu', 'redir', 'del', `${kind}:${from}`]).catch(() => undefined));
}

/** What went over the phone's port for questions since the run began, counted: no address but the kind of it. */
async function traffic() {
  const lines = (await look(`cat ${HEARD}`)).split('\n').filter((line) => / > /.test(line));
  if (!lines.length) return 'nothing seen on the phone’s port for questions';
  const to = (end) => lines.filter((line) => new RegExp(`> ${end}\\.${NEAR_PORT}:`).test(line)).length;
  return `on the phone's port for questions: ${to('255\\.255\\.255\\.255')} to everybody, ${to('10\\.0\\.2\\.255')} to all of its network, ${to('10\\.0\\.2\\.1[56]')} to the phone, ${lines.filter((line) => new RegExp(`\\.${NEAR_PORT} > `).test(line)).length} from that port`;
}

async function main() {
  await ownServer();
  // What the desktop's test helpers want to end, in the order they said it: a service before its folder.
  const ends = [], t = { after: (end) => ends.push(end) };
  cleanup.push(async () => { for (const end of ends) await Promise.resolve().then(end).catch(() => undefined); });
  const server = await meetingServer(t, { port: PORT, limits: LIMITS });
  cleanup.push(() => hush([...server.records.keys()]));
  const phone = new EmulatorPhone({ apk, out, log, fact, until, relayPort: PORT });
  cleanup.push(() => phone.close());
  const company = new Pc({ relayUrl: LOCAL, appRoot, out });
  cleanup.push(() => company.stop(true));
  await company.start();
  await company.call('settings.update', { onboarding: { completed: true, step: 'done' }, profile: { company: 'Tile House', name: 'Robin' } });
  await yes(async () => (await company.call('remote.state')).self.myId, 'the company to have its IDs');

  await phone.install(apk);
  await phone.pair(company, 'its page is read');
  if (!phone.withPage) throw new Error('this Android cannot draw Autark’s page');
  await phone.open();
  const glass = new Glass(phone, `${APP}/com.teydralab.autark.android.MainActivity`);
  await glass.ready();

  // ---- what the person sees and does on the phone -----------------------------------------------------------------------
  const page = (expression) => phone.page.eval(expression);
  const has = (selector) => page(`[...document.querySelectorAll(${JSON.stringify(selector)})].some((el) => el.getClientRects().length > 0)`);
  const text = (selector) => page(`document.querySelector(${JSON.stringify(selector)})?.innerText ?? ''`);
  const FIRST = '.my-id-show, .my-id-choices, button.my-id-asks', ASK = '.my-id-ask';
  /** The profile menu in its first view, whatever of it stood open. */
  const menu = async () => {
    if (!await has('.profile-menu')) await glass.tap('button.profile-button');
    await yes(() => has('.profile-menu'), 'the profile menu to open', 15_000);
    for (let back = 0; back < 4 && !await has(FIRST); back += 1) {
      if (await page(`[...document.querySelectorAll('.profile-menu button, .profile-menu .menu-item')].some((el) => (el.getAttribute('aria-label') || el.textContent).trim() === 'Back')`)) await glass.tap('.profile-menu button, .profile-menu .menu-item', 'Back');
      else await sleep(3000);
    }
    await yes(() => has(FIRST), 'My ID to stand in the profile menu', 20_000);
  };
  const devices = async () => {
    await menu();
    await glass.tap('button[aria-label="Your account"]');
    await yes(() => has('.own-device'), 'the list of the person’s devices', 20_000);
  };
  const listed = () => page('[...document.querySelectorAll(".own-device .own-device-name")].map((el) => el.innerText.trim())');
  /** The request of a new device in front, however it came there: by itself, or as the row of the menu. */
  const asked = async () => {
    await yes(async () => await has(`${ASK} .my-id-lead`) || await has('button.my-id-asks'), 'the phone’s page to say that a PC wants to join', ASKS);
    if (!await has(ASK)) await glass.tap('button.my-id-asks');
    await yes(() => has(`${ASK} .my-id-lead`), 'the page that asks for the two numbers', 15_000);
  };
  /** The two digits under the finger, on the phone's own pad. */
  const enter = async (digits) => {
    const pad = await until(() => glass.keys(), (keys) => Boolean(keys), 'the phone’s own number pad', 15_000);
    for (const digit of digits) { await glass.touch(pad[digit]); await sleep(250); }
  };

  // ---- the PCs ----------------------------------------------------------------------------------------------------------
  const timers = { set: setTimeout, clear: clearTimeout };
  const newPc = (name, at = server, more = {}) => newcomer(t, name, at ?? undefined, { card: () => ({ name, kind: 'pc' }), timers, ...more });
  /** The two digits a PC shows, for the hand on the phone only. */
  const digitsOn = async (pc, name) => {
    let stop;
    await yes(async () => { const joining = await joiningOf(pc); stop = joining?.stop; return stop || /^\d\d$/.test(joining?.digits ?? ''); }, `${name} to show its two digits`, ASKS);
    if (stop) throw new Error(`${name} stopped before it had digits: ${stop}`);
    return (await joiningOf(pc)).digits;
  };
  const stopped = async (pc, why, name) => {
    let stop;
    try { await yes(async () => (stop = (await joiningOf(pc))?.stop) === why, `${name} to say "${why}"`, ASKS); } catch (error) { throw new Error(`${error.message}; it says ${stop ?? 'nothing'}`); }
  };
  const isIn = async (pc, name) => {
    let stop;
    try { await yes(async () => { const { is, joining } = await pc.get(); stop = joining?.stop; return is === 'in' && !joining; }, `${name} to be in`, ASKS); } catch (error) { throw new Error(`${error.message}; it says ${stop ?? 'nothing'}`); }
  };
  /** Both sides show as many devices, the PCs by their names. */
  const bothShow = async (pcs, picture, wait = ASKS) => {
    const names = Object.keys(pcs), count = names.length + 1;
    for (const [name, pc] of Object.entries(pcs)) {
      await yes(async () => { const rows = (await pc.get()).devices; return rows.length === count && names.every((one) => rows.some((row) => row.name === one)); }, `${name} to show ${count} devices`, wait);
    }
    await devices();
    await yes(async () => { const rows = await listed(); return rows.length === count && names.every((one) => rows.some((row) => row.includes(one))); }, `the phone to show ${count} devices`, wait);
    await phone.picture(picture);
  };

  const first = await newPc(ONE), second = await newPc(TWO);
  let number, inside = {};

  await step('1: My ID stands in the profile menu, with its number and, once it is on, its QR code', async () => {
    await glass.measure();
    await phone.picture('the-app');
    try { await menu(); } catch (error) { await phone.picture('no-my-id-in-the-menu'); throw error; }
    if (await has('.my-id-choices')) {
      await phone.picture('is-this-your-first-device');
      await glass.tap('.my-id-choices button', 'Yes');
      fact('1: the phone asks whether it is the person’s first device; "Yes" under the finger is taken');
    }
    await yes(async () => /^\d{9}$/.test((await text('.my-id-number')).replace(/\D/g, '')), 'the number of this phone', 90_000);
    number = (await text('.my-id-number')).replace(/\D/g, '');
    if (!server.records.has(number)) throw new Error('the number on the phone is none of this meeting server');
    if (CODE) await yes(() => page('(() => { const img = document.querySelector(".my-id-small-code img"); return Boolean(img?.complete && img.naturalWidth > 50); })()'), 'the small QR code', 30_000);
    await sleep(1500); // loaded is not yet drawn
    await phone.picture('my-id-in-the-profile-menu');
    if (!CODE && await has('.my-id-small-code, .my-id-code')) throw new Error('a QR code stands there although it is off');
    fact(`1: the profile menu shows My ID with its number and ${CODE ? 'QR code' : 'no QR code, which is off'}; the number is from this run’s meeting server`);
  }, true);

  await look(`setsid tcpdump -l -n -i any udp port ${NEAR_PORT} >${HEARD} 2>&1 </dev/null & sleep 1`);
  await step('2: a PC asks with the typed number, and only the right digits under the finger let it in', async () => {
    await phone.home();
    const before = (await phone.rang('my-id')).given;
    await first.service.join({ number }, {}, press());
    await digitsOn(first, ONE);
    await yes(() => phone.notified('my-id'), 'Android’s notification behind the home screen', ASKS);
    await shell('cmd statusbar expand-notifications');
    const at = await until(async () => phone.middles(await phone.onScreen(), 'text="A new PC wants to join"')[0], (spot) => spot?.x > 0, '"A new PC wants to join" among the notifications', 40_000, 1000);
    fact(`2: behind the home screen Android says "A new PC wants to join" (${(await phone.rang('my-id')).given - before} time)`);
    await glass.touch(at);
    await until(() => shell(FRONT), (line) => line.includes(APP), 'the app to come to the front', 30_000);
    await phone.attach();
    await glass.measure().catch(() => undefined); // a pad over the middle takes the finger; the place of the page is known from before
    await asked();
    fact('2: a tap on it opens the page that asks for the two numbers');

    if (!await glass.keys()) {
      // An app whose page brings no pad: the right digits, typed into the page's own field, so that it is seen what the person gets.
      await glass.tap(`${ASK} input`);
      await phone.page.type(await digitsOn(first, ONE)).catch(() => undefined);
      await yes(() => text(`${ASK} .my-id-error`), 'the page’s word to the digits', 40_000).catch(() => undefined);
      const said = (await text(`${ASK} .my-id-error`)).replace(/\d/g, '·') || 'nothing', let_in = (await first.get()).is === 'in';
      await glass.tap(`${ASK} button`, 'Decline').then(() => stopped(first, 'declined', ONE)).then(() => fact('2: "Decline" under the finger is taken, and the PC says so'), (error) => fact(`2: "Decline" did not end it: ${error.message}`));
      throw new Error(`the page shows no number pad of the phone; the right digits in its own field: ${let_in ? 'the PC is in' : 'the PC stays out'}, the page says "${said}"`);
    }

    // As an agent or another app would tap: the right digits, and nothing comes of it.
    const keys = await glass.keys();
    for (const digit of await digitsOn(first, ONE)) await phone.press(keys[digit]);
    await sleep(5000);
    if ((await first.get()).is === 'in' || (await joiningOf(first))?.stop) throw new Error('taps that are no finger were taken for the person’s');
    fact('2: the right digits by a program’s taps change nothing');

    await enter(others(await digitsOn(first, ONE)));
    await stopped(first, 'no-match', ONE);
    await yes(() => text(`${ASK} .my-id-error`), 'the phone to say that it did not match', 30_000);
    if ((await first.get()).is === 'in') throw new Error('wrong digits let the PC in');
    // The request has ended: nothing may stand there that answers it no more.
    const rest = async () => [/Checking…|Enter (its|the) two numbers/.test(await text(ASK)) && 'the line that asks', await has(`${ASK} button`) && (await page(`[...document.querySelectorAll(${JSON.stringify(`${ASK} button`)})].some((el) => el.textContent.trim() === 'Decline')`)) && '"Decline"', await glass.keys() && 'the number keys'].filter(Boolean);
    let left;
    try { await yes(async () => !(left = await rest()).length, 'the ended request to leave', 20_000); } catch (error) { await phone.picture('the-wrong-digits'); throw new Error(`${error.message}: ${left.join(', ')} still there`); }
    await phone.picture('the-wrong-digits'); // the PC has none any more: nothing is open
    fact(`2: wrong digits let nobody in; the number keys and "Decline" go, and the phone says "${(await text(`${ASK} .my-id-error`)).replace(/\d/g, '·')}"`);

    await first.service.joinAgain(press());
    const right = await digitsOn(first, ONE);
    await sleep(3000);
    await asked();
    await yes(async () => !(await phone.notified('my-id')), 'the notification to go, now that the page asks', 10_000);
    await enter(right);
    await isIn(first, ONE);
    await yes(() => has('.my-id-added'), 'the phone to say that the PC was added', 30_000);
    await phone.picture('the-pc-was-added');
    inside = { [ONE]: first };
    await bothShow(inside, 'two-devices');
    fact('2: the right digits let the PC in, without a notification over the open page; the phone and the PC show both devices');
  });

  /** What a camera reads from the phone's screen when the person opens the large code. */
  const scanned = async (picture) => {
    await menu();
    await glass.tap('.my-id-show');
    await yes(() => page('(() => { const img = document.querySelector(".my-id-code img"); return Boolean(img?.complete && img.naturalWidth > 50); })()'), 'the large QR code', 30_000);
    await sleep(1000);
    if (picture) await phone.picture(picture);
    let code;
    await yes(async () => {
      const shot = await adbRun(['exec-out', 'screencap'], 30_000), [width, height] = [shot.readUInt32LE(0), shot.readUInt32LE(4)];
      code = readScan(jsQR(new Uint8ClampedArray(shot.subarray(shot.length - width * height * 4)), width, height)?.data);
      return code;
    }, 'the QR code to be read from the screen', 30_000);
    if (code.number !== number) throw new Error('the code holds another number than the phone shows');
    return code;
  };

  await step(`3: a second PC ${CODE ? 'reads the code on the phone’s screen' : 'types the number'}, and the right digits let it in`, async () => {
    const code = CODE && await scanned('the-qr-code');
    if (CODE) fact('3: the QR code is read from the screen and holds the phone’s number');
    if (!inside[ONE]) throw new Error('not tried further: step 2 let nobody in');
    await second.service.join(CODE ? { code } : { number }, {}, press());
    const right = await digitsOn(second, TWO);
    await asked();
    await enter(right);
    await isIn(second, TWO);
    await yes(() => has('.my-id-added'), 'the phone to say that the PC was added', 30_000);
    inside = { [ONE]: first, [TWO]: second };
    await bothShow(inside, 'three-devices');
    fact(`3: the second PC is in by the ${CODE ? 'scanned code' : 'typed number'}; the phone and both PCs show all three devices`);
  });

  await step('4: the person removes the first PC, and it is out on both sides', async () => {
    if (!inside[ONE]) throw new Error('not tried: no PC was let in');
    await devices();
    await glass.tap(`button[aria-label="Remove ${ONE}"]`);
    await yes(() => page('/^Remove .+\\?/m.test(document.querySelector(".profile-menu")?.innerText ?? "")'), 'the question whether to remove it', 15_000);
    await sleep(1500);
    await phone.picture('remove-this-pc');
    await glass.tap('.profile-menu button', 'Remove');
    await yes(async () => (await first.get()).is !== 'in', `${ONE} to hear that it was removed`, ASKS);
    const { [ONE]: _, ...stay } = inside;
    inside = stay;
    await bothShow(inside, 'after-the-removal');
    fact(`4: ${ONE} is gone from the phone's list and knows it is out ("${(await first.get()).is}"); the others stay`);
  });

  if (!CODE) { fact('5: not tried: the QR code is off, and only the code names the phone’s places in its own network'); return; }
  // The emulator's network lets nobody in by itself: its console hands two ports of this machine on to the phone, the one for questions
  // and the one the phone's code names. So the PC dials the port of that place on this machine. That a question to all goes through a
  // real Wi-Fi, and that a PC reaches the address in the code, is what no emulator shows.
  await step('5: without the meeting server a PC gets in by the scanned code, over the phone’s own network', async () => {
    if (!inside[TWO]) throw new Error('not tried: no PC was let in by its code');
    phone.cable.cut(true);
    try {
      await sleep(5000);
      const code = await scanned(), places = code.at ?? [], door = Number(places[0]?.split(':')[1]);
      const sees = async (line) => `$ ${line}\n${await look(line)}\n`;
      writeFileSync(path.join(out, 'network.txt'), (await Promise.all(['ip -4 addr', 'ip rule', 'ip route get 10.0.2.2', `ss -lun | grep ${NEAR_PORT}`].map(sees))).join('\n'));
      if (!door) throw new Error('the phone’s code names no place in its own network');
      fact(`5: the phone's code names ${places.length} place(s) in its own network`);
      await handOn('tcp', door, door);
      await handOn('udp', QUESTIONS, NEAR_PORT);
      const here = { timers, may: async () => true, bind: '127.0.0.1', targets: () => ['127.0.0.1'], port: QUESTIONS };

      const third = await newPc(THREE, { url: `ws://127.0.0.1:${phone.cablePort}` }, { nearFind: (to, found) => nearFor({ ...to, at: [`127.0.0.1:${door}`] }, { ...here, may: async () => false }, found) });
      await third.service.join({ code }, {}, press());
      const right = await digitsOn(third, THREE);
      await asked();
      await enter(right);
      await isIn(third, THREE);
      await yes(() => has('.my-id-added'), 'the phone to say that the PC was added', 30_000);
      inside = { ...inside, [THREE]: third };
      fact('5: with the meeting server cut off, the third PC is in by the scanned code, over the port of the phone’s own network');

      // The question to all, as a new PC with the number asks it: the phone has to answer, and to be reached where it says.
      const heard = async () => { let count = 0; await nearFor({ number }, here, () => { count += 1; }); return count; };
      let count = await heard();
      if (!count) {
        fact(`5: a question for the number brought no answer while the emulator has two networks; ${await traffic()}`);
        await shell('svc wifi disable'); // its console hands on to the first one only, and an answer over the other is lost
        await sleep(8000);
        count = await heard();
        await shell('svc wifi enable');
      }
      if (count !== 1) throw new Error(`${count} answers to a question for the phone’s number; ${await traffic()}`);
      fact(`5: the phone answers a question for its number and is reached where it says; ${await traffic()}`);
    } finally { phone.cable.cut(false); }
    // Each device tells its own name itself, so the third PC and the second one have to meet first; the wait between two tries has grown.
    await bothShow(inside, 'by-the-own-network', 180_000);
    fact('5: the others hear of the third PC once the meeting server is back');
  });
}
await run(main, 30);
