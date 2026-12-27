// This device in its person's My ID (23.12.2026), on the PC: the key and the signed list at the root, and who speaks for them.
// - store.ts    where the record lies, and the way to a Speaker
// - look.ts     what this device is now
// - speaker.ts  everything done in this device's name
// - record.ts   the file: one change whole or not at all, and never emptier than it was
// - lock.ts     one process at a time
// - own.ts      the key while the process runs: made, sealed, opened
// - seal.ts     how the private key lies on the disk
// The rule itself is shared/person. What runs on top of them, and who uses what:
// - start.ts       turns it on for one company of the PC (main.ts); alone.ts and beside.ts: whether this PC is alone
// - service.ts     My ID while Autark runs, for the calls (rpc/handlers/my-id.ts) and the agents' tool; view.ts: what the menu sees
// - own-screen.ts  who may sign: the one check for every step in the person's name; agents.ts and remove-tool.ts: an agent's way
// - meeting.ts     the person's own connection to our server; number.ts: how the number is taken
// - speaking.ts    what stands while this process speaks: the lines, the meeting server and the own network, put together
// - links.ts       the lines to the person's other devices, line.ts: what is said on them, near.ts: finding them on this network
// - talk.ts        further kinds of messages on those lines, and who was heard after an ask
// - own-devices.ts the door to all of that for the rest of the app; line-ticket.ts: the way to it from another company of this PC
// - whom.ts        which devices those are; patience.ts and turns.ts: how much work they may make here, one thing after the other
// - notes.ts       names, and which removal has not reached whom: beside the signed list, never deciding anything
// - notice.ts      the one notification that a new device asks: on every PC of the person, and gone once it is answered
// - said.ts, said-digits.ts, join-tool.ts   an agent's way to join and let in: only with what the person has just said to it
// - joining.ts     how a new device comes in with two digits: puts together what lies in join/
//   join/run.ts, request.ts    the new device: who answers for the number, its digits, its word, the list
//   join/desk.ts               the device that is in: the requests that wait, the digits typed there
//   join/tries.ts              how many tries either side has left, on the disk
//   join/words.ts, sealed.ts   what the two say to each other, and how it is sealed; told.ts: whether one of them was removed
//   join/near-ask.ts, server-line.ts   the two ways between them
//   join/list-ask.ts, introduce.ts     the list once more, for a device that is in and one that has not heard of it
// Owns: the door to the key, the list and the Speaker. Never: screens, connections, loading a company.

export { personStore, PersonStore, type PersonDeps } from './store.ts';
export type { Is, Look } from './look.ts';
export type { Speaker } from './speaker.ts';
export type { Seen, Unusable } from './record.ts';
