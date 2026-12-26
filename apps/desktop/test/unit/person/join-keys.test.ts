// What a device that is in says before the digits are proved goes out under a key of that one talk.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { answerTalk, DigitRequest, newBox, openJson, openTalk, sealJson } from '../../../src/shared/link/index.ts';
import { newX25519 } from '../../../src/shared/link/crypto.ts';
import { MAX_ADDS, MAX_LINKS, noticeFor } from '../../../src/shared/person/index.ts';
import type { Talk } from '../../../src/runtime/devices/rendezvous/talk.ts';
import { LONG, SealedTalk, type Word } from '../../../src/runtime/person/join/sealed.ts';
import { goneOf } from '../../../src/runtime/person/join/told.ts';
import { againText, VERSION } from '../../../src/runtime/person/join/words.ts';
import { first, holds, someKey, talks, type DeskRig } from './join-rig.ts';
import { until } from './homes.ts';
import { joins, pc } from './pcs.ts';
import { add, key, listOf, open, remove } from './people.ts';

/** The first bytes of the key stream: the sealed text against the plain one. */
function stream(sealed: string, word: unknown): string {
  const [frame, plain] = [Buffer.from(sealed, 'base64url'), Buffer.from(JSON.stringify(word))];
  const text = frame.subarray(frame.length - 16 - plain.length, -16);
  return Buffer.from(plain.subarray(0, 16).map((byte, at) => byte ^ text[at]!)).toString('hex');
}

/** Ends of the new device, as many as the test wants. */
async function ends(rig: DeskRig) {
  const eph = await newX25519();
  return () => openTalk(rig.box.pub, { x25519: async () => eph, bytes: () => { throw new Error('it draws nothing else'); } });
}

/** The sealed words that come out of the desk for this first word, as the server sees them. */
function handsOver(rig: DeskRig, sent: { e: string; c: string; address?: string }): { talk: Talk; said: string[] } {
  const [mine, theirs] = talks();
  const said: string[] = [];
  mine.hear({ word: (sealed) => { said.push(sealed as string); }, end: () => {} });
  rig.desk.hear({ talk: theirs, ...sent });
  return { talk: mine, said };
}
const one = (said: string[]): Promise<string> => until('a word', () => said[0]);

test('two answers with the list, and it grew in between: every talk has keys of its own', async (t) => {
  const rig = await first(t);
  const phone = await pc(t, 'phone');
  assert.equal(await joins(phone, rig.pc), 'in');
  const end = await ends(rig);
  const { e, cipher } = await end();
  const sig = phone.speaker.sign(Buffer.from(againText(rig.root, rig.pc.me, phone.me, e)), 'now');
  const sent = { e, c: await sealJson(cipher, { v: VERSION, kind: 'phone', again: { key: phone.me, sig } }) };
  const before = await one(handsOver(rig, sent).said);
  assert.equal(await joins(await pc(t, 'tablet'), rig.pc), 'in');
  const after = await one(handsOver(rig, sent).said);
  const words = [await openJson((await end()).cipher, before), await openJson((await end()).cipher, after)] as { list: unknown[] }[];
  assert.deepEqual(words.map(({ list }) => list.length), [2, 3]);
  assert.notEqual(stream(before, words[0]), stream(after, words[1]));
});

test('a request that comes by the other way as well: every talk has keys of its own', async (t) => {
  const rig = await first(t);
  const end = await ends(rig);
  const { e, cipher } = await end();
  const mine = someKey();
  const { ask } = await new DigitRequest({ digits: '00', root: rig.root, key: mine }).to(rig.pc.me);
  const sent = { e, c: await sealJson(cipher, { v: VERSION, kind: 'phone', ask }) };
  const far = handsOver(rig, sent);
  await holds(rig, 1);
  far.talk.say(await sealJson(cipher, { t: 'gone', key: mine }));
  const gone = await one(far.said);
  const near = handsOver(rig, { ...sent, address: '192.0.2.7' });
  await until('it moved', () => far.talk.over);
  void rig.desk.enter('00');
  const answer = await one(near.said);
  const words = [await openJson((await end()).cipher, gone), await openJson((await end()).cipher, answer)] as { t: string }[];
  assert.deepEqual(words.map((word) => word.t), ['gone', 'answer']);
  assert.notEqual(stream(gone, words[0]), stream(answer, words[1]));
});

test('the longest words the device that is in can begin with fit one frame of the server, and arrive whole', async () => {
  const A_FRAME = 15_000; // services/remote-relay/src/asks.ts
  const root = key('R');
  const row = Array.from({ length: MAX_LINKS }, (_, i) => key(`row ${i}`));
  const chain = [open(root, row[0]!), ...row.slice(1).map((next, i) => add(root, row[i]!, next))];
  const full = [...chain, ...Array.from({ length: MAX_ADDS - chain.length + 1 }, (_, i) => add(root, row[0]!, key(`one more ${i}`)))];
  const last = row.at(-1)!;
  const without = listOf([...chain, remove(root, row.at(-2)!, [last])]);
  const card = { name: '\u{1f4bb}'.repeat(60), kind: 'pc' };
  const words: Word[] = [{ t: 'list', list: listOf(full), card }, { t: 'notice', notice: noticeFor(without, last.pub) }, { t: 'gone', list: goneOf(without, last.pub) }];
  for (const word of words) {
    const box = await newBox();
    const { e, cipher } = await openTalk(box.pub);
    const [mine, theirs] = talks();
    const frames: number[] = [];
    const say = theirs.say.bind(theirs);
    theirs.say = (sealed) => { frames.push((sealed as string).length); say(sealed); };
    const newer = new SealedTalk(mine, cipher);
    newer.expect(LONG);
    let came: Word | undefined;
    newer.hear({ word: (one) => { came = one; }, end: () => {} });
    new SealedTalk(theirs, (await answerTalk(box, e))!).say(word);
    assert.deepEqual(await until(`all of ${String(word.t)}`, () => came), JSON.parse(JSON.stringify(word)));
    assert.ok(frames.length > 1, 'it goes in parts, or this shows nothing');
    assert.ok(Math.max(...frames) <= A_FRAME, `${String(word.t)}: ${Math.max(...frames)}`);
  }
});
