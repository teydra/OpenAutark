// A phone's screen as Moonwalk reads it: rows of the accessibility tree become numbered lines, and a touch finds its point.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { coverAt, idWords, listOf, pointOf, readScreen, touched, type Cover, type MoonNode, type MoonScreen } from '../../../src/runtime/phone/moon-screen.ts';

type Row = Partial<MoonNode> & { in?: number };
const screen = (rows: Row[], more: Partial<MoonScreen> = {}): MoonScreen => ({
  nodes: rows.map(({ in: parent = -1, ...row }, index) => ({ index, depth: 0, parent, bounds: [0, 0, 1000, 2000], ...row })),
  pkg: 'com.mail', title: 'Inbox', window: 7, width: 1000, height: 2000, ...more,
});
/** The lines as text, a thing as <kind:name about state how>. */
const shown = (at: MoonScreen): string[] => {
  const { read } = readScreen(at);
  return read.lines.map((line) => line.map((part) => {
    if (typeof part === 'string') return part;
    const item = read.items[part];
    return `<${[item?.kind, item?.name, item?.about && `~${item.about}`, item?.state, item?.how].filter(Boolean).join(' ')}>`;
  }).join(''));
};

test('a row of a list is one thing with its first words as name, the rest stands beside it', () => {
  const at = screen([
    { cls: 'FrameLayout' },
    { in: 0, cls: 'TextView', text: 'Inbox', heading: true, bounds: [0, 0, 1000, 100] },
    { in: 0, cls: 'LinearLayout', clickable: true, bounds: [0, 100, 1000, 300] },
    { in: 2, cls: 'TextView', text: 'Anna', bounds: [0, 100, 500, 200] },
    { in: 2, cls: 'TextView', text: '14:05', bounds: [800, 100, 1000, 200] },
    { in: 2, cls: 'TextView', text: 'See you at noon', bounds: [0, 200, 1000, 300] },
  ]);
  assert.deepEqual(shown(at), ['# Inbox', '<Anna row> | 14:05 | See you at noon']);
});

test('a line of the settings and the switch at its end are one box', () => {
  const at = screen([
    { cls: 'FrameLayout' },
    { in: 0, cls: 'LinearLayout', clickable: true, bounds: [0, 100, 1000, 300] },
    { in: 1, cls: 'TextView', text: 'Wi-Fi', bounds: [0, 100, 500, 300] },
    { in: 1, cls: 'Switch', checkable: true, checked: true, bounds: [800, 100, 1000, 300] },
  ]);
  assert.deepEqual(shown(at), ['<box Wi-Fi on tick>']);
  assert.deepEqual(readScreen(at).rows, [1]);
});

test('a switch that takes a touch of its own stays apart from its row and is called like it', () => {
  const at = screen([
    { cls: 'FrameLayout' },
    { in: 0, cls: 'LinearLayout', clickable: true, bounds: [0, 100, 1000, 300] },
    { in: 1, cls: 'TextView', text: 'Bluetooth', bounds: [0, 100, 500, 300] },
    { in: 1, cls: 'Switch', checkable: true, clickable: true, bounds: [800, 100, 1000, 300] },
  ]);
  assert.deepEqual(shown(at), ['<Bluetooth row> <box Bluetooth off tick>']);
});

test('a field tells its hint as name, an empty one is empty, a secret one never tells what it holds', () => {
  const at = screen([
    { cls: 'FrameLayout' },
    { in: 0, cls: 'EditText', edit: true, hint: 'Search mail', bounds: [0, 0, 1000, 100] },
    { in: 0, cls: 'EditText', edit: true, hint: 'To', text: 'a@b.at\nc@d.at', focused: true, bounds: [0, 100, 1000, 200] },
    { in: 0, cls: 'EditText', edit: true, hint: 'PIN', password: true, filled: true, bounds: [0, 200, 1000, 300] },
    { in: 0, cls: 'EditText', edit: true, hint: 'New PIN', password: true, bounds: [0, 300, 1000, 400] },
  ]);
  assert.deepEqual(shown(at), ['<field Search mail empty>', '<field To "a@b.at⏎c@d.at">', '<field PIN filled, hidden>', '<field New PIN empty, secret>']);
  assert.equal(readScreen(at).read.focus, 1);
});

test('Enter: a search says so, another field names the buttons beside it, alone nobody can tell', () => {
  const enter = (rows: Row[]): unknown => readScreen(screen(rows)).read.items.find((item) => item.kind === 'field')?.enter;
  assert.deepEqual(enter([{ cls: 'EditText', edit: true, id: 'com.x:id/search_src_text', bounds: [0, 0, 900, 100] }]), { name: 'search src text', how: 'search' });
  assert.deepEqual(enter([
    { cls: 'LinearLayout' },
    { in: 0, cls: 'EditText', edit: true, hint: 'Message', bounds: [0, 0, 900, 100] },
    { in: 0, cls: 'ImageButton', clickable: true, desc: 'Send', bounds: [900, 0, 1000, 100] },
  ]), ['Send']);
  assert.deepEqual(enter([{ cls: 'EditText', edit: true, hint: 'Message', bounds: [0, 0, 900, 100] }]), []);
});

test('a button without words is called by its id, and one whose id says nothing has no name', () => {
  const at = screen([
    { cls: 'FrameLayout' },
    { in: 0, cls: 'ImageButton', clickable: true, id: 'com.x:id/btn_sendMessage', bounds: [0, 0, 100, 100] },
    { in: 0, cls: 'ImageButton', clickable: true, id: 'com.x:id/action_button2', bounds: [0, 100, 100, 200] },
  ]);
  assert.deepEqual(readScreen(at).read.items.map((item) => item.name), ['(btn send message)', '']);
  assert.equal(idWords('com.x:id/fabDeleteAll'), 'fab delete all');
});

test('two things of one name are told apart by the line they stand in', () => {
  const at = screen([
    { cls: 'FrameLayout' },
    { in: 0, cls: 'LinearLayout', bounds: [0, 0, 1000, 100] },
    { in: 1, cls: 'TextView', text: 'Summer', bounds: [0, 0, 500, 100] },
    { in: 1, cls: 'Button', clickable: true, text: 'Edit', bounds: [500, 0, 1000, 100] },
    { in: 0, cls: 'LinearLayout', bounds: [0, 100, 1000, 200] },
    { in: 4, cls: 'TextView', text: 'Winter', bounds: [0, 100, 500, 200] },
    { in: 4, cls: 'Button', clickable: true, text: 'Edit', bounds: [500, 100, 1000, 200] },
  ]);
  assert.deepEqual(shown(at), ['Summer | <Edit ~Summer>', 'Winter | <Edit ~Winter>']);
});

test('the ground behind everything is no thing, and a longer list says how it goes on', () => {
  const at = screen([
    { cls: 'FrameLayout', clickable: true },
    { in: 0, cls: 'RecyclerView', scrollable: true, down: true, up: true, bounds: [0, 100, 1000, 1900] },
    { in: 1, cls: 'TextView', clickable: true, text: 'Display', bounds: [0, 100, 1000, 300] },
  ]);
  assert.deepEqual(shown(at), ['(more above: v up)', '<Display>', '(more below: v)']);
  assert.equal(listOf(at, 2, false), 1);
  assert.equal(listOf(at, 0, false), -1);
  assert.equal(listOf(at, null, true), 1);
});

test('a touch goes to a point that really reaches the thing, and to none when all of it is covered', () => {
  const card: Row[] = [
    { cls: 'FrameLayout' },
    { in: 0, clickable: true, text: 'Card', bounds: [0, 0, 1000, 200] },
    { in: 1, clickable: true, text: 'Buy', bounds: [400, 0, 600, 200] },
  ];
  assert.deepEqual(pointOf(screen(card), 1), { x: 250, y: 100 });
  assert.equal(touched(screen(card).nodes, 500, 100), 2);
  const covered = screen([...card, { in: 0, clickable: true, text: 'Sheet', bounds: [0, 0, 1000, 1000] }]);
  assert.equal(pointOf(covered, 1), null);
  assert.equal(pointOf(covered, 0), null, 'a row that takes no touch has no point');
});

test('the place is the app and its window, so another window of the same app is another place', () => {
  const { read } = readScreen(screen([{ cls: 'TextView', text: 'Hi' }], { front: true }));
  assert.equal(read.url, 'app://com.mail');
  assert.equal(read.front, true);
  assert.equal(read.binding?.route, 'com.mail#7');
});

test('the phone and the PC say the same of which row a touch reaches and what lies over it', () => {
  // MoonScreenTest.java reads the same file: a rule changed on one side alone turns that side red
  const { cases } = JSON.parse(readFileSync(new URL('../../fixtures/moon-touch.json', import.meta.url), 'utf8')) as {
    cases: { name: string; rows: Row[]; covers: Cover[]; points: { x: number; y: number; row: number; over?: string }[] }[];
  };
  for (const { name, rows, covers, points } of cases) {
    const at = screen(rows, { covers });
    for (const { x, y, row, over } of points) {
      assert.equal(touched(at.nodes, x, y), row, `${name} at ${x},${y}`);
      assert.equal(coverAt(at, x, y, row), over, `${name} at ${x},${y}`);
    }
  }
});

test('suggestions in a small window over the page can be pressed, the page under them cannot', () => {
  const at = screen([
    { cls: 'FrameLayout' },
    { in: 0, cls: 'Button', clickable: true, text: 'Send', bounds: [0, 400, 1000, 500] },
    { cls: 'ListView', bounds: [0, 300, 1000, 600] },
    { in: 2, cls: 'TextView', clickable: true, text: 'Anna B', bounds: [0, 400, 1000, 500] },
  ], { covers: [{ bounds: [0, 300, 1000, 600], name: 'suggestions', from: 2 }] });
  assert.deepEqual(pointOf(at, 3), { x: 500, y: 450 });
  assert.equal(pointOf(at, 1), null);
});
