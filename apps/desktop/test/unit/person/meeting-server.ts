// The real meeting server (services/remote-relay) in this process, with a number store in memory that a test can take down, and
// a bare client for whoever is not Autark. Loaded by its address with this package's `ws`, so the desktop tests need no
// install of the server's own.

import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import path from 'node:path';
import type { TestContext } from 'node:test';
import { pathToFileURL } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';
import type { NumberRecord, NumberStore } from '../../../../../services/remote-relay/src/numbers.ts';

export type Frame = Record<string, unknown> & { t: string };

export interface Server {
  url: string;
  records: Map<string, NumberRecord>;
  /** Each call of the number store. */
  calls: string[];
  /** 'down': nothing happens and it throws. 'lost': the change is made, then the answer is lost. */
  store: { mode: 'up' | 'down' | 'lost' };
  lines: string[];
  close(): Promise<void>;
}

const relayFile = path.resolve(import.meta.dirname, '../../../../../services/remote-relay/src/relay.ts');
const relayCode = async () => import(pathToFileURL(relayFile).href);

export async function meetingServer(t: TestContext, options: { port?: number; numbers?: boolean; limits?: object; /** The server started again on the same database. */ records?: Map<string, NumberRecord> } = {}): Promise<Server> {
  const records = options.records ?? new Map<string, NumberRecord>();
  const calls: string[] = [];
  const lines: string[] = [];
  const store: Server['store'] = { mode: 'up' };
  const step = async <T>(name: string, run: () => T): Promise<T> => {
    calls.push(name);
    if (store.mode === 'down') throw new Error('no answer');
    const value = run();
    if (store.mode === 'lost') throw new Error('no answer');
    return value;
  };
  const numbers: NumberStore = {
    get: (number) => step('get', () => { const record = records.get(number); return record && { ...record }; }),
    create: (number, long) => step('create', () => { if (records.has(number)) return false; records.set(number, { long, state: 'taken' }); return true; }),
    setUp: (number) => step('setUp', () => { records.set(number, { ...records.get(number)!, state: 'set up' }); }),
  };
  const relay = await (await relayCode()).createRelay({
    port: options.port ?? 0, host: '127.0.0.1', WebSocketServer, ...(options.numbers === false ? {} : { numbers }),
    log: (message: string, data?: object) => lines.push(JSON.stringify({ message, ...data })),
    limits: { registrationsPerMinute: 1000, controlPerSecond: 1000, ...options.limits },
  });
  let open = true;
  const close = async () => { if (open) { open = false; await relay.close(); } };
  t.after(close);
  return { url: `ws://127.0.0.1:${relay.port}`, records, calls, store, lines, close };
}

/** Somebody with a key of their own and no Autark: `ask` sends a frame and gives the answer to exactly it. */
export async function stranger(t: TestContext, url: string): Promise<{ fp: string; ask(frame: Frame): Promise<Frame> }> {
  const { boxText, helloText } = await relayCode();
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const raw = publicKey.export({ type: 'spki', format: 'der' }).subarray(-32);
  const box = generateKeyPairSync('x25519').publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('base64url');
  const signed = (text: string) => sign(null, Buffer.from(text), privateKey).toString('base64url');
  const ws = new WebSocket(url);
  t.after(() => ws.terminate());
  const waiting: Array<{ is: (frame: Frame) => boolean; done: (frame: Frame) => void }> = [];
  const next = (is: (frame: Frame) => boolean) => new Promise<Frame>((done, fail) => {
    waiting.push({ is, done });
    setTimeout(() => fail(new Error('no answer from the server')), 3_000).unref();
  });
  ws.on('message', (data) => {
    const frame = JSON.parse(String(data)) as Frame;
    if (frame.t === 'challenge') ws.send(JSON.stringify({ t: 'hello', v: 1, pub: raw.toString('base64url'), sig: signed(helloText(frame.n)), box, boxSig: signed(boxText(box)), peers: [], findable: false }));
    const index = waiting.findIndex(({ is }) => is(frame));
    if (index >= 0) waiting.splice(index, 1)[0]!.done(frame);
  });
  await next(({ t: type }) => type === 'ready');
  let ref = 0;
  return {
    fp: createHash('sha256').update(raw).digest('hex'),
    ask: (frame) => { const mine = ++ref; const answer = next((got) => got.ref === mine); ws.send(JSON.stringify({ ...frame, ref: mine })); return answer; },
  };
}