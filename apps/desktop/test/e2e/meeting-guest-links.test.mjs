// Which page a mailed link opens: the mark behind the # says it (apps/website/public/meet/start.js).
// With our server the two older pages go, and with them every link here but the first (PR 13).
import assert from 'node:assert/strict';
import test from 'node:test';
import { random } from '../../src/shared/bytes.ts';
import { linkText } from '../../src/shared/link/find/links.ts';
import { channel, guestBrowser, openGuest } from './lib/guest-rig.mjs';
import { localRelays } from './lib/local-relays.mjs';

const CODE = 'RgjWGAYHFjRYzpeeTPMCnTN';
const LINKS = [
  ['3-' + linkText(random(8), random(16)), '/meet/3/'],
  ['2-' + CODE, '/meet/2/'],
  [CODE, '/meet/'],
  [['a'.repeat(64), 'A'.repeat(43), 'A'.repeat(43)].join('.'), '/meet/'],
];

test('a link opens the page that speaks its host\'s way, today\'s and an older one\'s', { skip: !channel, timeout: 60_000 }, async (t) => {
  const relays = await localRelays();
  const browser = await guestBrowser();
  t.after(async () => { await browser.close(); await relays.close(); });
  for (const [link, at] of LINKS) {
    const seen = { asked: [], errors: [] };
    const page = await openGuest(browser, relays.side(), 'https://openautark.com/meet/#' + link, {}, seen);
    await page.getByLabel('Your name').waitFor();
    assert.equal(page.url(), 'https://openautark.com' + at, 'the code leaves the address bar');
    await page.reload();
    await page.getByLabel('Your name').waitFor();
    assert.equal(page.url(), 'https://openautark.com' + at, 'and a reload stays on its page');
    const scripts = seen.asked.filter((url) => url.endsWith('/guest-page.js'));
    assert.deepEqual([...new Set(scripts)], ['https://openautark.com' + at + 'ui/meeting/guest-page.js']);
    assert.deepEqual(seen.errors, []);
  }
});
