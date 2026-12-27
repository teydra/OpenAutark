// The groups `sealed`, `code` and `near` of person-join.ts: the words of a join as they are sealed, the text of a scanned code, and
// how a new device finds the others on its own network.
// Owns: these cases. Never: a rule; how a whole talk goes (person-join-talks.ts).

import { createHash } from 'node:crypto';
import { hereFor, mayAsk, nearFor } from '../../src/runtime/person/join/near-ask.ts';
import { SealedTalk } from '../../src/runtime/person/join/sealed.ts';
import { Talk } from '../../src/runtime/devices/rendezvous/talk.ts';
import { answerTalk, CounterCipher, fromSender, openTalk, sealJson } from '../../src/shared/link/index.ts';
import { longOf, personNumberOf, readScan, scanText } from '../../src/shared/person/index.ts';
import { withChance, type StillSocket } from './fixed-chance.ts';
import { boxOf, hexOf, sha, type Word } from './person-join-base.ts';
import { known, type Guards } from './person-line-base.ts';
import { counted, settle } from './person-line-links.ts';
import { fixedFresh } from './proof.ts';
import { fakeTimers } from '../unit/person/timers.ts';

// ---------------------------------------------------------------- sealed

/** `{ times, of }` in a word stands for that letter so many times. */
const long = (times: number, of = 'x'): { times: number; of: string } => ({ times, of });
const whole = (word: Word): Word => JSON.parse(JSON.stringify(word), (_, value: unknown) => {
  const { times, of } = (value ?? {}) as { times?: number; of?: string };
  return typeof times === 'number' && typeof of === 'string' ? of.repeat(times) : value;
}) as Word;
/** A long one by its length and its SHA-256. */
const shortly = (c: string): string | object => (c.length <= 700 ? c : { length: c.length, sha256: hexOf(new Uint8Array(sha256(c))) });
const sha256 = (text: string): Buffer => createHash('sha256').update(text).digest();

/** What can happen to a word on its way. The first word of the older device begins with the 32 bytes `r`. */
const WAYS = {
  'a changed byte': (bytes: Buffer) => { bytes[5]! ^= 1; return bytes; },
  'r is a byte short': (bytes: Buffer) => bytes.subarray(1),
  'r in front of it': (bytes: Buffer) => Buffer.concat([SEALED_R, bytes]),
};

/** What a case does on one side of a talk, and what comes of it. */
interface SealedSide {
  /** This side says a word. */
  says(word: Word): Promise<void>;
  /** The other side's next word comes, with something done to it on the way. `without r`: said by one that knows of none. */
  gets(word: unknown, how?: keyof typeof WAYS | 'left out' | 'without r'): Promise<void>;
  /** What came before, once more. */
  repeats(): Promise<void>;
  /** A text that is no sealed word. */
  junk(c: string | { times: number; of: string }): Promise<void>;
  /** Both sides use the keys of the proof now; `only`: this side alone. */
  changes(only?: true): Promise<void>;
  most(most: number): Promise<void>;
}

async function sealedCase(name: string, side: 'new' | 'old', work: (own: SealedSide) => Promise<void>, guards?: Guards): Promise<object> {
  return counted(async () => {
    const box = await boxOf('A');
    const { e, cipher: ofNew } = await openTalk(box.pub, fixedFresh(SEALED_E));
    const ofOld = (await answerTalk(box, e, fixedFresh(SEALED_E, SEALED_R)))!;
    const [mine, other] = side === 'new' ? [ofNew, ofOld] : [ofOld, ofNew];
    let theirs = other;
    let out: object[] = [];
    const steps: object[] = [];
    const talk = new Talk({ say: (c) => out.push({ c: shortly(c) }), end: (code) => out.push({ ends: code ?? null }) });
    const sealed = new SealedTalk(talk, mine);
    sealed.hear({ word: (word) => { const text = JSON.stringify(word); out.push({ hears: text.length > 700 ? { length: text.length, sha256: hexOf(sha256(text)) } : word }); }, end: () => {} });
    const step = async (given: object, act: () => void): Promise<void> => { act(); await settle(); steps.push({ ...given, ...(out.length ? { out } : {}) }); out = []; };
    let last = '';
    const comes = (given: object, c: string): Promise<void> => step({ ...given, c: shortly(c) }, () => talk.came(last = c));
    await work({
      says: (word) => step({ says: word }, () => sealed.say(whole(word))),
      gets: async (word, how) => {
        const cipher = how === 'without r' ? (await fromSender(box, e, 'wf-my-id-ask-v1'))! : theirs;
        const c = await sealJson(cipher, typeof word === 'object' && word !== null && !Array.isArray(word) ? whole(word as Word) : word);
        if (how === 'left out') { steps.push({ gets: word, how }); return; }
        await comes({ gets: word, ...(how ? { how } : {}) }, how && how !== 'without r' ? WAYS[how](Buffer.from(c, 'base64url')).toString('base64url') : c);
      },
      repeats: () => comes({ repeats: true }, last),
      junk: (c) => step({ comes: c }, () => talk.came(typeof c === 'string' ? c : c.of.repeat(c.times))),
      changes: (only) => step({ changes: true, ...(only ? { only } : {}) }, () => {
        const both = side === 'new' ? [TO_OLD, TO_NEW] as const : [TO_NEW, TO_OLD] as const;
        sealed.next(new CounterCipher(both[0], both[1]));
        if (!only) theirs = new CounterCipher(both[1], both[0]);
      }),
      most: (most) => step({ most }, () => sealed.expect(most)),
    });
    return { name, ...(guards ? { guards } : {}), side, steps };
  });
}
const SEALED_E = sha('X25519 of the sealed words');
const SEALED_R = sha('r of the sealed words');
const TO_OLD = new Uint8Array(sha('key to the old device'));
const TO_NEW = new Uint8Array(sha('key to the new device'));

export async function sealed(): Promise<{ keys: object; cases: object[] }> {
  const card = { name: 'New phone', kind: 'phone' };
  const { e } = await openTalk((await boxOf('A')).pub, fixedFresh(SEALED_E));
  const K = known('K').pub;
  const ask = { v: 1, kind: 'phone', ask: { key: K, request: sha('some request').subarray(0, 16).toString('base64url'), y: sha('some y').toString('base64url') } };
  const answer = { t: 'answer', answer: { y: sha('other y').toString('base64url'), proof: sha('some proof').toString('base64url') } };
  const end = { t: 'end', end: { proof: sha('other proof').toString('base64url') } };
  const join = { t: 'join', sig: Buffer.concat([sha('sig 1'), sha('sig 2')]).toString('base64url'), card };
  const list = { t: 'list', list: long(20_000), card };
  const cases = [
    await sealedCase('the first words, and the first after the change of keys, as the new device', 'new', async (own) => {
      await own.says(ask); await own.gets({ t: 'here' }); await own.gets(answer); await own.says(end); await own.changes(); await own.says(join); await own.gets({ t: 'list', list: [], card });
    }),
    await sealedCase('the first words, and the first after the change of keys, as the older device', 'old', async (own) => {
      await own.gets(ask); await own.says({ t: 'here' }); await own.says(answer); await own.gets(end); await own.changes(); await own.gets(join); await own.says({ t: 'list', list: [], card });
    }),
    await sealedCase('letters outside ASCII stay as they are, and none is a sign of its own', 'new', async (own) => {
      await own.says({ t: 'join', card: { name: 'Zoë’s 手机 📱 "a\\b"' } }); await own.gets({ t: 'list', card: { name: 'é/ä' } });
    }),
    await sealedCase('a word of 7,000 letters goes whole', 'new', (own) => own.says({ t: long(7_000 - '{"t":""}'.length) })),
    await sealedCase('one letter more and it goes in two parts', 'new', (own) => own.says({ t: long(7_001 - '{"t":""}'.length) })),
    await sealedCase('a list goes in parts, and the next word goes on counting', 'old', async (own) => { await own.says(list); await own.says({ t: 'unknown' }); }),
    await sealedCase('a word in parts is heard once, as one', 'new', async (own) => {
      await own.gets({ part: '{"t":"no' }); await own.gets({ part: 'tice","notice":' }); await own.gets({ part: '{"n":1}}', last: true }); await own.gets({ t: 'unknown' });
    }),
    await sealedCase('a list of 20,000 letters is heard after the limit was raised for it', 'new', async (own) => {
      const text = JSON.stringify({ t: 'list', list: '' });
      await own.most(420_000);
      await own.gets({ part: `${text.slice(0, -2)}xxx` }); await own.gets({ part: long(7_000) }); await own.gets({ part: long(7_000) }); await own.gets({ part: long(5_997) }); await own.gets({ part: '"}', last: true });
    }, 'locked-out'),
    await sealedCase('parts that come to exactly 7,000 letters are heard', 'old', async (own) => { await own.gets({ part: '{"t":"' }); await own.gets({ part: long(6_992) }); await own.gets({ part: '"}', last: true }); }),
    await sealedCase('parts that come to more than 7,000 letters end it', 'old', async (own) => { await own.gets({ part: '{"t":"' }); await own.gets({ part: long(6_993) }); await own.gets({ part: '"}', last: true }); }, 'stranger'),
    await sealedCase('a whole word between two parts ends it', 'old', async (own) => { await own.gets({ part: '{"t":' }); await own.gets({ t: 'join' }); }),
    await sealedCase('parts that are no word together end it', 'old', async (own) => { await own.gets({ part: '{"t":' }); await own.gets({ part: 'x', last: true }); }),
    await sealedCase('a word that is a list ends it', 'old', (own) => own.gets([1])),
    await sealedCase('a word that is a number ends it', 'old', (own) => own.gets(5)),
    await sealedCase('a changed byte ends it, and what comes afterwards is not heard', 'old', async (own) => { await own.gets(ask); await own.gets(end, 'a changed byte'); await own.gets(join); }, 'stranger'),
    await sealedCase('the same word twice ends it: its counter was used', 'old', async (own) => { await own.gets(ask); await own.repeats(); }, 'stranger'),
    await sealedCase('a word that is missing ends it with the next one', 'new', async (own) => { await own.gets({ t: 'here' }, 'left out'); await own.gets(answer); }, 'stranger'),
    await sealedCase('after the change of keys a word under the first keys ends it', 'old', async (own) => { await own.gets(ask); await own.changes(true); await own.gets(join); }, 'stranger'),
    await sealedCase('the first word of the older device without r ends it', 'new', (own) => own.gets(answer, 'without r'), 'stranger'),
    await sealedCase('its r with a changed byte ends it', 'new', async (own) => { await own.gets({ t: 'here' }, 'a changed byte'); await own.gets(answer); }, 'stranger'),
    await sealedCase('its r one byte short ends it', 'new', (own) => own.gets({ t: 'here' }, 'r is a byte short')),
    await sealedCase('its first word is no base64url', 'new', (own) => own.junk('not a word!')),
    await sealedCase('fewer than 48 bytes are no first word of it', 'new', (own) => own.junk(long(63, 'A'))),
    await sealedCase('r stands in front of its first word alone', 'new', async (own) => { await own.gets({ t: 'here' }); await own.gets(answer, 'r in front of it'); }),
    await sealedCase('fewer than 16 bytes are no word', 'old', (own) => own.junk('AAAAAAAAAAAAAAAAAAAA')),
    await sealedCase('what is no base64url is no word', 'old', (own) => own.junk('not a word!')),
    await sealedCase('a sealed text of more than 22,000 letters is not opened', 'old', (own) => own.junk(long(22_001, 'A'))),
  ];
  return { keys: { box: 'A', x25519: hexOf(SEALED_E), e, r: hexOf(SEALED_R), toOld: hexOf(TO_OLD), toNew: hexOf(TO_NEW) }, cases };
}

// ---------------------------------------------------------------- code

const START = 'https://openautark.com/my-id/#id1.';
export async function code(): Promise<object[]> {
  const number = '012345679';
  const device = Array.from({ length: 32 }, (_, i) => i.toString(16).padStart(2, '0')).join('');
  const value = Uint8Array.from({ length: 16 }, (_, i) => 0xf0 + i);
  const at = ['192.168.1.20:47815', '10.0.0.7:1024'];
  const text = scanText({ number, device, value, at });
  const inside = Buffer.from(text.slice(START.length, -3), 'base64url');
  const of = (bytes: Uint8Array): string => `${START}${Buffer.from(bytes).toString('base64url')}.id`;
  const bytes = (change: (bytes: Buffer) => void): string => { const copy = Buffer.from(inside); change(copy); return of(copy); };
  const places = (...ports: number[]): Buffer => Buffer.concat([inside.subarray(0, 53), ...ports.map((port, i) => Buffer.from([10, 0, 0, i + 1, port >> 8, port & 255]))]);
  const reads = (name: string, given: string, guards?: Guards): object => {
    const is = readScan(given);
    return { name, ...(guards ? { guards } : {}), text: given, reads: is ? { ...is, value: hexOf(is.value) } : null };
  };
  const makes = (name: string, to: { number: string; device: string; value: Uint8Array; at: string[] }): object => ({ name, makes: { ...to, value: hexOf(to.value) }, text: scanText(to) });
  // One byte more than a place, and the last letter of the text holds bits that no byte takes: a second spelling of the same bytes.
  const loose = scanText({ number, device, value, at: [] });
  const twin = `${loose.slice(0, -4)}${String.fromCharCode(loose.charCodeAt(loose.length - 4) + 1)}.id`;
  if (Buffer.compare(Buffer.from(loose.slice(START.length, -3), 'base64url'), Buffer.from(twin.slice(START.length, -3), 'base64url')) !== 0) throw new Error('the second spelling says something else');
  const company = 'https://openautark.com/#oa1.eyJ2IjoxfQ.oa';
  return [
    makes('the code of line.md 8.5', { number, device, value, at }),
    makes('a code without a place', { number, device, value, at: [] }),
    makes('of four places the first three are taken', { number, device, value, at: ['10.0.0.1:1024', '10.0.0.2:1024', '10.0.0.3:65535', '10.0.0.4:1024'] }),
    makes('a place with a port under 1024 or an address that is none is left out', { number, device, value, at: ['10.0.0.1:1023', '10.0.0.256:2000', '[fe80::1]:2000', '10.0.0.2:2000'] }),
    reads('the code of line.md 8.5 is read', text),
    reads('a code without a place is read', loose),
    reads('three places are read', of(places(1024, 47_815, 65_535))),
    reads('four places are no code', of(places(1024, 1025, 1026, 1027))),
    reads('a port of 1023 is no code', of(places(1023))),
    reads('a number with a wrong check digit is no code', bytes((copy) => { copy[4]! ^= 1; }), 'stranger'),
    reads('a number of ten digits is no code', bytes((copy) => { copy.writeUInt32BE(1_000_000_000, 1); })),
    reads('version 2 is no code for this app', bytes((copy) => { copy[0] = 2; })),
    reads('one byte more is no code', of(Buffer.concat([inside, Buffer.alloc(1)]))),
    reads('one byte less is no code', of(inside.subarray(0, -1))),
    reads('a value cut off is no code', of(inside.subarray(0, 52))),
    reads('a second spelling of the same bytes is no code', twin),
    reads('the letters of plain base64 are no code', START + text.slice(START.length).replaceAll('-', '+').replaceAll('_', '/')),
    reads('201 letters are no code', `${START}${'A'.repeat(201 - START.length - 3)}.id`),
    reads('a space at the end is no code', `${text} `),
    reads('something behind it is no code', `${text}/x`),
    reads('another website is no code', text.replace('openautark.com', 'openautark.example')),
    reads('without https it is no code', text.replace('https', 'http')),
    reads('capitals in the address are no code', text.replace('openautark', 'OpenAutark')),
    reads('the code of a company is no code of a My ID', company),
    reads('nine digits are no code', number),
    reads('an empty text is no code', ''),
    reads('a number with the highest bit set is no code', bytes((copy) => { copy[1]! |= 0x80; })),
    reads('a newline and a space in front are no code', `\n ${text}`),
    reads('= at the end of the inner text is no code', `${loose.slice(0, -3)}=.id`),
    reads('the code twice is no code', `${loose}${loose}`),
    reads('only the start and the end are no code', `${START}.id`),
  ];
}

// ---------------------------------------------------------------- near

export async function near(): Promise<{ asks: object; answers: object[]; calls: object[] }> {
  const number = await personNumberOf(await longOf(known('R').pub));
  const other = await personNumberOf(await longOf(known('R2').pub));
  const time = fakeTimers(0);
  const sockets: StillSocket[] = [];
  const calls: string[] = [];
  let drawn = 0;
  const steps: object[] = [];
  let heard = '';
  await counted(() => withChance({ bytes: (size) => sha(`own network, n ${drawn++}`).subarray(0, size), socket: (made) => sockets.push(made), dialled: (url) => calls.push(url) }, async () => {
    const work = nearFor({ number, at: ['192.168.1.9:50000', '8.8.8.8:50000'] }, { timers: time.timers, may: async () => true, targets: () => ['255.255.255.255', '192.168.1.255'], port: 47_814 }, () => {});
    const write = (given: object = {}): void => {
      const says = sockets.flatMap(({ sent }) => sent.splice(0).map(({ bytes, address, port }) => ({ says: bytes.toString('utf8'), to: { address, port } })));
      if (says[0]) heard = says[0].says;
      const to = calls.splice(0);
      steps.push({ at: time.at, ...given, ...(says.length || to.length ? { out: { ...(says.length ? { says } : {}), ...(to.length ? { calls: to } : {}) } } : {}) });
    };
    const hears = async (at: number, message: object | Buffer, address = '192.168.1.20', port = 47_814): Promise<void> => {
      time.at = at;
      const bytes = Buffer.isBuffer(message) ? message : Buffer.from(JSON.stringify(message));
      sockets[0]!.hears(bytes, { address, port });
      await settle();
      write({ hears: bytes.toString('utf8'), from: { address, port } });
    };
    await settle();
    write({ number, places: ['192.168.1.9:50000', '8.8.8.8:50000'] });
    const good = hereFor(Buffer.from(heard), () => number, 50_001)!;
    await hears(200, good);
    await hears(210, good);
    await hears(300, { ...JSON.parse(good.toString('utf8')) as object, p: 50_002 }, '192.168.1.21');
    await hears(310, hereFor(Buffer.from(heard), () => number, 1_023)!, '192.168.1.22');
    await hears(320, hereFor(Buffer.from(heard), () => number, 50_003)!, '8.8.4.4');
    await hears(330, Buffer.from(JSON.stringify({ ...JSON.parse(good.toString('utf8')) as object, more: 'x'.repeat(400) })), '192.168.1.23');
    for (let i = 0; i < 7; i++) await hears(400 + i, hereFor(Buffer.from(heard), () => number, 50_010 + i)!, `192.168.1.${30 + i}`);
    while (time.step(3_000)) { await settle(); write(); }
    time.at = 3_000;
    while (time.step(10_000)) await settle();
    await work;
  }));

  const n = sha('own network, a question').subarray(0, 16).toString('base64url');
  const w = JSON.parse(heard) as { n: string; m: string };
  const asks = (name: string, message: object | string, mine: string | null = number, guards?: Guards): object => {
    const text = typeof message === 'string' ? message : JSON.stringify(message);
    const is = hereFor(Buffer.from(text), () => mine ?? undefined, 47_815);
    return { name, ...(guards ? { guards } : {}), number: mine, port: 47_815, hears: text, answers: is ? is.toString('utf8') : null };
  };
  const url = new URL(steps.map((step) => (step as { out?: { calls?: string[] } }).out?.calls?.[0]).find((one) => one !== undefined)!);
  const path = `${url.pathname}${url.search}`;
  const calling = (name: string, to: string, mine: string | null = number, guards?: Guards): object => ({ name, ...(guards ? { guards } : {}), number: mine, call: to, opens: mayAsk(to, mine ?? undefined) });
  return {
    asks: { name: 'the new device asks on its own network and calls who answers', steps },
    answers: [
      asks('a question for this number is answered', w),
      asks('a question for another number is not', w, other),
      asks('without a number nothing is answered', w, null),
      asks('a check value that belongs to another question', { ...w, n }, number, 'stranger'),
      asks('no check value', { v: 1, t: 'w', n: w.n }),
      asks('version 2', { ...w, v: 2 }),
      asks('an answer is no question', { ...w, t: 'h' }),
      asks('a question with 21 letters in n', { ...w, n: w.n.slice(1) }),
      asks('no JSON', 'hello'),
    ],
    calls: [
      calling('the call with the right check value', path),
      calling('the same for a device with another number', path, other, 'stranger'),
      calling('a device without a number', path, null),
      calling('a check value that belongs to another n', path.replace(/n=[\w-]{22}/, `n=${n}`), number, 'stranger'),
      calling('no check value', path.replace(/&m=.*/, '')),
      calling('201 letters', `${path}&x=${'x'.repeat(201 - path.length - 3)}`),
      calling('200 letters', `${path}&x=${'x'.repeat(200 - path.length - 3)}`),
    ],
  };
}
