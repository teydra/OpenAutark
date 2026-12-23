// What a phone says about itself when it pairs (22.12.2026, shared/company/about.ts): the companies it holds already. One
// phone stood in the list two and three times, because an Accept for the account made a new row in every company of the
// account, also where the phone was in already – and the phone dropped that grant. Here with the real sibling handlers, an
// older phone app, an older sibling, and something in the middle that changes the sealed text.
// Owns: these assertions. Never: what follows from the mark (one-entry.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { markOf, openAbout, readAbout, sealAbout, type About } from '../../../src/shared/company/index.ts';
import { ask } from './phone.ts';
import { World, type Dev } from './rig.ts';
import { account, handset } from './siblings.ts';

const desk = (name = 'Desk') => new World({ realNumbers: true }).add(name, 'http://10.0.0.1:47812');
const phonesOf = (dev: Dev) => dev.repo.list({ kinds: ['phone'] }).length;
const asked = () => true;

test('a phone that holds a sibling company already gets no second row there, and nothing is reported missing', async (t) => {
  const sibling = await desk();
  const { link, redeemed } = await account(t, sibling);
  assert.deepEqual(await link(handset(), asked, { have: [sibling.company.keys.pub()!] }), []);
  assert.deepEqual([phonesOf(sibling), sibling.notes, redeemed()], [0, [], 1]);
});

test('a phone that does not hold it is added, once', async (t) => {
  const sibling = await desk();
  const { link } = await account(t, sibling);
  const [grant] = await link(handset(), asked, { have: ['another company'] });
  assert.ok(grant, 'a grant of its own');
  assert.equal(phonesOf(sibling), 1);
});

test('an app from before says nothing and gets every company, as until now', async (t) => {
  const sibling = await desk();
  const { link } = await account(t, sibling);
  assert.ok((await link(handset(), asked))[0]);
  assert.equal(phonesOf(sibling), 1);
});

test('a sibling from before does not read it and adds the phone, as until now', async (t) => {
  const sibling = await desk();
  const { link } = await account(t, sibling, (value) => { const { about: _about, ...old } = value as { about?: About }; return old; });
  assert.ok((await link(handset(), asked, { have: [sibling.company.keys.pub()!] }))[0]);
  assert.equal(phonesOf(sibling), 1);
});

/** A phone with the My ID, accepted for the account; what the siblings are told about it. */
async function told(about: About | undefined, change: (body: Record<string, unknown>) => Record<string, unknown> = (body) => body): Promise<Array<About | undefined>> {
  const dev = await desk();
  const handle = dev.remote.handle.bind(dev.remote);
  dev.remote.handle = (body, from) => handle(body.kind === 'remote3' ? change(body) : body, from);
  const phone = await ask(dev, undefined, true);
  const heard: Array<About | undefined> = [];
  dev.remote.decide(dev.shown[0]!.id, true, { accountLink: async (_info, _wanted, said) => { heard.push(said); return []; } });
  assert.equal((await phone.wait(about)).status, 'accepted');
  return heard;
}

test('what the phone says arrives with its wait, and a word that was changed on the way counts as not said', async () => {
  const about = { have: ['one', 'two'], mark: await markOf('android', '9f8e7d6c5b4a3210') };
  assert.deepEqual(await told(about), [about]);
  assert.deepEqual(await told(undefined), [undefined]);
  const seen: unknown[] = [];
  const [bent] = await told(about, (body) => { seen.push(body.about); return { ...body, about: `A${String(body.about).slice(1)}x` }; });
  assert.ok(!bent?.have && !bent?.mark, 'the pairing itself goes on');
  assert.ok(!JSON.stringify(seen).includes(about.mark), 'nothing readable on the way');
});

test('only what is as it must be is read', async () => {
  const mark = await markOf('ios', 'x');
  assert.deepEqual(readAbout({ have: ['a'], mark, more: 1 }), { have: ['a'], mark });
  assert.deepEqual(readAbout({ have: [1], mark }), { mark });
  assert.deepEqual(readAbout({ have: [], mark: 'short' }), { have: [] }, 'a phone that holds none says so');
  for (const value of [undefined, null, 'text', {}, { have: Array(101).fill('a') }, { mark: `${mark}=` }]) assert.equal(readAbout(value), undefined);
  assert.notEqual(await markOf('android', 'x'), mark, 'a value of another platform is another mark');
  const [key, t] = [Buffer.alloc(32, 1), Buffer.alloc(32, 2)];
  const sealed = await sealAbout(key, t, { mark });
  assert.deepEqual(await openAbout(key, t, sealed), { mark });
  for (const [k, u, text] of [[t, t, sealed], [key, key, sealed], [key, t, sealed.repeat(200)], [key, t, 7]] as const) assert.equal(await openAbout(k, u, text), undefined);
});
