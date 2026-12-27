// One group of person-line-v1.json: what a device says and hears on the own network (runtime/person/near.ts). What the fields mean
// stands in person-line.ts.
// Owns: the inputs of `near`, and how they are run. Never: changes the code it runs, opens a socket.

import { createHash, createHmac } from 'node:crypto';
import { Near } from '../../src/runtime/person/near.ts';
import { longOf } from '../../src/shared/person/proof.ts';
import { key } from '../unit/person/people.ts';
import { fakeTimers } from '../unit/person/timers.ts';
import { withChance, type StillSocket } from './fixed-chance.ts';
import { BEGIN, fpOf, known, R, type Case } from './person-line-base.ts';

/** The values a device draws, one after the other; the second question of the same turn has the same one. */
const drawnBytes = (i: number): Buffer => createHash('sha256').update(`autark near test nonce ${i}`).digest().subarray(0, 16);
const NONCES = [0, 1].map((i) => drawnBytes(i).toString('base64url'));
const HIS = drawnBytes(9).toString('base64url');
const OWN_PORT = 50_123;
const EVERYBODY = '192.168.1.255';
const B_AT = { address: '192.168.1.21', port: 47_814 };

interface Said { v?: unknown; t?: unknown; n?: unknown; p?: unknown; m?: unknown }
/** A message with the check value that belongs to it, but for what `other` says: for those that are wrong in one point. */
function word(long: string, from: string, { t = 'q', n = HIS, p = 50_321 }: { t?: string; n?: string; p?: unknown } = {}, other: Said & Record<string, unknown> = {}): string {
  const m = createHmac('sha256', long).update(`wf-my-id-near-v1|${t}|${n}|${String(p)}|${fpOf(known(from))}`).digest('base64url');
  return JSON.stringify({ v: 1, t, n, p, m, ...other });
}

/** `start`: the device begins to listen and asks. `refresh`: it woke, or its network is another one. `gets`: a message, as text or in
 *  base64, `times` times, from that address. */
interface Event { after?: number; start?: true; refresh?: true; gets?: string; base64?: string; times?: number; from?: { address: string; port: number } }
interface Heard extends Case { knows?: string[]; events: Event[]; until?: number }

async function heard(long: string, { name, guards, knows = ['B', 'C'], events, until }: Heard): Promise<object> {
  const time = fakeTimers(BEGIN);
  const sockets: StillSocket[] = [];
  const urls: string[] = [];
  let drawn = 0;
  let what: object[] = [];
  const places = new Map<string, string>();
  return withChance({ bytes: () => drawnBytes(drawn++), port: OWN_PORT, socket: (made) => sockets.push(made), dialled: (url) => urls.push(url) }, async () => {
    const fps = knows.map((one) => ({ one, fp: fpOf(known(one)) }));
    const near = new Near({ clock: time as never, timers: time.timers, may: () => Promise.resolve(true), targets: () => [EVERYBODY] }, {
      long: Promise.resolve(long), self: fpOf(known('A')), known: () => fps.map(({ fp }) => fp), incoming: () => Promise.resolve(false),
      found: () => {
        for (const { one, fp } of fps) {
          urls.length = 0;
          near.way(fp)?.catch(() => undefined);
          const [url] = urls;
          if (url && places.get(one) !== url) { places.set(one, url); what.push({ place: url, of: one }); }
        }
      },
    });
    const told = (): object[] => {
      const says = sockets.flatMap(({ sent }, i) => sent.splice(0).map(({ bytes, address, port }) => ({ says: bytes.toString('utf8'), by: i === 0 ? 'the port of all' : 'a port of its own', to: { address, port } })));
      const all = [...says, ...what];
      what = [];
      return all;
    };
    /** Its sockets are there after a few turns of the machine. */
    const ready = async (): Promise<void> => { for (let i = 0; i < 20; i++) await new Promise((resolve) => { setImmediate(resolve); }); };
    try {
      let at = 0;
      const ran: object[] = [];
      const pass = (end: number): void => { while (time.step(BEGIN + end)) { const did = told(); if (did.length) ran.push({ at: time.at - BEGIN, then: did }); } time.at = BEGIN + end; };
      for (const { after = 0, start, refresh, gets, base64, times = 1, from } of events) {
        pass(at += after);
        if (start) await ready();
        if (refresh) { places.clear(); near.refresh(); }
        const bytes = gets !== undefined ? Buffer.from(gets, 'utf8') : base64 !== undefined ? Buffer.from(base64, 'base64') : undefined;
        if (bytes) for (let i = 0; i < times; i++) sockets[0]!.hears(bytes, from!);
        ran.push({ at, ...(start ? { start } : {}), ...(refresh ? { refresh } : {}), ...(gets !== undefined ? { gets } : {}), ...(base64 !== undefined ? { base64 } : {}), ...(times > 1 ? { times } : {}), ...(from ? { from } : {}), then: told() });
      }
      pass(until ?? at);
      return { name, ...(guards ? { guards } : {}), me: 'A', knows, long, port: OWN_PORT, draws: NONCES, events: ran };
    } finally { near.stop(); }
  });
}

export async function near(): Promise<object[]> {
  const long = await longOf(R.pub);
  const another = await longOf(key('S').pub);
  const from = B_AT;
  const start: Event = { start: true };
  const one = (name: string, gets: string, more: Partial<Event> = {}, guards?: Case['guards'], knows?: string[]): Heard =>
    ({ name, ...(guards ? { guards } : {}), ...(knows ? { knows } : {}), events: [start, { after: 100, gets, from, ...more }] });
  const right = word(long, 'B');
  const padded = (length: number): string => right.replace('{', `{${' '.repeat(length - right.length)}`);
  const cases: Heard[] = [
    { name: 'it asks at once and once more after a second, with the same value', events: [start], until: 10_000 },
    { name: 'it asks anew with another value when it wakes', events: [start, { after: 60_000, refresh: true }], until: 70_000 },
    { name: 'it wakes before the second question has gone out: that one does not go out any more', events: [start, { after: 400, refresh: true }], until: 5_000 },
    one('a question of a device it keeps in touch with: the answer goes back where it came from', right),
    one('the question came from a port of its own', right, { from: { address: '192.168.1.21', port: 61_000 } }, 'locked-out'),
    one('the answer to its own question', word(long, 'B', { t: 'a', n: NONCES[0] })),
    one('an answer to a question it never asked', word(long, 'B', { t: 'a' }), {}, 'stranger'),
    { name: 'an answer to the question before the last one, then one to the last', events: [start, { after: 5_000, refresh: true }, { after: 100, gets: word(long, 'B', { t: 'a', n: NONCES[0] }), from }, { after: 100, gets: word(long, 'B', { t: 'a', n: NONCES[1] }), from }] },
    one('a key it does not know', word(long, 'X'), {}, 'stranger'),
    one('a device that is out and has heard it: no longer among those it keeps in touch with', right, {}, undefined, ['C']),
    one('the check value of another My ID', word(another, 'B'), {}, 'stranger'),
    one('the check value belongs to another port', word(long, 'B', {}, { p: 50_322 })),
    one('the check value of a question, sent as an answer', word(long, 'B', { n: NONCES[0] }, { t: 'a' })),
    one('its own question comes back', word(long, 'A', { n: NONCES[0], p: OWN_PORT }), { from: { address: '192.168.1.20', port: 61_001 } }),
    one('the port 1023', word(long, 'B', { p: 1_023 })),
    one('the port 1024', word(long, 'B', { p: 1_024 })),
    one('the port 65535', word(long, 'B', { p: 65_535 })),
    one('the port 65536', word(long, 'B', { p: 65_536 })),
    one('a port that is no whole number', word(long, 'B', { p: 50_321.5 })),
    one('a port as text', word(long, 'B', {}, { p: '50321' })),
    one('512 bytes', padded(512)),
    one('513 bytes', padded(513)),
    one('a field it does not know', word(long, 'B', {}, { x: { y: 1 } })),
    one('another version', word(long, 'B', {}, { v: 2 })),
    one('no version', word(long, 'B', {}, { v: undefined })),
    one('a kind it does not know', word(long, 'B', { t: 'b' })),
    one('a value of 21 characters', word(long, 'B', { n: HIS.slice(1) })),
    one('a value of 23 characters', word(long, 'B', { n: `${HIS}A` })),
    one('a value with a character of plain base64', word(long, 'B', { n: `+${HIS.slice(1)}` })),
    one('a check value of 42 characters', right.replace(/.("\})$/, '$1')),
    one('no object', '[1,2,3]'),
    one('nothing at all', 'null'),
    one('no JSON', right.slice(0, -1)),
    { name: 'bytes that are no text', events: [start, { after: 100, base64: Buffer.from([0xff, 0xfe, 0x00, 0x7b]).toString('base64'), from }] },
    ...['10.0.0.7', '172.16.0.1', '172.31.255.254', '169.254.3.4', '127.0.0.1'].map((address) => one(`from ${address}: the own network`, right, { from: { address, port: 47_814 } })),
    one('from 203.0.113.9: outside', right, { from: { address: '203.0.113.9', port: 47_814 } }, 'stranger'),
    ...['172.15.0.1', '172.32.0.1', '192.169.1.1', '100.64.0.1'].map((address) => one(`from ${address}: outside`, right, { from: { address, port: 47_814 } })),
    one('from the port 1023', right, { from: { address: '192.168.1.21', port: 1_023 } }),
    { name: 'fifty in a second, whatever they are; the next one only in the next second', events: [start, { after: 100, gets: 'x', times: 50, from }, { gets: right, from }, { after: 899, gets: right, from }, { after: 1, gets: right, from }] },
    { name: 'the same place again is answered and is nothing new; another place is', events: [start, { after: 100, gets: right, from }, { after: 1_000, gets: right, from }, { after: 1_000, gets: word(long, 'B', { p: 50_400 }), from }, { after: 1_000, gets: word(long, 'B', { p: 50_400 }), from: { ...from, address: '192.168.1.22' } }] },
    { name: 'awake again: the place is forgotten until it is heard anew', events: [start, { after: 100, gets: right, from }, { after: 2_000, refresh: true }, { after: 100, gets: right, from }] },
    { name: 'two devices', events: [start, { after: 100, gets: right, from }, { gets: word(long, 'C', { p: 50_555 }), from: { address: '192.168.1.33', port: 47_814 } }] },
    { name: 'nobody to ask: no question at the start or when it wakes', knows: [], events: [start, { after: 5_000, refresh: true }, { after: 5_000, refresh: true }], until: 15_000 },
  ];
  const done: object[] = [];
  for (const each of cases) done.push(await heard(long, each));
  return done;
}
