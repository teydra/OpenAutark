// A person's own devices (My ID, 23.12.2026): a short signed list that lives on those devices only. Whoever gets into it
// wrongly can load every company of that person, so each rule here has a test that fails without it.
// - keys.ts     one spelling for a key and a signature; what counts beside a library's answer (main-group.ts: the points for it)
// - entries.ts  open, add, remove, leave: their signed texts and their check
// - list.ts     who was ever in, who is in, joining two lists, the limits
// - taking.ts   from whom entries are taken, what a device that is out hears, what a removal takes along
// - proof.ts    what the meeting server and a new device are shown; the nine digits
// - scan-code.ts  the code a device shows so that a new one need not type them
// Owns: the door to them. Never: files, clock, network, private keys (runtime/person has the first and the last).

export { isKey, isSig, signedBy, type Verify } from './keys.ts';
export {
  addText, entryOk, firstText, idOf, isJoin, joinText, leaveText, MAX_ADDS, MAX_DEVICES, openText, removeText,
  type Add, type Entry, type Leave, type Open, type Remove,
} from './entries.ts';
export {
  begun, chainOf, finishOf, joined, MAX_REMOVALS, MAX_REMOVALS_ALL, openOf, restored, roomIn, standingOf,
  type Entries, type Finish, type Standing,
} from './list.ts';
export {
  cannotJoin, cannotLetIn, fallsWith, firstList, give, hear, joinList, MAX_ENTRIES, MAX_WRONG, meet, noticeFor, removalOf, take,
  type Falls, type NoRoom, type Notice, type Taken,
} from './taking.ts';
export { isPersonNumber, longOf, MAX_LINKS, personNumberOf, proofOf, proofOk, type PersonLink, type PersonProof } from './proof.ts';
export { MOST_PLACES, readScan, SCAN_START, scanText, type ScanCode } from './scan-code.ts';
