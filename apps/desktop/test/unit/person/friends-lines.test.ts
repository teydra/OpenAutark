// What friends' devices tell each other and what is believed (runtime/person/friends: said, owed, lines): a line and its clock, the
// friend's second device and this person's own, a friend who is removed and comes back, and that a friend's device can do nothing else.

import assert from 'node:assert/strict';
import { appendFileSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { BEGIN, device, goes, has, Mail, person, rowOf } from './friends-rig.ts';
import { key } from './people.ts';

/** Mia with A, Ben with C, friends since just now. */
function two(t: TestContext) {
  const mail = new Mail();
  const [mia, ben] = [person('M', 'Mia', 'R:A'), person('N', 'Ben', 'R:C')];
  const [a, c] = [device(t, mail, mia, 'A'), device(t, mail, ben, 'C')];
  has(a, rowOf(mia, 'A', ben, 'C'));
  has(c, rowOf(ben, 'C', mia, 'A'));
  a.speak(); c.speak(); mail.flow();
  return { mail, mia, ben, a, c };
}
const names = async (at: { state(): Promise<{ friends: { name: string }[] }> }) => (await at.state()).friends.map(({ name }) => name);

test('a line keeps its clock until the friend\'s device has it, and both read the same', async (t) => {
  const { mail, mia, ben, a, c } = two(t);
  mail.off.add('C');
  await a.write(ben, 'Hello');
  mail.flow();
  assert.deepEqual([await a.clocks(ben), await c.chat(mia)], [['Hello …'], []]);
  mail.off.delete('C');
  mail.flow();
  assert.deepEqual([await a.clocks(ben), await c.chat(mia)], [['Hello ✓'], ['Hello']]);
  await c.write(mia, 'Hi Mia');
  mail.flow();
  assert.deepEqual(await a.chat(ben), ['me: Hello', 'Hi Mia']);
  assert.deepEqual([(await a.state()).friends[0], a.notices], [{ id: key('N').pub, name: 'Ben', last: { at: (await a.state()).friends[0]!.last!.at, text: 'Hi Mia' }, unread: 1 }, ['Ben: Hi Mia']]);
  await a.friends.ask('friendRead', { id: key('N').pub });
  assert.equal((await a.state()).friends[0]!.unread, undefined);
});

test('the same line twice is one line, and one from tomorrow does not stay on top', async (t) => {
  const { mail, mia, c } = two(t);
  for (const _ of 'xx') assert.equal(mail.says('A', 'C', { w: 'line', text: 'Hello' }, 'line_0007', BEGIN + 86_400_000), 'kept');
  assert.deepEqual([await c.chat(mia), c.notices.length], [['Hello'], 1]);
  assert.ok((await c.state()).friends[0]!.last!.at <= mail.time.at);
});

test('the friend\'s second device knows her with nobody adding anything there, and gets the lines', async (t) => {
  const { mail, mia, ben, a, c } = two(t);
  mail.off.add('C');
  // Ben lets D in. D has nothing yet; its only sources are Ben's other device and the list Mia gets.
  goes(ben, 'C+D');
  const d = device(t, mail, ben, 'D');
  d.speak();
  c.friends.look();
  mail.off.delete('C');
  mail.flow();
  await a.write(ben, 'Hello');
  mail.flow();
  assert.deepEqual([await names(d), await d.chat(mia), await c.chat(mia), await a.clocks(ben)], [['Mia'], ['Hello'], ['Hello'], ['Hello ✓']]);
  mail.off.add('C');
  await a.write(ben, 'Are you there');
  mail.flow();
  await d.write(mia, 'Yes');
  mail.flow();
  assert.deepEqual([await d.chat(mia), await a.chat(ben)], [['Hello', 'Are you there', 'me: Yes'], ['me: Hello', 'me: Are you there', 'Yes']]);
  mail.off.delete('C');
  mail.flow();
  assert.deepEqual((await c.chat(mia)).sort(), ['Are you there', 'Hello', 'me: Yes'], 'the first device has both, also what was written on the second');
});

test('her own second device shows the friend and the lines written on the first', async (t) => {
  const { mail, mia, ben, a, c } = two(t);
  goes(mia, 'A+B');
  const b = device(t, mail, mia, 'B');
  b.speak();
  a.friends.look();
  mail.flow();
  assert.deepEqual(await names(b), ['Ben']);
  await a.write(ben, 'From the first');
  await b.write(ben, 'From the second');
  await c.write(mia, 'Both read');
  mail.flow();
  const all = ['Both read', 'me: From the first', 'me: From the second'];
  for (const one of [a, b]) assert.deepEqual((await one.chat(ben)).sort(), all);
  assert.deepEqual((await c.chat(mia)).sort(), ['From the first', 'From the second', 'me: Both read'], 'each came once');
  assert.deepEqual([b.notices, mail.waiting], [['Ben: Both read'], []], 'a line of her own is no news');
});

test('a device Ben removed is no friend\'s device any more', async (t) => {
  const { mail, mia, ben, a, c } = two(t);
  goes(ben, 'C+D');
  const d = device(t, mail, ben, 'D');
  d.speak();
  c.friends.look();
  mail.flow();
  goes(ben, 'C-D');
  c.friends.look();
  mail.flow();
  await a.write(ben, 'Only for the ones that are in');
  assert.deepEqual(mail.for('D'), []);
  assert.equal(mail.says('D', 'A', { w: 'line', text: 'Hello' }), 'refused');
  mail.flow();
  assert.deepEqual([await c.chat(mia), await a.chat(ben)], [['Only for the ones that are in'], ['me: Only for the ones that are in']]);
});

test('removed: nothing of any of their devices arrives, nothing waits for them, all own devices know it, and adding again works', async (t) => {
  const { mail, mia, ben, a, c } = two(t);
  goes(ben, 'C+D');
  goes(mia, 'A+B');
  const [b, d] = [device(t, mail, mia, 'B'), device(t, mail, ben, 'D')];
  b.speak(); d.speak(); a.friends.look(); c.friends.look();
  mail.flow();
  mail.off.add('C').add('D');
  await a.write(ben, 'Never mind');
  await a.friends.ask('friendRemove', { id: key('N').pub });
  assert.deepEqual([mail.for('C'), mail.for('D')], [[], []]);
  mail.off.clear();
  mail.flow();
  for (const from of ['C', 'D']) for (const to of ['A', 'B']) for (const body of [{ w: 'line', text: 'Hey' }, { w: 'call', call: 'call_0001', do: 'ring' }, { w: 'list', list: ben.list }]) {
    assert.equal(mail.says(from, to, body), 'refused', `${from} to ${to}: ${body.w}`);
  }
  assert.deepEqual([await names(a), await names(b), a.calls(), b.calls()], [[], [], [], []]);
  await assert.rejects(a.write(ben, 'Hello'), { code: 'not_found' });

  // Ben wrote meanwhile; it stands there with its clock, and once they are friends again it arrives.
  await c.write(mia, 'Hello?');
  mail.flow();
  assert.deepEqual(await c.clocks(mia), ['Hello? …']);
  has(a, rowOf(mia, 'A', ben, 'C', 3));
  has(c, rowOf(ben, 'C', mia, 'A', 2));
  a.speak(); c.speak();
  mail.flow();
  assert.deepEqual([await names(a), await names(b)], [['Ben'], ['Ben']]);
  await a.write(ben, 'Back again');
  mail.flow();
  assert.deepEqual([(await a.chat(ben)).sort(), (await b.chat(ben)).sort()], [['Hello?', 'me: Back again', 'me: Never mind'], ['Hello?', 'me: Back again', 'me: Never mind']]);
  assert.deepEqual((await d.chat(mia)).sort(), ['Back again', 'Never mind', 'me: Hello?']);
});

test('a friend\'s device has three words, an own one two, a stranger none; everything else is refused and changes nothing', async (t) => {
  const { mail, mia, ben, a } = two(t);
  goes(mia, 'A+B');
  goes(ben, 'C+D');
  a.friends.look();
  const stranger = person('O', 'Eve', 'R:E');
  const eve = rowOf(mia, 'A', stranger, 'E');
  const words = {
    line: { w: 'line', text: 'Hello' }, list: { w: 'list', list: ben.list }, call: { w: 'call', call: 'call_0001', do: 'end' },
    row: { w: 'row', row: eve }, copy: { w: 'copy', friend: key('N').pub, text: 'Not hers' },
  };
  const may = (from: string) => Object.entries(words).filter(([, body]) => mail.says(from, 'A', body, `line_from${from}`) === 'kept').map(([word]) => word);
  assert.deepEqual(may('E'), []);
  assert.deepEqual(may('X'), []);
  assert.deepEqual(may('C'), ['line', 'list', 'call']);
  assert.deepEqual(may('D'), ['line', 'list', 'call'], 'known by the list C just gave');
  assert.deepEqual(await names(a), ['Ben']);
  assert.deepEqual(may('B'), ['row', 'copy']);
  assert.deepEqual((await names(a)).sort(), ['Ben', 'Eve'], 'her own device may');

  const before = [JSON.stringify(await a.state()), a.events.length];
  for (const body of [
    { w: 'rpc', method: 'chats.list' }, { w: 'tool', name: 'files.read' }, { w: 'plan' }, { w: 'load' }, { w: '__proto__' }, {}, null, 'line',
    { w: 'line' }, { w: 'line', text: '' }, { w: 'line', text: ' \n' }, { w: 'line', text: 'x'.repeat(4_001) }, { w: 'line', text: { a: 1 } },
    { w: 'list', list: [] }, { w: 'list', list: mia.list }, { w: 'list', list: stranger.list }, { w: 'list', list: 'all' },
    { w: 'call', call: 'x', do: 'open' }, { w: 'call', call: '../x', do: 'ring' }, { w: 'call', call: 'x', do: 'offer' }, { w: 'call', call: 'x', do: 'ring', sdp: 'v=0' }, { w: 'call', call: 'x', do: 'end', why: 'because' },
  ]) assert.equal(mail.says('C', 'A', body, 'line_other'), 'refused', JSON.stringify(body));
  for (const id of ['', '../../x', 'a:b', 'x'.repeat(65), 7]) assert.equal(mail.says('C', 'A', words.line, id as string), 'refused');
  assert.deepEqual([JSON.stringify(await a.state()), a.events.length], before);
});

test('an own device cannot make up a friend whose list does not hold, nor this person herself', async (t) => {
  const { mail, mia, a } = two(t);
  goes(mia, 'A+B');
  a.friends.look();
  const eve = rowOf(mia, 'A', person('O', 'Eve', 'R:E'), 'E');
  for (const row of [{ ...eve, id: key('M').pub, list: mia.list }, { ...eve, list: mia.list }, { ...eve, n: 0 }, { ...eve, name: '' }, { ...eve, list: [] }, null]) {
    assert.equal(mail.says('B', 'A', { w: 'row', row }), 'refused');
  }
  assert.deepEqual(await names(a), ['Ben']);
});

test('after a start every line without its tick goes out again under its id, also after a line that was cut off', async (t) => {
  const { mail, mia, ben, a, c } = two(t);
  mail.off.add('C');
  await a.write(ben, 'One');
  mail.waiting = []; // the box was lost
  a.friends.close();
  const file = path.join(a.dir, readdirSync(a.dir).find((name) => name.endsWith('.jsonl'))!);
  appendFileSync(file, '{"id":"line_cut","at":17');
  a.speak();
  await a.write(ben, 'Two');
  mail.off.clear();
  mail.flow();
  assert.deepEqual([await a.clocks(ben), await c.chat(mia)], [['One ✓', 'Two ✓'], ['One', 'Two']]);
  assert.equal(readFileSync(file, 'utf8').endsWith('\n'), true);
});
