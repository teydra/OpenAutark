// What a CEO's phone takes when the company has two CEOs: the chats of its own person only, from whichever PC answers it. Whose
// a chat is can turn (she becomes an employee, and a CEO again): the phone drops the chat and gets it back, with its lines.
// Owns: devices/sync/phone-chats.ts as a phone meets it, with the phone's real store (ui/pwa/units.ts).
// Never: a real phone, or whose a chat is (ceo-directs.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from '../../../src/runtime/devices/sync/pull.ts';
import type { DeviceEntry } from '../../../src/runtime/numbers/types.ts';
import type { FeedPage } from '../../../src/shared/api/methods-receipts.ts';
import { PhoneUnits, type UnitBackend } from '../../../src/ui/pwa/units.ts';
import { AGENT, BEN, company, employee, open, PAIR, say, settled } from './ceo-net.ts';
import { link, type Net, type Pc, record } from './sync-net.ts';

/** A phone of `user`, known to `pc`. */
function phoneAt(net: Net, pc: Pc, id: string, user: number): string {
  const entry: DeviceEntry = { n: net.devices.size + 1, user, kind: 'phone', name: id, key: `key_${id}`, commOnly: false, addedAt: 0 };
  net.devices.set(id, entry);
  pc.numbers.know({ list: 'devices', entry });
  pc.repo.upsert(record(id, { kind: 'phone', role: 'client' }));
  return id;
}
/** What a phone takes from `pc` from its place on, page by page, and the place it is at then. */
async function takes(pc: Pc, phone: string, place: { after: number; epoch: string } = { after: 0, epoch: '' }) {
  const rows: Page['rows'] = [];
  for (let i = 0; i < 50; i++) {
    const page = await pc.sync.core.serve(place, phone) as Page;
    rows.push(...page.rows);
    place = { after: page.next, epoch: page.epoch };
    if (!page.more) break;
  }
  return {
    place,
    chat: (id: string) => rows.filter((row) => row.k === 'conversations' && row.id === id).at(-1),
    bodies: rows.filter((row) => row.k === 'messages' && row.s).map((row) => row.s!.body),
  };
}

test('a CEO\'s phone takes its own person\'s chats only, from whichever PC of the company', async (t) => {
  const { net, make } = company(t);
  const [host, lena] = [make('dev_host', 1), make('dev_lena', 2)];
  link(host, lena);
  await settled();
  const [hisPhone, herPhone] = [phoneAt(net, host, 'dev_sphone', 1), phoneAt(net, host, 'dev_lphone', 2)];
  const hers = open(lena);
  say(lena, hers, 'zebra');
  await settled();
  const before = await takes(host, herPhone);
  assert.deepEqual([before.chat(hers)?.s?.id ?? before.chat(hers)?.id, before.bodies], [hers, ['zebra']]);

  const his = open(host);
  say(host, his, 'walrus');
  await settled();
  const [onHis, onHers] = [await takes(host, hisPhone), await takes(host, herPhone, before.place)];
  assert.ok(onHis.chat(his)?.s, 'his own is on his phone');
  assert.deepEqual([onHis.bodies, onHis.chat(hers)?.s], [['walrus'], null]);
  assert.deepEqual([onHers.bodies, onHers.chat(his)?.s], [['zebra'], null], 'her phone asked once more from the start');
  // A phone takes only what is newer: the removal has the row's own time and a maker that sorts after it.
  const [row, gone] = [onHis.chat(his)!, onHers.chat(his)!];
  assert.deepEqual([gone.l, gone.at, gone.by > row.by], [row.l, row.at, true]);
  assert.notEqual(onHers.place.epoch, before.place.epoch);
});

test('an employee\'s phone hears nothing of a CEO\'s own chat, also not as one that is gone', async (t) => {
  const { net, make } = company(t);
  const host = make('dev_host', 1);
  const phone = phoneAt(net, host, 'dev_bphone', employee(net, host));
  const shared = host.h.chats.create({ agentIds: [AGENT], people: [BEN], createdBy: 'human' }).id;
  say(host, shared, 'zebra');
  const before = await takes(host, phone);
  assert.ok(before.chat(shared)?.s, 'control: a chat Ben is in');
  assert.deepEqual(before.bodies, ['zebra']);

  const his = open(host);
  say(host, his, 'walrus');
  const after = await takes(host, phone, before.place);
  assert.deepEqual([after.chat(his), after.bodies, after.place.epoch], [undefined, [], before.place.epoch]);
});

test('one CEO: his phone takes every chat, under the list\'s own id for phones', async (t) => {
  const { net, make } = company(t, false);
  const host = make('dev_host', 1);
  const phone = phoneAt(net, host, 'dev_sphone', 1);
  const id = open(host);
  say(host, id, 'walrus');
  const got = await takes(host, phone);
  assert.ok(got.chat(id)?.s);
  assert.deepEqual(got.bodies, ['walrus']);
  assert.equal(got.place.epoch, `${host.sync.core.feed.epoch()}.refs`, 'no name of a company PC in it: one CEO');
});

/** The phone's own store, asking the PC `from.pc`; `shows`: its lines when it shows the chat `id`, else undefined. */
function store(phone: string, from: { pc: Pc }) {
  const data = new Map<string, unknown>();
  const backend: UnitBackend = {
    get: async (key) => data.get(key), set: async (key, value) => { data.set(key, value); }, delete: async (key) => { data.delete(key); },
    entries: async (prefix) => [...data].filter(([key]) => key.startsWith(prefix)),
  };
  let asked = 0;
  const units = new PhoneUnits(backend, async (ask) => {
    if (++asked > 200) throw new Error('the phone never comes to the end of what the PC has');
    return JSON.parse(JSON.stringify(await from.pc.sync.core.serve(ask, phone))) as FeedPage;
  });
  const shows = async (id: string) => {
    asked = 0;
    await units.pull();
    if (!(await units.read('conversations')).some((row) => row.id === id)) return undefined;
    return (await units.read('messages')).filter((row) => row.s!.conversation_id === id).map((row) => row.s!.body).sort();
  };
  return { shows, epoch: () => (data.get('units.pos') as { epoch: string }).epoch, by: (id: string) => (data.get(`unit:conversations/${id}`) as { by: string }).by };
}
/** Lena has `role` from now on, as `pcs` hear it. */
const makes = (net: Net, role: 'ceo' | 'member', ...pcs: Pc[]) => {
  for (const pc of pcs) pc.numbers.know({ list: 'users', entry: { ...net.users.get(2)!, role } });
};

test('a chat that is hers, his to see, and hers again goes from his phone and comes back, each time', async (t) => {
  const { net, make } = company(t);
  const [host, lena] = [make('dev_host', 1), make('dev_lena', 2)]; // devices 1 and 2
  host.numbers.know({ list: 'devices', entry: lena.device });
  const phone = store(phoneAt(net, host, 'dev_sphone', 1), { pc: host });
  const { id } = host.h.chats.create({ id: '2.2.7', agentIds: [AGENT], createdBy: 'human', settings: PAIR });
  makes(net, 'member', host);
  say(host, id, 'zebra');
  assert.deepEqual(await phone.shows(id), ['zebra'], 'control: she is no CEO yet');

  makes(net, 'ceo', host);
  assert.equal(await phone.shows(id), undefined);
  makes(net, 'member', host); // in the same moment: no clock tells the two apart
  assert.deepEqual(await phone.shows(id), ['zebra']);
  makes(net, 'ceo', host);
  say(host, id, 'tapir');
  assert.equal(await phone.shows(id), undefined);
  makes(net, 'member', host);
  assert.deepEqual(await phone.shows(id), ['tapir', 'zebra'], 'with what was said meanwhile');

  const epoch = phone.epoch();
  host.h.clock.advance(60_000);
  assert.deepEqual([await phone.shows(id), phone.epoch()], [['tapir', 'zebra'], epoch], 'nothing turned: the phone goes on from its place');

  makes(net, 'ceo', host);
  assert.equal(await phone.shows(id), undefined);
  const hidden = phone.epoch();
  assert.notEqual(hidden, epoch);
  host.h.chats.remove(id);
  assert.deepEqual([await phone.shows(id), phone.epoch()], [undefined, hidden], 'a deleted chat is no turn');
});

test('two PCs of his answer the same phone in turn: it shows the same from both, and one that never left the chat out changes nothing', async (t) => {
  const { net, make } = company(t);
  const [host, other, third, lena] = [make('dev_host', 1), make('dev_other', 1), make('dev_third', 1), make('dev_lena', 2)];
  const his = [host, other, third];
  const { id } = host.h.chats.create({ id: '4.4.7', agentIds: [AGENT], createdBy: 'human', settings: PAIR }); // her PC is device 4
  say(host, id, 'zebra');
  for (const [i, a] of his.entries()) for (const b of his.slice(i + 1)) link(a, b);
  await settled();
  const phoneId = phoneAt(net, host, 'dev_sphone', 1);
  for (const pc of his) pc.numbers.know({ list: 'devices', entry: lena.device });
  for (const pc of [other, third]) {
    pc.numbers.know({ list: 'devices', entry: net.devices.get(phoneId)! });
    pc.repo.upsert(record(phoneId, { kind: 'phone', role: 'client' }));
  }
  const from = { pc: host };
  const phone = store(phoneId, from);
  for (const role of ['member', 'ceo', 'member', 'ceo', 'member'] as const) {
    for (const pc of his) pc.h.clock.advance(60_000);
    makes(net, role, ...his);
    for (const pc of [host, other, host]) {
      from.pc = pc;
      assert.deepEqual(await phone.shows(id), role === 'member' ? ['zebra'] : undefined, `${role}, ${pc.id}`);
    }
  }
  const turned = phone.by(id);
  assert.match(turned, /~\d{13}$/);
  from.pc = third;
  assert.deepEqual([await phone.shows(id), phone.by(id)], [['zebra'], turned]);
});
