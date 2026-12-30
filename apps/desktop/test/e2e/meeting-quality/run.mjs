// Measures a meeting of two people in this checkout's Autark, line by line, and keeps everything raw for score.py:
//   node test/e2e/meeting-quality/run.mjs <work folder> <out folder> good slow-1000 slow-1000
// a is the host in the app, b a guest without it; b sits on the shaped line, as one person in a real meeting would. Both
// speak and show the same as in every other run (input.py). Each line gets a meeting of its own, joined on the good line: it
// changes under two people who already see each other. slow-1000-start and the like have it from before they meet.
// With MEET_LINK set both are guests in that Google Meet instead: a browser of ours, signed in elsewhere, has it open, lets them
// in and then leaves, so that two people are left there too: a third one changes what Meet sends. Same files, line and measure().
// Needs setup.sh and input.py first and the built app; .github/workflows/meeting-quality.yml does all of it.
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { localRelays } from '../lib/local-relays.mjs';
import { asWindow, onlyRelays, openGuest, received, until, watchPeers } from '../lib/guest-rig.mjs';
import { ownPageUrl, startRuntime } from '../lib/runtime-client.mjs';
import { joinMeet, leaveMeet } from './meet-join.mjs';
import { offers, watch } from './watch.mjs';

const [work, out, ...lines] = process.argv.slice(2).map((arg, at) => (at < 2 ? path.resolve(arg) : arg));
const here = import.meta.dirname;
const PEOPLE = ['a', 'b'];
const { MEET_LINK } = process.env;
const product = MEET_LINK ? 'meet' : 'autark';
const SETTLE_MS = 12_000; // after the line changed, before anything counts
const HOST_LEAVES_MS = 30_000; // whoever let two guests into a Google Meet is out by then; window-*-before.png shows who is there
const WINDOW = { width: 1280, height: 860 };
const { seconds } = JSON.parse(readFileSync(path.join(work, 'turns.json'), 'utf8'));
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const say = (...words) => console.log(new Date().toISOString().slice(11, 19), ...words);

function run(command, args) {
  const done = spawnSync(command, args, { encoding: 'utf8' });
  if (done.status !== 0) throw new Error(`${command} ${args.join(' ')}: ${done.status} ${done.stderr}`);
  return done.stdout.trim();
}
const fromStart = (name) => name.endsWith('-start');
const line = (person, name) => run('bash', [path.join(here, 'line.sh'), person, name]);
const ended = (child) => new Promise((resolve) => { if (child.exitCode !== null || child.signalCode) resolve(child.exitCode); else child.once('exit', resolve); });

/** One real Chrome per person: own line, own camera, own microphone and speaker. */
const open = (person) => chromium.launch({
  executablePath: path.join(work, 'chrome-' + person),
  headless: false,
  args: ['--disable-gpu', '--use-fake-ui-for-media-stream', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
    `--window-position=${PEOPLE.indexOf(person) * WINDOW.width},0`, `--window-size=${WINDOW.width},${WINDOW.height}`],
});

/** The runtime listens on this machine's own loopback; a's browser lives behind a line of its own and gets a door to it. */
function door(person, port) {
  const socket = path.join(work, `door-${person}-${port}.sock`);
  const children = [
    spawn('socat', [`UNIX-LISTEN:${socket},fork,unlink-early`, `TCP:127.0.0.1:${port}`], { stdio: 'inherit' }),
    spawn(path.join(work, 'enter'), [`--net=/run/netns/${person}`, 'socat', `TCP-LISTEN:${port},bind=127.0.0.1,fork,reuseaddr`, `UNIX-CONNECT:${socket}`], { stdio: 'inherit' }),
  ];
  return () => children.forEach((child) => child.kill());
}

async function prepare(page, person, folder) {
  page.setDefaultTimeout(30_000);
  await page.exposeFunction('keepPicture', ({ who, number, png }) => {
    writeFileSync(path.join(folder, 'pictures', `${String.fromCharCode(97 + who)}-${person}-${number}.png`), Buffer.from(png, 'base64'));
  });
  await page.addInitScript(watch, person);
  const session = await page.context().newCDPSession(page);
  const { windowId } = await session.send('Browser.getWindowForTarget');
  await session.send('Browser.setWindowBounds', { windowId, bounds: { left: PEOPLE.indexOf(person) * WINDOW.width, top: 0, ...WINDOW } });
}

/** Two people in an Autark meeting with sound and camera on. */
async function autark(folder) {
  const relays = await localRelays();
  const runtime = await startRuntime();
  const close = door('a', runtime.port);
  const browsers = {};
  const stop = async () => {
    for (const browser of Object.values(browsers)) await browser.close().catch(() => undefined);
    close();
    await runtime.stop();
    await relays.close();
  };
  try {
    for (const person of PEOPLE) browsers[person] = await open(person);
    await runtime.client.call('chats.create', { title: 'Company room', agentIds: [], room: true });
    const host = await (await browsers.a.newContext({ viewport: null, colorScheme: 'dark' })).newPage();
    await host.addInitScript(watchPeers);
    await prepare(host, 'a', folder);
    const pc = relays.side();
    await onlyRelays(host, pc);
    await host.routeWebSocket(`ws://localhost:${runtime.port}/ws`, asWindow(pc));
    await host.goto(ownPageUrl(runtime));
    await host.locator('.app-frame').waitFor();
    await host.waitForFunction(() => !location.hash.includes('token=')); // else the next line can take the token away before the page read it
    await host.evaluate(() => { location.hash = '#/calls'; });
    await host.getByRole('button', { name: 'Invite guests to Company room', exact: true }).click();
    const field = host.getByLabel('Guest link', { exact: true });
    const link = await until('the link', () => field.inputValue(), (value) => value.startsWith('https://'));
    await host.getByRole('button', { name: 'Close', exact: true }).first().click();

    const errors = [];
    // openGuest loads the page itself: what has to be there before its code comes with the first navigation again
    const guest = await openGuest(browsers.b, relays.side(), 'about:blank', { viewport: null, colorScheme: 'dark' }, { asked: [], errors });
    await prepare(guest, 'b', folder);
    await guest.goto(link);
    await guest.getByLabel('Your name').fill('Bea');
    await guest.getByRole('button', { name: 'Turn camera on' }).click();
    await guest.locator('.guest-preview video').waitFor();
    await guest.getByRole('button', { name: 'Join', exact: true }).click();
    await host.getByRole('group', { name: 'Bea (guest) wants to join' }).getByRole('button', { name: 'Let in' }).click();
    await until('two people', () => guest.locator('.meeting-tile').count(), (count) => count >= 2);
    await host.getByRole('button', { name: 'Turn camera on' }).click();
    const pages = { a: host, b: guest };
    for (const person of PEOPLE) await until(person + ' hears and sees the other', () => received(pages[person]), (all) => all.length === 1 && all[0].audio > 20 && all[0].frames > 20, 60_000);
    return { pages, errors, stop };
  } catch (error) {
    for (const [person, browser] of Object.entries(browsers)) {
      for (const page of browser.contexts().flatMap((context) => context.pages())) await page.screenshot({ path: path.join(folder, `failed-${person}.png`) }).catch(() => undefined);
    }
    await stop();
    throw error;
  }
}

/** The same two as guests in a Google Meet. A person has to let them in, so there is time for that. */
async function google(folder) {
  const browsers = {};
  const pages = {};
  const errors = [];
  const stop = async () => {
    for (const page of Object.values(pages)) await leaveMeet(page).catch(() => undefined);
    for (const browser of Object.values(browsers)) await browser.close().catch(() => undefined);
  };
  try {
    for (const person of PEOPLE) {
      browsers[person] = await open(person);
      const page = pages[person] = await (await browsers[person].newContext({ viewport: null, colorScheme: 'dark', locale: 'en-US' })).newPage();
      page.on('pageerror', (error) => errors.push(String(error)));
      await page.addInitScript(watchPeers);
      await prepare(page, person, folder);
    }
    await Promise.all([joinMeet(pages.a, MEET_LINK, 'Ada', { say }), joinMeet(pages.b, MEET_LINK, 'Bea', { say })]);
    // sound only flows there while somebody speaks, and nobody does yet
    for (const person of PEOPLE) await until(person + ' sees the other', () => received(pages[person]), (all) => all.some((one) => one.frames > 20), 240_000);
    say('both are in and see each other: whoever let them in leaves now');
    await wait(HOST_LEAVES_MS);
    return { pages, errors, stop };
  } catch (error) {
    for (const [person, page] of Object.entries(pages)) await page.screenshot({ path: path.join(folder, `failed-${person}.png`) }).catch(() => undefined);
    await stop();
    throw error;
  }
}

/** The part every product shares: the line, the voices, what is shown and what the connections say. */
async function measure(name, folder, { pages, errors }) {
  if (!fromStart(name)) line('b', name); // set a second time it would lose what is on its way
  await wait(SETTLE_MS - 3_000);
  for (const person of PEOPLE) await pages[person].screenshot({ path: path.join(folder, `window-${person}-before.png`) });
  await wait(3_000); // a screenshot holds the page up for a moment
  for (const page of Object.values(pages)) await page.evaluate(() => { Object.assign(window.meeting, { on: true, begin: Date.now() }); });
  const sound = spawn('python3', [path.join(here, 'sound.py'), work, folder, ...PEOPLE], { stdio: 'inherit' });
  await wait(seconds * 500);
  for (const person of PEOPLE) await pages[person].screenshot({ path: path.join(folder, `window-${person}.png`) });
  if (await ended(sound) !== 0) throw new Error('sound.py failed');
  for (const person of PEOPLE) {
    const seen = await pages[person].evaluate(() => {
      window.meeting.on = false;
      const { begin, shown, tiles, before, stats, errors: wrong, videos } = window.meeting;
      return { begin, end: Date.now(), shown, tiles, before, stats, errors: wrong, videos, sdp: window.testPeers.map((peer) => [peer.localDescription?.sdp.length, peer.remoteDescription?.sdp.length, peer.connectionState]) };
    });
    writeFileSync(path.join(folder, `seen-${person}.json`), JSON.stringify(seen));
    say(name, person, 'pictures announced', seen.shown.length, 'videos', seen.videos, 'offer/answer characters', JSON.stringify(seen.sdp), seen.errors.slice(0, 3).join(' | '));
  }
  if (errors.length) say('page errors:', errors.slice(0, 5).join(' | '));
}

/** Both cameras play for as long as one meeting lasts; Chrome only sees a camera that plays. */
function cameras(folder) {
  const playing = PEOPLE.map((person) => spawn('python3', [path.join(here, 'camera.py'), person, path.join(work, `camera-${person}.yuv`), path.join(work, 'camera-' + person), path.join(folder, `camera-${person}.txt`)], { stdio: 'inherit' }));
  return async () => { for (const camera of playing) { camera.kill(); await ended(camera); } };
}

mkdirSync(out, { recursive: true });
let failed = 0;
{
  const first = await open('a');
  const page = await first.newPage();
  await page.goto('about:blank');
  const can = await page.evaluate(offers);
  writeFileSync(path.join(out, 'offers-chrome.json'), JSON.stringify(can, null, 1));
  say(can.browser, JSON.stringify(can.offer));
  await first.close();
}
for (const [at, name] of lines.entries()) {
  const folder = path.join(out, `${product}-${name}.${lines.slice(0, at + 1).filter((one) => one === name).length}`);
  mkdirSync(path.join(folder, 'pictures'), { recursive: true });
  line('b', fromStart(name) ? name : 'good');
  const dark = cameras(folder);
  await wait(1_500);
  let meeting;
  try {
    say(name, 'joining');
    meeting = await (MEET_LINK ? google : autark)(folder);
    await measure(name, folder, meeting);
  } catch (error) {
    failed += 1;
    const why = String(error.stack).replace(/token=[^\s"']+/g, 'token=…');
    say(name, 'FAILED', why);
    writeFileSync(path.join(folder, 'failed.txt'), why);
  } finally {
    line('b', 'good');
    await meeting?.stop();
    await dark();
  }
}
process.exit(failed ? 1 : 0);
