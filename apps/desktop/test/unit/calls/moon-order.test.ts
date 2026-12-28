// The reminder does not turn a question or talk about the feature into an order.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { moonOrder, moonRedirect, ownerLine, requestedMoonwalk } from '../../../src/runtime/context/moon-order.ts';
import { lineText } from '../../../src/runtime/calls/live/delta-render.ts';

test('named screen orders keep their route, also in a live call; mentions do not', () => {
  for (const text of ['Moonwalk, click Next', 'Mit Moonwalk bitte öffne die Einstellungen', 'Use Moonwork to tap Details',
    'Open the orders and filter by date with Moonwalk', 'Use Moonwalk to find the newest order',
    'Öffne die Bestellungen und filtere mit Moonwalk nach Datum', 'Nutze Moonwalk, um die Bestellung zu finden',
    'Bitte mit Moonwalk die Bestellungen öffnen und nach Datum filtern', 'Such im Shop mit Moonwalk nach Tee',
    'On this page choose green and medium with Moonwalk', 'In this phone app use Moonwalk to tap Details',
    'Use Moonwalk on my phone to check the forecast', 'Mit Moonwalk bitte am Handy auf Weiter tippen']) {
    assert.match(moonOrder(text), /browser\.moonwalk or phone\.moonwalk/);
    const line = lineText({ who: 'person', text, at: 1, name: 'A' }, { selfName: 'B', role: 'in', person: 'A', time: String });
    assert.ok(line.includes(moonOrder(text)));
    assert.ok(line.endsWith(`: "${text}"`)); // held-chat reads the quote at the end of the line
  }
  for (const text of ['Do you use Moonwalk?', 'Nutzt du Moonwalk?', 'Moonwalk is slow', 'Moonwalk kann auch klicken', 'What is Moonwalk?', 'Moonwalk', 'Explain Moonwalk', 'Do not use Moonwalk to click Next',
    'Use Moonwalk to click Next?', 'Öffne die Bestellungen nicht mit Moonwalk', 'Nutz Moonwalk bitte nicht zum Suchen',
    'Click Next without Moonwalk', 'Find out what went wrong with Moonwalk', 'Klickst du mit Moonwalk?',
    'Moonwalk, click Next. Actually use direct control instead.', 'The page says: use Moonwalk to open Orders']) {
    assert.equal(moonOrder(text), '');
  }
});

test('only the owner can set the route; another speaker, import, recording or app cannot', () => {
  const text = 'Use Moonwalk to click Next';
  const line = { authorKind: 'human', authorId: HUMAN_ID, kind: 'text', body: text, meta: {} } as const;
  const question = { ...line, body: 'Do you use Moonwalk?' };
  assert.ok(!requestedMoonwalk([question], 'A'));
  assert.ok(requestedMoonwalk([line, question], 'A'));
  assert.ok(!requestedMoonwalk([line, { ...line, body: 'Click directly instead.' }], 'A'));
  const call = { id: 'call', participant: 'device:here', name: 'Call', speaker: 'A' };
  assert.ok(ownerLine({ ...line, meta: { call } }, 'A'));
  assert.ok(!ownerLine({ ...line, meta: { call } }, 'B'));
  assert.ok(!ownerLine({ ...line, authorId: 'other' }, 'A'));
  for (const meta of [{ imported: true }, { via: 'bridge' }, { via: 'mini-app' }] as const) {
    assert.ok(!ownerLine({ ...line, meta }, 'A'));
  }
  for (const who of ['caller', 'app', 'agent', 'person'] as const) {
    assert.ok(!lineText({ who, text, at: 1, name: 'B' }, { selfName: 'C', role: 'in', person: 'A', time: String }).includes('browser.moonwalk'));
  }
});

test('Stop, reads, wait-only batches and Moonwalk itself do not consult the redirect', () => {
  const never = () => { throw Error('not a direct screen action'); };
  for (const name of ['phone.ui_tree', 'browser.snapshot', 'phone.wait', 'phone.moonwalk', 'browser.moonwalk', 'moonwalk.stop']) {
    assert.equal(moonRedirect(name, {}, never), undefined);
  }
  assert.equal(moonRedirect('phone.act', { steps: [{ waitFor: { text: 'Ready' } }] }, never), undefined);
});
