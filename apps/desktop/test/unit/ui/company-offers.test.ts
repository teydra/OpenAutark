// 23.12.2026 "Companies" at the bottom of Settings › Devices (src/ui/settings/company-offers.ts): the companies on the
// person's other devices as rows, what a tap on "Add to this phone" sends and what its answers become, and the one line
// under each name. In node the platform is the phone's page; the PC's window is clicked in test/ui/companies-field.test.mjs.
// Owns: these assertions with a fake port. Never: a WebView or a runtime.

import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { adoptPort, resetNativePort } from '../../../src/ui/pwa/native-port.ts';
import { addingOne, addOffer, keepRows, offerLine, offerRows, offersFailed, offerSteps, parseOffers, startOffers, takeAdded, takeOffers, type OfferRow } from '../../../src/ui/settings/company-offers.ts';

const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const LAB: OfferRow = { key: 'a', name: 'Teydra Lab', on: 'Office PC' };
const SHOP: OfferRow = { key: 'b', name: 'Side Shop', on: 'Laptop' };
const names = () => offerRows.value?.map((row) => row.name);
const noJoin = async () => { throw new Error('a phone opens no join window'); };

beforeEach(() => {
  resetNativePort();
  offerRows.value = undefined;
  offerSteps.value = new Map();
  offersFailed.value = null;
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

test('a tap is one message to the app; a second tap while it runs is none; "ok" keeps the row with Open until the page opens anew', async () => {
  const sent: unknown[] = [];
  adoptPort({ postMessage: (data: string) => sent.push(JSON.parse(data)), close: () => undefined, onmessage: null } as unknown as MessagePort);
  startOffers();
  takeOffers([LAB, SHOP]);
  sent.length = 0;
  await addOffer(LAB, noJoin);
  await addOffer(LAB, noJoin);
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
  await addOffer(LAB, noJoin);
  assert.equal(addingOne(), true);
  await addOffer(SHOP, noJoin);
  assert.deepEqual(sent, [{ t: 'offerAdd', key: 'a' }]);
  assert.equal(offerSteps.value.get('b'), undefined, 'no error on the second row');
  takeAdded({ key: 'a', asking: true }); // an Accept may take long: the others need not wait for it
  assert.equal(addingOne(), false);
  await addOffer(SHOP, noJoin);
  assert.deepEqual(sent.at(-1), { t: 'offerAdd', key: 'b' });
});

test('in after all: an "ok" that comes after the error, or after the Accept, takes the sentence away and shows "Open"', () => {
  for (const first of [{ key: 'a', error: 'No answer from your PC yet.' }, { key: 'a', asking: true }]) {
    offerSteps.value = new Map();
    takeOffers([LAB, SHOP]);
    takeAdded(first);
    takeAdded({ key: 'a', ok: true, id: 'c-lab' });
    takeOffers([SHOP]);
    assert.equal(offerLine(LAB, offerSteps.value.get('a')), 'Added to this phone');
    assert.deepEqual(names(), ['Teydra Lab', 'Side Shop']);
  }
});

test('a company deleted again on this phone is offered like a new one, not shown as "in"', () => {
  takeOffers([LAB]);
  takeAdded({ key: 'a', ok: true, id: 'c-lab' });
  takeOffers([LAB]);
  assert.equal(offerSteps.value.get('a'), undefined);
});

test('the holder went offline meanwhile: the row says which device to turn on; other refusals say why', () => {
  takeOffers([LAB, SHOP]);
  takeAdded({ key: 'a', off: true, on: 'Office PC' });
  assert.equal(offerLine(offerRows.value![0]!, offerSteps.value.get('a')), 'Office PC is offline. Turn it on to add Teydra Lab.');
  takeAdded({ key: 'b', error: 'Side Shop is full.' });
  assert.equal(offerLine(SHOP, offerSteps.value.get('b')), 'Side Shop is full.');
  takeAdded({ key: 'b' });
  assert.equal(offerLine(SHOP, offerSteps.value.get('b')), 'This company could not be added now. Try again in a moment.');
  takeAdded({ error: 'no key' });
  assert.equal(offerSteps.value.size, 1);
});

test('a tap that takes long says so after 20 seconds and still waits; one tapped before the page opened anew shows the same', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  adoptPort({ postMessage: () => undefined, close: () => undefined, onmessage: null } as unknown as MessagePort);
  startOffers();
  takeOffers([LAB]);
  await addOffer(LAB, noJoin);
  t.mock.timers.tick(19_999);
  assert.equal(offerLine(LAB, offerSteps.value.get('a')), 'Adding it to this phone…');
  t.mock.timers.tick(1);
  assert.equal(offerLine(LAB, offerSteps.value.get('a')), 'Still adding it. It can take a few minutes.');
  assert.equal(addingOne(), true);
  startOffers(); // left and came back
  assert.equal(offerLine(LAB, offerSteps.value.get('a')), 'Still adding it. It can take a few minutes.');
  takeAdded({ key: 'a', ok: true, id: 'c-lab' });
  t.mock.timers.tick(60_000);
  assert.equal(offerLine(LAB, offerSteps.value.get('a')), 'Added to this phone');

  const running = { ...SHOP, off: true, adding: 3_000 }; // a PC's list
  assert.equal(offerLine(running, undefined, 'device'), 'Adding it to this device…');
  assert.equal(offerLine({ ...running, adding: 20_000 }, undefined, 'device'), 'Still adding it. This device is busy, so it can take a few minutes.');
  await addOffer(running, noJoin);
  assert.equal(offerSteps.value.get('b'), undefined, 'no second tap');
  assert.equal(offerLine(running, { at: 'in', id: 'c-shop' }, 'device'), 'Added to this device', 'how it ended counts before a list from before');
  assert.equal(offerLine({ ...running, off: false }, { at: 'failed', text: 'It could not be added.' }, 'device'), 'It could not be added.');
});

test('one line per state, in plain words', async () => {
  const taken = { ...LAB, ask: true };
  assert.equal(offerLine(LAB, undefined), 'On Office PC');
  assert.equal(offerLine({ ...LAB, on: undefined, again: true }, undefined), 'You deleted it from this phone');
  assert.equal(offerLine(taken, undefined), 'This phone was removed from Teydra Lab. Adding it again needs Accept on a device that is in it.');
  assert.equal(offerLine(taken, undefined, 'device'), 'This device was removed from Teydra Lab. Adding it again needs Accept on a device that is in it.');
  assert.equal(offerLine(LAB, { at: 'busy' }), 'Adding it to this phone…');
  assert.equal(offerLine(taken, { at: 'window' }, 'device'), 'Go on in the window that just opened. If you closed it, you can start again here.', 'an open window is no request yet: no Accept is named');
  takeOffers([taken]);
  takeAdded({ key: 'a', asking: true });
  assert.equal(offerLine(taken, offerSteps.value.get('a')), 'Press Accept on one of your devices that is in Teydra Lab.');
  takeOffers([]); // it is in: no offer any more
  assert.equal(offerSteps.value.size, 0);
  assert.deepEqual(names(), []);
});
