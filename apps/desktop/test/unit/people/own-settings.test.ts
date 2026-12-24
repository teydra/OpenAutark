// 24.12.2026: a person's open app shows the company's name and logo and their own name and picture from their settings view,
// and kept what it had until it was opened again. Now each open app of a person hears its new view when that view changed –
// and nothing when only the owner's own settings did.
// Owns: these assertions only. Never: real engines, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { peopleRig, settle } from './rig.ts';
import type { TestClient } from '../rpc/s1-helpers.ts';

type View = { profile: Record<string, unknown>; ai?: unknown };
const news = (client: TestClient) => client.events('settings.updated').map((event) => event.data as View);
const listen = (client: TestClient, ...topics: string[]) => client.call('events.subscribe', { topics });
const PICTURE = 'c'.repeat(64);

test("the company's new name and logo reach a member's and a CEO's open app at once, each with their own view", async (t) => {
  const r = peopleRig();
  t.after(() => r.cleanup());
  const anna = await r.join('Anna Berg');
  const ben = await r.join('Ben Vogt');
  await r.owner.call('people.save', { id: anna.person.id, role: 'ceo' });
  const ceo = r.device(anna.person.id, "Anna's tablet");
  for (const { client } of [ben, ceo]) await listen(client, 'system');
  const logo = await r.services.files!.put(new Uint8Array([1, 2, 3]), 'logo.png', 'image/png');
  await r.owner.call('settings.update', { profile: { name: 'Olga Owner', company: 'Northlight Studio', logoFileId: logo.id, notes: 'short lines' } });
  await settle();
  for (const [who, client] of [['Ben Vogt', ben.client], ['Anna Berg', ceo.client]] as const) {
    assert.equal(news(client).length, 1, `${who}: once`);
    const { profile } = news(client)[0]!;
    assert.deepEqual([profile.name, profile.company, profile.logoFileId, profile.notes], [who, 'Northlight Studio', logo.id, ''], `${who}: never the owner's own name or notes`);
    assert.deepEqual(news(client)[0], await client.call('settings.get'), 'what it hears is what it would read');
  }
  await r.owner.call('settings.update', { profile: { logoFileId: null } });
  await settle();
  assert.equal(news(ben.client).length, 2);
  assert.ok(!news(ben.client)[1]!.profile.logoFileId, 'a logo taken away is gone there too');
});

test("the owner's other settings tell a person nothing, not even that something moved", async (t) => {
  const r = peopleRig();
  t.after(() => r.cleanup());
  const ben = await r.join('Ben Vogt');
  await listen(ben.client, 'system');
  await r.owner.call('settings.update', { profile: { name: 'Olga Owner', notes: 'short lines' } });
  await r.owner.call('settings.update', { profile: { avatarFileId: PICTURE } });
  await r.owner.call('settings.update', { profile: { timezone: 'Pacific/Auckland' } });
  await settle();
  assert.equal(r.services.settings!.get().profile.timezone, 'Pacific/Auckland', 'the zone did move');
  assert.deepEqual(news(ben.client), [], 'their zone is no news either');
});

test("a person's new name and picture reach every open app of theirs, and nobody else's settings", async (t) => {
  const r = peopleRig();
  t.after(() => r.cleanup());
  const ben = await r.join('Ben Vogt');
  const tablet = r.device(ben.person.id, "Ben's tablet");
  const mia = await r.join('Mia Falk');
  for (const { client } of [ben, tablet, mia]) await listen(client, 'system');
  await r.owner.call('people.save', { id: ben.person.id, name: 'Benjamin Vogt', avatar: { kind: 'image', value: PICTURE } });
  await settle();
  for (const { client } of [ben, tablet]) {
    const last = news(client).at(-1)!.profile;
    assert.deepEqual([last.name, last.avatarFileId], ['Benjamin Vogt', PICTURE]);
  }
  assert.deepEqual(news(mia.client), [], "Mia's own view is what it was");
});

test('an app that was not listening yet hears the change as it begins to, and one that missed nothing hears nothing', async (t) => {
  const r = peopleRig();
  t.after(() => r.cleanup());
  const mia = await r.join('Mia Falk');
  const ben = await r.join('Ben Vogt'); // last: nobody joins after him, so only his app's opening can have looked before the change
  await listen(mia.client, 'system');
  assert.deepEqual(news(mia.client), [], 'nothing changed since it opened');
  await r.owner.call('settings.update', { profile: { company: 'Northlight Studio' } });
  await settle();
  assert.deepEqual(news(ben.client), [], 'not asked for yet');
  await listen(ben.client, 'system');
  await settle();
  assert.deepEqual(news(ben.client).map((view) => view.profile.company), ['Northlight Studio']);
  await listen(ben.client, 'system', 'chats');
  await settle();
  assert.equal(news(ben.client).length, 1, 'once is enough');
});
