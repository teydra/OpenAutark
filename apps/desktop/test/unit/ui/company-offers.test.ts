// 23.12.2026 The companies on the person's other devices (src/ui/settings/company-offers.ts), the
// tiles in the profile menu: the rows, who sees them, what a tap on "Add to this device" sends and
// what its answers become, when it can be pressed, and the one line each. In node the platform is the phone's page; the PC's
// side is company-offers-pc.test.ts, the tiles are company-tiles.test.ts, and both are clicked in test/ui/profile-menu.test.mjs.
// Owns: these assertions with a fake port. Never: a WebView or a runtime.

import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { adoptPort, resetNativePort } from '../../../src/ui/pwa/native-port.ts';
import { phoneStatus } from '../../../src/ui/pwa/phone-companies.ts';
import { session } from '../../../src/ui/lib/session.ts';
import { addingOne, addOffer, besideTiles, canAdd, keepRows, leaveOffers, missedOffer, offerLine, offerRows, offersFailed, offersHere, offerSteps, parseOffers, startOffers, takeAdded, takeOffers, type OfferRow, type OfferStep } from '../../../src/ui/settings/company-offers.ts';

const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const LAB: OfferRow = { key: 'a', name: 'Teydra Lab', on: 'Office PC' };
const SHOP: OfferRow = { key: 'b', name: 'Side Shop', on: 'Laptop' };
const names = () => offerRows.value?.map((row) => row.name);

beforeEach(() => {
  resetNativePort();
  offerSteps.value = new Map();
  takeOffers([]); // the order of the last test's rows goes too
  offerRows.value = undefined;
  offersFailed.value = null;
  leaveOffers();
});

test('the app\'s list: a row needs a key and a name, comes once, and its icon only as a small image', () => {
  assert.deepEqual(parseOffers({ list: [
    { key: 'a', name: ' Teydra Lab ', icon: PNG, on: 'Office PC' },
    { key: 'a', name: 'Twice', on: 'Office PC' },
    { key: 'b', name: 'Side Shop', on: 'Laptop', off: true, ask: true, icon: 'https://example.com/x.png' },
    { key: 'c', name: 'Winery', again: true, off: true },
    { key: 'd' }, { name: 'no key' }, null, 'x',
    { key: 'e', name: 'Big', on: 'Laptop', icon: `data:image/png;base64,${'A'.repeat(50_000)}` },
  ] }), [
    { key: 'a', name: 'Teydra Lab', icon: PNG, on: 'Office PC' },
    { key: 'b', name: 'Side Shop', on: 'Laptop', off: true, ask: true },
    { key: 'c', name: 'Winery', again: true },
    { key: 'e', name: 'Big', on: 'Laptop' },
  ]);
  assert.deepEqual(parseOffers({}), []);
  assert.equal(parseOffers({ list: Array.from({ length: 500 }, (_, n) => ({ key: `k${n}`, name: 'x' })) }).length, 100);
});

test('rows hold still: a new one comes last, a gone one goes, one just added stays with its "Open"', () => {
  assert.deepEqual(keepRows([SHOP, LAB], [LAB, { ...SHOP, off: true }, { key: 'c', name: 'Winery' }], new Map()).map((row) => [row.key, row.off ?? false]),
    [['b', true], ['a', false], ['c', false]]);
  assert.deepEqual(keepRows([LAB, SHOP], [], new Map([['b', { at: 'in', id: 'x' }]])), [SHOP]);
});

test('a company just added stands once: on its tile while that offers "Open", in the list above before and after', () => {
  const open = { id: 'c-own', current: true };
  const lab = { id: 'c-lab', current: false };
  const first = { id: null, current: false };
  const list = [open, lab, first];
  assert.deepEqual(besideTiles(list), list, 'no tiles, all of them');
  offerRows.value = [LAB, SHOP];
  offerSteps.value = new Map([['a', { at: 'busy' }]]);
  assert.deepEqual(besideTiles(list), list, 'nothing offers Open yet');
  offerSteps.value = new Map([['a', { at: 'in', id: 'c-lab' }], ['b', { at: 'in', id: 'c-own' }]]);
  assert.deepEqual(besideTiles(list), [open, first], 'the open company keeps its place');
  offerRows.value = [SHOP];
  assert.deepEqual(besideTiles(list), list, 'its tile is gone');
});

test('a shifted offer keeps its ID kind on the way back to the phone app', async () => {
  const sent: unknown[] = [];
  adoptPort({ postMessage: (data: string) => sent.push(JSON.parse(data)), close: () => undefined, onmessage: null } as unknown as MessagePort);
  startOffers();
  const rows = parseOffers({ list: [{ ...LAB, shifted: true }] });
  takeOffers(rows);
  sent.length = 0;
  await addOffer(rows[0]!);
  assert.deepEqual(sent, [{ t: 'offerAdd', key: 'a', shifted: true }]);
});

test('a tap is one message to the app; a second tap while it runs is none; "ok" keeps the row with Open until the page opens anew', async () => {
  const sent: unknown[] = [];
  adoptPort({ postMessage: (data: string) => sent.push(JSON.parse(data)), close: () => undefined, onmessage: null } as unknown as MessagePort);
  startOffers();
  takeOffers([LAB, SHOP]);
  sent.length = 0;
  await addOffer(LAB);
  await addOffer(LAB);
  assert.deepEqual(sent, [{ t: 'offerAdd', key: 'a' }]);
  assert.equal(offerSteps.value.get('a')?.at, 'busy');
  takeAdded({ key: 'a', ok: true, id: 'c-lab' });
  takeOffers([SHOP]); // the app's own list without it
  assert.deepEqual(names(), ['Teydra Lab', 'Side Shop']);
  assert.deepEqual(offerSteps.value.get('a'), { at: 'in', id: 'c-lab' });
  startOffers();
  assert.deepEqual(names(), ['Side Shop']);
  assert.equal(offerSteps.value.size, 0);
});

test('the phone app adds one at a time: a tap on another company waits until the first has its answer', async () => {
  const sent: unknown[] = [];
  adoptPort({ postMessage: (data: string) => sent.push(JSON.parse(data)), close: () => undefined, onmessage: null } as unknown as MessagePort);
  startOffers();
  takeOffers([LAB, SHOP]);
  sent.length = 0;
  await addOffer(LAB);
  assert.equal(addingOne(), true);
  await addOffer(SHOP);
  assert.deepEqual(sent, [{ t: 'offerAdd', key: 'a' }]);
  assert.equal(offerSteps.value.get('b'), undefined, 'no error on the second row');
  takeAdded({ key: 'a', asking: true }); // an Accept may take long: the others need not wait for it
  assert.equal(addingOne(), false);
  await addOffer(SHOP);
  assert.deepEqual(sent.at(-1), { t: 'offerAdd', key: 'b' });
});

test('in after all: an "ok" that comes after the error, or after the Accept, takes the sentence away and shows "Open"', () => {
  for (const first of [{ key: 'a', error: 'No answer from your PC yet.' }, { key: 'a', asking: true }]) {
    offerSteps.value = new Map();
    takeOffers([LAB, SHOP]);
    takeAdded(first);
    takeAdded({ key: 'a', ok: true, id: 'c-lab' });
    takeOffers([SHOP]);
    assert.equal(offerLine(LAB, offerSteps.value.get('a')), 'Added to this device');
    assert.deepEqual(names(), ['Teydra Lab', 'Side Shop']);
  }
});

test('a company deleted again on this device is offered like a new one, not shown as "in"', () => {
  takeOffers([LAB]);
  takeAdded({ key: 'a', ok: true, id: 'c-lab' });
  takeOffers([LAB]);
  assert.equal(offerSteps.value.get('a'), undefined);
});

test('the holder went offline meanwhile: the row says which device to turn on; other refusals say why', () => {
  takeOffers([LAB, SHOP]);
  takeAdded({ key: 'a', off: true, on: 'Office PC' });
  assert.equal(offerLine(offerRows.value![0]!, offerSteps.value.get('a')), 'Offline now. Turn on Office PC to add Teydra Lab.');
  takeAdded({ key: 'b', error: 'Side Shop is full.' });
  assert.equal(offerLine(SHOP, offerSteps.value.get('b')), 'Side Shop is full.');
  takeAdded({ key: 'b' });
  assert.equal(offerLine(SHOP, offerSteps.value.get('b')), 'This company could not be added now. Try again in a moment.');
  takeAdded({ error: 'no key' });
  assert.equal(offerSteps.value.size, 1);
});

test('a failure that came while the menu was closed is not kept once its company is offered no more', () => {
  startOffers();
  takeOffers([LAB, SHOP]);
  leaveOffers();
  takeAdded({ key: 'b', error: 'Side Shop is full.' });
  assert.equal(missedOffer(), 'b');
  takeOffers([LAB]);
  assert.equal(missedOffer(), undefined, 'there is no row to open the menu at');
});

test('a failure that came while the menu was closed stays for its next opening and goes with the one after; one that was seen goes at once', () => {
  startOffers();
  takeOffers([LAB, SHOP]);
  takeAdded({ key: 'a', error: 'Office PC did not answer.' });
  assert.equal(missedOffer(), undefined, 'it stood there');
  leaveOffers();
  takeAdded({ key: 'b', error: 'Side Shop is full.' });
  assert.equal(missedOffer(), 'b');
  startOffers();
  assert.equal(offerSteps.value.get('a'), undefined);
  assert.equal(offerLine(SHOP, offerSteps.value.get('b')), 'Side Shop is full.');
  leaveOffers();
  startOffers();
  assert.equal(offerSteps.value.size, 0);
  leaveOffers();
  takeAdded({ key: 'b', error: 'Side Shop is full.' });
  takeAdded({ key: 'b', ok: true, id: 'c-shop' });
  assert.equal(missedOffer(), undefined, 'in after all: nothing to tell');
});

test('the phone: the code to type and "offline" that came while the menu was closed stand open at its next opening, not at the one after', () => {
  takeOffers([LAB, SHOP]);
  takeAdded({ key: 'a', asking: true, digits: '4821' });
  assert.equal(missedOffer(), 'a');
  startOffers();
  assert.equal(offerLine(LAB, offerSteps.value.get('a')), 'Type 4821 on one of your devices that is in Teydra Lab.');
  leaveOffers();
  assert.equal(missedOffer(), undefined);
  takeAdded({ key: 'b', off: true, on: 'Laptop' });
  assert.equal(missedOffer(), 'b');
  startOffers();
  assert.equal(offerLine(offerRows.value![1]!, offerSteps.value.get('b')), 'Offline now. Turn on Laptop to add Side Shop.');
  leaveOffers();
  assert.equal(missedOffer(), undefined);
  startOffers();
  takeAdded({ key: 'a', asking: true });
  takeAdded({ key: 'b', off: true, on: 'Laptop' });
  assert.equal(missedOffer(), undefined, 'both stood there');
});

test('a tap that takes long says so after 20 seconds and still waits; one tapped before the page opened anew shows the same', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  adoptPort({ postMessage: () => undefined, close: () => undefined, onmessage: null } as unknown as MessagePort);
  startOffers();
  takeOffers([LAB]);
  await addOffer(LAB);
  t.mock.timers.tick(19_999);
  assert.equal(offerLine(LAB, offerSteps.value.get('a')), 'Adding it to this device…');
  t.mock.timers.tick(1);
  assert.equal(offerLine(LAB, offerSteps.value.get('a')), 'Still adding it. It can take a few minutes.');
  assert.equal(addingOne(), true);
  startOffers(); // left and came back
  assert.equal(offerLine(LAB, offerSteps.value.get('a')), 'Still adding it. It can take a few minutes.');
  takeAdded({ key: 'a', ok: true, id: 'c-lab' });
  t.mock.timers.tick(60_000);
  assert.equal(offerLine(LAB, offerSteps.value.get('a')), 'Added to this device');

  const running = { ...SHOP, off: true, adding: 3_000 }; // a PC's list
  assert.equal(offerLine(running, undefined), 'Adding it to this device…');
  assert.equal(offerLine({ ...running, adding: 20_000 }, undefined), 'Still adding it. It can take a few minutes.');
  await addOffer(running);
  assert.equal(offerSteps.value.get('b'), undefined, 'no second tap');
  assert.equal(offerLine(running, { at: 'in', id: 'c-shop' }), 'Added to this device', 'how it ended counts before a list from before');
  assert.equal(offerLine({ ...running, off: false }, { at: 'failed', text: 'It could not be added.' }), 'It could not be added.');
});

test('another window loads the company this one opened a window for: the line tells of the load', () => {
  takeOffers([LAB]);
  offerSteps.value = new Map([['a', { at: 'window' }]]);
  const filling: OfferRow = { ...LAB, load: { id: 'company-2', stage: 'filling' } };
  takeOffers([filling]);
  assert.deepEqual(offerSteps.value.get('a'), { at: 'window' }, 'its own window is still open');
  assert.equal(offerLine(filling, offerSteps.value.get('a')), 'Teydra Lab is coming from Office PC. You can go on working.');
  const retryHint = 'Try again in the window you started it in.';
  const stopped: OfferRow = { ...LAB, load: { id: 'company-2', stage: 'asking', retryHint } };
  takeOffers([stopped]);
  assert.equal(offerLine(stopped, offerSteps.value.get('a')), retryHint);
  assert.match(offerLine({ ...filling, own: true }, { at: 'window' }), /^Go on in the window that just opened\./, 'on an own device the open window is the next thing to do');
});

test('one line per state, in plain words', async () => {
  const taken = { ...LAB, ask: true };
  assert.equal(offerLine(LAB, undefined), 'On Office PC');
  assert.equal(offerLine({ ...LAB, on: undefined, again: true }, undefined), 'You deleted it from this device');
  assert.equal(offerLine(taken, undefined), 'This device was removed from Teydra Lab. Adding it again shows a code: type it on a device that is in the company.');
  assert.equal(offerLine(LAB, { at: 'busy' }), 'Adding it to this device…');
  assert.equal(offerLine(taken, { at: 'window' }), 'Go on in the window that just opened. If you closed it, you can start again here.', 'an open window is no request yet: no Accept is named');
  takeOffers([taken]);
  takeAdded({ key: 'a', asking: true });
  assert.equal(offerLine(taken, offerSteps.value.get('a')), 'Type the code this phone shows on one of your devices that is in Teydra Lab.', 'the app shows the code itself');
  for (const digits of ['12345', '12a4', ' ', 4711, null]) {
    takeAdded({ key: 'a', asking: true, digits });
    assert.deepEqual(offerSteps.value.get('a'), { at: 'asking' }, `never shown: ${String(digits)}`);
  }
  takeAdded({ key: 'a', asking: true, digits: '0472' }); // the app of 0.3.76-beta.8 shows no code itself
  assert.equal(offerLine(taken, offerSteps.value.get('a')), 'Type 0472 on one of your devices that is in Teydra Lab.');
  takeOffers([]); // it is in: no offer any more
  assert.equal(offerSteps.value.size, 0);
  assert.deepEqual(names(), []);
});

test('"Add to this device" stands beside a company only while a press on it can do something', () => {
  const can = (row: OfferRow, now?: OfferStep) => canAdd(row, now);
  assert.equal(can(LAB), true);
  assert.equal(can({ ...LAB, ask: true }), true, 'one that needs an Accept: the press asks for it');
  assert.equal(can({ key: 'c', name: 'Winery', again: true }), true, 'one deleted here earlier');
  assert.equal(can({ ...LAB, off: true }), false, 'its device is offline');
  assert.equal(can(LAB, { at: 'busy' }), false, 'on its way');
  assert.equal(can({ ...LAB, adding: 3_000 }), false, 'on its way since before this page opened');
  assert.equal(can(LAB, { at: 'asking' }), false, 'it waits for the Accept');
  assert.equal(can(LAB, { at: 'in', id: 'c-lab' }), false, 'it is in: "Open"');
  assert.equal(can(LAB, { at: 'window' }), true, 'the window it goes on in may have been closed');
  assert.equal(can(LAB, { at: 'failed', text: 'No answer.' }), true, 'again');
});

test('who sees them: the phone app that can add; not an older app, and not a colleague\'s browser session, whatever its rights', (t) => {
  t.after(() => { session.value = null; phoneStatus.value = null; });
  session.value = { kind: 'device', allowedMethods: ['companies.offers', 'companies.addHere'] } as unknown as typeof session.value;
  assert.equal(offersHere(), false, 'a browser: no app, no offer');
  const port = { postMessage: () => undefined, close: () => undefined, onmessage: null as ((event: { data: string }) => void) | null };
  adoptPort(port as unknown as MessagePort);
  const status = (more: object) => {
    port.onmessage!({ data: JSON.stringify({ t: 'status', connected: true, ...more }) });
    phoneStatus.value = { ...more } as unknown as typeof phoneStatus.value; // as phone-companies.ts does with each one
  };
  status({ leave: true });
  assert.equal(offersHere(), false, 'an older app');
  status({ leave: true, offers: true });
  assert.equal(offersHere(), true);
});
