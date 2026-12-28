// identity-sync P5 at the numbers door: a device that joins a company through the pairing flow takes the company's lists
// as they are and yields its own numbers – it is device n of user u there, its first-run agent moves above the company's
// users, every stamp it made is re-stamped onto its new numbers and its counters go on; a member's device is that
// member's (its devices and counter follow it). Communication only is a device's flag, announced like every change.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { createNumbers, type DeviceEntry, type UserEntry } from '../../../src/runtime/numbers/index.ts';
import { Feed, OLD } from '../../../src/runtime/devices/sync/feed.ts';
import { SEED, T, clock, company, pcId } from './rig.ts';

const NEW_PC = pcId(T + 500_000);

/** A PC at its first run, before it joins: its owner, the first-run Manager, itself – numbered 1, 2 and device 1. */
function freshPc(): Db {
  const db = new Db(':memory:');
  migrate(db);
  db.run(`INSERT INTO people (id, name, title, status, created_at, updated_at) VALUES ('human', '', 'CEO', 'active', ?, ?)`, [T + 400_000, T + 400_000]);
  db.run(`INSERT INTO agents (id, name, role, avatar, manager_id, created_by, created_at, updated_at) VALUES ('ag_mine0001', 'Manager', 'Role', '{}', NULL, 'human', ?, ?)`, [T + 400_010, T + 400_010]);
  db.run(`INSERT INTO devices (id, name, kind, role, fingerprint, public_key, self, allow) VALUES (?, 'Studio', 'pc', 'home', 'fp_new', 'key_new', 1, '{}')`, [NEW_PC]);
  return db;
}

const user = (n: number, ref: string, kind: 'human' | 'ai' = 'human', role: 'ceo' | 'member' = 'member'): UserEntry => ({ n, ref, kind, name: ref, role, status: 'active', addedAt: T + n });
const device = (n: number, ref: string, key: string, kind: DeviceEntry['kind'], owner = 1, addedBy?: number): DeviceEntry =>
  ({ n, user: owner, kind, name: ref, key, commOnly: false, addedAt: T + 100 * n, ref, ...(addedBy !== undefined ? { addedBy } : {}) });

/** The company's lists as the accepting device hands them over (remote/accept.ts grantFor). */
const company3 = (me: DeviceEntry) => ({
  users: [user(1, 'human', 'human', 'ceo'), user(2, 'ag_lukas001', 'ai'), user(3, 'per_bea00001')],
  devices: [device(1, 'dev_tower', 'key_tower', 'pc'), device(2, 'dev_pixel', 'key_pixel', 'phone'), me],
});

test("join (My ID): the CEO's new PC is device 3 of user 1; its first-run agent moves above the company's users; its stamps follow", () => {
  const db = freshPc();
  const heard: string[] = [];
  const numbers = createNumbers({ db, clock, bus: { emit: (name: string, event: { list: string; n: number }) => { heard.push(`${event.list} ${event.n}`); } } as never });
  assert.deepEqual(numbers.self(), { user: 1, device: 1 }, 'before: its own company of one');
  assert.equal(numbers.userOf('ag_mine0001')?.n, 2);
  // Before the join it made a chat under its owner and one as its agent (stamps), with a line referring to the chat.
  const chat = numbers.next();
  const byAgent = numbers.next(2);
  db.run(`INSERT INTO conversations (id, title, created_by, created_at, updated_at) VALUES (?, 'Mine', 'human', ?, ?)`, [chat, T, T]);
  db.run(`INSERT INTO conversations (id, title, created_by, created_at, updated_at) VALUES (?, 'Agent', 'ag_mine0001', ?, ?)`, [byAgent, T, T]);
  db.run(`INSERT INTO messages (id, conversation_id, seq, author_id, author_kind, body, created_at) VALUES ('msg_1', ?, 1, 'human', 'human', 'hi', ?)`, [chat, T]);
  assert.deepEqual([chat, byAgent], ['1.1.1', '2.1.1']);

  const result = numbers.join(company3(device(3, NEW_PC, 'key_new', 'pc', 1, 1)), { user: 1, device: 3 });
  assert.deepEqual(numbers.self(), { user: 1, device: 3 });
  assert.deepEqual([numbers.userOf('human')?.n, numbers.userOf('ag_lukas001')?.n, numbers.userOf('per_bea00001')?.n, numbers.userOf('ag_mine0001')?.n], [1, 2, 3, 4], "the company's numbers stay; mine moves above them");
  assert.deepEqual(numbers.devices().map((entry) => `${entry.n} ${entry.ref} ${entry.kind}`), ['1 dev_tower pc', '2 dev_pixel phone', `3 ${NEW_PC} pc`]);
  assert.equal(numbers.device(3)?.addedBy, 1, 'accepted by the tower, as the company\'s list says');
  assert.deepEqual([result.users, result.devices, result.added], [[[2, 4]], [[1, 3]], { users: 2, devices: 2 }]);
  assert.deepEqual(db.all<{ id: string }>('SELECT id FROM conversations ORDER BY title').map((row) => row.id), ['4.3.1', '1.3.1'], 'Agent, Mine: re-stamped onto the new numbers');
  assert.equal(db.get<{ conversation_id: string }>('SELECT conversation_id FROM messages')?.conversation_id, '1.3.1', 'the reference moved with it');
  assert.equal(numbers.next(), '1.3.2', 'the counter goes on under the new device number');
  assert.equal(numbers.next(4), '4.3.2');
  assert.ok(heard.includes('users 4') && heard.includes('devices 3'), 'every moved number is announced');
});

test("join: what this PC knows of a message it removed as old moves with its ids, so the company's message of that id is no removed one", () => {
  const db = freshPc();
  const numbers = createNumbers({ db, clock });
  const feed = new Feed(db, () => T);
  const unwatch = feed.watch();
  const chat = numbers.next(), gone = numbers.next();
  db.run(`INSERT INTO conversations (id, title, created_by, created_at, updated_at) VALUES (?, 'Mine', 'human', ?, ?)`, [chat, T, T]);
  db.run(`INSERT INTO messages (id, conversation_id, seq, author_id, author_kind, body, created_at) VALUES (?, ?, 1, 'human', 'human', 'old', ?)`, [gone, chat, T]);
  db.tx(() => feed.keptOld('messages', [gone], () => db.run('DELETE FROM messages WHERE id = ?', [gone])));
  assert.equal(gone, '1.1.2');

  numbers.join(company3(device(3, NEW_PC, 'key_new', 'pc', 1, 1)), { user: 1, device: 3 });
  assert.equal(feed.get('messages', '1.1.2'), undefined, "1.1.2 is the tower's message now");
  assert.equal(feed.get('messages', '1.3.2')?.h, OLD);
  unwatch();
});

test("join (Company ID): a member's device is device 4 of user 3; its devices and counter are that member's; the lists are the company's", () => {
  const db = freshPc();
  const numbers = createNumbers({ db, clock });
  db.run(`INSERT INTO devices (id, name, kind, role, fingerprint, public_key, self, paired_at, revoked_at, allow) VALUES ('dev_oldphone', 'Old', 'phone', 'client', 'fp_old', 'key_old', 0, ?, ?, '{}')`, [T, T + 1]);
  numbers.next(); numbers.next(); // two stamps of its person before the join (no row holds them)
  const me = device(4, NEW_PC, 'key_new', 'pc', 3, 2);
  const result = numbers.join(company3(me), { user: 3, device: 4 });
  assert.deepEqual(numbers.self(), { user: 3, device: 4 });
  assert.equal(numbers.userOf('human')?.n, 1, "the company's user 1 – the CEO, as on every device of the company");
  assert.deepEqual([numbers.user(1)?.name, numbers.user(1)?.role], ['human', 'ceo'], "not this device's profile: the CEO's record lives on the CEO's devices – named as the company's list says (here the rig's name, its ref)");
  assert.deepEqual([numbers.user(2)?.name, numbers.user(2)?.kind, numbers.user(2)?.status], ['ag_lukas001', 'ai', 'active'], 'a colleague whose record is not here: by the list, active – not a removed id');
  db.run(`UPDATE people SET name = 'Bea' WHERE id = 'human'`); // this device's own person record (the profile's name in the app)
  assert.deepEqual([numbers.user(3)?.name, numbers.user(3)?.role, numbers.user(3)?.status], ['Bea', 'member', 'active'], "its own user is named by its own person record – a member, not removed while the company's record has not arrived");
  assert.equal(numbers.device(4)?.user, 3);
  assert.equal(numbers.counter(), 2, "its person's counter is user 3's now: no stamp 3.4.1 can come twice");
  assert.equal(numbers.next(), '3.4.3');
  assert.deepEqual(result.devices, [[1, 4]]);
  assert.equal(db.get<{ n: number | null }>(`SELECT n FROM devices WHERE id = 'dev_oldphone'`)?.n, null, 'a row removed before it had a number gets none');
});

test('join on a database that already holds company rows: a device of mine the company knows takes its number; one it does not know moves above', () => {
  const db = company(SEED); // Tower (1), Anna PC (2), Notebook (3), Galaxy (4), Pixel (5) – here the Notebook joins another company's lists
  const numbers = createNumbers({ db, clock });
  const theirs = {
    users: [user(1, 'human', 'human', 'ceo'), user(2, 'per_anna0001')],
    devices: [device(1, 'dev_far', 'key_far', 'pc'), device(2, 'dev_phone1', 'key_dev_phone1', 'phone'), device(3, 'tower-ref', `key_${SEED.self}`, 'pc')],
  };
  numbers.join(theirs, { user: 1, device: 3 });
  assert.deepEqual(numbers.self(), { user: 1, device: 3 });
  assert.equal(numbers.deviceByRef('dev_phone1')?.n, 2, 'the Galaxy is 2 in the company\'s list');
  assert.equal(numbers.deviceByRef('dev_far')?.n, 1);
  const others = numbers.devices().filter((entry) => entry.n > 3).map((entry) => entry.name).sort();
  assert.deepEqual(others, ['Anna PC', 'Notebook', 'Pixel'], 'the rest move above the company\'s numbers');
  assert.equal(new Set(numbers.devices({ withRemoved: true }).map((entry) => entry.n)).size, numbers.devices({ withRemoved: true }).length, 'unique');
  assert.equal(numbers.userOf('per_anna0001')?.n, 2);
});

test('setCommOnly: a device\'s flag, announced once per change', () => {
  const db = freshPc();
  const heard: string[] = [];
  const numbers = createNumbers({ db, clock, bus: { emit: (_name: string, event: { list: string; n: number }) => { heard.push(`${event.list} ${event.n}`); } } as never });
  heard.length = 0;
  numbers.setCommOnly(1, true);
  numbers.setCommOnly(1, true);
  assert.equal(numbers.device(1)?.commOnly, true);
  numbers.setCommOnly(1, false);
  assert.equal(numbers.device(1)?.commOnly, false);
  numbers.setCommOnly(9, true); // no such device: nothing
  assert.deepEqual(heard, ['devices 1', 'devices 1']);
});

test('hold: held, held for something else and let go are each announced once; the same said again is not', () => {
  const db = freshPc();
  const heard: string[] = [];
  const numbers = createNumbers({ db, clock, bus: { emit: (_name: string, event: { list: string; n: number }) => { heard.push(`${event.list} ${event.n}`); } } as never });
  const { key } = numbers.device(1)!;
  const says = (...tie: Array<{ of: string; ref?: string; leads: boolean; waits: string[] }>) => {
    heard.length = 0;
    numbers.hold!(new Map(tie.map((one) => [key, one])));
    return [...heard];
  };
  assert.deepEqual(says({ of: 'x', leads: false, waits: ['a', 'b'] }), ['devices 1']);
  assert.deepEqual(says({ of: 'x', leads: false, waits: ['a', 'b'] }), []);
  assert.deepEqual(says({ of: 'x', leads: false, waits: ['a'] }), ['devices 1'], 'one PC less is missing');
  assert.deepEqual(says({ of: 'x', leads: true, waits: ['a'] }), ['devices 1']);
  assert.deepEqual(says(), ['devices 1']);
  assert.deepEqual(says(), []);
});
