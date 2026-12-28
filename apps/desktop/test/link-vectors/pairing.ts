// Three whole pairings with every step between (28.12.2026): a phone becomes its owner's device by the number and four digits, two
// persons become friends by the QR, a phone joins a company by the join code. `node test/link-vectors/pairing.ts` writes
// proof-v2.json, read by test/unit/link/pairing.test.ts and by the apps for Android and iPhone.
// Bytes are hex; what stands in a message, a word or a signed text is written as it is there (`q` hex, the rest base64url without padding).
// - keys       the Ed25519 keys by name: seed (hex) and public key (base64url)
// - ceremonies `began`   place, the root of the first messages, and what the asker looks for (`sought`)
//              `reply`   the X25519 secrets of the two reply keys (as drawn, not clamped); rk and ak are their public keys
//              `asks`, `takes`  the two messages without v, m, f, ts; they run under `began`, all words under `talk`
//              `steps`   CPace from the secret to the proofs: channel, the generator's string, hash and point, the scalars, the
//                        points, the shared point, the taker's associated data, the 64 bytes of the session, the MAC key, both
//                        proofs and `join`
//              `signed`  every text and its signature, by the key with that name
//              `words`   what goes over the talk root, in this order; `from` says who speaks. The JSON is one way to write it
//              `grant`   (company) what is sealed, the key it is sealed with, and its nonce
// - wrong      words that must not be taken: `in` the ceremony, `word` in place of its own one, `no` the check that says so first.
//              `sought` stands there when the asker looks for something else
// - digits     `digits` on the asker's side and those of the ceremony on the taker's, all else as in `in`: `askerY` and `takerY` are what goes
//              over, `takerProofSent` is the proof the taker sends for them, `takerProofExpected` the one the asker works out: `no` is
//              `proof`. In the second one `takerY` is no point to work with: `no` is `point`, said to the other side like a wrong proof
// Owns: the inputs and how they are run. Never: changes the code it runs.

import { b64url, concat, fromB64url, fromUtf8, hex, utf8, type Bytes } from '../../src/shared/bytes.ts';
import { bindOf, certText, companyIdOf, newCompanyIdOf, sealGrant } from '../../src/shared/company/index.ts';
import { generator, generatorString, lvCat } from '../../src/shared/link/cpace.ts';
import { aesKey, fingerprint, hkdf, openWith, sha512, x25519, x25519FromSeed } from '../../src/shared/link/crypto.ts';
import { readWord, writeMessage, writeWord, type DeviceKind, type FriendNote, type Want, type Word } from '../../src/shared/link/find/messages.ts';
import { codeRoot, numberRoot, qrRoot, talkRoot, type Meeting } from '../../src/shared/link/find/roots.ts';
import {
  addOf, addText, channelOf, checkDone, checkMine, checkWho, codeParts, concludeOf, digitsSecret, friendText, joinText, pointOf, proofHolds, signedText,
  type Done, type Mine, type Sought, type Talk, type Taker, type Who, type Wrong,
} from '../../src/shared/link/typed/proof.ts';
import type { Entry } from '../../src/shared/person/entries.ts';
import { chainOf } from '../../src/shared/person/list.ts';
import { longOf, personNumberOf } from '../../src/shared/person/proof.ts';
import { add, key, open, remove, verify, type Key } from '../unit/person/people.ts';
import { bytes, headOf, vectorFile } from './fixed.ts';

const must = (holds: boolean, what: string): void => { if (!holds) throw new Error(`the case is not what it says: ${what}`); };

const [root, first, pc, phone] = ['root', 'first', 'pc', 'phone'].map(key) as [Key, Key, Key, Key];
const [friendRoot, friend] = [key('friend root'), key('friend')];
const [company, desk, guest] = [key('company'), key('desk'), key('guest')];
const mine: Entry[] = [open(root, first), add(root, first, pc)];

const devOf = (name: string, kind: DeviceKind, of: Key, addresses: string[] = []) => ({ id: `dev_${hex(bytes(name, 8))}`, name, kind, pub: of.pub, addresses });
const signed = (by: Key, text: string) => ({ by: by.name, text, signature: by.sign(text) });
type Signed = ReturnType<typeof signed>;

interface Plan {
  want: Want; kind: DeviceKind; place: string; secret: Bytes; shown: object; began: Meeting;
  asker: Key; taker: Key; takerId: Key; chain: Who['chain'];
}
interface Run { on: { q: string; rk: string; ak: string; want: Want }; talk: Talk; taker: Taker; join: string; session: Awaited<ReturnType<typeof concludeOf>>; askerY: string; takerY: string; soughtHere: Sought }

async function soughtOf(id: string, by: string, want: Want) {
  return {
    number: want === 'company' ? await newCompanyIdOf(id) : await personNumberOf(await longOf(id)),
    ...(want === 'company' ? { olderNumber: await companyIdOf(id) } : {}),
    fingerprint: await fingerprint(fromB64url(by)),
    bind: want === 'company' ? hex(await bindOf(id, by)) : undefined,
  };
}
const soughtBy = (all: Awaited<ReturnType<typeof soughtOf>>, place: string): Sought =>
  place === 'qr' ? { fingerprint: Uint8Array.from(Buffer.from(all.fingerprint, 'hex')) } : place === 'code' ? { bind: Uint8Array.from(Buffer.from(all.bind!, 'hex')) } : { number: all.number };

async function run(plan: Plan) {
  const { want, kind, place, secret, asker, taker } = plan;
  const [askerReply, takerReply, askerScalar, takerScalar] = ['asker reply', 'taker reply', 'asker scalar', 'taker scalar'].map((name) => bytes(`${want} ${name}`, 32)) as [Bytes, Bytes, Bytes, Bytes];
  const [reply, answer] = [await x25519FromSeed(askerReply), await x25519FromSeed(takerReply)];
  const q = bytes(`${want} q`, 16);
  const talk: Talk = { q, rk: reply.pub, ak: answer.pub, kind, want, place };
  const on = { q: hex(q), rk: b64url(talk.rk), ak: b64url(talk.ak), want };
  const meeting = await talkRoot(answer.privateKey, reply.pub, q, plan.began);
  must(hex(meeting.root) === hex((await talkRoot(reply.privateKey, answer.pub, q, plan.began)).root), 'one talk');

  const [x, y] = [await x25519FromSeed(askerScalar), await x25519FromSeed(takerScalar)];
  const [askerY, takerY] = [await pointOf(secret, talk, x), await pointOf(secret, talk, y)];
  const id: Taker = { id: plan.takerId.pub, key: taker.pub };
  const session = await concludeOf(talk, x, askerY, takerY, 'asker', id);
  const other = await concludeOf(talk, y, askerY, takerY, 'taker', id);
  must(hex(session.session) === hex(other.session) && session.join === other.join, 'both sides have one session');
  const channel = channelOf(talk);
  const text = generatorString(secret, channel, q);
  const steps = {
    secret: hex(secret), channel: hex(channel), generatorString: hex(text), generatorHash: hex((await sha512(text)).slice(0, 32)), generator: hex(await generator(secret, channel, q)),
    askerScalar: hex(askerScalar), askerY: hex(askerY), takerScalar: hex(takerScalar), takerY: hex(takerY), shared: hex(await x25519(x.privateKey, takerY)),
    takerData: hex(lvCat(fromB64url(id.id), fromB64url(id.key))), session: hex(session.session), macKey: hex(await sha512(concat(utf8('CPaceMac'), q, session.session))),
    askerProof: hex(session.askerProof), takerProof: hex(session.takerProof), join: session.join,
  };
  const sought = await soughtOf(id.id, id.key, want);
  const known: Run = { on, talk, taker: id, join: session.join, session, askerY: b64url(askerY), takerY: b64url(takerY), soughtHere: soughtBy(sought, place) };

  const whoSigned = signed(taker, signedText('who', on.q, on.rk, on.ak, known.takerY));
  const mineSigned = signed(asker, signedText('mine', on.q, on.rk, on.ak, known.askerY));
  const who: Who = { w: 'who', y: known.takerY, proof: b64url(session.takerProof), id: id.id, key: id.key, sig: whoSigned.signature, chain: plan.chain };
  const said = await rest(plan, known, { proof: b64url(session.askerProof), key: asker.pub, sig: mineSigned.signature });

  const read = (word: Word) => { must(JSON.stringify(readWord(writeWord(word))) === fromUtf8(writeWord(word)), `the word ${word.w} is read as written`); return { ...word }; };
  must(await checkWho(who, { ...on, sought: known.soughtHere }, verify) === undefined && proofHolds(session.takerProof, who.proof), `${want}: who`);
  must(checkMine(said.mine, { ...on, y: known.askerY, taker: id, session }, verify) === undefined, `${want}: mine`);
  must(checkDone(said.done, { want, taker: id, me: asker.pub, ...(said.mine.id ? { myId: said.mine.id } : {}), join: session.join }, verify) === undefined, `${want}: done`);
  const asks = { t: 'ask', q: on.q, rk: on.rk, kind, want } as const;
  const takes = { t: 'take', q: on.q, ak: on.ak } as const;
  for (const body of [asks, takes]) writeMessage({ v: 1, m: hex(bytes('m', 8)), f: hex(bytes('f', 8)), ts: 0, ...body });

  return {
    known, who, mine: said.mine, done: said.done,
    shown: {
      want, kind, asker: asker.name, taker: taker.name,
      began: { place, ...plan.shown, root: hex(plan.began.root), relayPlace: hex(plan.began.place), sought },
      reply: { asker: hex(askerReply), taker: hex(takerReply) }, asks, takes,
      talk: { root: hex(meeting.root), relayPlace: hex(meeting.place) },
      steps,
      signed: { who: whoSigned, mine: mineSigned, ...said.signed },
      words: [
        { from: 'asker', word: read({ w: 'point', y: known.askerY }) }, { from: 'taker', word: read(who) }, { from: 'asker', word: read(said.mine) }, { from: 'taker', word: read(said.done) },
        ...(said.back ? [{ from: 'asker', word: read(said.back) }] : []),
      ],
      ...(said.grant ? { grant: said.grant } : {}),
    },
  };
}

/** What differs between the three: the asker's `mine` and the taker's `done`. */
async function rest(plan: Plan, run: Run, proved: Pick<Mine, 'proof' | 'key' | 'sig'>): Promise<{ mine: Mine; done: Done; back?: Done; signed: Record<string, Signed>; grant?: object }> {
  const { asker, taker } = plan;
  if (plan.want === 'device') {
    const joins = signed(asker, joinText(run.taker.id, taker.pub, asker.pub, run.join));
    const adds = signed(taker, addText(run.taker.id, taker.pub, asker.pub, run.join));
    return {
      mine: { w: 'mine', ...proved, joinSig: joins.signature, dev: devOf('Phone', 'phone', asker) },
      done: { w: 'done', name: 'J\u00f6rg', dev: devOf('PC', 'pc', taker, ['http://192.168.1.20:47812']), list: [...mine, addOf(run.taker, asker.pub, run.join, adds.signature, joins.signature)] as unknown as Who['chain'] },
      signed: { join: joins, add: adds },
    };
  }
  if (plan.want === 'person') {
    const note = (by: Key, me: string, them: string): [Signed, FriendNote] => { const one = signed(by, friendText(me, them, by.pub)); return [one, { me, them, by: by.pub, signed: one.signature }]; };
    const [takerSigned, takerNote] = note(taker, run.taker.id, friendRoot.pub);
    const [askerSigned, askerNote] = note(asker, friendRoot.pub, run.taker.id);
    must(checkDone({ w: 'done', note: askerNote }, { want: 'person', taker: { id: friendRoot.pub, key: asker.pub }, me: taker.pub, myId: run.taker.id, join: '' }, verify) === undefined, 'the note back');
    return {
      mine: { w: 'mine', ...proved, name: 'Mia', id: friendRoot.pub, chain: [open(friendRoot, asker)] as unknown as Who['chain'] },
      done: { w: 'done', name: 'J\u00f6rg', note: takerNote }, back: { w: 'done', note: askerNote }, signed: { note: takerSigned, noteBack: askerSigned },
    };
  }
  const grant = { example: 'what applyGrant reads today; here only its bytes count' };
  const sealed = await sealGrant(run.session.session, run.talk.q, grant);
  const grantKey = await hkdf(run.session.session, run.talk.q, 'wf-pair-v2 grant', 32);
  must(fromUtf8((await openWith(await aesKey(grantKey), new Uint8Array(12), fromB64url(sealed)))!) === JSON.stringify(grant), 'the grant opens');
  return {
    mine: { w: 'mine', ...proved, name: 'Mia', dev: devOf('Guest phone', 'phone', asker) },
    done: { w: 'done', name: 'J\u00f6rg', dev: devOf('Desk', 'pc', taker), grant: sealed },
    signed: { certificate: signed(company, certText(certBody(taker))) }, grant: { plain: JSON.stringify(grant), key: hex(grantKey), iv: '00'.repeat(12) },
  };
}

const certBody = (of: Key) => ({ company: company.pub, device: 1, user: 1, key: of.pub });
const certOf = (of: Key, by = company) => ({ ...certBody(of), sig: by.sign(certText(certBody(of))) });

async function plans(): Promise<Plan[]> {
  const number = await personNumberOf(await longOf(root.pub));
  const value = bytes('qr value', 16);
  const last43 = b64url(concat(await bindOf(company.pub, desk.pub), bytes('code secret', 16)));
  return [
    { want: 'device', kind: 'phone', place: number, secret: digitsSecret('4071'), shown: { digits: '4071' }, began: await numberRoot(number, 'person'), asker: phone, taker: pc, takerId: root, chain: chainOf(mine, pc.pub)! as unknown as Who['chain'] },
    { want: 'person', kind: 'pc', place: 'qr', secret: value, shown: { value: hex(value) }, began: await qrRoot(value), asker: friend, taker: first, takerId: root, chain: [mine[0]!] as unknown as Who['chain'] },
    { want: 'company', kind: 'phone', place: 'code', secret: codeParts(last43)!.secret, shown: { last43 }, began: await codeRoot(last43), asker: guest, taker: desk, takerId: company, chain: [certOf(desk)] as unknown as Who['chain'] },
  ];
}

export type Ran = Awaited<ReturnType<typeof run>>;
export const ceremonies = async () => await Promise.all((await plans()).map(run)) as [Ran, Ran, Ran];
interface Bad { in: Want; why: string; no: Wrong; word: Word; sought?: { number: string } }

/** Every reason of the three checks, in words that are right but for one thing; where two are wrong, the first check speaks. */
/** What the reader of a word says to it: undefined, or the check that says no first. */
export async function saidTo(ran: Ran[], where: Want, word: Word, sought?: Sought): Promise<Wrong | undefined> {
  const { known, mine: own } = ran[(['device', 'person', 'company'] satisfies Want[]).indexOf(where)]!;
  return word.w === 'who' ? checkWho(word, { ...known.on, sought: sought ?? known.soughtHere }, verify)
    : word.w === 'mine' ? checkMine(word, { ...known.on, y: known.askerY, taker: known.taker, session: known.session }, verify)
      : checkDone(word as Done, { want: where, taker: known.taker, me: own.key, ...(own.id ? { myId: own.id } : {}), join: known.join }, verify);
}

async function wrongOf([device, person, comp]: readonly [Ran, Ran, Ran]): Promise<Bad[]> {
  const stranger = key('stranger');
  const rows = (entries: readonly Entry[]) => entries as unknown as Who['chain'];
  const { on, taker, join } = device.known;
  const list = device.done.list as unknown as Entry[];
  const otherSig = stranger.sign('something else');
  const note = person.done.note!;
  const other = b64url(bytes('another join', 16));
  const list2 = [...mine, addOf(taker, phone.pub, other, pc.sign(addText(root.pub, pc.pub, phone.pub, other)), phone.sign(joinText(root.pub, pc.pub, phone.pub, other)))];
  const bad: Bad[] = [
    { in: 'device', why: 'the chain ends at another device', no: 'chain', word: { ...device.who, chain: rows([mine[0]!]) } },
    { in: 'device', why: 'an entry of the chain is not signed by the device before it', no: 'chain', word: { ...device.who, chain: rows([mine[0]!, add(root, stranger, pc)]) } },
    { in: 'device', why: 'the chain is wrong and so is the signature', no: 'chain', word: { ...device.who, chain: rows([mine[0]!]), sig: otherSig } },
    { in: 'device', why: 'signed for the point of the other side', no: 'sig', word: { ...device.who, sig: pc.sign(signedText('who', on.q, on.rk, on.ak, device.known.askerY)) } },
    { in: 'device', why: 'signed as the asker', no: 'sig', word: { ...device.who, sig: pc.sign(signedText('mine', on.q, on.rk, on.ak, device.who.y)) } },
    { in: 'device', why: 'another number was typed', no: 'id', word: device.who, sought: { number: '012345678' } },
    { in: 'company', why: 'the certificate is signed by somebody else', no: 'chain', word: { ...comp.who, chain: [certOf(desk, stranger)] as unknown as Who['chain'] } },
    { in: 'company', why: 'two certificates', no: 'chain', word: { ...comp.who, chain: [certOf(desk), certOf(desk)] as unknown as Who['chain'] } },
    { in: 'device', why: 'the taker\u2019s own proof sent back', no: 'proof', word: { ...device.mine, proof: device.who.proof } },
    { in: 'device', why: 'the proof is wrong and so is the signature', no: 'proof', word: { ...device.mine, proof: device.who.proof, sig: otherSig } },
    { in: 'device', why: 'signed by another device', no: 'sig', word: { ...device.mine, sig: otherSig } },
    { in: 'device', why: 'nothing about the device', no: 'dev', word: { ...device.mine, dev: undefined } },
    { in: 'device', why: 'the signature for the list is missing', no: 'joinSig', word: { ...device.mine, joinSig: undefined } },
    { in: 'device', why: 'the signature for the list is for another pairing', no: 'joinSig', word: { ...device.mine, joinSig: phone.sign(joinText(root.pub, pc.pub, phone.pub, other)) } },
    { in: 'person', why: 'the chain belongs to somebody else', no: 'chain', word: { ...person.mine, id: root.pub } },
    { in: 'person', why: 'no chain', no: 'chain', word: { ...person.mine, chain: undefined } },
    { in: 'company', why: 'the device it describes has another key', no: 'dev', word: { ...comp.mine, dev: devOf('Guest phone', 'phone', stranger) } },
    { in: 'device', why: 'the list does not hold the new device', no: 'list', word: { ...device.done, list: rows(mine) } },
    { in: 'device', why: 'the new device stands there from another pairing', no: 'list', word: { ...device.done, list: rows(list2) } },
    { in: 'device', why: 'the taker has been removed', no: 'list', word: { ...device.done, list: rows([...list, remove(root, first, [pc], [phone])]) } },
    { in: 'device', why: 'the answer says nothing about the PC', no: 'dev', word: { ...device.done, dev: undefined } },
    { in: 'company', why: 'the answer says nothing about the PC', no: 'dev', word: { ...comp.done, dev: undefined } },
    { in: 'person', why: 'the two persons are the wrong way round', no: 'note', word: { ...person.done, note: { ...note, me: note.them, them: note.me } } },
    { in: 'person', why: 'the note is signed by another device', no: 'note', word: { ...person.done, note: { ...note, by: stranger.pub, signed: stranger.sign(friendText(note.me, note.them, stranger.pub)) } } },
    { in: 'company', why: 'no grant', no: 'grant', word: { ...comp.done, grant: undefined } },
  ];
  for (const { in: where, why, no, word, sought } of bad) {
    const said = await saidTo([device, person, comp], where, word, sought);
    must(said === no, `${why}: ${said}`);
    must(readWord(writeWord(word)) !== undefined, `${why}: it has the form of a word`);
  }
  must(join !== other, 'another join');
  return bad;
}

/** Four other digits on the asker's side: every proof differs. And a point of zeros, which must not be worked with. */
async function digitsOf({ known }: Ran) {
  const secret = digitsSecret('4072');
  const scalar = await x25519FromSeed(bytes('device asker scalar', 32));
  const askerY = await pointOf(secret, known.talk, scalar);
  const wrong = await concludeOf(known.talk, scalar, askerY, fromB64url(known.takerY), 'asker', known.taker);
  const sent = await concludeOf(known.talk, await x25519FromSeed(bytes('device taker scalar', 32)), askerY, fromB64url(known.takerY), 'taker', known.taker);
  must(!proofHolds(wrong.takerProof, b64url(sent.takerProof)), 'other digits, another proof');
  const none = new Uint8Array(32);
  must(await concludeOf(known.talk, scalar, askerY, none, 'asker', known.taker).then(() => false, () => true), 'a point of zeros');
  return [
    { in: 'device', digits: '4072', askerY: hex(askerY), takerY: hex(fromB64url(known.takerY)), takerProofExpected: hex(wrong.takerProof), takerProofSent: hex(sent.takerProof), no: 'proof' },
    { in: 'device', digits: '4072', askerY: hex(askerY), takerY: hex(none), no: 'point' },
  ];
}

export const PAIRING_VECTORS = await vectorFile(import.meta.url, 'proof-v2.json', async () => {
  const ran = await ceremonies();
  const keys = [root, first, pc, phone, friendRoot, friend, company, desk, guest, key('stranger')];
  return {
    about: headOf(import.meta.url),
    keys: keys.map(({ name, seed, pub }) => ({ name, seed: hex(seed), pub })),
    ceremonies: ran.map(({ shown }) => shown),
    wrong: await wrongOf(ran),
    digits: await digitsOf(ran[0]),
  };
});
