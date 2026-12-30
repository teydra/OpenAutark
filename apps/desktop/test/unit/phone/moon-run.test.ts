// Moonwalk's hands on a phone: what a command becomes, and that nothing is touched which is not the thing that was read.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MoonTabPage } from '../../../src/runtime/browser/moon-page.ts';
import { MoonPhone, screenOf, type MoonPhoneSide } from '../../../src/runtime/phone/moon-run.ts';
import { whyCode } from '../../../src/runtime/moonwalk/job-why.ts';
import { PretendPhone, type Row } from './pretend-phone.ts';

const INBOX: Row[] = [
  { cls: 'FrameLayout' },
  { in: 0, cls: 'RecyclerView', scrollable: true, down: true, bounds: [0, 100, 1000, 1700] },
  { in: 1, cls: 'LinearLayout', clickable: true, bounds: [0, 100, 1000, 300] },
  { in: 2, cls: 'TextView', text: 'Anna', bounds: [0, 100, 500, 300] },
  { in: 1, cls: 'LinearLayout', clickable: true, bounds: [0, 300, 1000, 500] },
  { in: 4, cls: 'TextView', text: 'Ben', bounds: [0, 300, 500, 500] },
  { in: 0, cls: 'EditText', edit: true, hint: 'Search', bounds: [0, 0, 1000, 100] },
  { in: 0, cls: 'Button', text: 'New mail', clickable: true, bounds: [600, 1800, 1000, 1900] },
];

async function open(phone: PretendPhone, side: Partial<MoonPhoneSide> = {}): Promise<{ page: MoonTabPage; n: (name: string) => number }> {
  const page = await new MoonTabPage(new MoonPhone({ step: phone.step, ...side }).run, { apps: true, now: () => 0 }).open();
  await page.look();
  const n = (name: string): number => Number(Object.keys(page.names).find((key) => page.names[Number(key)] === name));
  return { page, n };
}

test('a press touches the thing that was read, and the look after it costs no second way to the phone', async () => {
  const phone = new PretendPhone(INBOX);
  phone.onAct = () => phone.show([{ cls: 'FrameLayout' }, { in: 0, cls: 'TextView', text: 'See you at noon', bounds: [0, 0, 1000, 100] }], { window: 8 });
  const { page, n } = await open(phone);
  phone.asked.length = 0;
  assert.equal(await page.do({ do: 'press', n: n('Anna') }), null);
  assert.equal(await page.settle(), true);
  assert.match((await page.look()).lines.join('\n'), /See you at noon/);
  assert.deepEqual(phone.asked, ['tap']);
});

test('another line at the same place: nothing is pressed, and the job has to decide anew', async () => {
  const phone = new PretendPhone(INBOX);
  const { page, n } = await open(phone);
  phone.before = () => phone.show(INBOX.map((row) => (row.text === 'Anna' ? { ...row, text: 'Boss' } : row)));
  assert.match(await page.do({ do: 'press', n: n('Anna') }) ?? '', /^the screen changed/);
  assert.deepEqual(phone.did, []);
  assert.equal(await page.settle(), true);
  assert.match((await page.look()).lines.join('\n'), /Boss/);
});

test('a page that only slid: nothing is pressed, and the words let the loop press once more by itself', async () => {
  const phone = new PretendPhone(INBOX);
  const { page, n } = await open(phone);
  phone.before = () => phone.show(INBOX.map((row) => (row.bounds && row.text !== 'New mail' ? { ...row, bounds: [row.bounds[0], row.bounds[1] + 40, row.bounds[2], row.bounds[3] + 40] as [number, number, number, number] } : row)));
  assert.match(await page.do({ do: 'press', n: n('Anna') }) ?? '', /^\d+ is not on the page any more$/);
  assert.deepEqual(phone.did, []);
});

test('a line came on top or two changed places: the thing still stands there, but the job decides anew', async () => {
  const mails = (...names: string[]): Row[] => [{ cls: 'FrameLayout' }, ...names.flatMap((name, i): Row[] => [
    { in: 0, cls: 'LinearLayout', clickable: true, bounds: [0, i * 200, 1000, i * 200 + 200] }, { in: 1 + 2 * i, cls: 'TextView', text: name, bounds: [0, i * 200, 500, i * 200 + 200] }])];
  for (const later of [['Carla', 'Anna', 'Ben'], ['Ben', 'Anna']]) {
    const phone = new PretendPhone(mails('Anna', 'Ben'));
    const { page, n } = await open(phone);
    phone.before = () => phone.show(mails(...later));
    assert.match(await page.do({ do: 'press', n: n('Anna') }) ?? '', /^the screen changed/, later.join());
    assert.deepEqual(phone.did, []);
  }
});

test('a list without boxes for its lines: when two change places, the number of one never becomes the other', async () => {
  const shop = (...names: string[]): Row[] => [{ cls: 'FrameLayout' }, ...names.flatMap((name, i): Row[] => [
    { in: 0, cls: 'TextView', text: name, bounds: [0, i * 200, 700, i * 200 + 200] }, { in: 0, cls: 'Button', text: 'Add', clickable: true, bounds: [700, i * 200, 1000, i * 200 + 200] }])];
  const beside = (lines: string[], name: string): number => Number(/\[(?:\w+ )?(\d{3})/.exec(lines.find((line) => line.includes(name)) ?? '')?.[1]);
  const phone = new PretendPhone(shop('Tea', 'Coffee', 'Milk'));
  const { page } = await open(phone);
  const coffee = beside((await page.look()).lines, 'Coffee');
  phone.before = () => phone.show(shop('Coffee', 'Tea', 'Milk'));
  assert.match(await page.do({ do: 'press', n: coffee }) ?? '', /^the screen changed/);
  assert.deepEqual(phone.did, []);
  await page.settle();
  const { lines } = await page.look();
  assert.equal(beside(lines, 'Coffee'), coffee, lines.join('\n'));
  assert.notEqual(beside(lines, 'Tea'), coffee);
  assert.equal(await page.do({ do: 'press', n: coffee }), null);
  assert.deepEqual(phone.did, ['tap Add']);
});

test('a window that came in front, or a keyboard over the button: nothing is pressed', async () => {
  const phone = new PretendPhone(INBOX);
  const { page, n } = await open(phone);
  phone.before = () => { phone.now = { ...phone.now, window: 9 }; };
  assert.match(await page.do({ do: 'press', n: n('New mail') }) ?? '', /the screen changed/);
  await page.look();
  phone.before = () => { phone.now = { ...phone.now, covers: [{ bounds: [0, 1200, 1000, 2000], name: 'keyboard' }] }; };
  assert.match(await page.do({ do: 'press', n: n('New mail') }) ?? '', /the keyboard lies over \d+ "New mail": k esc closes it/);
  assert.deepEqual(phone.did, []);
});

test('a number of an older screen never reaches the phone', async () => {
  const phone = new PretendPhone(INBOX);
  const { page, n } = await open(phone);
  const anna = n('Anna');
  assert.equal(await page.do({ do: 'press', n: anna }), null);
  phone.asked.length = 0;
  assert.match(await page.do({ do: 'press', n: anna }) ?? '', /look again/);
  assert.deepEqual(phone.asked, []);
});

test('writing puts the cursor into the field, and Enter goes to it', async () => {
  const phone = new PretendPhone(INBOX);
  const { page, n } = await open(phone);
  assert.equal(await page.do({ do: 'type', n: n('Search'), text: 'invoice' }), null);
  await page.settle();
  await page.look();
  assert.equal(page.focus, n('Search'));
  assert.equal(page.state[n('Search')], '"invoice"');
  assert.equal(await page.do({ do: 'write', text: ' March' }), null);
  await page.look();
  assert.equal(await page.do({ do: 'key', keys: 'enter', n: n('Search') }), null);
  assert.deepEqual(phone.did, ['text Search=set invoice', 'text invoice=add  March', 'enter invoice March']);
});

test('what the worker writes never goes into a secret field: the words say what does', async () => {
  const phone = new PretendPhone([
    { cls: 'FrameLayout' },
    { in: 0, cls: 'EditText', edit: true, password: true, hint: 'Password', bounds: [0, 0, 1000, 100] },
  ]);
  const { page, n } = await open(phone);
  assert.match(await page.do({ do: 'type', n: n('Password'), text: 'hunter2' }) ?? '', /secret field: only a saved login goes in there/);
  assert.deepEqual(phone.did, []);
});
test('scrolling takes the list, also upwards, and says when it ends', async () => {
  const phone = new PretendPhone(INBOX);
  const { page, n } = await open(phone);
  phone.onAct = () => phone.show(INBOX.map((row) => (row.down ? { ...row, down: false, up: true } : row.text === 'Anna' ? { ...row, text: 'Zoe' } : row)));
  assert.equal(await page.do({ do: 'scroll' }), null);
  await page.look();
  assert.equal(await page.do({ do: 'scroll' }), 'there is nothing more to scroll');
  phone.onAct = () => phone.show(INBOX);
  assert.equal(await page.do({ do: 'scroll', n: n('Zoe'), up: true }), null);
  assert.deepEqual(phone.did, ['scroll RecyclerView', 'scroll RecyclerView up']);
});

test('dragging one thing after another ends at its lower edge', async () => {
  const phone = new PretendPhone(INBOX);
  const { page, n } = await open(phone);
  let to: unknown;
  phone.onAct = (_act, _node, step) => { to = [step.toX, step.toY]; };
  assert.equal(await page.do({ do: 'drag', n: n('Anna'), to: n('Ben'), side: 'after' }), null);
  assert.deepEqual(to, [500, 497]);
});

test('an app opens by its name, also one that is called like a site', async () => {
  const phone = new PretendPhone(INBOX);
  const opened: string[] = [];
  const { page } = await open(phone, {
    step: async (step) => {
      if (step.act === 'open') {
        if (step.app === 'Nope') throw new Error('No app is called "Nope".');
        opened.push(step.app ?? '');
        phone.show(INBOX, { pkg: 'com.booking', window: 12 });
      }
      return phone.step(step);
    },
  });
  assert.equal(await page.do({ do: 'address', text: 'Booking.com' }), null);
  await page.settle();
  await page.look();
  assert.match(page.url, /com\.booking/);
  assert.deepEqual(phone.asked, ['still', 'open'], 'the screen it opened with came along');
  assert.equal(await page.do({ do: 'address', text: 'Nope' }), 'No app is called "Nope".');
  assert.deepEqual(opened, ['Booking.com']);
});

test('an app that stays away: the job hears its own way on, and the log which of the two it was', async () => {
  const phone = new PretendPhone(INBOX);
  let front = 'com.launcher is in front';
  const step: MoonPhoneSide['step'] = async (one) => {
    if (one.act === 'open') throw new Error(`Android was asked to start Settings (com.settings), but it did not come to the front within 2 s – ${front}. phone.screenshot shows the screen; phone.act press home, then phone.open again starts it fresh.`);
    return phone.step(one);
  };
  const { page } = await open(phone, { step, home: async () => {} });
  const why = await page.do({ do: 'address', text: 'Settings' });
  assert.equal(why, '"Settings" did not come to the front: h, then press its icon');
  assert.equal(whyCode(why!), 'not_in_front');
  front = 'no readable app is in front';
  const { page: other } = await open(phone, { step });
  const empty = await other.do({ do: 'address', text: 'Settings' });
  assert.equal(empty, '"Settings" did not come to the front, nothing readable is in front: look again');
  assert.equal(whyCode(empty!), 'no_window');
});

test('a job that begins in an app needs one request until its first look is over', async () => {
  const phone = new PretendPhone(INBOX);
  const hand = new MoonPhone({ step: phone.step });
  await hand.start('Mail');
  const page = await new MoonTabPage(hand.run, { apps: true, now: () => 0 }).open();
  assert.match(page.url, /com\.mail/);
  await page.look();
  assert.deepEqual(phone.asked, ['open']);
  await page.look();
  assert.deepEqual(phone.asked, ['open', 'read'], 'the look after it is a new one');
  const none = new MoonPhone({ step: async () => ({ done: false, why: 'gone' }) });
  await assert.rejects(none.start('Mail'), /did not open/);
});

test('what a job leaves behind: the newest screen without what secret fields hold, and none where nobody may look or a step broke off', async () => {
  const phone = new PretendPhone([...INBOX, { in: 0, cls: 'EditText', edit: true, password: true, text: 'hunter2', bounds: [0, 900, 1000, 1000] }]);
  let broken = false;
  const hand = new MoonPhone({
    step: async (step) => { if (broken) throw new Error('the link broke'); return phone.step(step); },
    closed: (pkg) => (pkg === 'com.closed' ? 'closed' : undefined),
  });
  assert.equal(hand.left, null);
  const page = await new MoonTabPage(hand.run, { apps: true, now: () => 0 }).open();
  await page.look();
  assert.match(JSON.stringify(hand.left), /Anna/);
  assert.doesNotMatch(JSON.stringify(hand.left), /hunter2/);
  phone.now = { ...phone.now, pkg: 'com.closed' };
  await page.look();
  assert.equal(hand.left, null);
  phone.now = { ...phone.now, pkg: 'com.mail', locked: true };
  await page.look();
  assert.equal(hand.left, null);
  phone.now = { ...phone.now, locked: false };
  await page.look();
  assert.ok(hand.left);
  broken = true;
  await page.look().catch(() => {});
  assert.equal(hand.left, null, 'nobody knows what that step did');
});

test('a closed app and a locked phone are not touched', async () => {
  const phone = new PretendPhone(INBOX, { pkg: 'com.teydralab.autark.android' });
  const { page, n } = await open(phone, { closed: (pkg) => (pkg.startsWith('com.teydralab.') ? 'Autark itself is not worked: open another app' : undefined) });
  assert.match(await page.do({ do: 'press', n: n('Anna') }) ?? '', /Autark itself/);
  phone.now = { ...phone.now, pkg: 'com.mail', locked: true };
  await page.settle();
  await page.look();
  assert.match(await page.do({ do: 'back' }) ?? '', /locked/);
  assert.deepEqual(phone.asked.filter((step) => step === 'tap' || step === 'back'), []);
});

test('a touch that went through without a reading after it is done, and the next look reads again', async () => {
  const phone = new PretendPhone(INBOX);
  const { page, n } = await open(phone);
  phone.late = true;
  assert.equal(await page.do({ do: 'press', n: n('Anna') }), null);
  phone.asked.length = 0;
  await page.settle();
  assert.deepEqual(phone.asked, ['still']);
});

test('an answer nobody can read after a touch ends the job instead of touching again', async () => {
  const phone = new PretendPhone(INBOX);
  const { page, n } = await open(phone, { step: async (step) => (step.act ? 'ok' : phone.step(step)) });
  await assert.rejects(page.do({ do: 'press', n: n('Anna') }), /may have taken effect/);
});

test('what a phone can\'t do is said without asking it', async () => {
  const phone = new PretendPhone(INBOX);
  const { page, n } = await open(phone);
  phone.asked.length = 0;
  for (const command of [{ do: 'double', n: n('Anna') }, { do: 'hover', n: n('Anna') }, { do: 'key', keys: 'ctrl+s' }, { do: 'key', keys: 'enter' }, { do: 'write', text: 'x' }, { do: 'type', n: n('Anna'), text: 'x' }] as const) {
    assert.ok(await page.do(command), JSON.stringify(command));
  }
  assert.deepEqual(phone.asked, []);
});

test('a PC program without any field takes typed words and the Enter right after them; beside fields, or for a lone Enter, it does not', async () => {
  const sum: Row[] = [{ cls: 'Window' }, { in: 0, cls: 'Button', text: 'Seven', clickable: true, bounds: [0, 0, 100, 100] }];
  const steps: object[] = [];
  const on = async (rows: Row[]) => {
    const phone = new PretendPhone(rows);
    return (await open(phone, { pc: true, step: async (step) => {
      if (!step.act) return phone.step(step);
      const { seen: _, ...rest } = step;
      steps.push(rest);
      return { done: true, screen: phone.now };
    } })).page;
  };
  const page = await on(sum);
  assert.match(await page.do({ do: 'key', keys: 'enter' }) ?? '', /press the thing itself/);
  assert.equal(await page.do({ do: 'write', text: '12*34' }), null);
  assert.equal(await page.do({ do: 'key', keys: 'enter' }), null);
  assert.match(await page.do({ do: 'key', keys: 'enter' }) ?? '', /press the thing itself/);
  assert.match(await page.do({ do: 'write', text: 'a\nb' }) ?? '', /no field is chosen/);
  assert.match(await (await on(INBOX)).do({ do: 'write', text: 'x' }) ?? '', /no field is chosen/);
  assert.deepEqual(steps, [{ act: 'text', mode: 'add', text: '12*34' }, { act: 'key', keys: 'enter' }]);
});

test('an answer of the app is read as data: wrong shapes are dropped', () => {
  assert.equal(screenOf({ nodes: 'x', width: 10, height: 10 }), null);
  assert.equal(screenOf({ nodes: [], width: 0, height: 10 }), null);
  const screen = screenOf({ id: 3, nodes: [{ text: 'A', edit: 'yes', down: true, bounds: [0, 0, 10, 10] }], width: 10, height: 10, pkg: 5, covers: [{ bounds: [1, 2] }, { bounds: [0, 0, 5, 5], name: 'keyboard' }] });
  assert.deepEqual([screen?.pkg, screen?.nodes[0]?.edit, screen?.nodes[0]?.down, screen?.covers], ['', undefined, true, [{ bounds: [0, 0, 5, 5], name: 'keyboard' }]]);
});
