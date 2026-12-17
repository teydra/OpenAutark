// The numbers island (identity-sync P4, runtime/numbers): the converter numbers existing users and devices in one order every
// device of a company computes alike (owner first, people and agents by creation; PCs by the time in their id, then phones
// by pairing), idempotently, removed devices and an employer's PC left out; a device that comes in later takes the next free
// number and keeps it; stamps come from a durable counter per user; syncedId falls back to an old-shape id without numbers;
// the merge rule is the same from both sides (earlier acceptance keeps a number, the same entry keeps one); take() moves
// numbers and re-stamps ids and references, leaving words and versions alone; the legend is capped.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { createNumbers, giveDevice, giveUser, mergeNumbers, numberMissing, syncedId, LEGEND_USERS } from '../../../src/runtime/numbers/index.ts';
import { idTime } from '../../../src/runtime/numbers/ensure.ts';
import { legendText } from '../../../src/runtime/numbers/legend.ts';
import { statusLines } from '../../../src/runtime/root/status.ts';
import { isStamp } from '../../../src/shared/stamp.ts';
import { Feed } from '../../../src/runtime/devices/sync/feed.ts';
import type { UserEntry } from '../../../src/runtime/numbers/types.ts';
import { SEED, T, clock, company, first, second } from './rig.ts';

const numbersOf = (db: Db) => ({
  users: db.all<{ n: number; ref: string }>('SELECT n, ref FROM users ORDER BY n').map((row) => `${row.n}=${row.ref}`),
  devices: db.all<{ n: number | null; name: string; user_n: number | null }>('SELECT n, name, user_n FROM devices ORDER BY n IS NULL, n, name').map((row) => `${row.n ?? '-'}=${row.name}/u${row.user_n ?? '-'}`),
});

test('the converter numbers users and devices in the one order, once, and every PC of the company gets the same numbers', () => {
  const db = company(SEED);
  assert.deepEqual(numbersOf(db), {
    users: ['1=human', '2=ag_manager1', '3=ag_ida00001', '4=ag_old00001', '5=per_anna0001', '6=per_gone0001'],
    devices: ['1=Tower/u1', '2=Anna PC/u5', '3=Notebook/u1', '4=Galaxy/u1', '5=Pixel/u1', '-=Dead/u-', '-=Employer/u-', '-=Gone/u-'],
  }, 'owner first, then by creation; PCs by the time in their id (the first PC is 1), then phones by pairing; removed ones and the PC of an employer (another company) none');
  assert.deepEqual(numberMissing(db, clock.now()), { users: 0, devices: 0, given: [] }, 'idempotent');
  const other = company({ ...SEED, self: second }); // the notebook's copy of the same company
  assert.deepEqual(numbersOf(other), numbersOf(db), 'the notebook computes the same numbers without talking');
  assert.equal(idTime(first, clock.now()), T - 5_000_000);
  assert.equal(idTime('dev_60stj1qm7jwspjiwik50', clock.now()), undefined, "a phone's own id carries no time");
});

test('the door: entries from the one source of each fact, a new device row takes the next free number and keeps it', () => {
  const db = company(SEED);
  const numbers = createNumbers({ db, clock, ownerName: () => 'Noah' });
  assert.deepEqual(numbers.self(), { user: 1, device: 1 });
  assert.deepEqual(numbers.user(1), { n: 1, ref: 'human', kind: 'human', addedAt: T, name: 'Noah', role: 'ceo', title: 'CEO', status: 'active' });
  assert.equal(numbers.userOf('ag_ida00001')?.manager, 2, "Ida reports to the Manager – by its number");
  assert.equal(numbers.userOf('ag_manager1')?.manager, 1, 'a top agent reports to the CEO');
  assert.equal(numbers.userOf('ag_old00001')?.status, 'archived');
  assert.equal(numbers.userOf('per_gone0001')?.status, 'removed');
  assert.equal(numbers.deviceByKey(`key_${second}`)?.n, 3);
  assert.equal(numbers.deviceByRef('dev_phone1')?.kind, 'phone');
  assert.equal(numbers.devices().length, 5);

  const row = (id: string, kind: string) => db.run(`INSERT INTO devices (id, name, kind, role, fingerprint) VALUES (?, ?, ?, 'client', ?)`, [id, id, kind, `fp_${id}`]);
  row('dev_new', 'browser');
  assert.equal(giveDevice(db, 'dev_new', { at: T + 900 }), 6, 'the next free number');
  assert.deepEqual([numbers.device(6)?.user, numbers.device(6)?.addedBy, numbers.device(6)?.kind], [1, 1, 'web'], 'the owner as its user; this device accepted it');
  db.run(`UPDATE devices SET revoked_at = ? WHERE id = 'dev_new'`, [T + 1000]);
  assert.equal(numbers.device(6)?.removedAt, T + 1000, 'a removed device keeps its number');
  db.run(`UPDATE devices SET revoked_at = NULL WHERE id = 'dev_new'`);
  assert.equal(giveDevice(db, 'dev_new', { at: T + 2000 }), 6, 'paired again: the same number');
  row('dev_anna', 'phone');
  assert.deepEqual([giveDevice(db, 'dev_anna', { personId: 'per_anna0001', at: T }), numbers.device(7)?.user], [7, 5], "a person's device is that person's");
  assert.equal(giveUser(db, 'per_new00001', 'human', T + 2000), 7, 'a person added: the next free user number');
  assert.equal(giveUser(db, 'per_new00001', 'human', T + 3000), 7, 'idempotent');
  // One company: whose a device is comes from the Accept (`user`), never guessed – a colleague's row is never mine
  row('dev_colleague', 'pc');
  assert.equal(giveDevice(db, 'dev_colleague', { colleague: true, at: T }), undefined, "a colleague's PC without its user: no number until the lists bring it");
  assert.deepEqual([giveDevice(db, 'dev_colleague', { colleague: true, user: 7, at: T }), numbers.device(8)?.user], [8, 7], 'the user Accept named');
  row('dev_newphone', 'phone');
  assert.deepEqual([giveDevice(db, 'dev_newphone', { user: 7, at: T }), numbers.device(9)?.user], [9, 7], 'a phone without a person on the row: the named user, not this device\'s');
});

test('stamps: one durable counter per user on this device; syncedId falls back to an old-shape id without numbers', () => {
  const db = company(SEED);
  const numbers = createNumbers({ db, clock });
  assert.equal(numbers.next(), '1.1.1');
  assert.equal(numbers.next(), '1.1.2');
  assert.equal(numbers.next(3), '3.1.1', "an agent's own counter");
  assert.equal(createNumbers({ db, clock }).next(), '1.1.3', 'the counter was written before the stamp left (a restart continues)');
  numbers.atLeast('1.1.40');
  numbers.atLeast('1.3.99'); // another device's stamp: nothing here
  assert.deepEqual([numbers.counter(), numbers.counter(3)], [40, 1]);
  assert.match(syncedId(db, 'ch', T), /^ch_[0-9a-z]{8}$/, 'stamps as ids are off until the sync takes the lists first (P6)');
  createNumbers({ db, clock, stampIds: true });
  assert.equal(syncedId(db, 'ch', T), '1.1.41');
  assert.equal(syncedId(db, 'ag', T, 'ag_ida00001'), '3.1.2', 'of the acting user');
  const empty = new Db(':memory:');
  migrate(empty);
  assert.match(syncedId(empty, 'ch', T), /^ch_[0-9a-z]{8}$/, 'no number here yet: the old shape');
  assert.throws(() => createNumbers({ db: empty, clock }).next(), /no number yet/);
});

test('merge: the same numbers from both sides; the earlier acceptance keeps a number; one entry keeps one number', () => {
  const a = [{ id: 'tower', n: 1, at: 1 }, { id: 'pixel', n: 3, at: 10 }, { id: 'ida', n: 4, at: 5 }];
  const b = [{ id: 'tower', n: 1, at: 1 }, { id: 'ipad', n: 3, at: 8 }, { id: 'ida', n: 5, at: 5 }, { id: 'nb', n: 2, at: 2 }];
  const ab = mergeNumbers(a, b);
  const ba = mergeNumbers(b, a);
  assert.deepEqual(Object.fromEntries(ab.numbers), Object.fromEntries(ba.numbers), 'symmetric');
  assert.deepEqual(Object.fromEntries(ab.numbers), { tower: 1, nb: 2, ida: 4, ipad: 3, pixel: 6 }, 'ipad was accepted before pixel; ida takes the number nobody else claims');
  assert.deepEqual([...ab.mine], [[3, 6]]);
  assert.deepEqual([...ba.mine], [[5, 4]]);
  assert.deepEqual(ab.added.sort(), ['ipad', 'nb']);
  // Property: random lists from both sides always give unique numbers, the same on both sides, an untouched number for
  // every entry both sides agree on and nobody else claims.
  let seed = 7;
  const random = (max: number) => { seed = (seed * 48271) % 2147483647; return seed % max; };
  for (let round = 0; round < 300; round++) {
    const list = () => Array.from({ length: random(8) }, (_, i) => ({ id: `e${random(10)}`, n: 1 + random(9), at: random(50) + i })).filter((entry, i, all) => all.findIndex((x) => x.id === entry.id) === i && all.findIndex((x) => x.n === entry.n) === i);
    const x = list();
    const y = list();
    const one = mergeNumbers(x, y);
    const two = mergeNumbers(y, x);
    assert.deepEqual(Object.fromEntries([...one.numbers].sort()), Object.fromEntries([...two.numbers].sort()));
    assert.equal(new Set(one.numbers.values()).size, one.numbers.size, 'unique');
  }
});

test('take: two devices that numbered apart reach the same lists; the loser re-stamps its ids and references, never words', () => {
  const tower = company(SEED);
  const notebook = company({ ...SEED, self: second, phones: [{ id: 'dev_ipad1', name: 'iPad', pairedAt: T + 550 }] }); // knows another phone only
  const atTower = createNumbers({ db: tower, clock });
  const data = mkdtempSync(path.join(os.tmpdir(), 'wf-numbers-'));
  const atNotebook = createNumbers({ db: notebook, clock, paths: { data } });
  assert.equal(atNotebook.deviceByRef('dev_ipad1')?.n, 4, 'the notebook gave its iPad number 4 – the tower gave 4 to the Galaxy');
  // The notebook made a chat with a stamp id while the two had not met; a line in it, a reference in JSON, and words.
  const chat = atNotebook.next();
  notebook.run(`INSERT INTO conversations (id, title, created_by, settings, created_at, updated_at) VALUES (?, 'Plan 1.3.1', 'human', ?, ?, ?)`, [chat, JSON.stringify({ parentId: chat }), T, T]);
  notebook.run(`INSERT INTO messages (id, conversation_id, seq, author_id, author_kind, body, created_at) VALUES ('msg_x', ?, 1, 'human', 'human', ?, ?)`, [chat, `see "${chat}"`, T]);
  assert.equal(chat, '1.3.1');
  // Both devices merge each other's lists (P6 calls take() at link-up); here the conflict is on the phones only.
  const fromTower = { users: atTower.users(), devices: atTower.devices({ withRemoved: true }) };
  const fromNotebook = { users: atNotebook.users(), devices: atNotebook.devices({ withRemoved: true }) };
  const t = atTower.take(fromNotebook);
  const n = atNotebook.take(fromTower);
  const list = (numbers: typeof atTower) => numbers.devices().map((device) => `${device.n}=${device.name}`).sort();
  assert.deepEqual(list(atTower), list(atNotebook), 'the same devices list on both sides');
  assert.deepEqual(list(atTower), ['1=Tower', '2=Anna PC', '3=Notebook', '4=iPad', '5=Pixel', '6=Galaxy'].sort(), 'the iPad was accepted first: it keeps 4');
  assert.deepEqual([t.devices, n.devices, t.restamped], [[[4, 6]], [], 0], "a phone's move re-stamps nothing (phones make no stamps yet)");
  assert.deepEqual([t.added, n.added], [{ users: 0, devices: 1 }, { users: 0, devices: 2 }]);
  assert.equal(notebook.get<{ id: string }>('SELECT id FROM conversations')?.id, '1.3.1', 'the notebook kept 3: its chat stays');
  // Now the notebook's own number moves, as for a PC paired twice while its acceptors were apart. A CLI version that looks
  // like a stamp of device 3 is no row's id: it stays.
  notebook.run(`INSERT INTO kv (ns, key, value, updated_at) VALUES ('cli', 'probe', '{"version":"1.3.5"}', ?)`, [T]);
  const hire = atNotebook.next(); // an agent hired on the notebook meanwhile: its folder moves with its id
  notebook.run(`INSERT INTO agents (id, name, avatar, created_by, created_at, updated_at) VALUES (?, 'Mara', '{}', 'human', ?, ?)`, [hire, T, T]);
  mkdirSync(path.join(data, 'agents', hire), { recursive: true });
  const moved = atNotebook.take({ users: [], devices: [{ n: 3, user: 1, kind: 'pc', name: 'Older', key: 'key_older', commOnly: false, addedAt: 0, ref: 'dev_older' }] });
  assert.deepEqual(moved.devices, [[3, 7]], 'the earlier acceptance keeps 3; the notebook takes the next free number');
  assert.deepEqual(atNotebook.self(), { user: 1, device: 7 });
  const row = notebook.get<{ id: string; title: string; settings: string }>('SELECT id, title, settings FROM conversations')!;
  assert.deepEqual([row.id, JSON.parse(row.settings).parentId, row.title], ['1.7.1', '1.7.1', 'Plan 1.3.1'], 'id and JSON reference re-stamped, the title untouched');
  const line = notebook.get<{ conversation_id: string; body: string }>('SELECT conversation_id, body FROM messages')!;
  assert.deepEqual([line.conversation_id, line.body], ['1.7.1', `see "1.3.1"`], 'the reference moved with it, the words did not');
  assert.equal(moved.restamped, 4, 'the chat, its JSON reference, its line and the agent');
  assert.deepEqual(moved.ids.sort(), [['1.3.1', '1.7.1'], ['1.3.2', '1.7.2']]);
  assert.deepEqual([existsSync(path.join(data, 'agents', '1.7.2')), existsSync(path.join(data, 'agents', hire))], [true, false], 'the agent folder moved with it');
  rmSync(data, { recursive: true, force: true });
  assert.equal(notebook.get<{ value: string }>(`SELECT value FROM kv WHERE ns = 'cli'`)?.value, '{"version":"1.3.5"}', 'a version is no id');
  assert.equal(atNotebook.next(), '1.7.3', 'the counter goes on');
});

test('a move with the change list watching (a PC joining by an ID): its lines follow the ids, no clash with the lines the triggers note', () => {
  const notebook = company({ ...SEED, self: second });
  new Feed(notebook, clock.now).watch(); // as at runtime: TEMP triggers note every row change while restamp moves ids
  const atNotebook = createNumbers({ db: notebook, clock });
  const chat = atNotebook.next();
  notebook.run(`INSERT INTO conversations (id, title, created_by, settings, created_at, updated_at) VALUES (?, 'Plan', 'human', '{}', ?, ?)`, [chat, T, T]);
  notebook.run(`INSERT INTO messages (id, conversation_id, seq, author_id, author_kind, body, created_at) VALUES (?, ?, 1, 'human', 'human', 'hi', ?)`, [atNotebook.next(), chat, T]);
  const moved = atNotebook.take({ users: [], devices: [{ n: 3, user: 1, kind: 'pc', name: 'Older', key: 'key_older', commOnly: false, addedAt: 0, ref: 'dev_older' }] });
  assert.deepEqual(moved.devices, [[3, 6]]);
  const lines = notebook.all<{ kind: string; id: string }>(`SELECT kind, id FROM feed WHERE kind IN ('conversations', 'messages') ORDER BY kind`).map((line) => `${line.kind} ${line.id}`);
  assert.deepEqual(lines, ['conversations 1.6.1', 'messages 1.6.2'], 'one line per row, under its new id');
});

test('put (P6: one entry that won by the version order): the local holder of its number moves to the next free one and is announced; a PC move re-stamps', () => {
  const db = company(SEED);
  const heard: string[] = [];
  const numbers = createNumbers({ db, clock, bus: { emit: (name: string, event: { list: string; n: number }) => { heard.push(`${name} ${event.list} ${event.n}`); } } as never });
  numbers.put({ list: 'users', entry: { n: 4, ref: 'ag_far00001', kind: 'ai', name: 'Far', role: 'member', status: 'active', addedAt: T + 5 } });
  assert.deepEqual([numbers.userOf('ag_far00001')?.n, numbers.userOf('ag_old00001')?.n], [4, 7], 'Old held 4 here: it takes the next free number');
  assert.deepEqual(heard, ['numbers.changed users 7', 'numbers.changed users 4']);
  // The notebook (3) made a chat while another PC's entry for 3 won elsewhere: the notebook moves and its stamps go with it.
  const chat = numbers.next(); // device 1's stamp – untouched below
  db.run(`INSERT INTO conversations (id, title, created_by, created_at, updated_at) VALUES ('1.3.9', 'From the notebook', 'human', ?, ?)`, [T, T]);
  numbers.put({ list: 'devices', entry: { n: 3, user: 1, kind: 'pc', name: 'Studio', key: 'key_studio', commOnly: false, addedAt: T - 10_000_000, ref: 'dev_studio' } });
  assert.deepEqual([numbers.device(3)?.name, numbers.deviceByKey(`key_${second}`)?.n], ['Studio', 6], 'the earlier holder moved to the next free number');
  assert.equal(db.get<{ id: string }>(`SELECT id FROM conversations WHERE title = 'From the notebook'`)?.id, '1.6.9', "the notebook's stamp moved with it");
  assert.equal(chat, '1.1.1');
  assert.deepEqual(heard.slice(2), ['numbers.changed devices 6', 'numbers.changed devices 3']);
  numbers.put({ list: 'devices', entry: { ...numbers.device(3)!, name: 'Studio 2' } });
  assert.equal(numbers.device(3)?.name, 'Studio 2', 'a rename that arrives is taken');
});

test('the legend names active users and present devices, this device marked, capped with where the rest are', () => {
  const db = company(SEED);
  const numbers = createNumbers({ db, clock, ownerName: () => 'Noah' });
  db.run(`UPDATE devices SET comm_only = 1 WHERE id = 'dev_phone2'`);
  assert.equal(numbers.legend(), [
    'Users: 1 Noah (CEO) · 2 Manager (AI, Role) · 3 Ida (AI, Role) · 5 Anna (Sales)',
    'Devices: 1 Tower (this device) · 2 Anna PC (of Anna) · 3 Notebook · 4 Galaxy (phone) · 5 Pixel (phone, agents off)',
  ].join('\n'));
  const many: UserEntry[] = Array.from({ length: LEGEND_USERS + 3 }, (_, i) => ({ n: i + 1, ref: `r${i}`, kind: 'ai', name: `A${i}`, role: 'member', status: 'active' }));
  assert.match(legendText(many, []), / · \+3 more \(people\.list, agents\.list\)$/);
  assert.equal(legendText([], []), '');
  assert.ok(isStamp(numbers.next()));
  // STATUS.md says this device's numbers – and, without them, that new things keep old-shape ids (the fallback).
  assert.deepEqual(statusLines({ numbers: { device: 3, user: 1 }, problems: [] }), [{ word: 'ok', part: 'Numbers', reason: 'this device is 3, its user 1 – new chats, agents, spaces and schedules take stamps 1.3.n' }]);
  assert.equal(statusLines({ numbers: {}, problems: [] })[0].word, 'fallback');
});
