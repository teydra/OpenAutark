// The company's process makes its own decision, even if the speaking process said yes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { Entries, Entry } from '../../../src/shared/person/index.ts';
import type { DeviceEntry } from '../../../src/runtime/numbers/types.ts';
import type { Load } from '../../../src/runtime/person/companies/ask.ts';
import { mayLoad, type Check } from '../../../src/runtime/remote/load-check.ts';

const ask: Load = JSON.parse(readFileSync(new URL('../../link-vectors/person-load-v1.json', import.meta.url), 'utf8')).loads[0].body;
const { holder, person, company, n, ref, device } = ask;
const root = 'test', above = 'above';
const add = (by: string, key: string): Entry => ({ t: 'add', root, by, key, join: '', yes: '', sig: '' });
const list: Entries = [
  { t: 'open', root, key: holder, yes: '', sig: '' }, add(holder, above), add(above, person),
];
const row: DeviceEntry = { n: 1, user: 2, key: 'holder', kind: 'pc', name: 'Desk', ref: 'desk', commOnly: false, addedAt: 1 };
const removed = { ...row, key: 'old', ref: 'old', removedAt: 2 };
const tie = { ...ask.tie, device: removed.key, ref: removed.ref };
const paused = { ...row, key: 'old', ref: 'old' }; // `tie` is its tie, too
const held = (one: DeviceEntry) => one.key === paused.key;
const check: Check = {
  ask, peer: person, me: holder, company, n, list, allowed: true, connected: true, setup: true, gone: false, loading: false, claim: false, full: false,
  rows: [row], ties: [], self: row.key, user: row.user, own: () => false, left: () => false, held: () => false,
};
for (const [name, change, reason] of [
  ['a member adds only a device of that member', {}, 'yes'],
  ['this company is still loading', { loading: true }, 'loading'],
  ['this PC was removed here', { gone: true }, 'gone'],
  ['connections off', { connected: false }, 'rights'],
  ['company not set up', { setup: false }, 'rights'],
  ['no right to accept', { allowed: false }, 'rights'],
  ['a waiting claim', { claim: true }, 'claim'],
  ['no room to remember one more device', { full: true }, 'accept'],
  ['no room, and this PC was removed here', { full: true, gone: true }, 'gone'],
  ['no room, and no right to accept', { full: true, allowed: false }, 'rights'],
  ['no room, and removed in the company', { full: true, rows: [row, removed], ties: [tie] }, 'removed'],
  ['a different peer', { peer: above }, 'late'],
  ['an old line', { n: ask.id }, 'late'],
  ['another company', { company: holder }, 'late'],
  ['another holder', { me: above }, 'late'],
  ['a different folder', { ask: { ...ask, device: company } }, 'late'],
  ['holder no longer in', { list: [...list, { t: 'leave', by: holder, root, sig: '' }] }, 'late'],
  ['asker no longer in', { list: [...list, { t: 'leave', by: person, root, sig: '' }] }, 'late'],
  ['a finished list', { list: [...list, ...Array.from({ length: 198 }, (_, i) => add(holder, String(i)))] }, 'late'],
  ['the company lost its own entry', { rows: [] }, 'gone'],
  ['this PC belongs to another person', { rows: [{ ...row, user: 3 }] }, 'gone'],
  ['same key and same place again', { rows: [row, { ...row, key: device, ref }] }, 'yes'],
  ['same key and another place', { rows: [row, { ...row, key: device }] }, 'rights'],
  ['another key at this place', { rows: [row, { ...row, ref }] }, 'rights'],
  ['same place but another kind', { rows: [row, { ...row, key: device, ref, kind: 'phone' }] }, 'rights'],
  ['a member cannot take another user’s device', { rows: [row, { ...row, key: device, ref, user: 3 }] }, 'rights'],
  ['a removed key cannot be reused', { rows: [row, { ...removed, key: device, ref }], own: () => true }, 'removed'],
  ['removed in the company', { rows: [row, removed], ties: [tie] }, 'removed'],
  ['signed goodbye', { rows: [row, removed], ties: [tie], left: () => true }, 'yes'],
  ['own removal', { rows: [row, removed], ties: [tie], own: () => true }, 'yes'],
  ['unknown removal without a tie needs Accept', { rows: [row, removed] }, 'accept'],
  ['another user’s removal', { rows: [row, { ...removed, user: 3 }] }, 'yes'],
  ['above the asker', { rows: [row, removed], ties: [{ ...tie, person: above }] }, 'below'],
  ['above even with a shorter way too', { rows: [row, removed], ties: [{ ...tie, person: above }], list: [...list, add(holder, person)] }, 'below'],
  ['a listed own PC kept the asker', {
    rows: [row, removed], ties: [{ ...tie, person: above }, { ...tie, device: row.key, ref: 'desk', person: holder }],
    list: [...list, { t: 'remove', by: holder, out: [above], stay: [person], root, sig: '' }],
  }, 'yes'],
  ['a stay alone is not the company’s word', {
    rows: [row, removed], ties: [{ ...tie, person: above }],
    list: [...list, { t: 'remove', by: holder, out: [above], stay: [person], root, sig: '' }],
  }, 'below'],
  ['a second device beside one that is not on hold', { rows: [row, paused], ties: [tie] }, 'yes'],
  ['the asker’s earlier place is on hold here', { rows: [row, paused], ties: [tie], held }, 'accept'],
  ['a device on hold brought the asker in', { rows: [row, paused], ties: [{ ...tie, person: above }], held }, 'accept'],
  ['a device on hold that has nothing to do with the asker', { rows: [row, paused], ties: [{ ...tie, person: 'someone' }], held }, 'yes'],
  ['nobody knows whose the device on hold is', { rows: [row, paused], held }, 'accept'],
  ['the only person here, and no tie says that it was the asker', { rows: [row, paused], own: () => true, held }, 'yes'],
  ['another user’s device on hold', { rows: [row, { ...paused, user: 3 }], held }, 'yes'],
  ['on hold and removed: the removal says when', { rows: [row, removed], ties: [tie], held }, 'removed'],
  ['this PC is on hold in its own list', { held: (one) => one.key === row.key }, 'gone'],
  ['a device on hold cannot vouch for the asker', {
    rows: [row, removed, { ...row, key: 'vouch', ref: 'vouch' }], held: (one) => one.key === 'vouch',
    ties: [{ ...tie, person: above }, { ...tie, device: 'vouch', ref: 'vouch', person: holder }],
    list: [...list, { t: 'remove', by: holder, out: [above], stay: [person], root, sig: '' }],
  }, 'below'],
] satisfies [string, Partial<Check>, string][]) {
  test(name, () => assert.equal(mayLoad({ ...check, ...change }).reason, reason));
}
