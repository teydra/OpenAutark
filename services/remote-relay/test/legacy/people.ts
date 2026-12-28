// Test helpers for the numbers of people: a person's root key, the signatures down to a device, a store in memory that counts
// its calls and can fail or lose an answer, and connections from any address (the server runs with trustProxy).

import { addText, openText, type NumberRecord, type NumberStore } from '../../src/numbers.ts';
import { createRelay, type RelayOptions } from '../../src/legacy/relay.ts';
import { connect, device, type Client, type Frame } from './clients.ts';

export type Device = ReturnType<typeof device>;
export interface Proof { root: string; links: Array<{ pub: string; sig: string; join?: string }> }

/** The proof of a person's first device: signed by the root key. */
export const opened = (root: Device, first: Device): Proof => ({ root: root.pub, links: [{ pub: first.pub, sig: root.sign(openText(root.pub, first.pub)) }] });
/** The proof of a device that `by` let in. */
export const added = (proof: Proof, by: Device, next: Device, join = 'am9pbi12YWx1ZQ'): Proof => ({
  root: proof.root, links: [...proof.links, { pub: next.pub, sig: by.sign(addText(proof.root, by.pub, next.pub, join)), join }],
});

export function person() {
  const root = device();
  const first = device();
  return { root, first, proof: opened(root, first) };
}

export interface MemoryStore extends NumberStore {
  records: Map<string, NumberRecord>;
  calls: string[];
  /** 'down': nothing happens and it throws. 'lost': the change is made, then it throws (the answer never came). */
  mode: 'up' | 'down' | 'lost';
}

export function memoryStore(delay = 0): MemoryStore {
  const records = new Map<string, NumberRecord>();
  const calls: string[] = [];
  async function step<T>(name: string, run: () => T): Promise<T> {
    calls.push(name);
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    if (store.mode === 'down') throw new Error('no answer');
    const value = run();
    if (store.mode === 'lost') throw new Error('no answer');
    return value;
  }
  const store: MemoryStore = {
    records, calls, mode: 'up',
    get: (number) => step('get', () => { const record = records.get(number); return record && { ...record }; }),
    create: (number, long) => step('create', () => { if (records.has(number)) return false; records.set(number, { long, state: 'taken' }); return true; }),
    setUp: (number) => step('setUp', () => { records.set(number, { ...records.get(number)!, state: 'set up' }); }),
  };
  return store;
}

/** A server with a store in memory and a clock the test moves; every line it logs is kept. */
export async function server(options: Partial<RelayOptions> & { store?: MemoryStore } = {}) {
  const store = options.store ?? memoryStore();
  const clock = { now: Date.parse('2026-12-23T10:00:00Z') };
  const lines: string[] = [];
  const relay = await createRelay({
    port: 0, host: '127.0.0.1', trustProxy: true, numbers: store, now: () => clock.now,
    log: (message, data) => lines.push(JSON.stringify({ message, ...data })), ...options,
    limits: { registrationsPerMinute: 1000, controlPerSecond: 1000, ...options.limits },
  });
  const from = async (address: string, me: Device = device(), more: Parameters<typeof connect>[1] = {}): Promise<Client> => {
    const client = await connect(relay.port, { me, headers: { 'x-forwarded-for': address }, ...more });
    await client.next('ready');
    return client;
  };
  return { relay, store, clock, lines, from };
}

let ref = 1000;
/** Sends a command and gives back the answer to exactly it. */
export async function ask(client: Client, frame: Frame): Promise<Frame> {
  const mine = ++ref;
  client.send({ ...frame, ref: mine });
  const answer = await Promise.race(['number', 'found', 'asked', 'error'].map((type) => client.next(type, (got) => got.ref === mine).catch(() => new Promise<Frame>(() => undefined))));
  const { ref: _, ...rest } = answer;
  return rest;
}

/** A device that took its person's number (when nobody had) and answers for it. */
export async function online(from: (address: string, me?: Device) => Promise<Client>, address: string, me: Device, proof: Proof): Promise<Client> {
  const client = await from(address, me);
  const taken = await ask(client, { t: 'take', person: proof });
  const have = await ask(client, { t: 'have', person: proof });
  if (!taken.yes || !have.yes) throw new Error(`not online: ${JSON.stringify([taken, have])}`);
  return client;
}
