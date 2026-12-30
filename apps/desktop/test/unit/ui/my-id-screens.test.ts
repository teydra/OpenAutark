// The My ID screens without a window (23.12.2026): their sentences (ui/shell/my-id/words.ts) and what the page believes of the
// phone app (phone-answers.ts). A device that has not proved itself is only "a PC" or "a phone", whatever its request carried;
// a PC is never told to scan; an answer that has not its shape is no answer; and My ID calls leave the screens by one door.
// Owns: these assertions only.

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import type { JoinStop, MyDevice, MyId, MyIdAsking, MyIdEntered, MyIdIs } from '../../../src/shared/model/my-id.ts';
import { plainDigits } from '../../../src/ui/shell/my-id/digits.ts';
import { readAnswer, readMyId } from '../../../src/ui/shell/my-id/phone-answers.ts';
import {
  addedThen, arrivingLine, askElsewhere, asksFirst, askTitle, behindLine, codeHelps, comesLine, companiesLine, deviceLine, enteredLine, enterLine, fallLine, fallsLine, givesUp, largeLine, newsLine, nothingArrives, noticeLine, numberLine, olderLine, ownLine, quietLine, removeLabel, stopOf, tooMany,
} from '../../../src/ui/shell/my-id/words.ts';

const mine = (is: MyIdIs, more: Partial<MyId> = {}): MyId => ({ is, devices: [], companies: 0, news: [], ...more });
const EVERY_IS: MyIdIs[] = ['ask', 'in', 'left', 'out', 'finished', 'lost', 'copied', 'sealed', 'newer'];
const STOPS: Record<JoinStop, true> = { 'no-match': true, 'two-ids': true, late: true, declined: true, nobody: true, full: true, scan: true, rest: true, offline: true, busy: true, 'old-app': true, removed: true, finished: true };
const NO: Record<Extract<MyIdEntered, { no: string }>['no'], true> = { 'no-match': true, two: true, full: true, none: true, scan: true };
const time = (at: number) => `time ${at}`;
const day = (at: number) => `day ${at}`;

test('the bar: the number, or when it comes; nothing on a device without a My ID', () => {
  assert.equal(numberLine(mine('in', { number: '482913076' })), 'My ID 482 913 076');
  assert.equal(numberLine(mine('in', { waits: 'offline' })), 'My ID appears when you are online');
  assert.equal(numberLine(mine('in', { waits: 'soon' })), 'My ID appears soon');
  assert.equal(numberLine(null), '');
  for (const is of EVERY_IS.filter((one) => one !== 'in')) assert.equal(numberLine(mine(is, { number: '482913076' })), '', is);
});

test('a My ID that comes from another own device: which one, and what helps there', () => {
  assert.equal(comesLine({}), 'Your My ID appears here by itself in a moment.');
  assert.equal(comesLine({ name: 'Tower' }), 'Waiting for your My ID from Tower. Update Autark there and leave it on.');
  assert.equal(comesLine({ name: 'Tower', there: true }), 'Tower has your My ID. Type its number here.');
  assert.equal(comesLine({ name: 'Tower', asks: true }), 'Your My ID comes from Tower. Open the profile menu there to see what it still needs.');
  assert.equal(comesLine({ asks: true }), 'Your My ID appears here by itself in a moment.');
  const from = (row: unknown) => readMyId({ is: 'ask', devices: [], companies: 1, news: [], from: row })?.from;
  assert.deepEqual(from({ name: 'Tower', there: true, root: 'x' }), { name: 'Tower', there: true });
  assert.deepEqual(from({ name: 'Tower', asks: true }), { name: 'Tower', asks: true });
  assert.deepEqual([from({}), from({ name: 7, there: 'yes' }), from(undefined), from('Tower')], [{}, {}, undefined, undefined]);
  assert.equal(readMyId({ is: 'in', devices: [], companies: 1, news: [], twin: 'Tower' })?.twin, 'Tower');
});

test('a key that does not open right now is not a fresh start', () => {
  assert.deepEqual(EVERY_IS.filter((is) => asksFirst(mine(is))), ['ask', 'left', 'out', 'finished', 'lost', 'copied']);
  assert.deepEqual(EVERY_IS.filter((is) => givesUp(mine(is))), ['in', 'sealed'], 'these two leave a My ID when they take another');
  assert.equal(noticeLine(mine('sealed')), 'This device can’t open your My ID right now.');
  assert.equal(noticeLine(mine('copied', { number: '482913076' })), 'This device is a copy of another one. It is not in your My ID yet.');
  assert.equal(noticeLine(mine('out', { outBy: 'S23' })), 'S23 removed this device from your My ID.');
  assert.equal(noticeLine(mine('out')), 'Another device removed this device from your My ID.');
});

test('every stop has its sentence and a way on; a PC is never told to scan, by itself or by the other side', () => {
  for (const stop of Object.keys(STOPS) as JoinStop[]) for (const phone of [false, true]) {
    const { line, next, button } = stopOf(stop, phone, '14:30');
    assert.ok(/^[A-Z].*\.$/.test(line), `${stop}: a whole sentence (${line})`);
    assert.equal(!!button, next === 'again', `${stop}: a button where there is something to press`);
    if (!phone) assert.doesNotMatch(line, /scan/i, stop);
    assert.doesNotMatch(line, /this (phone|PC)/i, stop);
  }
  assert.equal(stopOf('busy', false, '14:30').line, 'Could not connect. Try again at 14:30.');
  assert.equal(stopOf('busy', false).line, 'Could not connect. You can try again now.', 'its time is over');
  assert.deepEqual(stopOf('two-ids', true), { line: 'Two different My IDs answer to this number. Scan the QR code on your other device.', next: 'type' });
  assert.deepEqual(stopOf('two-ids', false), { line: 'Two different My IDs answer to this number. On your other device choose “Use another My ID”, then type the new number here.', next: 'type' });
  for (const no of Object.keys(NO) as Array<keyof typeof NO>) assert.doesNotMatch(enteredLine({ no }, 'pc', true), /scan/i, no);
  assert.doesNotMatch(tooMany('pc', true), /scan/i);
  assert.match(tooMany('phone', true), /scan it with the new device/);
  assert.deepEqual(stopOf('scan', true), { line: 'Your other device did not answer. Scan its code again.', next: 'type' }, 'the Scan button stands beside the empty field');
  assert.match(enteredLine({ no: 'scan' }, 'phone', true), /^Open the QR code here and scan it/);
  assert.doesNotMatch(enteredLine({ no: 'scan' }, 'phone', true), /match/, 'nothing may have been tried');
});

test('only a phone can scan here, and only while this code is ready', () => {
  for (const no of ['full', 'scan'] as const) {
    const plain = enteredLine({ no }, 'phone', false);
    assert.equal(enteredLine({ no }, 'pc', true), plain);
    assert.equal(enteredLine({ no }, 'both', false), plain);
    assert.match(enteredLine({ no }, 'phone', true), /Open the QR code here/);
    const mixed = enteredLine({ no }, 'both', true);
    assert.ok(mixed.startsWith(plain), 'the PC still has a way forward');
    assert.match(mixed, /For a new phone, .*QR code here/);
  }
  assert.doesNotMatch(enteredLine({ no: 'no-match' }, 'phone', true), /scan|QR/);
});

test('without a QR code no sentence speaks of one, and each still names a way that is there', () => {
  const KINDS = ['pc', 'phone', 'both'] as const;
  const plain = [
    ...(Object.keys(STOPS) as JoinStop[]).flatMap((stop) => [stopOf(stop, false).line, stopOf(stop, false, '14:30', true).line]),
    ...(Object.keys(NO) as Array<keyof typeof NO>).flatMap((no) => KINDS.map((kind) => enteredLine({ no }, kind, false))),
    ...KINDS.map((kind) => tooMany(kind, false)), nothingArrives(false), quietLine(false), largeLine(false),
  ];
  for (const line of plain) assert.doesNotMatch(line, /scan|QR|camera|the code/i, line);
  for (const kind of KINDS) {
    assert.equal(tooMany(kind, false), 'Too many devices are asking. Put both devices on the same Wi-Fi, or try again in 5 minutes.');
    assert.equal(enteredLine({ no: 'full' }, kind, false), tooMany(kind, false));
    assert.match(enteredLine({ no: 'scan' }, kind, false), /Tap New numbers on the new device\. If it fails again, wait 5 minutes\.$/);
  }
  assert.equal(nothingArrives(false), 'Nothing arrives? Open the profile menu on your other device.');
  assert.equal(quietLine(false), 'Requests no longer ring here. They still show in this menu.');
  assert.equal(largeLine(false), 'On the new device, type My ID.');
  assert.match(stopOf('full', false).line, /same Wi-Fi, or try again in 5 minutes\.$/);
  for (const stop of ['two-ids', 'rest'] as const) assert.match(stopOf(stop, false).line, /choose “Use another My ID”, then type the new number here\.$/, stop);
});

test('a request that ends after this device had left its old My ID says so, and what helps', () => {
  for (const phone of [false, true]) {
    assert.deepEqual(stopOf('late', phone, undefined, true), {
      line: 'Joining did not finish. This device left its old My ID and has no My ID now. Tap New numbers to try again.', next: 'again', button: 'New numbers',
    });
    assert.deepEqual(stopOf('late', phone), { line: 'Nobody typed the numbers in time, or the connection broke off.', next: 'again', button: 'New numbers' }, 'nothing was left');
    // The other three ends that can come after it (runtime/person/join/run.ts): their own reason, what the device is in now, the way on.
    for (const [stop, line, plain] of [
      ['nobody', 'No device answers under this number. This device left its old My ID and has no My ID now. Open Autark on your other device.', 'No device answers under this number. Open Autark on your other device.'],
      ['removed', 'The device that answered has removed this one. This device left its old My ID and has no My ID now. Try with another of your devices.', 'The device that answered has removed this one. Try with another of your devices.'],
      ['finished', 'That My ID has reached its limit. This device left its old My ID and has no My ID now. Take another one.', 'That My ID has reached its limit. Take another one.'],
    ] as Array<[JoinStop, string, string]>) {
      assert.equal(stopOf(stop, phone, undefined, true).line, line);
      assert.equal(stopOf(stop, phone).line, plain, `${stop}: nothing was left`);
    }
    for (const stop of (Object.keys(STOPS) as JoinStop[]).filter((one) => !['late', 'nobody', 'removed', 'finished'].includes(one))) {
      assert.deepEqual(stopOf(stop, phone, '14:30', true), stopOf(stop, phone, '14:30'), `${stop}: comes before anything is left`);
    }
  }
});

test('a request is a number of devices and a kind, whatever it carried', () => {
  const carried = { count: 1, kind: 'pc', until: 9, name: 'PC, code 48', text: 'code 48' } as MyIdAsking;
  assert.equal(askTitle(carried), 'A new device of yours');
  assert.equal(askElsewhere(carried), 'A new PC asks to join');
  assert.equal(askTitle({ count: 2, kind: 'phone' }), '2 new phones want to join');
  assert.equal(askElsewhere({ count: 2, kind: 'both' }), '2 new devices ask to join');
});

test('four digits: how many tries are left, and after the third what helps; a new PC takes the link, a phone the code', () => {
  assert.equal(enterLine({ count: 1, digits: 4 }), 'Enter its four numbers.');
  assert.equal(enterLine({ count: 1 }), 'Enter its two numbers.', 'an older version');
  assert.equal(enteredLine({ no: 'no-match', left: 2 }, 'pc', true, 4), 'That did not match. Look at the numbers on the new device again. 2 tries left.');
  assert.equal(enteredLine({ no: 'no-match', left: 1 }, 'pc', true, 4), 'That did not match. Look at the numbers on the new device again. One try left.');
  assert.equal(enteredLine({ no: 'scan' }, 'pc', true, 4), 'That did not match. Open the QR code here, copy its link and paste it on the new PC.');
  assert.equal(enteredLine({ no: 'scan' }, 'phone', true, 4), 'That did not match. Open the QR code here and scan it with the new device.');
  assert.match(enteredLine({ no: 'scan' }, 'pc', false, 4), /^That did not match\. Tap New numbers on the new device\./);
  assert.equal(tooMany('pc', true, 4), 'Too many devices are asking. Open the QR code here, copy its link and paste it on the new PC.');
  assert.deepEqual([codeHelps('pc'), codeHelps('pc', 4), codeHelps('phone')], [false, true, true], 'an older PC cannot take a link');
  assert.equal(ownLine('pc'), 'Add this PC as your own?');
  assert.equal(ownLine('phone'), 'Add this phone as your own?');
  assert.equal(olderLine(false), 'Older version? Type the first two.');
  assert.equal(olderLine(true), 'Your other device has an older version. Type the first two.');
});

test('the companies are named before a number is typed', () => {
  assert.equal(companiesLine(0), '');
  assert.match(companiesLine(0, true), /Every device/);
  assert.equal(companiesLine(1, true), companiesLine(5, true));
  assert.equal(companiesLine(1), 'Every device of that My ID can then open the company on this device.');
  assert.equal(companiesLine(5), 'Every device of that My ID can then open the 5 companies on this device.');
});

test('a new device says "Connected" only once a line stands, and why none does', () => {
  const says = (...others: Partial<MyDevice>[]) => arrivingLine({
    is: 'in', home: {}, companies: 0, devices: [{ key: 'me', here: true }, ...others.map((more, at) => ({ key: `k${at}`, name: `PC ${at}`, ...more }))],
  } as unknown as MyId);
  assert.equal(says({ link: 'connecting' }), 'Added. Connecting to PC 0…');
  assert.equal(says({ link: 'connecting' }, { online: true }), 'Connected. Your name and companies are on their way.');
  assert.equal(says({ link: 'silent' }), 'Added, but PC 0 is off or offline.');
  assert.equal(says({ link: 'silent' }, { link: 'network' }), 'Can’t reach PC 1. It is on, but the two networks block each other.');
  assert.equal(says({ link: 'relays' }), 'Added, but not connected yet. Check the internet on this device.');
  assert.equal(says(), '');
  assert.equal(arrivingLine({ is: 'in', home: { name: 'Eva' }, devices: [] } as unknown as MyId), '');
});

test('the devices, what happened, and what a removed device had let in', () => {
  const line = (more: Partial<MyDevice>) => deviceLine({ key: 'k', ...more }, time, day);
  assert.equal(line({ here: true, online: true }), 'This device');
  assert.equal(line({ online: true }), 'Connected now');
  assert.equal(line({ lastSeen: 5 }), 'Last seen time 5');
  assert.equal(line({ left: 3, lastSeen: 5 }), 'Left on day 3');
  assert.equal(line({}), 'Not seen yet');
  assert.equal(line({ link: 'connecting' }), 'Added. Connecting…');
  assert.equal(line({ link: 'silent' }), 'Added, but off or offline');
  assert.equal(line({ link: 'silent', lastSeen: 5 }), 'Last seen time 5');
  assert.equal(line({ link: 'network', lastSeen: 5 }), 'On, but the two networks block each other');
  assert.equal(addedThen({ key: 'k' }), '');
  assert.equal(addedThen({ key: 'k', link: 'connecting' }), 'Connecting…');
  assert.equal(addedThen({ key: 'k', online: true }), 'It is connected.');
  const news = { id: 'n', at: 3, device: 'Office PC' } as const;
  assert.equal(newsLine({ ...news, what: 'added', by: 'Alex’s PC', agent: 'Sarah' }, day), 'Office PC was added by Alex’s PC, by the agent Sarah');
  assert.equal(newsLine({ ...news, what: 'removed', by: 'Alex’s PC' }, day, 'Alex’s PC'), 'Office PC was removed on this device');
  assert.equal(newsLine({ ...news, what: 'left' }, day), 'Office PC left on day 3');
  assert.equal(behindLine([{ key: 'a', name: 'Home PC', behind: true }, { key: 'b' }], true), 'Home PC does not know yet');
  assert.equal(behindLine([{ key: 'a', name: 'Home PC', behind: true }, { key: 'b', kind: 'phone', behind: true }], false), 'Home PC and Phone do not know of a removal yet');
  assert.equal(removeLabel(1), 'Remove');
  assert.equal(removeLabel(3), 'Remove 3 devices');
  assert.equal(fallsLine('Office PC', 1), 'Office PC let this device in. Tick it if it is yours. Then it stays.');
  assert.equal(fallsLine('Office PC', 2), 'Office PC let these devices in. Tick the ones that are yours. They stay.');
  assert.equal(fallLine({ key: 'k' }, day, 'Office PC'), 'Here before this device joined');
  assert.equal(fallLine({ key: 'k', seen: 4, by: 'S23' }, day, 'Office PC'), 'First seen here day 4, let in by S23');
  assert.equal(fallLine({ key: 'k', seen: 4, by: 'Office PC' }, day, 'Office PC'), 'First seen here day 4');
});

test('the phone app’s answers: only the known fields, and nothing a request carried', () => {
  const read = readMyId({
    is: 'in', number: '482913076', companies: 2, secret: 'x',
    devices: [{ key: 'k1', name: 'S23', kind: 'phone', here: true, note: 'x' }, { name: 'no key' }, 'nonsense', null],
    news: [{ id: 'n1', at: 1, what: 'added', device: 'S23' }, { id: 'n2', at: 1, what: 'sold', device: 'S23' }],
    asking: { count: 1, kind: 'pc', until: 9, name: 'PC, code 48', text: 'code 48', device: 'code 48' },
    joining: { digits: '123', stop: 'no such', until: 5 }, elsewhere: { company: 'x' },
  });
  assert.deepEqual(read, {
    is: 'in', number: '482913076', companies: 2, devices: [{ key: 'k1', name: 'S23', kind: 'phone', here: true }],
    news: [{ id: 'n1', at: 1, what: 'added', device: 'S23' }], asking: { count: 1, kind: 'pc', until: 9 }, joining: { until: 5 },
  });
  assert.doesNotMatch(JSON.stringify(read), /code 48/);
  for (const bad of [undefined, null, 'in', [], {}, { is: 'open' }]) assert.equal(readMyId(bad), undefined);
  const whole = { is: 'in', number: '482913076', companies: 1, devices: [], news: [] };
  assert.equal(readMyId(whole)?.number, '482913076');
  assert.equal(readMyId({ ...whole, number: null })?.is, 'in', 'no number yet');
  assert.equal(readMyId(whole)?.home, undefined);
  assert.deepEqual(readMyId({ ...whole, home: { name: 'Alex', begin: 'connect', secret: 'x' } })?.home, { name: 'Alex' }, 'a phone without a company: its user, and which card stands is the page\'s own');
  assert.deepEqual(readMyId({ ...whole, home: { name: 7 } })?.home, {}, 'nobody yet');
  for (const half of [{ number: '12345678' }, { number: 482913076 }, { devices: 'none' }, { news: undefined }]) assert.equal(readMyId({ ...whole, ...half }), undefined, 'half an answer is none: what stood there stays');
});

test('the phone pad follows just its current entry, including a wait or a committed try', () => {
  const group = 'a'.repeat(32);
  const waiting = 'b'.repeat(32);
  const read = (entry: unknown) => readMyId({
    is: 'in', devices: [], companies: 1, news: [], asking: { count: 1, kind: 'pc', until: 9, entry },
  })?.asking?.entry;
  for (const known of [{ group }, { group, waiting }, { group, checking: true }]) {
    assert.deepEqual(read({ ...known, name: 'not shown', digits: 'not kept' }), known);
  }
  for (const bad of [null, {}, { group: '' }, { group: 4 }, { group: ' ' }, { group: 'a'.repeat(65) },
    { group, waiting: '' }, { group, waiting: 4 }, { group, waiting: 'b'.repeat(65) },
    { group, checking: 'true' }, { group, waiting, checking: true }]) assert.equal(read(bad), undefined);
});

test('the phone app’s four digits, the tries left, the copied link and its yes', () => {
  const read = (more: object) => readMyId({ is: 'in', devices: [], companies: 1, news: [], ...more });
  const asking = (more: object) => read({ asking: { count: 1, kind: 'phone', until: 9, ...more } })?.asking;
  assert.deepEqual(asking({ digits: 4, left: 2 }), { count: 1, kind: 'phone', until: 9, digits: 4, left: 2 });
  assert.deepEqual(asking({ tap: { id: 'one', name: 'Phone', key: 'k' } })?.tap, { id: 'one', name: 'Phone' });
  for (const bad of [{ digits: 2 }, { digits: '4' }, { left: 'two' }, { tap: {} }, { tap: { id: 7 } }, { tap: 'one' }]) assert.deepEqual(asking(bad), { count: 1, kind: 'phone', until: 9 });
  assert.deepEqual(read({ joining: { digits: '4071', until: 9, older: true } })?.joining, { digits: '4071', until: 9, older: true });
  for (const digits of ['407', '40717', 4071]) assert.equal(read({ joining: { digits, until: 9 } })?.joining?.digits, undefined);
  const url = `https://openautark.com/my-id/#id2.${'a'.repeat(91)}.id`;
  assert.deepEqual(readAnswer('myId.link', { url, more: 1 }), { url });
  assert.equal(readAnswer('myId.link', null), null, 'no link yet');
  for (const bad of [{}, { url: 7 }, { url: 'https://example.org/#id2.a' }]) assert.equal(readAnswer('myId.link', bad), undefined);
  for (const call of ['myId.enter', 'myId.own'] as const) {
    assert.deepEqual(readAnswer(call, { no: 'no-match', left: 1 }), { no: 'no-match', left: 1 });
    assert.deepEqual(readAnswer(call, { ok: true, device: 'Phone' }), { ok: true, device: 'Phone' });
    assert.equal(readAnswer(call, { yes: true }), undefined);
  }
});

test('the phone app may say every state of the contract, also that this device is a copy', () => {
  for (const is of EVERY_IS) assert.equal(readMyId({ is, devices: [], companies: 0, news: [] })?.is, is);
  assert.equal(readMyId({ is: 'mine', devices: [], companies: 0, news: [] }), undefined);
  for (const stop of Object.keys(STOPS)) assert.deepEqual(readMyId({ is: 'ask', devices: [], companies: 0, news: [], joining: { stop } })?.joining, { stop }, 'and every reason a request stands still');
});

test('an answer that has not its shape is no answer: least of all a yes', () => {
  assert.equal(readAnswer('myId.remove', {}), undefined);
  assert.equal(readAnswer('myId.remove', { ok: 'true' }), undefined);
  assert.deepEqual(readAnswer('myId.remove', { no: 'changed' }), { no: 'changed' });
  assert.deepEqual(readAnswer('myId.remove', { no: 'full', name: 'code 48' }), { no: 'full' });
  assert.equal(readAnswer('myId.remove', { no: 'later' }), undefined);
  assert.deepEqual(readAnswer('myId.enter', { no: 'no-match', device: 'code 48' }), { no: 'no-match' });
  assert.equal(readAnswer('myId.enter', { no: 'maybe' }), undefined);
  assert.deepEqual(readAnswer('myId.enter', { ok: true, device: 'New Laptop' }), { ok: true, device: 'New Laptop' });
  assert.equal(readAnswer('myId.decline', null), undefined);
  assert.equal(readAnswer('myId.falls', { ok: true }), undefined, 'a removal is never asked for without its list');
  assert.equal(readAnswer('myId.qr', null), null);
  assert.equal(readAnswer('myId.qr', { number: '482913076', url: 'https://example.test/x', qrDataUrl: 'https://example.test/pixel.png' }), undefined, 'a picture from outside is no code');
});

test('the phone app’s companies: rows, older devices and notices from one answer; what has not its shape is left out', () => {
  const PNG = 'data:image/png;base64,iVBORw0KGgo=';
  const loaded = { id: 'l1', holder: 'h', person: 'p', key: 'k', at: 1, company: 'North Star', name: 'Kitchen PC', on: 'Office PC', silent: ['S23'] };
  const answer = {
    rows: [
      { key: 'a', shifted: true, name: 'North Star', icon: PNG, on: 'Office PC', also: ['Laptop', 4], adding: 1500, load: { id: 'x', stage: 'filling' }, grant: 'x' },
      { key: 'b', shifted: 'yes', name: 'Side Shop', off: true, icon: 'https://example.test/pixel.png' },
      { key: 'x'.repeat(65), name: 'Too long' }, { name: 'no key' }, { key: 'c' }, null, 'x',
    ],
    older: ['Attic PC', null], loads: [loaded, { ...loaded, id: undefined }, { ...loaded, holder: '' }, 'x'],
  };
  assert.deepEqual(readAnswer('myId.companies', answer), [
    { key: 'a', shifted: true, name: 'North Star', icon: PNG, on: 'Office PC', also: ['Laptop'], adding: 1500 },
    { key: 'b', name: 'Side Shop', on: 'Another device', off: true },
  ]);
  assert.deepEqual(readAnswer('myId.loads', answer), { older: ['Attic PC'], loads: [loaded], waiting: [] });
  for (const bad of [undefined, null, [], {}, { rows: 'none' }]) {
    assert.equal(readAnswer('myId.companies', bad), undefined, 'the rows that stood there stay');
    assert.equal(readAnswer('myId.loads', bad), undefined);
  }
});

test('the phone app’s end of a tap: added only with its company, a reason only when this page knows it', () => {
  assert.deepEqual(readAnswer('myId.load', { ok: true, id: 'c-star', grant: 'x' }), { ok: true, id: 'c-star' });
  assert.deepEqual(readAnswer('myId.load', { reason: 'removed', on: 'Office PC', code: '000000000', at: 5, above: ' ' }), { reason: 'removed', on: 'Office PC', code: '000000000', at: 5 });
  for (const bad of [null, true, { ok: true }, { ok: 'true', id: 'c-star' }, { reason: 'maybe', on: 'Office PC' }, { going: true }]) assert.equal(readAnswer('myId.load', bad), undefined);
});

test('digits of every script are 0 to 9, and what a copy brings along is gone', () => {
  for (const zero of ['٠', '۰', '०', '০', '０', '\u{1D7CE}', '\u{1D7F6}']) {
    const from = zero.codePointAt(0)!;
    const all = Array.from({ length: 10 }, (_, n) => String.fromCodePoint(from + n)).join('');
    assert.equal(plainDigits(all), '0123456789', zero);
  }
  assert.equal(plainDigits('48'), '48');
  assert.equal(plainDigits('\u200f۴۸۲ ۹۱۳-۰۷۶\u200e'), '482 913-076');
  assert.equal(plainDigits('4a½²'), '4a½²', 'only digits change');
});

test('one door: beside door.ts no My ID screen reaches a runtime or the app by itself', () => {
  const folder = path.resolve(import.meta.dirname, '../../../src/ui/shell/my-id');
  // company-code.tsx shows the open company's own code (remote.qr), which is no part of the one My ID.
  const files = readdirSync(folder).filter((file) => file !== 'door.ts' && file !== 'company-code.tsx');
  assert.ok(files.length >= 9, 'the folder was found');
  for (const file of files) assert.doesNotMatch(readFileSync(path.join(folder, file), 'utf8'), /lib\/rpc\.ts|native-port\.ts/, file);
});
