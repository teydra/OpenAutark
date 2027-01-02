// The search field of Settings › Plugins where it is easy to lose: what stands above the first match, another device chosen, an
// order that came to nothing, a plugin added while words stand in the field, words that a link brought, and Enter while an input
// method composes (drawn over the stand-ins of test/helpers/plugins-page.ts).
// Owns: these assertions. Never: talks to a runtime or a store.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { desk, device, having, ID, ordered, REPO, standing, store, there } from '../../helpers/plugin-devices.ts';
import { page, plugin, settle, type Setup } from '../../helpers/plugins-page.ts';

const closed = () => ({ at: '', total: 0, plugins: [], notYet: true as const });
const laptop = device('laptop', { plugins: [there('garden')] });
const unknown = device('attic', { knows: false });
const tides = { orders: [standing('mine')] };
type Page = Awaited<ReturnType<typeof page>>;
const words = (at: Page) => at.search()!.value ?? at.search()!.attributes.value;
const chosen = async (at: Page) => (await at.devices()).filter((name) => name.startsWith('> '));
const THERE = 'settings-device-plugins';

/** These words stand on the page one after the other. */
const inOrder = (at: Page, ...parts: string[]) => {
  const text = at.text();
  let from = 0;
  for (const part of parts) {
    const found = text.indexOf(part, from);
    assert.ok(found >= 0, `"${part}" after what comes before it in ${JSON.stringify(parts)}: ${text}`);
    from = found + part.length;
  }
};
const DEVICE = 'Each device has its own bar', STORE = 'nobody has read their code', TIDES = 'Tidesby maria-k', BUILD = 'Build with AI';

test('while words are typed, what they find comes first: what is installed, then the store, then the way to build one', async () => {
  const mine = plugin('tides', { store: { id: ID, owner: 'maria-k', url: REPO, since: '2027-01-05' } });
  const at = await page({ list: [plugin('garden'), mine], store, devices: having([desk, laptop]) });
  inOrder(at, 'Garden', TIDES, BUILD, STORE);
  assert.ok(!at.text().includes(DEVICE), 'nothing about devices while the page is about this one');
  await at.filter('tides');
  for (let tries = 0; !at.text().includes('1 found') && tries < 60; tries += 1) await settle();
  inOrder(at, TIDES, '1 found', TIDES, BUILD);
  assert.doesNotMatch(at.group('settings-plugins'), /Garden/);
  await at.filter('');
  inOrder(at, 'Garden', TIDES, BUILD, STORE);
});

/** A plugin that is a folder: its row is asked for in the menu beside the search, and the folder is chosen there. */
const choose = async (at: Page) => { await at.folder(); await at.click('Choose a folder'); };

/** A page where a folder is being copied in; `end` ends the copy. */
async function copies() {
  let done = () => {};
  const setup: Setup = { list: [], picks: 'D:\\garden', copying: new Promise((ended) => { done = ended; }), devices: having([desk, laptop]) };
  const at = await page(setup);
  return { at, async end() { setup.list = [plugin('garden')]; done(); await settle(); await settle(); } };
}
/** It stays 20 seconds: whoever began a long copy may look elsewhere when it ends. */
const ADDED = [{ title: 'Garden was added', route: '#/settings/plugins/garden', ms: 20_000 }];

test('another device chosen during a long copy: the page stays at it, and a notice leads to the new plugin', async () => {
  const { at, end } = await copies();
  await choose(at);
  await at.pick('Laptop');
  await end();
  assert.deepEqual(await chosen(at), ['> Laptop']);
  assert.deepEqual(at.went(), []);
  assert.deepEqual(at.sent('toast'), ADDED);
});
