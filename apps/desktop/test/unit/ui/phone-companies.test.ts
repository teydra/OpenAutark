// B-084 (decision 7) the Android app's companies on the page (ui/pwa/phone-companies.ts): the 'companies' list is
// parsed defensively (rows without an id skipped, a picture only as a small image data URL), the link's status is read as
// strictly, and a pick / "Add a company" are one port message each (no PC picker, 27.11.2026).
// Owns: these assertions with a fake port. Never: a WebView or a runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adoptPort, resetNativePort } from '../../../src/ui/pwa/native-port.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { appCard } from '../../../src/ui/lib/app-card.ts';
import { addCompany, keepCompanyCard, parseCompanies, phoneCompanies, phoneStatus, takeCompanies, takeStatus, parseStatus, switchCompany } from '../../../src/ui/pwa/phone-companies.ts';

const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==';

test('the list: ids required, names trimmed (the id when empty), current only when true, pictures only as image data URLs', () => {
  const list = parseCompanies({
    t: 'companies',
    list: [
      { id: 'c1', name: '  Teydra Lab ', person: ' Sam ', logo: JPEG, avatar: JPEG, current: true, pc: 'Office PC' },
      { id: 'c2', name: '', current: 'yes', avatar: 'https://example.com/x.png' },
      { name: 'no id' },
      null,
      'c3',
      { id: 'c4', name: 'Script', logo: 'https://example.com/logo.png', avatar: 'data:text/html;base64,PHNjcmlwdD4=' },
      { id: 'c5', name: 'Big', avatar: `data:image/png;base64,${'A'.repeat(40_000)}` },
    ],
  });
  assert.deepEqual(list, [
    { id: 'c1', name: 'Teydra Lab', current: true, person: 'Sam', logo: JPEG, avatar: JPEG, pc: 'Office PC' },
    { id: 'c2', name: 'c2', current: false },
    { id: 'c4', name: 'Script', current: false },
    { id: 'c5', name: 'Big', current: false },
  ]);
  assert.deepEqual(parseCompanies({ t: 'companies' }), []);
  assert.deepEqual(parseCompanies({ t: 'companies', list: 'x' }), []);
});

test('a card whose pictures did not load carries the ones the app holds: a lost connection never wipes them', async (t) => {
  const ids: string[] = [];
  t.mock.method(rpc, 'call', async (method: string, { id }: { id: string }) => {
    ids.push(method + ':' + id);
    throw new Error('offline');
  });
  const sent: string[] = [];
  adoptPort({ postMessage: (data: string) => sent.push(data), close: () => undefined, onmessage: null } as unknown as MessagePort);
  t.after(() => { resetNativePort(); phoneCompanies.value = []; appCard.value = null; });
  const profile = { name: 'Sam', company: 'Studio', avatarFileId: 'face', logoFileId: 'brand' };
  assert.equal(await keepCompanyCard(profile), false, 'before the app said what it holds, no card goes that could wipe it');
  assert.equal(sent.length, 0);
  const PNG = 'data:image/png;base64,AAAA';
  takeCompanies({ list: [{ id: 'c1', name: 'Studio', person: 'Sam', avatar: JPEG, logo: PNG, current: true }, { id: 'c2', name: 'Other', avatar: PNG }] });
  assert.deepEqual(appCard.value, { name: 'Studio', person: 'Sam', avatar: JPEG, logo: PNG }, 'the page has them as the stand-in');
  ids.length = 0;
  await keepCompanyCard(profile);
  assert.deepEqual(ids, ['files.read:face', 'files.read:brand']);
  assert.deepEqual(JSON.parse(sent[0]!), { t: 'card', name: 'Studio', person: 'Sam', avatar: JPEG, logo: PNG });
  await keepCompanyCard({ name: 'Sam', company: 'Studio' });
  assert.deepEqual(JSON.parse(sent[1]!), { t: 'card', name: 'Studio', person: 'Sam' }, 'a picture that was removed goes from the phone too');
});

test('the status of the link', () => {
  assert.deepEqual(parseStatus({ t: 'status', connected: true, pc: ' Office PC ' }), { connected: true, pc: 'Office PC' });
  assert.deepEqual(parseStatus({ t: 'status', connected: 'true' }), { connected: false });
  assert.deepEqual(parseStatus({ t: 'status', connected: true, termsAccepted: 2 }), { connected: true, termsAccepted: 2 }, 'the terms accepted before the first company');
  for (const none of [0, -1, 1.5, '2', true, null]) assert.deepEqual(parseStatus({ t: 'status', connected: true, termsAccepted: none }), { connected: true }, String(none));
});

test('2.1.199: the app says the company let this phone go: the page takes it for removed (4403), and only then', (t) => {
  t.after(() => { rpc.refused.value = null; phoneStatus.value = null; });
  for (const other of ['true', 1, null, undefined, false]) {
    takeStatus({ t: 'status', connected: false, removed: other });
    assert.deepEqual(phoneStatus.value, { connected: false }, String(other));
    assert.equal(rpc.refused.value, null, String(other));
  }
  takeStatus({ t: 'status', connected: true, removed: true });
  assert.equal(rpc.refused.value, null, 'a PC serves this phone: it is in the company');
  takeStatus({ t: 'status', connected: false, removed: true });
  assert.deepEqual(phoneStatus.value, { connected: false, removed: true });
  assert.equal(rpc.refused.value, 4403);
  takeStatus({ t: 'status', connected: false });
  assert.equal(rpc.refused.value, 4403, 'a status without it says nothing new: only a PC that answers ends it (lib/rpc.ts)');
});

test('Konrad #1425: the app\'s daily-limit end comes through as a whole positive ms time, anything else is dropped', () => {
  const until = Date.UTC(2026, 11, 3);
  assert.equal(parseStatus({ t: 'status', connected: false, pc: 'Desk', limit: until }).limit, until);
  for (const bad of [0, -5, 1.5, '1', null, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal('limit' in parseStatus({ t: 'status', connected: false, limit: bad }), false, String(bad));
  }
});

test('switch and add are one message each, there is no PC picker; nothing without the port', () => {
  resetNativePort();
  assert.equal(switchCompany('c2'), false);
  assert.equal(addCompany(), false);
  const sent: unknown[] = [];
  adoptPort({ postMessage: (data: unknown) => sent.push(data), close: () => undefined, onmessage: null } as unknown as MessagePort);
  assert.equal(switchCompany('c2'), true);
  assert.equal(addCompany(), true);
  assert.deepEqual(sent.map((data) => JSON.parse(String(data))), [{ t: 'switch', id: 'c2' }, { t: 'add' }]);
  resetNativePort();
});
