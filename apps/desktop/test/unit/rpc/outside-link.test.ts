// A meeting's own link outside (chat.settings.outsideLink): what a person may paste, what chats.update stores, clears and
// refuses, and where the agents in the meeting read it ("## My chats").
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import { overviewLine } from '../../../src/runtime/context/chat-overview.ts';
import { OUTSIDE_LINK_HELP, OUTSIDE_LINK_MAX, outsideLinkOf } from '../../../src/shared/model/meeting-addresses.ts';
import { OWNER, TestClient, rpcFixture } from './s1-helpers.ts';

const MEET = 'https://meet.google.com/abc-defg-hij';
const BAD = ['hello', '12345', 'http://zoom.us/j/12345678901', 'javascript:alert(1)', 'https://', 'https://me:pw@zoom.us/j/1', `${MEET} at 10`, `https://zoom.us/${'x'.repeat(OUTSIDE_LINK_MAX)}`];

test('what a person pastes becomes the https link, anything else none', () => {
  for (const [pasted, link] of [
    [MEET, MEET], [` ${MEET}\n`, MEET], ['meet.google.com/abc-defg-hij', MEET], ['ABC-defg-hij', MEET],
    ['123 4567 8901', 'https://zoom.us/j/12345678901'], ['us02web.zoom.us/j/123456789?pwd=aB.1', 'https://us02web.zoom.us/j/123456789?pwd=aB.1'],
    ['https://teams.microsoft.com/l/meetup-join/19%3ameeting_x%40thread.v2/0?context=%7b%7d', 'https://teams.microsoft.com/l/meetup-join/19%3ameeting_x%40thread.v2/0?context=%7b%7d'],
  ]) assert.equal(outsideLinkOf(pasted!), link, pasted);
  for (const bad of BAD) assert.equal(outsideLinkOf(bad), undefined, bad.slice(0, 60));
});

test('chats.update stores the link of that meeting alone, keeps it when a text is refused and clears it when emptied', async (t) => {
  const f = rpcFixture();
  t.after(f.cleanup);
  f.org.add(agent('ag_ava', 'Ava'));
  const owner = new TestClient(f.server, OWNER);
  const [one, other] = ['Standup', 'Review'].map((title) => f.chats.create({ title, agentIds: ['ag_ava'], createdBy: 'human', settings: { room: true } }));
  const save = (outsideLink: unknown) => owner.request('chats.update', { id: one!.id, settings: { outsideLink } });
  const stored = () => f.chats.get(one!.id)!.settings.outsideLink;
  const line = () => overviewLine({ chats: f.chats, org: f.org } as never, f.chats.summary(one!.id), 'ag_ava');

  assert.equal((await save('abc-defg-hij')).error, undefined);
  assert.equal(stored(), MEET);
  assert.equal(f.chats.get(other!.id)!.settings.outsideLink, undefined, 'the other meeting has none');
  assert.ok(line().endsWith(` · this meeting's outside link (call.outside joins it): ${MEET}`), line());
  for (const bad of [...BAD, 5, {}, 'https://192.168.0.5/room', 'https://zoom.us/my/ava']) { // the last two: no seat can open them
    const { error } = await save(bad);
    assert.deepEqual([error?.code, error?.message], ['bad_request', OUTSIDE_LINK_HELP]);
  }
  assert.equal(stored(), MEET);
  await save('81234567890');
  assert.match(line(), /has a Zoom link: a call here joins it once a person presses "Finish joining"/);
  assert.doesNotMatch(line(), /call.outside|81234567890/);
  const studio = 'https://riverside.fm/studio/weekly?t=abc'; // any other public meeting page too
  assert.equal((await save(studio)).error, undefined);
  assert.equal(stored(), studio);
  for (const empty of ['  ', null]) {
    await save(MEET);
    assert.equal((await save(empty)).error, undefined);
    assert.equal('outsideLink' in f.chats.get(one!.id)!.settings, false);
  }
  assert.doesNotMatch(line(), /outside link/);
});
