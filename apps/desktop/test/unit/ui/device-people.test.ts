// Settings › Devices by person (ui/settings/device-people.ts, 2.1.163): the one using the page first, then the others by name,
// devices of nobody known last; the device in the hand first and marked; a PC inside a phone under its phone; two phones of one
// model told apart; whose devices stand open and whose in the closed list; and the same list while no PC answers (device-wake.ts unreachableView).
// Owns: these assertions (pure). Never: the rows' words (devices/connect-text.test.ts) or a window (ui/devices-window.test.mjs).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { sessionInfo } from '../../../src/runtime/rpc/handlers/session.ts';
import type { Device } from '../../../src/shared/model/devices.ts';
import { apart, countDevices, deviceHere, devicePeople, type DeviceNode, type DevicePage } from '../../../src/ui/settings/device-people.ts';
import { unreachableView } from '../../../src/ui/settings/device-wake.ts';

const device = (id: string, extra: Partial<Device> = {}): Device => ({
  id, name: id, kind: 'pc', role: 'home', fingerprint: id.padEnd(64, '0'), addresses: [], caps: {}, status: 'online', self: false, ...extra,
});
const stan = { user: 1, userName: 'Stan' };
const anna = { user: 2, userName: 'Anna' };
const people = [{ id: 'human', name: 'Stan' }, { id: 'per_anna00001', name: 'Anna' }];
const window: DevicePage = { desktop: true, session: { kind: 'owner' }, people };
const onPhone = (id: string): DevicePage => ({ desktop: false, session: { kind: 'device', device: id }, people });

const draw = (node: DeviceNode): string => `${node.here ? '*' : ''}${node.device.id}${node.inside.length ? `(${node.inside.map(draw).join(',')})` : ''}`;
const says = (list: Device[], page: DevicePage) => devicePeople(list, page).map((person) => `${person.name ?? '–'}${person.you ? ' (you)' : ''}: ${person.devices.map(draw).join(' ')}`);

const company = [
  device('studio', { ...anna, name: 'A studio' }), device('tower', stan), device('desk', { ...stan, self: true }),
  device('phone', { ...stan, kind: 'phone' }), device('annas-phone', { ...anna, kind: 'phone' }),
];

test('each person once with their devices, the one using the page first, their own device first in it', () => {
  assert.deepEqual(says(company, window), ['Stan (you): *desk tower phone', 'Anna: studio annas-phone']);
  assert.deepEqual(says(company, onPhone('phone')), ['Stan (you): *phone desk tower', 'Anna: studio annas-phone'], 'the phone in the hand, not the PC that answers');
  assert.deepEqual(says(company, onPhone('annas-phone')), ['Anna (you): *annas-phone studio', 'Stan: desk tower phone'], 'on hers she comes first');
});

test('the person\'s own devices stand open, everyone else\'s in the closed list; with nobody known as that person all stand open', () => {
  const names = (list: Device[], page: DevicePage) => { const { yours, others } = apart(devicePeople(list, page)); return [yours, others].map((persons) => persons.map((person) => person.name ?? '–')); };
  const nobodys = device('stray');
  assert.deepEqual(names([...company, nobodys], window), [['Stan'], ['Anna', '–']]);
  assert.deepEqual(names([...company, nobodys], onPhone('annas-phone')), [['Anna'], ['Stan', '–']], 'on hers his are in it, a CEO or not');
  assert.deepEqual(names(company.filter((entry) => entry.user === 1), window), [['Stan'], []], 'alone in the company: no such list');
  assert.deepEqual(names([device('studio', anna), nobodys], { ...onPhone('gone'), session: { kind: 'device' } }), [['Anna', '–'], []]);
  assert.deepEqual(names([], window), [[], []]);
});

test('the closed list counts every device in it, the PC inside a phone\'s app too', () => {
  const list = [device('annas-pc', anna), device('annas-phone', { ...anna, kind: 'phone' }), device('linux', { ...anna, caps: { onPhone: 'annas-phone' } }), device('stray')];
  assert.equal(countDevices(devicePeople(list, window)), 4);
  assert.equal(countDevices([]), 0);
});

test('a person is drawn by their id in the people list of this page', () => {
  const ids = (page: DevicePage) => devicePeople(company, page).map((person) => person.personId);
  assert.deepEqual(ids(window), ['human', 'per_anna00001']);
  const hers: DevicePage = {
    desktop: false, people: [{ id: 'human', name: 'Anna' }, { id: 'owner', name: 'Stan' }],
    session: { kind: 'person', device: 'annas-phone', person: { id: 'per_anna00001', name: 'Anna', title: '', role: 'member', scopes: { spaces: [], startChats: true, assignAgents: true } } },
  };
  assert.deepEqual(ids(hers), ['human', 'owner'], 'in her session she is "human" and he the owner');
  assert.deepEqual(says(company, { ...hers, session: { ...hers.session!, device: undefined } })[0], 'Anna (you): studio annas-phone', 'without its device her name still finds her');
  assert.deepEqual(devicePeople(company, { ...window, people: [] }).map((person) => [person.name, person.personId]), [['Stan', 'human'], ['Anna', undefined]], 'names stay before the people are read');
});

test('an entry that only names old lines takes nobody their picture', () => {
  const twice = [{ id: 'human', name: 'Stan' }, { id: 'per_anna00001', name: 'Anna' }, { id: 'owner', name: 'Anna', nameOnly: true as const }];
  assert.deepEqual(devicePeople(company, { ...window, people: twice }).map((person) => person.personId), ['human', 'per_anna00001']);
});

test('a row from before the numbers joins its person; a person nobody can name is still shown', () => {
  const list = [...company, device('old', { personId: 'per_anna00001' }), device('stray', { personId: 'per_gone000001' })];
  assert.deepEqual(says(list, window), ['Stan (you): *desk tower phone', 'Anna: studio old annas-phone', 'Unknown person: stray']);
});

test('two people of one name stay two, each with their own devices; a picture only where it is surely theirs', () => {
  const berger = { user: 2, userName: 'Anna' };
  const maier = { user: 3, userName: 'Anna' };
  const two = [{ id: 'human', name: 'Stan' }, { id: 'per_berger001', name: 'Anna' }, { id: 'per_maier0001', name: 'Anna' }];
  const list = [device('desk', { ...stan, self: true }), device('b-phone', { ...berger, kind: 'phone' }), device('m-phone', { ...maier, kind: 'phone' })];
  const seen = (devices: Device[], page: DevicePage) => devicePeople(devices, page).map((person) => [person.name, person.you, person.personId, person.devices.map((node) => node.device.id).join(' ')]);
  assert.deepEqual(seen(list, { ...window, people: two }), [['Stan', true, 'human', 'desk'], ['Anna', false, undefined, 'b-phone'], ['Anna', false, undefined, 'm-phone']]);
  const pcs = [...list, device('b-pc', { ...berger, personId: 'per_berger001' }), device('m-pc', { ...maier, personId: 'per_maier0001' }), device('b-old', { personId: 'per_berger001' }), device('some-old', { userName: 'Anna' })];
  assert.deepEqual(seen(pcs, { ...window, people: two }), [['Stan', true, 'human', 'desk'], ['Anna', false, 'per_berger001', 'b-old b-pc b-phone'], ['Anna', false, 'per_maier0001', 'm-pc m-phone'], ['Anna', false, undefined, 'some-old']], 'one PC of hers names all of them; an old row with only the name goes to neither');
  const hers: DevicePage = {
    desktop: false, people: [{ id: 'owner', name: 'Stan' }, { id: 'per_berger001', name: 'Anna' }, { id: 'human', name: 'Anna' }],
    session: { kind: 'person', device: 'm-phone', person: { id: 'per_maier0001', name: 'Anna', title: '', role: 'member', scopes: { spaces: [], startChats: true, assignAgents: true } } },
  };
  assert.deepEqual(seen(list, hers).map(([, you, , ids]) => [you, ids]), [[true, 'm-phone'], [false, 'b-phone'], [false, 'desk']], 'the other Anna is not her');
  assert.deepEqual(seen(pcs, { ...hers, session: { ...hers.session!, device: undefined } })[0], ['Anna', true, 'human', 'm-pc m-phone'], 'without its device her id finds her');
});

test('in a device session "human" is the person of the PC that answers, not whoever holds the phone', () => {
  assert.deepEqual(devicePeople(company, onPhone('annas-phone')).map((person) => [person.name, person.you, person.personId]), [['Anna', true, 'per_anna00001'], ['Stan', false, 'human']]);
});

test('a device without a person is shown last, with no name put to it', () => {
  assert.deepEqual(says([device('nobody', { kind: 'browser' }), ...company], window), ['Stan (you): *desk tower phone', 'Anna: studio annas-phone', '–: nobody']);
  assert.deepEqual(says([device('desk', { self: true }), device('b')], window), ['–: *desk b'], 'a company without numbers yet');
});

test('the PC inside a phone stands under its phone, if both are one person\'s; without its phone it stands for itself', () => {
  const inside = device('linux', { ...stan, caps: { onPhone: 'phone' } });
  assert.deepEqual(says([...company, inside], window), ['Stan (you): *desk tower phone(linux)', 'Anna: studio annas-phone']);
  assert.deepEqual(says([...company, { ...inside, ...anna }], window), ['Stan (you): *desk tower phone', 'Anna: studio linux annas-phone'], 'hers says it is in his phone: it stays hers, as it does not leave with his phone');
  assert.deepEqual(says([device('desk', { ...stan, self: true }), { ...inside, ...stan }], window), ['Stan (you): *desk linux']);
  assert.deepEqual(says([device('desk', { ...stan, self: true }), device('phone', { ...stan, kind: 'phone', status: 'revoked' }), { ...inside, ...stan }], window), ['Stan (you): *desk linux'], 'its phone was removed');
});

test('two phones of one model are marked as twins, so their rows say more; other devices are not', () => {
  const list = [device('desk', { ...stan, self: true }), device('p1', { ...stan, kind: 'phone', name: 'Galaxy S23' }), device('p2', { ...stan, kind: 'phone', name: 'Galaxy S23' })];
  const [me] = devicePeople(list, onPhone('p2'));
  assert.deepEqual(me.devices.map((node) => [node.device.id, node.here, node.twin]), [['p2', true, true], ['desk', false, false], ['p1', false, true]]);
});

test('the kept list while no PC answers: the same persons, the phone in the hand still first', () => {
  assert.deepEqual(says(unreachableView(company), onPhone('phone')), ['Stan (you): *phone desk tower', 'Anna: studio annas-phone']);
  const later = [...company, device('attic', stan)]; // before 'desk', the PC that answers
  assert.deepEqual(says(later, onPhone('phone')), ['Stan (you): *phone attic desk tower', 'Anna: studio annas-phone']);
  assert.deepEqual(says(unreachableView(later), onPhone('phone')), says(later, onPhone('phone')), 'the order stays when the connection goes');
  assert.deepEqual(says(unreachableView(company), { desktop: false, session: null, people: [] }), ['Stan (you): desk tower phone', 'Anna: studio annas-phone'], 'no session kept: the first person, nothing marked');
});

test('session.info names the device that asks, so a phone finds its own row; a PC\'s own window is found as self', () => {
  const table = createHandlerTable();
  const phone = sessionInfo(table, { kind: 'device', deviceId: 'phone', secure: true });
  assert.equal(phone.device, 'phone');
  assert.equal(deviceHere(company, { desktop: false, session: phone })?.id, 'phone');
  const own = sessionInfo(table, { kind: 'owner' });
  assert.equal('device' in own, false);
  assert.equal(deviceHere(company, { desktop: true, session: own })?.id, 'desk');
  assert.equal(deviceHere(company, { desktop: false, session: own }), undefined, 'an older PC sends none: nothing is marked');
});
