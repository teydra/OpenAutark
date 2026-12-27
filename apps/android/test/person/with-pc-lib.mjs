// What the talks with the PC's own code share (with-pc.mjs, with-pc-join.mjs): the phone as a process of its own, the own network on
// 127.0.0.x, and what a test waits for. Both take the same words on the command line; with-pc.mjs says which.
// Owns: these helpers. Never: a real server or a real network, or a key, a number, a digit or a list in what it prints.

import { spawn } from 'node:child_process';
import { createSocket } from 'node:dgram';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

const [java, classpath, repo] = process.argv.slice(2);
if (!java || !classpath) { console.error('usage: node <this file> <java> <classpath> [<repo>]'); process.exit(2); }
export const root = path.resolve(repo ?? path.join(import.meta.dirname, '../../../..'));
export const desktop = (file) => import(pathToFileURL(path.join(root, 'apps/desktop', file)).href);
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

/** The phone: one process, one line of JSON there and one back. */
export function phone(t, port) {
  const child = spawn(java, ['-Xmx128m', '-cp', classpath, 'com.teydralab.autark.android.person.PersonWithPc'], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
  t.after(() => new Promise((done) => { child.once('exit', done); child.stdin.end(); setTimeout(() => child.kill(), 5_000).unref(); }));
  const waiting = [];
  createInterface({ input: child.stdout }).on('line', (line) => waiting.shift()?.(JSON.parse(line)));
  const ask = (what, more = {}) => new Promise((done, fail) => {
    const late = setTimeout(() => fail(new Error(`the phone does not answer to ${what}`)), 30_000);
    waiting.push((answer) => { clearTimeout(late); if (answer.broken) fail(new Error(`${what}: ${answer.broken}`)); else done(answer); });
    child.stdin.write(`${JSON.stringify({ do: what, ...more })}\n`);
  });
  return {
    ask, get: () => ask('get'), look: () => ask('look'),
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
