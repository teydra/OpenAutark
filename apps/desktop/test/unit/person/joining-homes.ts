// Whole devices that join (homes.ts), and what a person does with them: types the number on one and the digits on another.

import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import type { MyIdDeps } from '../../../src/runtime/person/service.ts';
import { Notes } from '../../../src/runtime/person/notes.ts';
import { home, press, until, type Home } from './homes.ts';
import type { Server } from './meeting-server.ts';

/** Everything comes from one address here, so the server's counts per address are out of the way. */
export const LIMITS = { asksPerMinute: 1_000, findsPerMinute: 1_000, missesPerHour: 1_000 };

/** The search and the old device's wait run five times as fast together. The rests are short, answers have time enough,
 *  and the first round of introductions comes at once. */
export const quick: MyIdDeps['timers'] = {
  set: (run, ms) => setTimeout(run, ms === 5_000 ? 3_500 : ms === 30_000 ? 1_500 : ms === 120_000 ? 200 :
    ms === 10_000 || ms === 15_000 || ms === 20_000 ? ms / 5 : ms < 10_000 ? Math.min(ms, 60) : ms),
  clear: (timer) => clearTimeout(timer as NodeJS.Timeout),
};

/** A device that is in no My ID and waits to be asked "Is this your first device?". */
export async function newcomer(t: TestContext, name: string, at: Server | undefined, more: Partial<MyIdDeps> = {}): Promise<Home> {
  const one = await home(t, name, at, { alone: () => false, timers: quick, card: () => ({ name, kind: 'phone' }), ...more });
  await one.service.start();
  return one;
}
/** A device that has its My ID and takes its number. */
export async function firstHome(t: TestContext, name: string, at: Server | undefined, more: Partial<MyIdDeps> = {}): Promise<Home> {
  const one = await home(t, name, at, { timers: quick, ...more });
  await one.service.start();
  return one;
}

/** It stands at once; at a device with a meeting server it is waited for until the server took it, since old devices ask there. */
export const numberOf = (one: Home): Promise<string> => until('its number', async () => {
  const { number } = await one.get();
  return (!one.at || new Notes(one.pc.store.notes).read().number !== undefined) && number;
});
export const joiningOf = async (one: Home) => (await one.service.get({ window: true })).joining;
export async function digitsOf(one: Home): Promise<string> {
  let last: Awaited<ReturnType<typeof joiningOf>>;
  try { return await until('its digits', async () => (last = await joiningOf(one))?.digits); }
  catch (error) { throw new Error(`${(error as Error).message}, only ${JSON.stringify(last)}; ${one.lines.slice(-6).join(' ')}`); }
}
export const stopOf = (one: Home) => until('why it stopped', async () => (await joiningOf(one))?.stop);
export const rings = (one: Home, count = 1) => until(`${count} asking`, async () => (await one.get()).asking?.count === count);
export const names = async (one: Home): Promise<string> => (await one.get()).devices.map(({ name }) => name ?? '?').sort().join();
export const knows = (one: Home, all: string) => until(`it knows ${all}`, async () => await names(one) === all);
export const online = (one: Home, name: string) => until(`${name} is online`, async () => (await one.get()).devices.some((device) => device.name === name && device.online));
export const isIn = (one: Home) => until('it is in', async () => { const { is, joining } = await one.get(); return is === 'in' && !joining; });
export const entries = (one: Home) => one.pc.store.look().list ?? [];

/** The person types the number there and the digits here. */
export async function typed(newer: Home, older: Home, { instead = false } = {}): Promise<void> {
  await newer.service.join({ number: await numberOf(older) }, { instead }, press());
  const digits = await digitsOf(newer);
  await rings(older);
  const entered = await older.service.enter(digits, press());
  assert.ok('ok' in entered, `not in: ${JSON.stringify(entered)}`);
  await isIn(newer);
}
