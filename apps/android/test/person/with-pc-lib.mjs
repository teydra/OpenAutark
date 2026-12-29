// Shared by the My ID drivers: a JDK phone with WebRTC, loopback LAN discovery and polling helpers.
// See with-pc.mjs for the command line.
// Owns: these helpers. Never: an external server, or a key, a number, a digit or a list in what it prints.

import { phoneRtc } from './with-pc-rtc.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createSocket } from 'node:dgram';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

const [java, classpath, repo] = process.argv.slice(2);
if (!java || !classpath) { console.error('usage: node <this file> <java> <classpath> [<repo>]'); process.exit(2); }
export const root = path.resolve(repo ?? path.join(import.meta.dirname, '../../../..'));
export const desktop = (file) => import(pathToFileURL(path.join(root, 'apps/desktop', file)).href);
const rtcFor = await phoneRtc(desktop);
const { until } = await desktop('test/unit/person/homes.ts');
const { Near } = await desktop('src/runtime/person/near.ts');
const { nearFor } = await desktop('src/runtime/person/join/near-ask.ts');

export const PHONE = '127.0.0.2', DESK = '127.0.0.1', SHELF = '127.0.0.3';
export const NOBODY = 'ws://127.0.0.1:9';

/** A UDP port that is free here. */
export async function freePort() {
  const socket = createSocket('udp4');
  await new Promise((done) => { socket.bind(0, PHONE, done); });
  const { port } = socket.address();
  await new Promise((done) => { socket.close(done); });
  return port;
}

/** One process per phone. Command answers are FIFO; RTC events interleave by channel id. */
export function phone(t, port) {
  const child = spawn(java, ['-Xmx128m', '-cp', classpath, 'com.teydralab.autark.android.person.PersonWithPc'], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
  t.after(() => new Promise((done) => { child.once('exit', done); child.stdin.end(); setTimeout(() => child.kill(), 5_000).unref(); }));
  const rtc = rtcFor(child);
  const waiting = [];
  createInterface({ input: child.stdout }).on('line', (line) => {
    const frame = JSON.parse(line);
    if (frame.rtc) rtc.receive(frame);
    else waiting.shift()?.(frame);
  });
  const ask = (what, more = {}) => new Promise((done, fail) => {
    const late = setTimeout(() => fail(new Error(`the phone does not answer to ${what}`)), 30_000);
    waiting.push((answer) => { clearTimeout(late); if (answer.broken) fail(new Error(`${what}: ${answer.broken}`)); else done(answer); });
    child.stdin.write(`${JSON.stringify({ do: what, ...more })}\n`);
  });
  return {
    ask, disconnect: rtc.disconnect, get: () => ask('get'), look: () => ask('look'),
    start: (url, everybody = [DESK, SHELF]) => ask('start', { url, own: PHONE, port, everybody }),
  };
}

/** The own network of a PC on one address of this machine, both parts of it as the app has them (runtime/person/start.ts): it is found
 *  there, and it looks there for the devices of a number. */
export const near = (bind, port) => {
  const here = { timers: { set: setTimeout, clear: clearTimeout }, may: async () => true, bind, targets: () => [PHONE], port };
  return {
    near: (hear) => new Near({ clock: { now: Date.now }, ...here }, hear),
    nearFind: (to, found) => nearFor(to, here, found),
  };
};

export const names = (answer) => (answer.devices ?? []).filter(({ left }) => left === undefined).map(({ name }) => name ?? '?').sort().join();
export const sees = (who, one, wanted) => until(`${who} sees ${wanted}`, async () => names(await one.get()) === wanted, 15_000);
export const lines = async (one) => (await one.get()).devices.filter(({ here, online }) => !here && online).length;
export const online = (who, one, count) => until(`${who} has ${count} lines`, async () => await lines(one) === count, 15_000);

/** `pc` comes in through the phone: what the joining will do, the services rest meanwhile. */
export async function comesInByPhone(pc, mobile, again) {
  pc.stop();
  await mobile.ask('end');
  await pc.pc.speak({ anew: true });
  await mobile.ask('speak');
  const key = await pc.pc.speaker.newKey(), join = randomBytes(16).toString('base64url');
  const { root: mine, me } = await mobile.look();
  const word = pc.pc.speaker.joinBy({ root: mine, by: me, join });
  assert.equal(typeof word, 'object', 'the PC signs its word');
  const { list } = await mobile.ask('in', { key, join, sig: word.sig });
  assert.ok(list, 'the phone takes the PC\'s word and lets it in');
  assert.equal(await pc.pc.speaker.joined(list, []), 'in', 'the PC takes the phone\'s list');
  pc.pc.speaker.release();
  await mobile.ask('release');
  await again();
  await pc.restart();
}
