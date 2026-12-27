// The page reads the phone app's answers strictly (ui/shell/my-id/phone-answers.ts). What the runtime gives for each state
// (person/view.ts) goes through it unchanged: a phone that answers the same loses nothing.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { JoinStop, MyIdIs, MyIdJoining } from '../../../src/shared/model/my-id.ts';
import { entryId } from '../../../src/runtime/person/line.ts';
import { fallsOf, viewOf, type Seen } from '../../../src/runtime/person/view.ts';
import { readAnswer } from '../../../src/ui/shell/my-id/phone-answers.ts';
import { joins, meet, pc, removes } from './pcs.ts';

const STOPS: Record<JoinStop, true> = { 'no-match': true, 'two-ids': true, late: true, declined: true, nobody: true, full: true, scan: true, rest: true, offline: true, busy: true, 'old-app': true, removed: true, finished: true };
const through = (value: unknown) => { const sent = JSON.parse(JSON.stringify(value)) as unknown; assert.deepEqual(readAnswer('myId.get', sent), sent); };

test('what this device says of its My ID in every state goes through unchanged', async (t) => {
  const [office, laptop, tablet, phone, unheard] = [await pc(t, 'office'), await pc(t, 'laptop'), await pc(t, 'tablet'), await pc(t, 'phone'), await pc(t, 'unheard')];
  await office.speaker.begin();
  for (const one of [laptop, tablet, phone, unheard]) assert.equal(await joins(one, office), 'in');
  meet(office, laptop); meet(office, tablet);
  tablet.speaker.leave();
  meet(tablet, office);
  removes(office, phone.me);
  meet(office, phone);
  const list = office.store.look().list!;
  const kept: Seen['kept'] = {
    v: 1, cards: { [laptop.me]: { name: 'Laptop', kind: 'pc' }, [office.me]: { name: 'Office', kind: 'pc' } }, heard: { [laptop.me]: 1_000 }, told: {}, knows: {},
    agents: Object.fromEntries(list.map((entry) => [entryId(entry), 'Scout'])),
  };
  const seen = (one: typeof office, more: Partial<Seen> = {}): Seen => ({
    look: one.store.look(), kept, card: { name: 'Here', kind: 'phone' }, companies: 2, alone: false, silent: undefined, opened: true, elsewhere: false, waits: undefined, number: undefined, online: () => false, ...more,
  });
  const fresh = await pc(t, 'fresh');
  const views = {
    here: viewOf(seen(office, { number: '482913076', online: (key) => key === laptop.me })),
    offline: viewOf(seen(office, { waits: 'offline' })),
    opening: viewOf(seen(office, { opened: false })),
    out: viewOf(seen(phone)), left: viewOf(seen(tablet)), sealed: viewOf(seen(office, { silent: 'sealed' })), copied: viewOf(seen(office, { silent: 'copied' })),
    ask: viewOf(seen(fresh)), begins: viewOf(seen(fresh, { alone: true })),
    ...Object.fromEntries((['lost', 'newer', 'finished'] as const).map((is) => [is, viewOf(seen(fresh, { look: { ...fresh.store.look(), is } as Seen['look'] }))])),
  };
  assert.deepEqual([...new Set(Object.values(views).map(({ is }) => is))].sort(), (['ask', 'copied', 'finished', 'in', 'left', 'lost', 'newer', 'out', 'sealed'] satisfies MyIdIs[]), 'every state is here');
  // The rows that are easily lost: this device while its key opens, and devices nobody ever heard the name of.
  assert.deepEqual([views.opening.devices.map(({ key }) => key), views.begins.devices.map(({ key }) => key)], [[''], ['']]);
  assert.ok(views.here.news.some(({ device }) => device === '') && views.here.devices.some(({ behind }) => behind) && views.here.devices.some(({ left }) => left !== undefined));
  assert.equal(views.out.outBy, 'Office');
  for (const view of Object.values(views)) through(view);

  const falls = { falls: fallsOf(office.store.look(), kept, laptop.me) };
  assert.deepEqual(readAnswer('myId.falls', JSON.parse(JSON.stringify(falls))), falls);

  // And with what the service puts beside it.
  const asks: MyIdJoining[] = [{}, { digits: '07', until: 9 }, { digits: '42', until: 9, scanned: true }, { proved: true }, { stop: 'no-match', soon: true }, ...(Object.keys(STOPS) as JoinStop[]).map((stop) => ({ stop, again: 5 }))];
  for (const joining of asks) through({ ...views.ask, joining });
  for (const kind of ['pc', 'phone', 'both'] as const) through({ ...views.here, quiet: true, asking: { count: 2, kind, until: 9, scanned: true, full: true } });
});

test('an empty key is taken for this device alone', () => {
  const mine = (device: object) => readAnswer('myId.get', { is: 'in', devices: [device], companies: 0, news: [] })?.devices.length;
  assert.deepEqual([mine({ key: '', here: true }), mine({ key: '' }), mine({ key: '', here: 'true' }), mine({ here: true })], [1, 0, 0, 0]);
});
