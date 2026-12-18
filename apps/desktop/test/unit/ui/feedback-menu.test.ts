// The megaphone's picture shows a menu that is open at the press: the press leaves it open (data-keeps-popovers), and it
// closes once the picture is taken – also when none could be taken – while the panel, a dialog or a call stays.
// Owns: these assertions (the .tsx parts on their source). Never: renders.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const log: string[] = [];
let capture: () => Promise<string | null> = async () => null;
const g = globalThis as Record<string, unknown>;
g.__FEEDBACK_RECEIVER__ = { project: 'test', apiKey: 'test' };
g.location = { hash: '#/chats', protocol: 'app:', host: 'app' };
g.window = Object.assign(new EventTarget(), {
  location: g.location,
  workforce: { connect: () => undefined, platform: 'win32', capture: { window: () => { log.push(open ? 'shot with menu' : 'shot without menu'); return capture(); } } },
});
let open = false;

const { closeFeedback, openFeedback } = await import('../../../src/ui/feedback/feedback.ts');
const { addBackLayer } = await import('../../../src/ui/lib/back-layers.ts');
const source = (file: string) => readFileSync(new URL(`../../../src/ui/${file}`, import.meta.url), 'utf8');

addBackLayer({ open: () => open, close: () => { open = false; log.push('menu closed'); }, floating: true });
addBackLayer({ open: () => true, close: () => { log.push('panel closed'); } });

async function press(): Promise<string[]> {
  closeFeedback(); // an open form takes no second picture
  log.length = 0;
  open = true;
  await openFeedback().catch(() => undefined);
  return [...log];
}

test('the picture is taken with the menu open, then only the menu closes', async () => {
  assert.deepEqual(await press(), ['shot with menu', 'menu closed']);
});

test('a failed picture closes the menu too', async () => {
  capture = async () => { throw new Error('no picture'); };
  assert.deepEqual(await press(), ['shot with menu', 'menu closed']);
});

test('the megaphone keeps menus open at its press, and every floating menu is closed by the same call', () => {
  assert.match(source('feedback/cell.tsx'), /<button type="button" data-keeps-popovers class="[^"]*feedback-toggle"/);
  const popover = source('lib/popover.tsx');
  assert.match(popover, /closest\?\.\('\[data-keeps-popovers\]'\)/);
  assert.match(popover, /addBackLayer\(\{[^\n]*floating: true \}\)/);
});
