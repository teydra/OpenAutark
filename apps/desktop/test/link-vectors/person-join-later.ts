// The group `later` of person-join.ts: devices that come to the server while the new one's digits stand, and digits typed on a device
// that came there only a moment ago.
// Owns: these cases. Never: a rule; the group `asking`, where the case says who was found, or `desk`, where the device has been at the
// server for long.

import { MIN } from './person-join-base.ts';
import { asNew, type NewSide } from './person-join-new.ts';
import { asOld, type OldSide } from './person-join-old.ts';

const LAN = '192.168.1.20';
async function all(...cases: Array<() => Promise<object>>): Promise<object[]> { const out: object[] = []; for (const one of cases) out.push(await one()); return out; }
const INSIDE = 'R:A A+B';
/** The number is typed while the server names A alone. */
const typed = async (side: NewSide): Promise<void> => { await side.there(0, ['A']); await side.start(0, { number: 'R' }); };
const goesIn = async (side: OldSide, at: number, x: string): Promise<void> => { await side.from(at, x, 'end'); await side.from(at, x, 'join'); };

export const later = (): Promise<object[]> => all(
  () => asNew({ name: 'it searches every 10 seconds; a device that came later is asked, and nobody twice', guards: 'locked-out', inside: INSIDE, later: true }, async (side) => {
    await typed(side); await side.there(12_000, ['A', 'B']); await side.after(35_000); await side.from(36_000, 'B', { answer: '47' });
  }),
  () => asNew({ name: 'a device that came later refuses it because of its address: the digits end', guards: 'stranger', inside: INSIDE, later: true }, async (side) => {
    await typed(side); await side.there(5_000, ['A', 'B'], { refuses: { code: 'same_address' } }); await side.after(MIN);
  }),
  () => asNew({ name: 'a device that came later has no place left: that one takes no digits, and the digits stand', guards: 'locked-out', inside: INSIDE, later: true }, async (side) => {
    await typed(side); await side.there(5_000, ['A', 'B'], { refuses: { code: 'full' } }); await side.after(25_000);
  }),
  () => asNew({ name: 'a device that came later could not be reached: the next search asks it anew', guards: 'locked-out', inside: INSIDE, later: true }, async (side) => {
    await typed(side); await side.there(5_000, ['A', 'B'], { refuses: { code: 'unavailable' } }); await side.there(15_000, ['A', 'B']); await side.after(35_000);
  }),
  () => asNew({ name: 'the server does not answer a later search: the digits end 15 seconds after the last one that got its answer began', guards: 'stranger', later: true }, async (side) => {
    await typed(side); await side.server(12_000, 'waits'); await side.after(MIN);
  }),
  () => asNew({ name: 'the server refuses a later search for a short time: it asks again after that', guards: 'locked-out', later: true }, async (side) => {
    await typed(side); await side.server(5_000, { code: 'rate_limited', wait: 3 }); await side.server(12_000, 'answers'); await side.after(25_000);
  }),
  () => asNew({ name: 'the server refuses a later search for longer: the digits end, and it says until when', guards: 'stranger', later: true }, async (side) => {
    await typed(side); await side.server(5_000, { code: 'blocked', wait: 60 }); await side.after(2 * MIN);
  }),
  () => asNew({ name: 'four searches that found nobody: it asks the server no more, and the digits end', later: true }, async (side) => {
    await typed(side); await side.there(5_000, []); await side.after(2 * MIN);
  }),
  () => asNew({ name: 'a scanned code names its device: one search', guards: 'locked-out', later: true }, async (side) => {
    await side.there(0, ['A']); await side.start(0, { code: 'A' }); await side.from(200, 'A', 'here'); await side.after(MIN);
  }),
  () => asOld({ name: 'digits typed within 15 seconds after it came to the server wait, and are then tried once against all that ask', guards: 'stranger', later: true }, async (side) => {
    await side.reached(0, true); await side.asks(1_000, 'K'); await side.enters(2_000, '47'); await side.asks(12_000, 'L', { key: 'L', digits: '11' });
    await side.from(15_050, 'L', { ends: 'no_match' }); await goesIn(side, 15_100, 'K');
  }),
  () => asOld({ name: 'after those 15 seconds nothing waits', guards: 'locked-out', later: true }, async (side) => {
    await side.reached(0, true); await side.asks(1_000, 'K'); await side.enters(15_000, '47'); await goesIn(side, 15_100, 'K');
  }),
  () => asOld({ name: 'the new device ends its request meanwhile, or the person says no: nothing was tried', guards: 'locked-out', later: true }, async (side) => {
    await side.reached(0, true); await side.asks(1_000, 'K'); await side.enters(2_000, '47'); await side.from(3_000, 'K', { ends: 'cancelled' });
    await side.asks(4_000, 'L', { key: 'L' }); await side.enters(5_000, '47'); await side.declines(6_000);
  }),
  () => asOld({ name: 'the connection is lost meanwhile: nothing was tried, and the 15 seconds begin anew with the next one', guards: 'stranger', later: true }, async (side) => {
    await side.reached(0, true); await side.asks(1_000, 'K', { address: LAN }); await side.enters(2_000, '47'); await side.reached(3_000, false);
    await side.reached(4_000, true); await side.enters(5_000, '47'); await goesIn(side, 19_100, 'K');
  }),
  () => asOld({ name: 'not at the server: digits are tried against the own network alone', guards: 'stranger', later: true }, async (side) => {
    await side.reached(0, true); await side.asks(1_000, 'S', { key: 'S', digits: '11' }); await side.asks(2_000, 'K', { address: LAN });
    await side.reached(20_000, false); await side.enters(21_000, '47'); await goesIn(side, 21_100, 'K');
  }),
  () => asOld({ name: 'a scan names this device: its digits wait for nothing', guards: 'locked-out', later: true }, async (side) => {
    await side.reached(0, true); await side.code(500); await side.asks(1_000, 'K', { scan: 'open' }); await side.enters(2_000, '47'); await goesIn(side, 2_100, 'K');
  }),
);
