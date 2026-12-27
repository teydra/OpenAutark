// The group `desk` of person-join.ts: what a device that is in holds, refuses and rings for, and what typed digits are tried against.
// Owns: these cases. Never: a rule; what is counted from one request to the next (person-join-talks.ts, rounds).

import { MIN } from './person-join-base.ts';
import { asOld, type OldSide } from './person-join-old.ts';

const LAN = '192.168.1.20';
async function all(...cases: Array<() => Promise<object>>): Promise<object[]> { const out: object[] = []; for (const one of cases) out.push(await one()); return out; }
/** The places of the server are taken. */
const taken = async (side: OldSide): Promise<void> => { await side.asks(0, 'S', { key: 'S', digits: '11' }); await side.asks(100, 'T', { key: 'T', digits: '12' }); };
const goesIn = async (side: OldSide, at: number, x: string): Promise<void> => { await side.from(at, x, 'end'); await side.from(at, x, 'join'); };

export const desk = (): Promise<object[]> => all(
  () => asOld({ name: 'a request is held for 5 minutes' }, async (side) => { await side.asks(0, 'K'); await side.after(5 * MIN); }),
  () => asOld({ name: 'a phone and a PC ask' }, async (side) => { await side.asks(0, 'K'); await side.asks(1_000, 'L', { key: 'L', kind: 'pc' }); await side.from(2_000, 'K', {}); }),
  () => asOld({ name: 'the server has two places; the third request pushes nobody out', guards: 'stranger' }, async (side) => { await taken(side); await side.asks(200, 'K'); }),
  () => asOld({ name: 'both places taken and one more asked: digits are tried against none of them', guards: 'stranger' }, async (side) => { await taken(side); await side.asks(200, 'K'); await side.enters(9_000, '11'); }),
  () => asOld({ name: 'the server itself says that there was no place', guards: 'stranger' }, async (side) => { await taken(side); await side.full(200); await side.enters(9_000, '11'); }),
  () => asOld({ name: 'both places taken and no more asked: digits count for both' }, async (side) => { await taken(side); await side.enters(9_000, '12'); await side.from(9_050, 'S', { ends: 'no_match' }); await goesIn(side, 9_100, 'T'); }),
  () => asOld({ name: 'both places taken: the place of the own network is free for the real one', guards: 'locked-out' }, async (side) => { await taken(side); await side.asks(200, 'more', { key: 'L' }); await side.asks(300, 'K', { address: LAN }); await side.enters(9_000, '47'); await goesIn(side, 9_100, 'K'); }),
  () => asOld({ name: 'then digits are tried against the own network alone', guards: 'stranger' }, async (side) => { await taken(side); await side.asks(200, 'more', { key: 'L' }); await side.asks(300, 'K', { address: LAN }); await side.enters(9_000, '11'); }),
  () => asOld({ name: 'one was refused and both places are free again: digits are tried against none for 5 minutes', guards: 'stranger' }, async (side) => {
    await taken(side); await side.asks(200, 'K'); await side.from(1_000, 'S', { ends: 'cancelled' }); await side.from(1_100, 'T', { ends: 'cancelled' }); await side.asks(2_000, 'U', { key: 'U', digits: '13' });
    await side.enters(200 + 5 * MIN - 1, '13'); await side.enters(200 + 5 * MIN, '13');
  }),
  () => asOld({ name: 'the 5 minutes begin anew with every one that is refused', guards: 'stranger' }, async (side) => {
    await side.full(200); await side.full(2 * MIN); await side.asks(3 * MIN, 'S', { key: 'S', digits: '11' }); await side.enters(200 + 5 * MIN, '11'); await side.enters(7 * MIN, '11');
  }),
  () => asOld({ name: 'one was refused on the own network alone: digits count for all that are held', guards: 'locked-out' }, async (side) => {
    await side.asks(0, 'S', { key: 'S', digits: '11', address: LAN }); await side.asks(100, 'K near', { address: '192.168.1.21' }); await side.asks(200, 'K', { same: 'K near' });
    await side.enters(9_000, '47'); await side.from(9_050, 'S', { ends: 'no_match' }); await goesIn(side, 9_100, 'K');
  }),
  () => asOld({ name: 'refused at the server and on the own network: digits are tried against none, 5 minutes for each of the two', guards: 'stranger' }, async (side) => {
    await side.asks(0, 'S', { key: 'S', digits: '11', address: LAN }); await side.full(100); await side.asks(200, 'more', { key: 'L', address: '192.168.1.21' }); await side.enters(500, '11');
    await side.from(1_000, 'S', { ends: 'cancelled' }); await side.asks(2_000, 'T', { key: 'T', digits: '12', address: LAN }); await side.full(4 * MIN);
    await side.enters(200 + 5 * MIN - 1, '12'); await side.enters(200 + 5 * MIN, '12');
  }),
  () => asOld({ name: 'a second one from the address that is held does not count as refused', guards: 'locked-out' }, async (side) => {
    await side.full(100); await side.asks(200, 'K', { address: LAN }); await side.asks(300, 'S', { key: 'S', address: LAN }); await side.enters(9_000, '47'); await goesIn(side, 9_100, 'K');
  }),
  () => asOld({ name: 'the own network has one place' }, async (side) => { await side.asks(0, 'S', { key: 'S', address: LAN }); await side.asks(100, 'K', { address: '192.168.1.21' }); }),
  () => asOld({ name: 'a second one from the same address is refused and changes nothing', guards: 'locked-out' }, async (side) => { await side.asks(0, 'K', { address: LAN }); await side.asks(100, 'S', { key: 'S', address: LAN }); await side.enters(9_000, '47'); }),
  () => asOld({ name: 'all places taken: a scan has one of its own', guards: 'locked-out' }, async (side) => { await taken(side); await side.asks(150, 'U', { key: 'U', address: LAN }); await side.asks(200, 'more', { key: 'L' }); await side.code(1_000); await side.asks(2_000, 'K', { scan: 'open' }); await side.enters(9_000, '47'); await goesIn(side, 9_100, 'K'); }),
  () => asOld({ name: 'a place is free again when its request ends' }, async (side) => { await taken(side); await side.from(1_000, 'S', { ends: 'cancelled' }); await side.asks(2_000, 'K'); }),
  () => asOld({ name: 'the same request by the server and then over the own network: it moves there', guards: 'locked-out' }, async (side) => { await side.asks(0, 'K'); await side.asks(100, 'K near', { same: 'K', address: LAN }); await side.enters(9_000, '47'); await goesIn(side, 9_100, 'K near'); }),
  () => asOld({ name: 'the same request over the own network and then by the server: the second ends' }, async (side) => { await side.asks(0, 'K', { address: LAN }); await side.asks(100, 'K server', { same: 'K' }); }),
  () => asOld({ name: 'a request that ended does not come back', guards: 'stranger' }, async (side) => { await side.asks(0, 'K'); await side.from(100, 'K', { ends: 'cancelled' }); await side.asks(200, 'K once more', { same: 'K' }); }),
  () => asOld({ name: 'a key that is in already does not ask', inside: 'R:A A+B' }, (side) => side.asks(0, 'B', { key: 'B' })),
  () => asOld({ name: 'a first word of a later version' }, (side) => side.asks(0, 'K', { v: 2 })),
  () => asOld({ name: 'a first word without a request' }, (side) => side.asks(0, 'K', { bare: true })),
  () => asOld({ name: 'a kind of device this app does not know' }, (side) => side.asks(0, 'K', { kind: 'watch' })),
  () => asOld({ name: 'a first word with a changed byte' }, (side) => side.asks(0, 'K', { broken: true })),
  () => asOld({ name: 'the person says no: to all of them' }, async (side) => { await side.asks(0, 'K'); await side.asks(100, 'S', { key: 'S', address: LAN }); await side.declines(1_000); }),
  () => asOld({ name: 'digits, and nobody asks' }, (side) => side.enters(0, '47')),
  () => asOld({ name: 'digits that are right for two of them: neither comes in', guards: 'stranger' }, async (side) => { await side.asks(0, 'K'); await side.asks(100, 'S', { key: 'S' }); await side.enters(9_000, '47'); await side.from(9_100, 'K', 'end'); await side.from(9_200, 'S', 'end'); }),
  () => asOld({ name: 'the right one of two comes in, the other one hears no match' }, async (side) => { await side.asks(0, 'K'); await side.asks(100, 'S', { key: 'S', digits: '12' }); await side.enters(9_000, '47'); await side.from(9_100, 'K', 'end'); await side.from(9_150, 'S', { ends: 'no_match' }); await side.from(9_200, 'K', 'join'); }),
  () => asOld({ name: 'the others are waited for 5 seconds', guards: 'locked-out' }, async (side) => { await side.asks(0, 'K'); await side.asks(100, 'S', { key: 'S', digits: '12' }); await side.enters(9_000, '47'); await side.from(9_100, 'K', 'end'); await side.from(9_150, 'K', 'join'); await side.after(15_000); }),
  () => asOld({ name: 'a wrong proof as the answer to ours', guards: 'stranger' }, async (side) => { await side.asks(0, 'K'); await side.enters(9_000, '48'); await side.from(9_100, 'K', 'end', { wrong: true }); }),
  () => asOld({ name: 'no proof within 5 seconds' }, async (side) => { await side.asks(0, 'K'); await side.enters(9_000, '47'); await side.after(15_000); }),
  () => asOld({ name: 'a request has one try: digits typed again count for it no more', guards: 'stranger' }, async (side) => { await side.asks(0, 'K'); await side.enters(9_000, '48'); await side.enters(9_100, '47'); await side.after(15_000); }),
  () => asOld({ name: 'the word of the new key is signed for something else', guards: 'stranger' }, async (side) => { await side.asks(0, 'K'); await side.enters(9_000, '47'); await side.from(9_100, 'K', 'end'); await side.from(9_200, 'K', 'join', { wrong: true }); }),
  () => asOld({ name: 'the word of the new key does not come within 30 seconds' }, async (side) => { await side.asks(0, 'K'); await side.enters(9_000, '47'); await side.from(9_100, 'K', 'end'); await side.after(40_000); }),
  () => asOld({ name: 'the new device says nothing after the list: it ends after 30 seconds and stays in', guards: 'cut' }, async (side) => { await side.asks(0, 'K'); await side.enters(9_000, '47'); await goesIn(side, 9_100, 'K'); await side.after(40_000); await side.asksAgain(41_000, 'K again', { key: 'K' }); }),
  () => asOld({ name: 'was that one removed? no', inside: 'R:A A+B' }, async (side) => { await side.asks(0, 'K'); await side.from(1_000, 'K', { gone: 'B' }); }),
  () => asOld({ name: 'was that one removed? yes, and this proves it', guards: 'stranger', inside: 'R:A A+B A-B' }, async (side) => { await side.asks(0, 'K'); await side.from(1_000, 'K', { gone: 'B' }); }),
  () => asOld({ name: 'asked about a removal, it answers once' , inside: 'R:A A+B A-B' }, async (side) => { await side.asks(0, 'K'); await side.from(1_000, 'K', { gone: 'B' }); await side.from(1_100, 'K', { gone: 'B' }); }),
  () => asOld({ name: 'the list for a key that is in', guards: 'cut', inside: 'R:A A+B' }, (side) => side.asksAgain(0, 'B', { key: 'B' })),
  () => asOld({ name: 'the list for a key that is in, signed for another question', guards: 'stranger', inside: 'R:A A+B' }, (side) => side.asksAgain(0, 'B', { key: 'B', wrong: true })),
  () => asOld({ name: 'the list for a key that was removed', guards: 'stranger', inside: 'R:A A+B A-B' }, (side) => side.asksAgain(0, 'B', { key: 'B' })),
  () => asOld({ name: 'the list for a key nobody let in', guards: 'stranger' }, async (side) => { await side.asksAgain(0, 'K', { key: 'K' }); await side.after(30_000); }),
  () => asOld({ name: 'a way that does not lead to the key', guards: 'stranger', inside: 'R:A A+B' }, async (side) => { await side.asksAgain(0, 'K', { key: 'K' }); await side.from(100, 'K', { way: 'R:A A+B B+C', of: 'C' }); }),
  () => asOld({ name: 'a way through a device that was removed', guards: 'stranger', inside: 'R:A A+B A-B' }, async (side) => { await side.asksAgain(0, 'C', { key: 'C' }); await side.from(100, 'C', { way: 'R:A A+B B+C', of: 'C' }); }),
  () => asOld({ name: 'one key asks for the list 31 times in a minute; every other key still gets its answer', guards: 'cut', inside: 'R:A A+B' }, async (side) => {
    for (let i = 0; i < 31; i++) await side.asksAgain(i * 10, `K ${i + 1}`, { key: 'K' });
    await side.asksAgain(400, 'B', { key: 'B' }); await side.asksAgain(500, 'C', { key: 'C' });
  }),
  () => asOld({ name: 'questions with the key of a device that is in and a wrong signature use up none of its own', guards: 'cut', inside: 'R:A A+B' }, async (side) => {
    for (let i = 0; i < 31; i++) await side.asksAgain(i * 10, `S ${i + 1}`, { key: 'B', wrong: true });
    await side.asksAgain(400, 'B', { key: 'B' });
  }),
  () => asOld({ name: 'the app is closed: what it holds ends' }, async (side) => { await side.asks(0, 'K'); await side.restart(1_000); await side.asks(2_000, 'K2', { key: 'K2' }); }),
);
