// This device in its person's My ID (23.12.2026), on the PC: the key and the signed list at the root, and who speaks for them.
// - store.ts    where the record lies, and the way to a Speaker
// - look.ts     what this device is now
// - speaker.ts  everything done in this device's name
// - record.ts   the file: one change whole or not at all, and never emptier than it was
// - lock.ts     one process at a time
// - own.ts      the key while the process runs: made, sealed, opened
// - seal.ts     how the private key lies on the disk
// The rule itself is shared/person. Nothing uses this folder yet.
// Owns: the door to them. Never: screens, connections, loading a company.

export { personStore, PersonStore, type PersonDeps } from './store.ts';
export type { Is, Look } from './look.ts';
export type { Speaker } from './speaker.ts';
export type { Seen, Unusable } from './record.ts';
