// Asking on the own network (My ID, joining, 24.12.2026): a new device that has the number, typed or scanned, finds the devices of
// that My ID here and asks them as it does through the server; the sealed words inside are the same.
//   new -> all  { v: 1, t: 'w', n, m }        UDP: who is here for this number? `m` is a check value over the random `n`
//   old -> new  { v: 1, t: 'h', n, p, m }     UDP: I am, on port `p`
//   new -> old  GET /ask?n=..&m=..            WebSocket; without the right check value it is closed before it opens
//   old -> new  { root, entries: [one] }      what the server would say about this one device, checked the same way
//   new -> old  { t: 'ask', scanned?, e, c }  once; then { t: 'say', c } both ways and { t: 'end', code? }
// The check value has the number as its key. It keeps the network quiet and proves nothing: what lets a device in are
// the two digits alone.
// Owns: these messages, both sides. Never: how many may ask (desk.ts), the listener and its port (near.ts).

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { createSocket } from 'node:dgram';
import { WebSocket } from 'ws';
import { fromUtf8 } from '../../../shared/bytes.ts';
import type { Timers } from '../../flow/timers.ts';
import { wrapWs, type SocketLike } from '../../devices/channel.ts';
import { lanSource } from '../../devices/discovery.ts';
import { personIn } from '../../devices/rendezvous/relay-wire.ts';
import { Talk } from '../../devices/rendezvous/talk.ts';
import type { First, Found } from './request.ts';
import { JOIN_MS, OPEN_MS } from './words.ts';

export const ASK_PATH = '/ask';
/** The longest word: the list, in parts (sealed.ts). */
export const MAX_WORD = 32 * 1024;
const FIRST_MS = 10_000;
const LIFE_MS = OPEN_MS + 4 * JOIN_MS;
const DIAL_MS = 4_000;
/** So long it listens for answers. */
const LISTEN_MS = 3_000;
const AGAIN_MS = 1_000;
/** So many answers are taken at most, more than a home has devices. */
const MOST = 8;

const tag = (number: string, text: string): string => createHmac('sha256', number).update(`wf-my-id-near-v1|${text}`).digest('base64url');
const same = (one: unknown, other: string): boolean => typeof one === 'string' && one.length === other.length && timingSafeEqual(Buffer.from(one), Buffer.from(other));
const isNonce = (n: unknown): n is string => typeof n === 'string' && /^[\w-]{22}$/.test(n);
const json = (text: string): Record<string, unknown> | undefined => { try { const value = JSON.parse(text) as unknown; return value && typeof value === 'object' ? value as Record<string, unknown> : undefined; } catch { return undefined; } };

// ---------------------------------------------------------------- the older device

/** The answer to a question for `number`; undefined: it is none, or it asks for another one. */
export function hereFor(message: Buffer, numberNow: () => string | undefined, port: number): Buffer | undefined {
  const { v, t, n, m } = json(message.toString('utf8')) ?? {};
  if (v !== 1 || t !== 'w' || !isNonce(n)) return undefined;
  const number = numberNow();
  if (!number || !same(m, tag(number, `w|${n}`))) return undefined;
  return Buffer.from(JSON.stringify({ v: 1, t: 'h', n, p: port, m: tag(number, `h|${n}|${port}`) }));
}

/** Whether a call on ASK_PATH knows the number. */
export function mayAsk(url: string | undefined, number: string | undefined): boolean {
  if (!number || !url || url.length > 200) return false;
  const query = new URL(url, 'http://here').searchParams;
  const n = query.get('n');
  return isNonce(n) && same(query.get('m'), tag(number, `ask|${n}`));
}

/** One new device on this connection: it hears who this is, and has one request. */
export function hearAsker(wire: SocketLike, me: Promise<object | undefined>, timers: Timers, knock: (asked: First & { talk: Talk }) => void): void {
  const over = timers.set(() => wire.close(1000), LIFE_MS);
  let first: ReturnType<Timers['set']> | undefined = timers.set(() => wire.close(1000), FIRST_MS);
  const talk = carry(wire, (word) => {
    const { t, e, c, scanned } = word;
    if (t !== 'ask' || first === undefined || typeof e !== 'string' || e.length > 64 || typeof c !== 'string') return false;
    timers.clear(first);
    first = undefined;
    knock({ talk, e, c, ...(scanned === true ? { scanned: true as const } : {}) });
    return true;
  });
  wire.onClose(() => { timers.clear(over); if (first !== undefined) timers.clear(first); first = undefined; });
  me.then((entry) => { if (entry) wire.send(JSON.stringify(entry)); else wire.close(1000); }).catch(() => wire.close(1000));
}

/** Words both ways over one socket. `other` gets what belongs to no talk yet; false: that ends it. */
function carry(wire: SocketLike, other: (word: Record<string, unknown>) => boolean): Talk {
  let gone = false;
  const send = (word: object): void => { if (!gone) try { wire.send(JSON.stringify(word)); } catch { /* it closes by itself */ } };
  const close = (): void => { if (gone) return; gone = true; wire.close(1000); };
  const talk = new Talk({ say: (c) => send({ t: 'say', c }), end: (code) => { send({ t: 'end', ...(code === undefined ? {} : { code }) }); close(); } });
  wire.onMessage((data, text) => {
    const word = text && data.length <= MAX_WORD ? json(fromUtf8(data)) : undefined;
    if (word?.t === 'say' && typeof word.c === 'string') talk.came(word.c);
    else if (word?.t === 'end') { talk.ended(typeof word.code === 'string' ? word.code.slice(0, 20) : undefined); close(); }
    else if (!word || !other(word)) { talk.ended('unavailable'); close(); }
  });
  wire.onClose(() => { gone = true; talk.ended(); });
  return talk;
}

// ---------------------------------------------------------------- the new device

export interface NearAskDeps {
  timers: Timers;
  /** Whether this PC may listen for answers without a question on its screen. */
  may(): Promise<boolean>;
  targets(): string[];
  port: number;
  /** Tests: one address of this PC only. */
  bind?: string;
}

/** Everybody here who has `number`; `at` are places a scanned code names, which are asked without a question to all. Without `found`
 *  nobody is dialled: `place` hears where they are. */
export async function nearFor({ number, at = [] }: { number: string; at?: string[] }, deps: NearAskDeps, found?: (found: Found) => void, place?: (at: string) => void): Promise<void> {
  const dialled = new Map<string, Promise<void>>();
  const to = (one: string): void => {
    if (dialled.has(one) || dialled.size >= MOST) return;
    dialled.set(one, found ? dial(one, number, deps.timers).then((person) => { if (person) found(person); }) : Promise.resolve());
    place?.(one);
  };
  for (const one of at) if (lanSource({ address: one.split(':')[0]!, port: Number(one.split(':')[1]) })) to(one);
  if (await deps.may()) await listen(number, deps, to);
  await Promise.all(dialled.values());
}

function listen(number: string, { timers, targets, port, bind }: NearAskDeps, to: (place: string) => void): Promise<void> {
  return new Promise((resolve) => {
    const n = randomBytes(16).toString('base64url');
    const question = Buffer.from(JSON.stringify({ v: 1, t: 'w', n, m: tag(number, `w|${n}`) }));
    const socket = createSocket({ type: 'udp4' });
    const ask = (): void => { for (const target of targets()) try { socket.send(question, port, target, () => undefined); } catch { /* no network */ } };
    const done = (): void => { timers.clear(end); timers.clear(again); try { socket.close(); } catch { /* closed */ } resolve(); };
    const end = timers.set(done, LISTEN_MS);
    const again = timers.set(ask, AGAIN_MS);
    socket.on('error', done);
    socket.on('message', (message, remote) => {
      if (message.length > 512 || !lanSource(remote)) return;
      const { v, t, n: of, p, m } = json(message.toString('utf8')) ?? {};
      if (v === 1 && t === 'h' && of === n && Number.isInteger(p) && (p as number) >= 1024 && (p as number) <= 65_535 && same(m, tag(number, `h|${n}|${p as number}`))) to(`${remote.address}:${p as number}`);
    });
    socket.bind(0, bind, () => { if (!bind) try { socket.setBroadcast(true); } catch { /* one address only then */ } ask(); });
  });
}

/** Who listens there, checked as the server's answer is. Undefined: nobody of this number. */
function dial(place: string, number: string, timers: Timers): Promise<Found | undefined> {
  return new Promise((resolve) => {
    const n = randomBytes(16).toString('base64url');
    const ws = new WebSocket(`ws://${place}${ASK_PATH}?n=${n}&m=${tag(number, `ask|${n}`)}`, { maxPayload: MAX_WORD, handshakeTimeout: DIAL_MS, perMessageDeflate: false, followRedirects: false });
    const wire = wrapWs(ws);
    let asked = false;
    let known = false;
    const no = (): void => { timers.clear(timer); if (!asked) wire.close(1000); resolve(undefined); };
    const timer = timers.set(no, DIAL_MS);
    ws.on('error', no);
    const talk = carry(wire, (word) => {
      if (known) return false;
      known = true;
      void personIn(word, number).then((person) => {
        if (person?.devices.length !== 1) { no(); return; }
        timers.clear(timer);
        const idle = timers.set(() => { if (!asked) wire.close(1000); }, FIRST_MS);
        resolve({
          person, near: true,
          ask: async (fp: string, { e, c, scanned }: First) => {
            timers.clear(idle);
            if (asked || talk.over || fp !== person.devices[0]!.fp) throw new Error('This device is not here any more.');
            asked = true;
            wire.send(JSON.stringify({ t: 'ask', ...(scanned ? { scanned } : {}), e, c }));
            return talk;
          },
        });
      }).catch(no);
      return true;
    });
    wire.onClose(no);
  });
}
