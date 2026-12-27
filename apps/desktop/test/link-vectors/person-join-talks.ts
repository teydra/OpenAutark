// The groups `talks`, `here`, `asking` and `rounds` of person-join.ts: whole talks word by word, what the word `here` does, every
// other way a request of a new device goes, and what is counted from one request to the next.
// Owns: these cases. Never: a rule; the desk of the older device alone (person-join-desk.ts).

import { asIn, asNew, type NewSide } from './person-join-new.ts';
import { asOld } from './person-join-old.ts';
import { MIN } from './person-join-base.ts';

type Cases = Promise<object[]>;
async function all(...cases: Array<() => Promise<object>>): Cases { const out: object[] = []; for (const one of cases) out.push(await one()); return out; }

// ---------------------------------------------------------------- talks: exact, both sides with the same chance

/** Up to the word of the new key, which is out at 9 s. */
const typedTo5 = async (side: NewSide): Promise<void> => { await side.start(0, { number: 'R' }); await side.finds(100, 'A'); await side.all(3_000); await side.from(9_000, 'A', { answer: '47' }); };

export const talks = (): Cases => all(
  () => asNew({ name: 'typed and right', exact: true }, async (side) => { await typedTo5(side); await side.from(9_100, 'A', { list: 'whole' }); }),
  () => asOld({ name: 'typed and right', exact: true }, async (side) => {
    await side.asks(100, 'K'); await side.enters(9_000, '47'); await side.from(9_000, 'K', 'end'); await side.from(9_000, 'K', 'join'); await side.from(9_100, 'K', { ends: 'done' });
  }),
  () => asNew({ name: 'scanned and right', exact: true }, async (side) => {
    await side.start(0, { code: 'A' }); await side.finds(100, 'A'); await side.from(200, 'A', 'here'); await side.all(3_000);
    await side.from(9_000, 'A', { answer: '47' }); await side.from(9_100, 'A', { list: 'whole' });
  }),
  () => asOld({ name: 'scanned and right', exact: true }, async (side) => {
    await side.code(0); await side.asks(100, 'K', { scan: 'open' }); await side.enters(9_000, '47'); await side.from(9_000, 'K', 'end'); await side.from(9_000, 'K', 'join'); await side.from(9_100, 'K', { ends: 'done' });
  }),
  () => asNew({ name: 'wrong digits', exact: true, guards: 'stranger' }, async (side) => {
    await side.start(0, { number: 'R' }); await side.finds(100, 'A'); await side.all(3_000); await side.from(9_000, 'A', { answer: '48' });
  }),
  () => asOld({ name: 'wrong digits', exact: true }, async (side) => { await side.asks(100, 'K'); await side.enters(9_000, '48'); await side.from(9_000, 'K', { ends: 'no_match' }); }),
  () => asNew({ name: 'the person says no', exact: true }, async (side) => { await side.start(0, { number: 'R' }); await side.finds(100, 'A'); await side.all(3_000); await side.from(9_000, 'A', 'declined'); }),
  () => asOld({ name: 'the person says no', exact: true }, async (side) => { await side.asks(100, 'K'); await side.declines(9_000); }),
  () => asNew({ name: 'two right answers: neither is taken', exact: true, guards: 'stranger', inside: 'R:A A+B' }, async (side) => {
    await side.start(0, { number: 'R' }); await side.finds(100, 'A'); await side.finds(120, 'B'); await side.all(3_000);
    await side.from(9_000, 'A', { answer: '47' }); await side.from(9_500, 'B', { answer: '47' });
  }),
  () => asNew({ name: 'two My IDs behind one number: none is asked', exact: true, guards: 'stranger' }, async (side) => {
    await side.start(0, { number: 'R' }); await side.finds(100, 'A'); await side.finds(120, 'D', { root: 'R2' });
  }),
  () => asNew({ name: 'the one that proved was removed, as another of them proves', exact: true, guards: 'stranger', inside: 'R:A A+B' }, async (side) => {
    await side.start(0, { number: 'R' }); await side.finds(100, 'A'); await side.finds(120, 'B'); await side.all(3_000);
    await side.from(9_000, 'B', { answer: '47' }); await side.from(9_200, 'A', { gone: 'R:A A+B A-B' });
  }),
  () => asNew({ name: 'the word is out and no list comes: asked again, there is the list', exact: true, guards: 'cut' }, async (side) => {
    await side.start(0, { number: 'R' }); await side.finds(100, 'A'); await side.all(3_000); await side.there(4_000, ['A']); await side.from(9_000, 'A', { answer: '47' });
    await side.letIn(9_050, 'A'); await side.from(9_100, 'A', {}); await side.from(9_200, 'A', { list: 'whole' });
  }),
  () => asOld({ name: 'the word is out and no list comes: asked again, there is the list', exact: true, guards: 'cut' }, async (side) => {
    await side.asks(100, 'K'); await side.enters(9_000, '47'); await side.from(9_000, 'K', 'end'); await side.from(9_000, 'K', 'join'); await side.from(9_100, 'K', {});
    await side.asksAgain(9_100, 'K again', { key: 'K' }); await side.from(9_200, 'K again', { ends: 'done' });
  }),
  () => asNew({ name: 'asked again, it was removed meanwhile', exact: true, keys: ['K', 'K2'] }, async (side) => {
    await side.start(0, { number: 'R' }); await side.finds(100, 'A'); await side.all(3_000); await side.there(4_000, ['A']); await side.from(9_000, 'A', { answer: '47' });
    await side.letIn(9_050, 'A'); await side.removed(9_060, 'A'); await side.from(9_100, 'A', {}); await side.from(9_200, 'A', 'notice');
  }),
  () => asNew({ name: 'asked again, the device that proved the digits never let it in', exact: true, keys: ['K', 'K2'] }, async (side) => {
    await side.start(0, { number: 'R' }); await side.finds(100, 'A'); await side.all(3_000); await side.there(4_000, ['A']); await side.from(9_000, 'A', { answer: '47' });
    await side.from(9_100, 'A', {}); await side.from(9_200, 'A', 'unknown');
  }),
  () => asIn({ name: 'let in while that device was off: it shows its way', exact: true, guards: 'cut' }, { me: 'C', to: 'A' }, async (answers) => { await answers(100, 'unknown'); await answers(200, 'list'); }),
  () => asOld({ name: 'let in while that device was off: it shows its way', exact: true, guards: 'cut', inside: 'R:A A+B' }, async (side) => {
    await side.asksAgain(0, 'C', { key: 'C', kind: 'pc' }); await side.from(100, 'C', { way: 'R:A A+B B+C', of: 'C' }); await side.from(200, 'C', { ends: 'done' });
  }),
  () => asOld({ name: 'every talk has an r and keys of its own', exact: true, guards: 'stranger', inside: 'R:A A+B' }, async (side) => {
    await side.asksAgain(0, 'B', { key: 'B' }); await side.from(100, 'B', { ends: 'done' }); await side.learns(1_000, 'B', 'R:A A+B B+C'); await side.asksAgain(2_000, 'B once more', { key: 'B', twice: 'B' });
  }),
);

// ---------------------------------------------------------------- here

export const here = (): Cases => all(
  () => asNew({ name: 'the digits show with here, not before', guards: 'stranger' }, async (side) => { await side.start(0, { code: 'A' }); await side.finds(100, 'A'); await side.all(3_000); await side.from(5_000, 'A', 'here'); }),
  () => asNew({ name: 'no here for 30 seconds' }, async (side) => { await side.start(0, { code: 'A' }); await side.finds(100, 'A'); await side.all(3_000); await side.after(30_200); }),
  () => asNew({ name: 'here in the last moment', guards: 'locked-out' }, async (side) => { await side.start(0, { code: 'A' }); await side.finds(100, 'A'); await side.all(3_000); await side.from(30_099, 'A', 'here'); await side.after(31_000); }),
  () => asNew({ name: 'the 30 seconds begin when the request lies there, not when the code was read', guards: 'locked-out' }, async (side) => {
    await side.start(0, { code: 'A' }); await side.finds(100, 'A', { later: true }); await side.all(3_000); await side.stands(8_000, 'A'); await side.from(37_999, 'A', 'here');
  }),
  () => asNew({ name: 'here twice changes nothing' }, async (side) => { await side.start(0, { code: 'A' }); await side.finds(100, 'A'); await side.from(200, 'A', 'here'); await side.from(2_000, 'A', 'here'); await side.all(3_000); await side.after(5 * MIN + 300); }),
  () => asNew({ name: 'here for a typed number changes nothing' }, async (side) => { await side.start(0, { number: 'R' }); await side.finds(100, 'A'); await side.from(200, 'A', 'here'); await side.all(3_000); await side.after(31_000); await side.from(40_000, 'A', { answer: '47' }); }),
  () => asNew({ name: 'an answer that comes before here', guards: 'stranger' }, async (side) => { await side.start(0, { code: 'A' }); await side.finds(100, 'A'); await side.all(3_000); await side.from(200 + 3_000, 'A', { answer: '48' }); }),
  () => asNew({ name: 'after a scan another device of the same My ID is not asked', guards: 'stranger', inside: 'R:A A+B' }, async (side) => { await side.start(0, { code: 'A' }); await side.finds(100, 'B'); await side.finds(200, 'A'); await side.from(300, 'A', 'here'); }),
  () => asNew({ name: 'the scanned device ends it after here' }, async (side) => { await side.start(0, { code: 'A' }); await side.finds(100, 'A'); await side.all(3_000); await side.from(3_100, 'A', 'here'); await side.from(20_000, 'A', { ends: 'declined' }); }),
  () => asOld({ name: 'the right mark: it says here at once' }, async (side) => { await side.code(0); await side.asks(5_000, 'K', { scan: 'open' }); }),
  () => asOld({ name: 'a wrong mark: no here, no ring', guards: 'stranger' }, async (side) => { await side.code(0); await side.asks(5_000, 'K', { scan: 'wrong' }); }),
  () => asOld({ name: 'a mark while no code is open' }, async (side) => { await side.asks(5_000, 'K', { scan: 'wrong' }); }),
  () => asOld({ name: 'the mark of the code before this one', guards: 'stranger' }, async (side) => { await side.code(0); await side.code(1_000); await side.asks(5_000, 'K', { scan: 'old' }); await side.asks(6_000, 'L', { key: 'L', scan: 'open' }); }),
  () => asOld({ name: 'the code counts for 5 minutes after it was closed', guards: 'locked-out' }, async (side) => { await side.code(0); await side.codeCloses(10_000); await side.asks(10_000 + 5 * MIN - 1, 'K', { scan: 'open' }); }),
  () => asOld({ name: 'and then no longer', guards: 'stranger' }, async (side) => { await side.code(0); await side.codeCloses(10_000); await side.asks(10_000 + 5 * MIN, 'K', { scan: 'open' }); }),
  () => asOld({ name: 'no here for a typed number' }, async (side) => { await side.code(0); await side.asks(5_000, 'K'); }),
  () => asOld({ name: 'digits typed while a scan is held count for the scan alone', guards: 'stranger' }, async (side) => {
    await side.code(0); await side.asks(1_000, 'S', { key: 'S', digits: '12' }); await side.asks(5_000, 'K', { scan: 'open' }); await side.enters(9_000, '12');
  }),
  () => asOld({ name: 'the same with the digits of the scan' }, async (side) => {
    await side.code(0); await side.asks(1_000, 'S', { key: 'S', digits: '12' }); await side.asks(5_000, 'K', { scan: 'open' }); await side.enters(9_000, '47'); await side.from(9_100, 'K', 'end'); await side.from(9_200, 'K', 'join');
  }),
  () => asOld({ name: 'after a scan digits count for a scan alone for 5 minutes, also when it is gone', guards: 'stranger' }, async (side) => {
    await side.code(0); await side.asks(1_000, 'K', { scan: 'open' }); await side.from(2_000, 'K', { ends: 'cancelled' }); await side.asks(3_000, 'S', { key: 'S', digits: '12' });
    await side.enters(1_000 + 5 * MIN - 1, '12'); await side.enters(1_000 + 5 * MIN, '13');
  }),
  () => asOld({ name: 'a second scan finds the one place taken' }, async (side) => { await side.code(0); await side.asks(1_000, 'K', { scan: 'open' }); await side.asks(2_000, 'L', { key: 'L', scan: 'open' }); }),
);

// ---------------------------------------------------------------- asking: how else a request of a new device goes

const typed = async (side: NewSide, ...names: string[]): Promise<void> => { await side.start(0, { number: 'R' }); for (const [i, name] of names.entries()) await side.finds(100 + i * 10, name); await side.all(3_000); };
const SAME = { refuses: { code: 'same_address' } };
export const asking = (): Cases => all(
  () => asNew({ name: 'nobody has this number' }, (side) => typed(side)),
  () => asNew({ name: 'nobody answers a scanned code' }, async (side) => { await side.start(0, { code: 'A' }); await side.all(3_000); }),
  () => asNew({ name: 'what the own network says waits until the server answered', guards: 'stranger' }, async (side) => { await side.start(0, { number: 'R' }, 'waits'); await side.finds(100, 'A'); await side.server(2_000, 'answers'); }),
  () => asNew({ name: 'a typed number without the server: nobody on the own network is asked', guards: 'stranger' }, async (side) => { await side.start(0, { number: 'R' }, 'waits'); await side.finds(100, 'A'); await side.server(2_000, 'offline'); }),
  () => asNew({ name: 'a scanned code needs no server', guards: 'locked-out' }, async (side) => { await side.start(0, { code: 'A' }, 'offline'); await side.finds(100, 'A'); await side.from(200, 'A', 'here'); }),
  () => asNew({ name: 'the server has had too many questions from here' }, (side) => side.start(0, { number: 'R' }, { code: 'rate_limited', wait: 90 })),
  () => asNew({ name: 'the server says no without a time' }, (side) => side.start(0, { number: 'R' }, { code: 'blocked' })),
  () => asNew({ name: 'wrong digits less than 3 seconds after they showed', guards: 'stranger' }, async (side) => { await typed(side, 'A'); await side.from(3_099, 'A', { answer: '48' }); }),
  () => asNew({ name: 'wrong digits 3 seconds after they showed' }, async (side) => { await typed(side, 'A'); await side.from(3_100, 'A', { answer: '48' }); }),
  () => asNew({ name: 'one wrong answer ends it for all of them', guards: 'stranger', inside: 'R:A A+B' }, async (side) => { await typed(side, 'A', 'B'); await side.from(9_000, 'A', { answer: '48' }); await side.from(9_100, 'B', { answer: '47' }); }),
  () => asNew({ name: 'an answer without a proof' }, async (side) => { await typed(side, 'A'); await side.from(9_000, 'A', { word: { t: 'answer' } }); }),
  () => asNew({ name: 'the person says no on one of two devices', inside: 'R:A A+B' }, async (side) => { await typed(side, 'A', 'B'); await side.from(9_000, 'A', 'declined'); await side.from(9_000, 'A', { ends: 'declined' }); }),
  () => asNew({ name: 'an end that says declined, without the word: the other device is still asked', guards: 'locked-out', inside: 'R:A A+B' }, async (side) => {
    await typed(side, 'A', 'B'); await side.from(5_000, 'A', { ends: 'declined' }); await side.from(9_000, 'B', { answer: '47' }); await side.from(9_100, 'B', { list: 'whole' });
  }),
  () => asNew({ name: 'all of them end it with declined, without the word: nobody is there' }, async (side) => { await typed(side, 'A'); await side.from(5_000, 'A', { ends: 'declined' }); }),
  () => asNew({ name: 'after a right proof the no of another device changes nothing', guards: 'locked-out', inside: 'R:A A+B' }, async (side) => { await typed(side, 'A', 'B'); await side.from(9_000, 'A', { answer: '47' }); await side.from(9_100, 'B', 'declined'); await side.after(14_000); }),
  () => asNew({ name: 'after a right proof the no of the one that proved', inside: 'R:A A+B' }, async (side) => { await typed(side, 'A', 'B'); await side.from(9_000, 'A', { answer: '47' }); await side.from(9_100, 'A', 'declined'); }),
  () => asNew({ name: 'after a right proof an end that says declined, without the word', inside: 'R:A A+B' }, async (side) => { await typed(side, 'A', 'B'); await side.from(9_000, 'A', { answer: '47' }); await side.from(9_100, 'A', { ends: 'declined' }); }),
  () => asNew({ name: 'one of two goes away, the other one goes on', guards: 'locked-out', inside: 'R:A A+B' }, async (side) => { await typed(side, 'A', 'B'); await side.from(5_000, 'A', {}); await side.from(9_000, 'B', { answer: '47' }); await side.from(9_100, 'B', { list: 'whole' }); }),
  () => asNew({ name: 'all of them go away' }, async (side) => { await typed(side, 'A'); await side.from(5_000, 'A', { ends: 'unavailable' }); }),
  () => asNew({ name: 'nobody types the digits within 5 minutes' }, async (side) => { await typed(side, 'A'); await side.after(5 * MIN + 200); }),
  () => asNew({ name: 'the device has no place left' }, async (side) => { await typed(side, 'A'); await side.from(3_100, 'A', { ends: 'full' }); }),
  () => asNew({ name: 'the server has no place left for that device' }, async (side) => { await side.start(0, { number: 'R' }); await side.finds(100, 'A', { refuses: { code: 'full' } }); await side.all(3_000); }),
  () => asNew({ name: 'the server has no place left for one of two devices: that changes nothing', guards: 'locked-out', inside: 'R:A A+B' }, async (side) => { await side.start(0, { number: 'R' }); await side.finds(100, 'A', { refuses: { code: 'full' } }); await side.finds(110, 'B'); await side.all(3_000); }),
  () => asNew({ name: 'the server has not answered for one of two devices: no digits yet', guards: 'stranger', inside: 'R:A A+B' }, async (side) => { await side.start(0, { number: 'R' }); await side.finds(100, 'A', { later: true }); await side.finds(110, 'B'); await side.all(3_000); await side.stands(4_000, 'A'); }),
  () => asNew({ name: 'same address at one of two devices: no digits', guards: 'stranger', inside: 'R:A A+B' }, async (side) => { await side.start(0, { number: 'R' }); await side.finds(100, 'A', SAME); await side.finds(110, 'B'); await side.all(3_000); }),
  () => asNew({ name: 'same address at one of two devices, after the digits showed: they end', guards: 'stranger', inside: 'R:A A+B' }, async (side) => { await side.start(0, { number: 'R' }); await side.finds(100, 'B'); await side.finds(110, 'A', SAME); }),
  () => asNew({ name: 'asked too often at one of two devices: no digits', guards: 'stranger', inside: 'R:A A+B' }, async (side) => { await side.start(0, { number: 'R' }); await side.finds(100, 'B'); await side.finds(110, 'A', { refuses: { code: 'blocked', wait: 30 } }); }),
  () => asNew({ name: 'same address, and the device holds the request by the own network: the digits show', guards: 'locked-out' }, async (side) => { await side.start(0, { number: 'R' }); await side.finds(100, 'A', SAME); await side.finds(200, 'A', { near: true }); await side.all(3_000); }),
  () => asNew({ name: 'no place on the own network at a device that is not at the server: the digits end', guards: 'stranger', inside: 'R:A A+B' }, async (side) => { await side.start(0, { number: 'R' }); await side.finds(100, 'B'); await side.finds(200, 'A', { near: true }); await side.from(210, 'A', { ends: 'full' }); }),
  () => asNew({ name: 'no place on the own network at a device that holds the request by the server: the digits stay', guards: 'locked-out' }, async (side) => { await side.start(0, { number: 'R' }); await side.finds(100, 'A'); await side.finds(200, 'A', { near: true }); await side.from(210, 'A', { ends: 'full' }); await side.all(3_000); }),
  () => asNew({ name: 'the server lets it ask nobody for now' }, async (side) => { await side.start(0, { number: 'R' }); await side.finds(100, 'A', { refuses: { code: 'rate_limited', wait: 30 } }); await side.all(3_000); }),
  () => asNew({ name: 'the device has an older app' }, async (side) => { await typed(side, 'A'); await side.from(3_100, 'A', { ends: 'old_app' }); }),
  () => asNew({ name: 'the device ended it after its 5 minutes' }, async (side) => { await typed(side, 'A'); await side.from(8_000, 'A', { ends: 'timeout' }); }),
  () => asNew({ name: 'the scanned device has no place for a scan' }, async (side) => { await side.start(0, { code: 'A' }); await side.finds(100, 'A'); await side.all(3_000); await side.from(3_100, 'A', { ends: 'full' }); }),
  () => asNew({ name: 'the scanned device does not know this code any more' }, async (side) => { await side.start(0, { code: 'A' }); await side.finds(100, 'A'); await side.all(3_000); await side.from(3_100, 'A', { ends: 'unavailable' }); }),
  () => asNew({ name: 'the same device by two ways: one of them is taken, and that is no refusal', guards: 'locked-out' }, async (side) => {
    await side.start(0, { number: 'R' }); await side.finds(100, 'A'); await side.finds(200, 'A'); await side.from(210, 'A', { ends: 'taken' }); await side.all(3_000);
  }),
  () => asNew({ name: 'a word that does not open ends that exchange' }, async (side) => { await typed(side, 'A'); await side.from(9_000, 'A', { word: { t: 'answer' }, broken: true }); }),
  () => asNew({ name: 'the person stops it', inside: 'R:A A+B' }, async (side) => { await typed(side, 'A', 'B'); await side.cancel(9_000); }),
  () => asNew({ name: 'new numbers: a new key and new requests', keys: ['K', 'K2'] }, async (side) => { await typed(side, 'A'); await side.again(9_000); await side.finds(9_100, 'A'); }),
  () => asNew({ name: 'after the right digits nobody can stop it', guards: 'cut', inside: 'R:A A+B' }, async (side) => { await typed(side, 'A', 'B'); await side.from(9_000, 'A', { answer: '47' }); await side.cancel(9_100); await side.start(9_200, { number: 'R' }); await side.from(9_300, 'B', { gone: 'R:A A+B' }); }),
  () => asNew({ name: 'the others are waited for 5 seconds', guards: 'locked-out', inside: 'R:A A+B' }, async (side) => { await typed(side, 'A', 'B'); await side.from(9_000, 'A', { answer: '47' }); await side.after(14_000); }),
  () => asNew({ name: 'a removal of somebody else is none', guards: 'locked-out', inside: 'R:A A+B A+C' }, async (side) => { await typed(side, 'A', 'B'); await side.from(9_000, 'B', { answer: '47' }); await side.from(9_100, 'A', { gone: 'R:A A+B A+C A-C', about: 'C' }); }),
  () => asNew({ name: 'the one that proved ends it before the word is out: no match', inside: 'R:A A+B' }, async (side) => { await side.start(0, { number: 'R' }); await side.finds(100, 'A'); await side.finds(110, 'B'); await side.all(3_000); await side.from(9_000, 'A', { answer: '47' }); await side.from(9_100, 'A', { ends: 'no_match' }); }),
  () => asNew({ name: 'the one that proved takes no more devices', inside: 'R:A A+B' }, async (side) => { await side.start(0, { number: 'R' }); await side.finds(100, 'A'); await side.finds(110, 'B'); await side.all(3_000); await side.from(9_000, 'A', { answer: '47' }); await side.from(9_100, 'A', { ends: 'finished' }); }),
  () => asNew({ name: 'the one that proved goes away', inside: 'R:A A+B' }, async (side) => { await side.start(0, { number: 'R' }); await side.finds(100, 'A'); await side.finds(110, 'B'); await side.all(3_000); await side.from(9_000, 'A', { answer: '47' }); await side.from(9_100, 'A', {}); }),
  () => asNew({ name: 'no list within 30 seconds: it asks again, after 5 and 20 seconds, 1 and 5 minutes, and then rests', guards: 'cut' }, async (side) => { await typed(side, 'A'); await side.there(4_000, ['A'], { refuses: { code: 'unavailable' } }); await side.from(9_000, 'A', { answer: '47' }); await side.after(39_000 + 7 * MIN); }),
  () => asNew({ name: 'a list without this device is none: it asks again', guards: 'cut' }, async (side) => { await typed(side, 'A'); await side.there(4_000, ['A']); await side.from(9_000, 'A', { answer: '47' }); await side.letIn(9_050, 'A'); await side.from(9_100, 'A', { list: 'without the new device' }); await side.from(9_200, 'A', { list: 'whole' }); }),
  () => asNew({ name: 'the app was closed after the word was out: it goes on when it opens', guards: 'cut' }, async (side) => {
    await typed(side, 'A'); await side.from(9_000, 'A', { answer: '47' }); await side.letIn(9_050, 'A'); await side.restart(9_100); await side.there(20_000, ['A']); await side.resume(20_000, 'K', 'A'); await side.from(20_100, 'A', { list: 'whole' });
  }),
  () => asNew({ name: 'unknown from another device than the one that proved says nothing', guards: 'locked-out', inside: 'R:A A+B' }, async (side) => {
    await typed(side, 'A'); await side.there(4_000, ['B']); await side.from(9_000, 'A', { answer: '47' }); await side.letIn(9_050, 'A'); await side.from(9_100, 'A', {}); await side.from(9_200, 'B', 'unknown'); await side.there(9_300, ['A']);
    await side.after(14_200); await side.from(14_300, 'A', { list: 'whole' });
  }),
);

// ---------------------------------------------------------------- rounds

const wrong = async (side: NewSide, from: number): Promise<void> => { await side.finds(from + 100, 'A'); await side.from(from + 10_000, 'A', { answer: '48' }); };
const HOUR = 60 * MIN;
export const rounds = (): Cases => all(
  () => asNew({ name: 'five wrong in a row: an hour of rest, also after a restart, and a scan goes on', guards: 'stranger', keys: ['K', 'K2', 'K3', 'K4', 'K5', 'K6', 'K7'] }, async (side) => {
    for (let i = 0; i < 5; i++) { await side.start(i * MIN, { number: 'R' }); await wrong(side, i * MIN); }
    await side.start(5 * MIN, { number: 'R' });
    await side.restart(6 * MIN);
    await side.start(7 * MIN, { number: 'R' });
    await side.start(8 * MIN, { code: 'A' }); await side.finds(8 * MIN + 100, 'A'); await side.from(8 * MIN + 200, 'A', 'here'); await side.from(8 * MIN + 9_000, 'A', { answer: '48' });
    await side.start(4 * MIN + 10_000 + HOUR - 1, { number: 'R' });
    await side.start(4 * MIN + 10_000 + HOUR, { number: 'R' });
  }),
  () => asNew({ name: 'after the hour it takes five again', guards: 'locked-out', keys: ['K', 'K2', 'K3', 'K4', 'K5', 'K6', 'K7'] }, async (side) => {
    for (let i = 0; i < 5; i++) { await side.start(i * MIN, { number: 'R' }); await wrong(side, i * MIN); }
    const after = 5 * MIN + HOUR;
    await side.start(after, { number: 'R' }); await wrong(side, after); await side.start(after + MIN, { number: 'R' });
  }),
  () => asNew({ name: 'the clock is set back a day: the rest ends an hour from now', guards: 'locked-out', keys: ['K', 'K2', 'K3', 'K4', 'K5', 'K6'] }, async (side) => {
    for (let i = 0; i < 5; i++) { await side.start(i * MIN, { number: 'R' }); await wrong(side, i * MIN); }
    await side.sets(5 * MIN, -24 * HOUR);
    for (const after of [0, HOUR - 1, HOUR]) await side.start(5 * MIN + after, { number: 'R' });
  }),
  () => asNew({ name: 'a restart in the middle: the count goes on', guards: 'stranger', keys: ['K', 'K2', 'K3', 'K4', 'K5'] }, async (side) => {
    for (let i = 0; i < 5; i++) { if (i === 3) await side.restart(i * MIN - 1); await side.start(i * MIN, { number: 'R' }); await wrong(side, i * MIN); }
  }),
  () => asNew({ name: 'four wrong and a right one that came to nothing: only the right one is not counted', guards: 'locked-out', inside: 'R:A A+B', keys: ['K', 'K2', 'K3', 'K4', 'K5', 'K6'] }, async (side) => {
    for (let i = 0; i < 4; i++) { await side.start(i * MIN, { number: 'R' }); await wrong(side, i * MIN); }
    await side.start(4 * MIN, { number: 'R' }); await side.finds(4 * MIN + 100, 'A'); await side.finds(4 * MIN + 110, 'B'); await side.from(4 * MIN + 9_000, 'A', { answer: '47' }); await side.from(4 * MIN + 9_100, 'A', {});
    await side.start(5 * MIN, { number: 'R' }); await wrong(side, 5 * MIN);
  }),
  () => asNew({ name: 'four wrong, then it came in: the next wrong one is the first again', guards: 'locked-out', keys: ['K', 'K2', 'K3', 'K4', 'K5', 'K6', 'K7'] }, async (side) => {
    for (let i = 0; i < 4; i++) { await side.start(i * MIN, { number: 'R' }); await wrong(side, i * MIN); }
    await side.start(4 * MIN, { number: 'R' }); await side.finds(4 * MIN + 100, 'A'); await side.from(4 * MIN + 9_000, 'A', { answer: '47' }); await side.from(4 * MIN + 9_100, 'A', { list: 'whole' });
    await side.start(5 * MIN, { number: 'R' }); await wrong(side, 5 * MIN); await side.start(6 * MIN, { number: 'R' });
  }),
  () => asNew({ name: 'a request that ran out counts as none', keys: ['K', 'K2', 'K3', 'K4', 'K5', 'K6'] }, async (side) => {
    for (let i = 0; i < 4; i++) { await side.start(i * MIN, { number: 'R' }); await wrong(side, i * MIN); }
    await side.start(4 * MIN, { number: 'R' }); await side.finds(4 * MIN + 100, 'A'); await side.after(10 * MIN); await side.start(11 * MIN, { number: 'R' });
  }),
  () => asOld({ name: 'three requests came to nothing: the next one is held and does not ring', guards: 'stranger' }, async (side) => {
    await side.asks(0, 'K'); await side.declines(1_000); await side.asks(2_000, 'K2', { key: 'K2' }); await side.after(2_000 + 5 * MIN); await side.asks(6 * MIN, 'K3', { key: 'K3' }); await side.declines(6 * MIN + 1);
    await side.asks(7 * MIN, 'K4', { key: 'K4' });
  }),
  () => asOld({ name: 'a restart does not make it ring again', guards: 'stranger' }, async (side) => {
    for (const [i, key] of ['K', 'K2', 'K3'].entries()) { await side.asks(i * 1_000, key, { key }); await side.declines(i * 1_000 + 500); }
    await side.restart(5_000); await side.asks(6_000, 'K4', { key: 'K4' });
  }),
  () => asOld({ name: 'it rings again once the code was opened', guards: 'locked-out' }, async (side) => {
    for (const [i, key] of ['K', 'K2', 'K3'].entries()) { await side.asks(i * 1_000, key, { key }); await side.declines(i * 1_000 + 500); }
    await side.code(5_000); await side.asks(6_000, 'K4', { key: 'K4' });
  }),
  () => asOld({ name: 'it rings again once somebody came in', guards: 'locked-out' }, async (side) => {
    for (const [i, key] of ['K', 'K2', 'K3'].entries()) { await side.asks(i * 1_000, key, { key }); await side.declines(i * 1_000 + 500); }
    await side.asks(6_000, 'K4', { key: 'K4' }); await side.enters(9_000, '47'); await side.from(9_000, 'K4', 'end'); await side.from(9_000, 'K4', 'join'); await side.asks(12_000, 'K5', { key: 'K5' });
  }),
  () => asOld({ name: 'it rings again once one of them came in through another device', guards: 'locked-out', inside: 'R:A A+B' }, async (side) => {
    for (const [i, key] of ['K', 'L', 'M'].entries()) { await side.asks(i * 1_000, key, { key }); await side.from(i * 1_000 + 500, key, { ends: 'cancelled' }); }
    await side.learns(5_000, 'B', 'R:A A+B B+K'); await side.asks(6_000, 'N', { key: 'N' });
  }),
  () => asOld({ name: 'it rings again once one the person said no to came in through another device', guards: 'locked-out', inside: 'R:A A+B' }, async (side) => {
    for (const [i, key] of ['K', 'L', 'M'].entries()) { await side.asks(i * 1_000, key, { key }); await side.declines(i * 1_000 + 500); }
    await side.learns(5_000, 'B', 'R:A A+B B+K'); await side.asks(6_000, 'N', { key: 'N' });
  }),
  () => asOld({ name: 'from the third wrong entry in a row on it says: open the code' }, async (side) => {
    for (const [i, key] of ['K', 'K2', 'K3'].entries()) { await side.asks(i * 10_000, key, { key }); await side.enters(i * 10_000 + 5_000, '48'); }
    await side.after(30_000);
  }),
);
