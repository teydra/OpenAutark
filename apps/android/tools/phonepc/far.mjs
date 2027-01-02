// The proof that a phone and its PC find each other from two networks when our meeting server is out of reach for both (phone-far.yml):
// 1 the app on the phone is the one that ships; 2 a PC with a company, as it is packaged; 3 the phone is paired by the PC's My ID and its
// four digits; 4 the company comes onto the phone and opens; 5 a line each way, and a picture, which waits for a real link; 6 the app ended
// and opened again, already linked: the PC shows it online, and a line and a picture cross once more.
// A line alone proves no link: the public relays carry it without one (runtime/devices/rendezvous/text-chats.ts). A picture needs one,
// and its bytes are counted on their way: out of the PC's network to the address the internet sees, none over this machine (far-net.sh way).
// Owns: the order of the steps and what must hold after each. Never: the networks and the block (far-net.sh), a real company or account;
// prints no number, digit or address, and keeps no picture while one is on a screen.
// Run inside the phone's network: far-net.sh in node far.mjs --apk <apk> --pc <linux-unpacked/autark> --out <empty folder>

import { execFileSync, spawn } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync, crc32 } from 'node:zlib';
import { PERSON, scrub, Side } from '../../../desktop/test/proof-pairing/sides.mjs';
import { arg, proof, until } from './company.mjs';
import { Glass } from './emulator-glass.mjs';
import { APP, look, shell } from './emulator-page.mjs';
import { EmulatorPhone } from './emulator-phone.mjs';
import { hush, seeChat, yes } from './my-id-rig.mjs';
import { OTHER_DEVICE, picker } from './phone-users.mjs';
import { sleep } from './stand-in.mjs';

const [apk, pcApp, out] = ['apk', 'pc', 'out'].map((name) => arg(name) && path.resolve(arg(name)));
if (!apk || !pcApp || !out) { console.error('usage: node far.mjs --apk <apk> --pc <linux-unpacked/autark> --out <folder>'); process.exit(2); }
const { log, fact, step, cleanup, run } = proof(out);

const ACTIVITY = `${APP}/com.teydralab.autark.android.MainActivity`;
const CHAT = 'Summer rooms';
const MEETING = 'telecoding-relay';
const withoutAddresses = (text) => text.replace(/(?<![\d.])(?!10\.|127\.|0\.)\d{1,3}(?:\.\d{1,3}){3}(?![\d.])/g, '(address)').replace(/(?<![\w:])(?:[0-9a-f]{1,4}:){4,7}[0-9a-f]{1,4}(?![\w:])/gi, '(address)');

/** Whether the app knows the live meeting server: with it the block is what keeps the two from it, without it nothing should even ask. */
const knowsMeeting = () => new Promise((resolve, reject) => {
  const child = spawn('unzip', ['-p', apk, 'classes*.dex'], { stdio: ['ignore', 'pipe', 'inherit'] });
  let found = false, rest = '';
  child.on('error', reject);
  child.on('close', (code) => (code ? reject(new Error(`unzip ended with ${code}`)) : resolve(found)));
  child.stdout.on('data', (chunk) => { const text = rest + chunk.toString('latin1'); found ||= text.includes(MEETING); rest = text.slice(-64); });
});

/** What the PC sent so far, and by which way. */
const way = () => JSON.parse(execFileSync('bash', [fileURLToPath(new URL('far-net.sh', import.meta.url)), 'way'], { encoding: 'utf8' }));
const kb = (bytes) => `${Math.round(bytes / 1024)} KB`;

/** A picture nobody has: noise, so its bytes are as many as they look. */
function png(width, height) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]), size = Buffer.alloc(4), sum = Buffer.alloc(4);
    size.writeUInt32BE(data.length); sum.writeUInt32BE(crc32(body));
    return Buffer.concat([size, body, sum]);
  };
  const head = Buffer.alloc(13); head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head.set([8, 2, 0, 0, 0], 8);
  const rows = Buffer.alloc(height * (1 + width * 3));
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width * 3; x += 1) rows[y * (1 + width * 3) + 1 + x] = (x * 7 + y * 13 + Math.floor(Math.random() * 64)) & 255;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

async function main() {
  const numbers = [];
  // Last of all: what is kept names no number and no address.
  cleanup.push(() => {
    hush(out, numbers);
    for (const name of readdirSync(out).filter((one) => /\.(log|txt)$/.test(one))) writeFileSync(path.join(out, name), withoutAddresses(readFileSync(path.join(out, name), 'utf8')));
  });

  await step('1 The app that ships, on the phone', async () => {
    fact(await knowsMeeting() ? '1: the phone’s app is built for our live meeting server, which the network refuses'
      : '1: the phone’s app no longer knows our meeting server; the network would refuse it');
  }, true);
  const phone = new EmulatorPhone({ apk, out, log, fact, until });
  cleanup.push(() => phone.close());
  await phone.install(apk);
  const width = Number(/(\d+)x\d+\s*$/.exec(await shell('wm size'))[1]);
  await shell(`wm density ${Math.round((width / 360) * 160)}`);
  await shell('cmd uimode night no');
  await phone.browser('its page is read', 'too old for Autark’s page');
  if (!phone.withPage) throw new Error('this Android cannot draw Autark’s page');

  const page = (expression) => phone.page.eval(expression);
  const text = (selector) => page(`document.querySelector(${JSON.stringify(selector)})?.innerText ?? ''`);
  const { at, choose, accept } = picker(phone);
  const glass = new Glass(phone, ACTIVITY);

  // ---- the PC --------------------------------------------------------------------------------------------------------------
  const pc = new Side({ ns: 'ppa', role: 'pc', story: { id: 'F', count: 0, notes: [] }, app: pcApp, shots: out });
  cleanup.push(() => pc.stop());
  let chat;
  const openProfile = async () => { if (!await pc.has('profileMenu', 500)) { await pc.click('profileButton'); await pc.see('profileMenu'); } };
  /** The phone as the PC lists it. Its row names no way (model/devices.ts `via` is a linked PC's): picture() measures it. */
  const listed = async () => (await pc.rpc('devices.list')).filter((one) => one.kind === 'phone' && one.status !== 'revoked').map(({ status }) => status);
  const ways = async () => ((await pc.call('ways')).lines ?? []).map((line) => withoutAddresses(scrub(line)));
  const report = async (when) => {
    fact(`${when}: the PC lists the phone as ${JSON.stringify(await listed())}`);
    for (const line of (await ways()).slice(-12)) fact(`${when}: PC log: ${line}`);
  };

  await step('2 A PC with a company', async () => {
    await pc.launch();
    if (await pc.has('termsAccept', 15_000)) await pc.click('termsAccept');
    await pc.has('firstRunCard', 10_000);
    await pc.setUp();
    await pc.see('app');
    const manager = (await pc.rpc('agents.list')).find((agent) => agent.template === 'manager');
    chat = (await pc.rpc('chats.create', { title: CHAT, agentIds: [manager.id] })).id;
    await pc.shot('company');
    fact('2: the packaged app runs in the PC’s network with a company and a chat');
  }, true);

  // ---- what both do with the chat --------------------------------------------------------------------------------------------
  const bodies = async () => { const got = await pc.rpc('messages.list', { conversationId: chat, limit: 50 }); return (Array.isArray(got) ? got : got.messages ?? got.items ?? []).map((one) => one.body ?? ''); };
  const inChat = async () => { await phone.page.go(`#/chat/${chat}`); await yes(() => page('Boolean(document.querySelector("textarea.composer-input"))'), 'the chat on the phone', 60_000); };
  const fromPhone = async (line, ms = 120_000) => {
    await phone.write('textarea.composer-input', line);
    const from = Date.now();
    await phone.tap('button', 'Send');
    await yes(async () => (await bodies()).some((body) => body.includes(line)), 'the phone’s line on the PC', ms);
    return Math.round((Date.now() - from) / 1000);
  };
  const fromPc = async (line, ms = 120_000) => {
    const from = Date.now();
    await pc.rpc('messages.send', { conversationId: chat, body: line });
    await yes(() => page(`document.body.innerText.includes(${JSON.stringify(line)})`), 'the PC’s line on the phone', ms);
    return Math.round((Date.now() - from) / 1000);
  };
  const picture = async (name, ms = 180_000) => {
    const [w, h] = [640, 420], bytes = png(w, h);
    const { id, fileId } = await pc.rpc('files.upload', { name, mime: 'image/png', dataBase64: bytes.toString('base64') });
    const before = way(), from = Date.now();
    await pc.rpc('messages.send', { conversationId: chat, body: `Here is ${name}`, attachments: [{ fileId: fileId ?? id, name, mime: 'image/png', size: bytes.length, width: w, height: h }] });
    const shown = `document.querySelector('button.attachment-image[title=${JSON.stringify(name)}] img')`;
    await yes(async () => { await page(`${shown}?.scrollIntoView({ block: 'center' })`); return await page(`(${shown}?.naturalWidth ?? 0) > 0`); }, `${name} to open on the phone`, ms);
    const took = Math.round((Date.now() - from) / 1000), after = way(), sent = after.byInternet - before.byInternet, here = after.here - before.here;
    if (here > 0) throw new Error(`${here} bytes were answered by an address of this machine, so the two are not in networks of their own`);
    if (sent < bytes.length) throw new Error(`the picture has ${kb(bytes.length)}, but only ${kb(sent)} went to the address the internet sees`);
    return `${kb(bytes.length)} in ${took} s; meanwhile the PC sent ${kb(sent)} to the address the internet sees and 0 KB by this machine's own`;
  };
  const online = (ms = 120_000) => until(listed, (rows) => Array.isArray(rows) && rows.includes('online'), 'the PC to show the phone online', ms, 1000);

  await step('3 Paired by My ID with four digits', async () => {
    await openProfile();
    if (await pc.has('firstDeviceYes', 8000)) await pc.click('firstDeviceYes');
    const number = await pc.until('number for My ID', async () => { const mine = await pc.rpc('myId.get'); return /^\d{9}$/.test(mine.number ?? '') && mine.number; }, 90_000);
    numbers.push(number);
    await phone.open();
    await at('terms');
    await accept();
    await choose(OTHER_DEVICE);
    await at('connect');
    await glass.ready();
    const keys = await until(() => glass.keys(), (found) => Boolean(found?.['1']), 'the phone’s own number pad', 20_000);
    for (const digit of number) { await glass.touch(keys[digit]); await sleep(250); }
    const from = Date.now();
    const shown = () => page(`(document.querySelector('.my-id-digits')?.getAttribute('aria-label') ?? '').replace(/\\D/g, '')`);
    await sleep(1000);
    if (!await shown()) { const { action } = await glass.keys() ?? {}; if (action) await glass.touch(action); }
    let error = '', count = 0;
    try {
      await yes(async () => { error = await text('.my-id-error'); count = (await shown()).length; return count === 4; }, 'four digits on the phone', 90_000);
    } catch (failed) { throw new Error(`${failed.message}; ${count} digits there; the phone says "${error.replace(/\d/g, '·')}"`); }
    fact(`3: the phone found the PC’s number over the public relays and shows four digits, after ${Math.round((Date.now() - from) / 1000)} s`);
    await openProfile();
    await pc.until('request on the PC', async () => await pc.has('digitsInput', 500) || await pc.has('askRow', 500), 60_000);
    if (!await pc.has('digitsInput', 500)) await pc.click('askRow');
    await pc.see('digitsInput');
    await pc.type('digitsInput', await shown());
    await pc.see('deviceAdded', 60_000);
    fact(`3: the PC took the four digits: the phone is a device of this My ID, ${Math.round((Date.now() - from) / 1000)} s after the number was typed`);
  }, true);

  await step('4 The company comes onto the phone', async () => {
    const tile = `button.company-tile[title="${PERSON.company}"]`;
    await yes(() => page(`Boolean(document.querySelector(${JSON.stringify(tile)}))`), 'the PC’s company on the phone', 120_000);
    await phone.picture('the-company-is-seen');
    await glass.measure();
    await glass.tap(tile);
    await yes(() => page('Boolean(document.querySelector("#company-strip"))'), 'the company’s card', 20_000);
    await glass.tap('#company-strip button', 'Add to this device');
    await yes(async () => (await text('#company-strip [role=status]')).includes('is on this device now'), 'the company on the phone', 180_000);
    await glass.tap('#company-strip button', 'Open');
    await seeChat(phone, CHAT, 'the company’s chat on the phone');
    await phone.picture('the-company-on-the-phone');
    fact('4: the company came onto the phone and opens with its chat');
  }, true);

  await step('5 Lines and a picture cross', async () => {
    await inChat();
    fact(`5: a line from the phone is on the PC after ${await fromPhone('The ferry leaves at nine')} s`);
    fact(`5: a line from the PC is on the phone after ${await fromPc('Then we meet at the pier')} s`);
    await online();
    fact(`5: a picture from the PC opens on the phone: ${await picture('pier.png')}`);
    await phone.picture('a-picture-from-the-pc');
  });
  await report('5');

  await step('6 Ended and opened again, already linked', async () => {
    phone.page?.close(); phone.page = undefined;
    await shell(`am force-stop ${APP}`);
    await until(listed, (rows) => Array.isArray(rows) && !rows.includes('online'), 'the PC to see that the phone is gone', 180_000, 1000);
    const from = Date.now();
    await phone.open();
    await online();
    fact(`6: opened again, the phone found its PC: online on the PC after ${Math.round((Date.now() - from) / 1000)} s`);
    await seeChat(phone, CHAT, 'the chat after the start');
    await inChat();
    fact(`6: a line from the phone is on the PC after ${await fromPhone('I am back on board')} s`);
    fact(`6: a line from the PC is on the phone after ${await fromPc('Good, see you there')} s`);
    fact(`6: a new picture from the PC opens on the phone: ${await picture('harbour.png')}`);
    if (await page(`/not reachable/i.test(document.body.innerText)`)) throw new Error('the phone says that its PC is not reachable');
    await online(10_000);
    fact('6: the phone shows no word of a PC out of reach, and the PC shows the phone online');
    await phone.picture('opened-again');
    await pc.shot('phone-online');
  });
  await report('6');
  const said = withoutAddresses(scrub(await look('logcat -d -v time -s AutarkRelay | tail -n 40').catch((error) => error.message)));
  for (const line of said.split('\n').filter((one) => one.trim()).slice(-20)) log(`phone log: ${line}`);
}

await run(main, 35);
