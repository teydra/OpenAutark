// The proof of My ID on the phone (MyIdScreen, MyIdPad, person/, and the page's ui/shell/my-id) as its person meets it: a throwaway
// company, the app in an emulator, and PCs that want to join, each the desktop's own My ID service (test/unit/person/joining-homes.ts).
// 1 the phone waits for the My ID of its company's PC, which has none; the person says not to wait for it and begins on the phone,
// and the profile menu shows the phone's number and its QR code; 2 a PC asks with the typed number: Android says so behind the home screen,
// the page says so in front, and only the right two digits under the person's own finger let it in; 3 another PC reads the code on the
// phone's screen and is in without digits; 4 the person removes the first PC, and it is out on both sides; 5 a PC gets in by the scanned code over the phone's own
// network, with no meeting server and no public relay; 6 the phone's own camera reads the code of another PC,
// and the phone goes over into the My ID of that PC with its company; 7 another company of the phone's PC comes onto the phone with one
// tap, opens with its chat and is deleted from the phone again, while the PC keeps it; 8 the same with a company of a PC that knows the
// phone by My ID only. While the source has the QR code off (MY_ID_QR_ON), 1 wants none on the screen, the second PC types the number
// too, and 5 and 6 are left out: only the code names the phone's places.
// In 3 and 6 the two meet over the public relays, as the app does it (runtime/devices/lines.ts): this machine needs the internet.
// Every step only the person may do is a finger on the glass (emulator-glass.mjs). The app has to be built with My ID on and with a
// meeting server on this machine as its own; an app that knows another one is not installed. 6 needs an emulator started with
// `-camera-back virtualscene` and its picture on the wall straight before the lens (docs/PHONE_RUNTIME.md).
// Owns: the order of the steps and what must hold after each. Never: a real company, account, phone or meeting server; prints a number,
// a digit or a code, or keeps a picture while a request is open.
// Run: node my-id.mjs --runtime <folder with app/> --out <empty folder> --apk <apk>   (after npm ci in apps/desktop)

import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { arg, Pc, proof, until } from './company.mjs';
import { Glass } from './emulator-glass.mjs';
import { APP, look, run as adbRun, shell } from './emulator-page.mjs';
import { EmulatorPhone, FRONT } from './emulator-phone.mjs';
import { desktop, furnished, hush, LOCAL, ownServer, personOn, PORT, seeChat, yes } from './my-id-rig.mjs';
import { sleep } from './stand-in.mjs';

const [appRoot, out, apk] = ['runtime', 'out', 'apk'].map((name) => arg(name) && path.resolve(arg(name)));
if (!appRoot || !out || !apk) { console.error('usage: node my-id.mjs --runtime <folder> --out <folder> --apk <apk>'); process.exit(2); }
const { log, fact, step, cleanup, run } = proof(out);

const { press } = await desktop('test/unit/person/homes.ts');
const { firstHome, joiningOf, LIMITS, newcomer, numberOf } = await desktop('test/unit/person/joining-homes.ts');
const { others } = await desktop('test/unit/person/join-rig.ts');
const { nearFor } = await desktop('src/runtime/person/join/near-ask.ts');
const { NEAR_PORT } = await desktop('src/runtime/person/near.ts');
const { meetingServer } = await desktop('test/unit/person/meeting-server.ts');
const { readQr } = await desktop('src/shared/link/find/links.ts');
const { openFinder } = await desktop('src/runtime/devices/lines.ts');
const { Pairing } = await desktop('src/runtime/devices/typed.ts');
const { MY_ID_QR_ON: CODE } = await desktop('src/shared/model/my-id.ts');
const library = createRequire(new URL('../../../desktop/package.json', import.meta.url)), jsQR = library('jsqr'), QR = library('qrcode');

/** The port of this machine that leads to the phone's port for questions; the company's PC here may have that one itself. */
const QUESTIONS = 23418, HEARD = '/data/local/tmp/near.txt';
const ASKS = 60_000; // from the PC's request to the phone, and from the phone's answer to the PC
const [ONE, TWO, THREE, FOUR] = ['Desk PC', 'Studio PC', 'Hall PC', 'Kitchen PC'];
/** What the scanner says when it opens, and to a code that is no My ID (pair/MyIdCamera.java, person/PersonPage.java). */
const SCANNER = 'Scan the QR code of My ID on your other device.', OTHER_CODE = 'This is not the QR code of a My ID.';
/** The emulator's console hands a port of this machine on to the phone. It says "KO" without a failing exit. */
async function handOn(kind, from, to) {
  const said = String(await adbRun(['emu', 'redir', 'add', `${kind}:${from}:${to}`])).trim();
  if (!/^OK/m.test(said)) throw new Error(`the emulator hands no ${kind} port on: ${said.slice(0, 200)}`);
  cleanup.push(() => adbRun(['emu', 'redir', 'del', `${kind}:${from}`]).catch(() => undefined));
}

/** Hangs that text as a QR code before the camera of the emulator, drawn as a PC draws its own (runtime/pwa/qr.ts). Each time a new
 *  file, outside what the run keeps. */
async function beforeTheLens(words) {
  const folder = mkdtempSync(path.join(tmpdir(), 'lens-')), file = path.join(folder, 'code.png');
  cleanup.push(() => rmSync(folder, { recursive: true, force: true }));
  // API 36's portrait camera cuts off the left third of the wall poster. Keep all four margins in view.
  const { PNG } = createRequire(library.resolve('qrcode'))('pngjs');
  const code = PNG.sync.read(await QR.toBuffer(words, { width: 560, margin: 4, errorCorrectionLevel: 'L' }));
  const poster = new PNG({ width: 1024, height: 1024 });
  poster.data.fill(255);
  PNG.bitblt(code, poster, 0, 0, code.width, code.height, 448, 400);
  writeFileSync(file, PNG.sync.write(poster));
  const said = String(await adbRun(['emu', 'virtualscene-image', 'wall', file])).trim();
  if (!/^OK/m.test(said)) throw new Error(`the emulator hangs no picture before its camera: ${said.replaceAll(file, '…').slice(0, 200)}`);
}

/** What went over the phone's port for questions since the run began, counted: no address but the kind of it. */
async function traffic() {
  const lines = (await look(`cat ${HEARD}`)).split('\n').filter((line) => / > /.test(line));
  if (!lines.length) return 'nothing seen on the phone’s port for questions';
  const to = (end) => lines.filter((line) => new RegExp(`> ${end}\\.${NEAR_PORT}:`).test(line)).length;
  return `on the phone's port for questions: ${to('255\\.255\\.255\\.255')} to everybody, ${to('10\\.0\\.2\\.255')} to all of its network, ${to('10\\.0\\.2\\.1[56]')} to the phone, ${lines.filter((line) => new RegExp(`\\.${NEAR_PORT} > `).test(line)).length} from that port`;
}

async function main() {
  await ownServer(apk);
  // What the desktop's test helpers want to end, in the order they said it: a service before its folder.
  const ends = [], t = { after: (end) => ends.push(end) };
  cleanup.push(async () => { for (const end of ends) await Promise.resolve().then(end).catch(() => undefined); });
  const server = await meetingServer(t, { port: PORT, limits: LIMITS });
  cleanup.push(() => hush(out, [...server.records.keys()]));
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
  const GONE = '.my-id-notice button.my-id-quietly';
  const FIRST = `.my-id-show, .my-id-choices, button.my-id-asks, ${GONE}`, ASK = '.my-id-ask';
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
  /** What a PC needs to pair without the meeting server; `far: false`: over its own network alone. */
  const pairs = ({ far = true } = {}) => {
    const finder = far ? openFinder({ warn: (line) => log(line) }, new Uint8Array(randomBytes(32))) : undefined;
    const finding = finder && { way: (spec) => finder.way(spec), seconds: () => finder.seconds() ?? Math.floor(Date.now() / 1000), onChange: () => () => {} };
    const pairing = new Pairing({ ...(finding ? { finding } : {}), timers, now: Date.now });
    cleanup.push(() => { pairing.stop(); finder?.stop(); });
    return { pairing };
  };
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

  const first = await newPc(ONE), second = await newPc(TWO, server, CODE ? pairs() : {});
  let number, inside = {};

  await step('1: My ID stands in the profile menu, with its number and, once it is on, its QR code', async () => {
    await glass.measure();
    await phone.picture('the-app');
    try { await menu(); } catch (error) { await phone.picture('no-my-id-in-the-menu'); throw error; }
    // Phone and PC share a company, so the phone takes its My ID from there and asks nothing. This PC has no My ID to give (a headless
    // runtime), as one that never comes back: then the person says so, and only then the phone asks.
    const { name } = (await company.call('devices.list')).find((one) => one.kind === 'pc'), waits = `Waiting for your My ID from ${name}. Update Autark there and leave it on.`;
    let line;
    try { await yes(async () => (line = (await text('.my-id-notice [role="status"]')).trim()) === waits, 'the phone to say that its My ID comes from the PC', ASKS); } catch (error) { await phone.picture('no-word-of-the-pc'); throw new Error(`${error.message}; it says "${line}"`); }
    if (await has('.my-id-choices, .my-id-show')) throw new Error('the phone waits for the PC and yet asks or has a number of its own');
    await phone.picture('my-id-comes-from-the-pc');
    await glass.tap(GONE, `Don’t wait for ${name}`);
    await yes(() => has('.my-id-choices'), 'the question whether this is the first device', 15_000);
    await phone.picture('is-this-your-first-device');
    await glass.tap('.my-id-choices button', 'Yes');
    fact('1: the phone waits for the My ID of its PC by name; once the person says not to wait for it it asks whether it is their first device, and "Yes" under the finger is taken');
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
    const rest = async () => [/Checking…|Enter (its|the) (two|four) numbers/.test(await text(ASK)) && 'the line that asks', await has(`${ASK} button`) && (await page(`[...document.querySelectorAll(${JSON.stringify(`${ASK} button`)})].some((el) => el.textContent.trim() === 'Decline')`)) && '"Decline"', await glass.keys() && 'the number keys'].filter(Boolean);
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
      code = readQr(jsQR(new Uint8ClampedArray(shot.subarray(shot.length - width * height * 4)), width, height)?.data);
      return code;
    }, 'the QR code to be read from the screen', 30_000);
    if (code.want !== 'device') throw new Error('the code is not one for the person’s own devices');
    return code;
  };

  await step(`3: a second PC ${CODE ? 'reads the code on the phone’s screen and is in without digits' : 'types the number, and the right digits let it in'}`, async () => {
    const code = CODE && await scanned('the-qr-code');
    if (CODE) fact('3: the QR code is read from the screen');
    if (!inside[ONE]) throw new Error('not tried further: step 2 let nobody in');
    await second.service.join(CODE ? { qr: code } : { number }, {}, press());
    if (!CODE) {
      const right = await digitsOn(second, TWO);
      await asked();
      await enter(right);
    }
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
    if (!(await text('.profile-menu')).includes('It keeps the companies it has. Remove it in Settings › Devices too.')) throw new Error('removal did not explain how to end company access');
    await phone.picture('remove-this-pc');
    await glass.tap('.profile-menu button', 'Remove');
    await yes(async () => (await first.get()).is !== 'in', `${ONE} to hear that it was removed`, ASKS);
    const { [ONE]: _, ...stay } = inside;
    inside = stay;
    await bothShow(inside, 'after-the-removal');
    await sleep(2500);
    await phone.picture('after-the-removal-a-moment-later'); // the icons are files of their own and may come after the words
    fact(`4: ${ONE} is gone from the phone's list and knows it is out ("${(await first.get()).is}"); the others stay`);
  });

  if (!CODE) fact('5 and 6: not tried: the QR code is off, and only the code names the phone’s places in its own network');
  const byCode = CODE ? step : async () => undefined;
  // The emulator's network lets nobody in by itself: its console hands two ports of this machine on to the phone, the one for questions
  // and the one the phone's code names. So the PC dials the port of that place on this machine. That a question to all goes through a
  // real Wi-Fi, and that a PC reaches the address in the code, is what no emulator shows.
  await byCode('5: without the meeting server and the public relays a PC gets in by the scanned code, over the phone’s own network', async () => {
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

      const third = await newPc(THREE, { url: `ws://127.0.0.1:${phone.cablePort}` }, pairs({ far: false }));
      await third.service.join({ qr: { ...code, at: [`127.0.0.1:${door}`] } }, {}, press());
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

  await byCode('6: the phone’s camera reads the code a PC shows, and the phone is in the My ID of that PC', async () => {
    const kitchen = await firstHome(t, FOUR, server, { card: () => ({ name: FOUR, kind: 'pc' }), timers, ...pairs() });
    await numberOf(kitchen);
    await beforeTheLens('https://example.com/not-a-my-id'); // the camera has something to read from its first picture on
    await devices();
    await glass.tap('button.menu-item', 'Use another My ID');
    await yes(() => has('.my-id-choices'), 'the question whether to leave this My ID', 15_000);
    await sleep(1500);
    await phone.picture('use-another-my-id');
    await glass.tap('.my-id-choices button', 'No, connect it to my other device');
    const pad = await until(() => glass.keys(), (keys) => Boolean(keys?.action), 'the phone’s own pad with its key "Scan"', 20_000);
    await sleep(1000);
    await phone.picture('type-or-scan');
    await glass.touch(pad.action);

    await yes(async () => /permissioncontroller/.test(await phone.onScreen()), 'Android to ask whether Autark may use the camera', 20_000);
    await phone.picture('may-it-use-the-camera');
    await phone.pressText('While using the app');
    const says = (line, ms) => yes(async () => (await phone.onScreen()).includes(line), `the scanner to say "${line}"`, ms);
    try { await says(OTHER_CODE, 60_000); } catch (error) {
      await phone.picture('the-scanner-reads-nothing');
      throw new Error(`${error.message}; it ${(await phone.onScreen()).includes(SCANNER) ? 'is open and reads nothing' : 'is not open'}`);
    }
    await phone.picture('a-code-that-is-no-my-id');
    if (await has('.my-id-wait')) throw new Error('a code that is no My ID was taken for one');
    fact(`6: Android asks for the camera once, the scanner opens, and to a code that is no My ID it says "${OTHER_CODE}" and stays open`);

    try {
      let shown;
      await yes(async () => shown = await kitchen.service.codes.code(), `${FOUR} to have a QR code`, 30_000);
      await beforeTheLens(shown);
      await yes(async () => glass.shows('MyIdCamera').then((is) => is === false), 'the scanner to take the code of the PC and close', 60_000);
    } finally { await beforeTheLens('https://example.com/not-a-my-id'); } // no picture of the run holds a code that lets in
    try { await yes(async () => (await kitchen.get()).devices.length === 2 && !await has('.my-id-digits, .my-id-wait'), `the phone to be in by the code of ${FOUR}`, ASKS); } catch (error) {
      await phone.picture('not-in-by-the-code');
      throw new Error(`${error.message}; it says "${(await text('.profile-menu')).replace(/\d/g, '·').replace(/\s+/g, ' ').slice(0, 300)}"`);
    }
    fact('6: the camera has read the code of the PC, and that lets the phone in: no digits, no tap on the PC');
    await phone.picture('the-phone-is-in');
    inside = { [FOUR]: kitchen };
    await bothShow(inside, 'in-the-my-id-of-the-pc');
    fact(`6: the phone is in the My ID of ${FOUR}; both show the two devices, and the page of the phone’s company stands as before`);
  });

  // ---- a company of another device, on the phone -------------------------------------------------------------------------
  const companies = () => page('[...document.querySelectorAll(".profile-menu .menu-item[role=menuitemcheckbox] .menu-label > span")].map((el) => el.textContent.trim())');
  const strip = () => text('#company-strip [role=status]'), tile = (name) => `button.company-tile[title="${name}"]`;
  /** The menu shut and opened anew, as a person does who looks again. */
  const afresh = async () => {
    for (let back = 0; back < 4 && await has('.profile-menu'); back += 1) { await shell('input keyevent BACK'); await sleep(1000); }
    await menu();
  };
  const offered = async (name, what) => {
    await afresh();
    try { await yes(() => has(tile(name)), what, 90_000); } catch (error) { await phone.picture('no-other-company'); throw new Error(`${error.message}; the menu says "${(await text('.company-tiles-none')).trim()}"`); }
    await sleep(1500); // its icons are files of their own
  };
  /** From the tile to the open company, each tap under the finger. */
  const added = async (name, chat, pictures, confirmation) => {
    await offered(name, `${name} to stand under "On your other devices"`);
    if ((await companies()).includes(name)) throw new Error(`${name} is on the phone before anybody took it`);
    await phone.picture(`${pictures}-on-your-other-devices`);
    await glass.tap(tile(name));
    await yes(() => has('#company-strip'), 'the line under the tile', 15_000);
    await sleep(1000);
    await phone.picture(`${pictures}-one-tap-away`);
    await glass.tap('#company-strip button', 'Add to this device');
    try { await yes(async () => await strip() === confirmation, `${name} to be added without another question`, 120_000); } catch (error) {
      await phone.picture(`${pictures}-not-added`);
      throw new Error(`${error.message}; the line says "${(await strip()).replace(/\d/g, '·')}"`);
    }
    await phone.picture(`${pictures}-added`);
    const before = await phone.page.eval('location.origin');
    await glass.tap('#company-strip button', 'Open');
    await yes(async () => {
      await phone.attach();
      return phone.page.eval(`location.origin !== ${JSON.stringify(before)}`);
    }, `Open to switch to the company page of ${name}`, 90_000);
    await seeChat(phone, chat, `the chat "${chat}" of ${name} on the phone`);
    await glass.measure();
    await phone.picture(`${pictures}-its-chats-are-there`);
  };
  /** Off the phone again, by the choice that stands ready; the phone goes back to Tile House and offers the other one anew. */
  const deleted = async (name, pictures) => {
    await afresh();
    await yes(async () => (await companies()).includes(name), `${name} among the companies of the phone`, 20_000);
    await glass.tap(`button.menu-more[aria-label="More for ${name}"]`);
    await glass.tap('.menu-item', 'Delete…From this device or all your devices');
    await yes(() => has('.dialog-choices'), 'the question from where to delete it', 15_000);
    await sleep(1000);
    await phone.picture(`${pictures}-delete-it-from-where`);
    if (!/\bDelete from this device\b/.test(await page('document.querySelector(".dialog-choices input:checked, .dialog-choices [aria-checked=true]")?.closest("label, button")?.innerText ?? ""'))) throw new Error('"Delete from this device" is not the choice that stands ready');
    await glass.tap('button[type=submit]', 'Delete');
    await sleep(3000);
    await yes(async () => { await phone.attach(); return has('button.profile-button'); }, 'the profile menu button after deletion', 90_000);
    await glass.measure();
    await menu();
    const current = '.profile-menu .menu-item[role=menuitemcheckbox][aria-checked=true] .menu-label > span';
    await yes(async () => await text(current) === 'Tile House', 'the phone to go back to its other company', 20_000)
      .catch(async (error) => { await phone.picture(`${pictures}-after-the-delete`); throw error; });
    await offered(name, `${name} to be offered again`);
    if ((await companies()).includes(name)) throw new Error(`${name} still stands among the companies of the phone`);
    await phone.picture(`${pictures}-gone-from-the-phone`);
  };
  await step('7: another company of the PC comes onto the phone with one tap, and goes off it again without harm to the PC', async () => {
    // The PC's company starts again as one of two of the same person; its data and the phone's pairing stay.
    const many = { first: company.data, companies: path.join(out, 'pcs') }, CHAT = 'Harbour plans', BOAT = 'Boat House';
    const owns = personOn(many.companies, '0a0a0a0a-1111-4111-8111-0a0a0a0a0a0a');
    await company.stop();
    const boat = new Pc({ relayUrl: LOCAL, appRoot, out, name: 'company-2', many });
    cleanup.push(() => boat.stop(true));
    owns(company); owns(boat);
    company.many = many;
    await company.start();
    await boat.start();
    const kept = await furnished(boat, BOAT, CHAT);

    await added(BOAT, CHAT, 'same-pc', 'Added to this device');
    fact(`7: ${BOAT} stands under "On your other devices"; "Add to this device" under the finger adds it, with no code and no word on the PC, and "Open" shows it with its chat "${CHAT}"`);
    await deleted(BOAT, 'same-pc');
    if (!await kept()) throw new Error(`the chat of ${BOAT} is gone on the PC`);
    if ((await company.call('settings.get')).profile?.company !== 'Tile House') throw new Error('the other company on the PC has changed');
    fact(`7: "Delete from this device" takes ${BOAT} off the phone and offers it again; on the PC it runs on with its chat, and so does Tile House`);
  });

  // The PC of 7 knew the phone already. This one knows nothing of it but My ID: a whole runtime with the service of its own (person/start.ts),
  // which its person joins in its window, and a company that has nothing to do with the phone's.
  await step('8: a company of a PC that only My ID links with the phone comes onto it with one tap, and goes off it again', async () => {
    const INN = 'Harbour Inn', CHAT = 'Summer rooms', NAME = 'Harbour PC', place = mkdtempSync(path.join(tmpdir(), 'harbour-')); // its keys lie outside what the run keeps
    const data = path.join(place, 'pc'), pcs = path.join(place, 'pcs');
    cleanup.push(() => rmSync(place, { recursive: true, force: true }));
    const owns = personOn(pcs, '0b0b0b0b-2222-4222-8222-0b0b0b0b0b0b');
    const harbour = new Pc({ relayUrl: LOCAL, appRoot, out, name: 'harbour-pc', data, many: { first: data, companies: pcs, myId: true } });
    cleanup.push(() => harbour.stop(true));
    owns(harbour);
    await harbour.start();
    const kept = await furnished(harbour, INN, CHAT);
    const self = (await harbour.call('devices.list')).find((one) => one.kind === 'pc');
    await harbour.window('devices.rename', { id: self.id, name: NAME });

    await afresh();
    await yes(async () => /^\d{9}$/.test((await text('.my-id-number')).replace(/\D/g, '')), 'the number of this phone', 30_000);
    await harbour.window('myId.connect', { number: (await text('.my-id-number')).replace(/\D/g, '') });
    const get = () => harbour.window('myId.get');
    let mine;
    await yes(async () => { mine = (await get()).joining; return mine?.stop || /^\d{2}(\d\d)?$/.test(mine?.digits ?? ''); }, `${NAME} to show its digits`, ASKS);
    if (mine.stop) throw new Error(`${NAME} stopped before it had digits: ${mine.stop}`);
    await asked();
    await sleep(3000); // both ways ask at once; the page says how many it takes
    // A phone that heard the request through the server alone takes the first two of the four.
    await enter(/four numbers/.test(await text(ASK)) ? mine.digits : mine.digits.slice(0, 2));
    await yes(async () => { const { is, joining } = await get(); return is === 'in' && !joining; }, `${NAME} to be in`, ASKS);
    await yes(() => has('.my-id-added'), 'the phone to say that the PC was added', 30_000);
    await yes(async () => (await get()).devices.some((one) => one.kind === 'phone'), `${NAME} to show the phone`, ASKS);
    fact(`8: ${NAME}, a PC with a company of its own, is in the My ID of the phone by the typed number`);

    await added(INN, CHAT, 'other-pc', `${INN} is on this device now.`);
    fact(`8: ${INN} stands under "On your other devices"; "Add to this device" under the finger adds it, and "Open" shows it with its chat "${CHAT}"`);
    const { waiting, loads } = await harbour.window('myId.loads');
    if (waiting.length) throw new Error(`${NAME} still asks whether the phone is the person's own`);
    fact(`8: ${NAME} was asked nothing and tells of ${loads.length} company taken by another device`);
    await deleted(INN, 'other-pc');
    if (!await kept()) throw new Error(`the chat of ${INN} is gone on its PC`);
    if ((await get()).is !== 'in') throw new Error(`${NAME} is out of My ID`);
    fact(`8: "Delete from this device" takes ${INN} off the phone and offers it again; on its PC it runs on with its chat`);
  });
}
await run(main, 60);
