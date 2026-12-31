// A Moonwalk job on a phone that meets a sign-in page, with an invented saved login. No real phone, account or network.
// Owns: that only the right field of the right site gets the values, and nobody else: no model, report or event.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MoonTabPage } from '../../../src/runtime/browser/moon-page.ts';
import { MoonPhone } from '../../../src/runtime/phone/moon-run.ts';
import { hostInBar, pageOn, siteOn } from '../../../src/runtime/phone/moon-site.ts';
import { PASSWORD, USER, vault } from '../moonwalk/saved-shop.ts';
import { ROOT, words, work } from './moon-job.ts';
import { PretendPhone, rowsOf, type Row } from './pretend-phone.ts';

const CHROME = 'com.android.chrome';
const bar = (text: string, more: Row = {}): Row => ({ in: 0, cls: 'EditText', edit: true, id: `${CHROME}:id/url_bar`, text, bounds: [0, 0, 1000, 100], ...more });
const form = (at: number): Row[] => [
  { in: at, cls: 'TextView', text: 'Sign in to the shop', bounds: [0, 200, 1000, 280] },
  { in: at, cls: 'EditText', edit: true, clickable: true, hint: 'User name', bounds: [0, 300, 1000, 400] },
  { in: at, cls: 'EditText', edit: true, clickable: true, password: true, hint: 'Password', bounds: [0, 500, 1000, 600] },
  { in: at, cls: 'Button', text: 'Log in', clickable: true, bounds: [0, 700, 1000, 800] },
];
const view = (doc: number | undefined, more: Row = {}): Row => ({ in: 0, cls: 'WebView', bounds: [0, 100, 1000, 2000], ...(doc === undefined ? {} : { doc }), ...more });
/** Page 1 under this address; another page has another number. */
const web = (address: string, more: Row = {}, doc = 1): Row[] => [ROOT, bar(address, more), view(doc), ...form(2)];

/** The job meets the form; what it does there, and everything others got to hear. */
async function signIn(rows: Row[], pkg: string, source?: string, lines: Parameters<typeof work>[1] = ['x "needs a login"']) {
  const { secrets, used } = vault(source);
  const r = await work(rows, lines, { pkg }, (phone, act) => { if (act === 'tap' && phone.did.at(-1) === 'tap Log in') phone.show([ROOT, words('3 orders are open')]); }, { secrets, job: 'How many orders are open in the shop?' });
  return { ...r, used, heard: r.sent + JSON.stringify(r.result) + r.events };
}

test('a page in the browser: the login saved for the site goes in, and nobody hears its values', async () => {
  const { phone, used, heard } = await signIn(web('shop.test/login'), CHROME, 'https://shop.test');
  assert.deepEqual(used.sort(), ['p1 shop.test', 'u1 shop.test']);
  assert.equal(phone.filled, PASSWORD);
  assert.ok(phone.did.includes(`text User name=set ${USER}`));
  assert.match(heard, /3 orders are open/);
  assert.ok(!heard.includes(PASSWORD), 'the password went somewhere else');
  assert.ok(!phone.did.some((did) => did.includes(PASSWORD) && !did.startsWith('text Password=')));
});

test('the screen moves right before the press on "Log in": it looks again and presses once, and never after a touch that may have gone out', async () => {
  const strip: Row = { in: 0, cls: 'Button', text: 'Fill in another way', clickable: true, bounds: [0, 1900, 1000, 2000] };
  const press = async (upset: (phone: PretendPhone) => void) => {
    const { secrets } = vault('https://shop.test');
    const { phone, sent } = await work(web('shop.test/login'), ['x "needs a login"'], { pkg: CHROME }, (on, act) => {
      if (on.did.at(-1)?.startsWith('text Password=')) upset(on);
      else if (act === 'tap') on.show([ROOT, words('3 orders are open')]);
    }, { secrets, job: 'How many orders are open in the shop?' });
    const count = (list: string[], one: string) => list.filter((it) => it === one).length;
    return { tried: count(phone.asked, 'tap'), pressed: count(phone.did, 'tap Log in'), fills: phone.did.filter((did) => did.startsWith('text')).length, signedIn: sent.includes('signed in with @shop') };
  };
  const moved = (rows: (now: Row[]) => Row[]) => (phone: PretendPhone) => {
    phone.before = () => { phone.now = { ...phone.now, nodes: rowsOf(rows(phone.now.nodes.map(({ parent, ...row }) => ({ ...row, in: parent })))) }; };
  };
  const once = { tried: 2, pressed: 1, fills: 2, signedIn: true };
  assert.deepEqual(await press(moved((now) => [...now, strip])), once, 'the keyboard\'s strip came');
  assert.deepEqual(await press(moved((now) => now.map((row, i) => (i > 2 ? { ...row, bounds: row.bounds!.map((at, side) => (side % 2 ? at - 90 : at)) as Row['bounds'] } : row)))), once, 'the page slid');
  const not = { pressed: 0, fills: 2, signedIn: false };
  assert.deepEqual(await press((phone) => { phone.refuse.push(...Array<string>(9).fill('changed')); }), { ...not, tried: 3 }, 'a screen that never stands still');
  assert.deepEqual(await press((phone) => { phone.before = () => phone.show(web('evil.test/login', {}, 2)); }), { ...not, tried: 1 }, 'another site');
  assert.deepEqual(await press((phone) => { phone.refuse.push('person'); }), { ...not, tried: 1 }, 'Android broke the touch off, it may have had an effect');
  assert.deepEqual(await press((phone) => { phone.refuse.push('a word of a newer app'); }), { ...not, tried: 1 }, 'a reason nobody knows here');
});

test('an app gets the login that was saved for it', async () => {
  const { phone, used } = await signIn([ROOT, ...form(0)], 'com.shop', 'android://c2ln@com.shop/');
  assert.equal(phone.filled, PASSWORD);
  assert.deepEqual(used.sort(), ['p1 app:com.shop', 'u1 app:com.shop']);
});

test('another site, a page that writes an address itself, an address being typed: no login is even read', async () => {
  const pages: Record<string, Row[]> = {
    'another site': web('bank.test/login'),
    'the site only in the name of another': web('shop.test.evil.test/login'),
    'the site before an @': web('shop.test@evil.test/login'),
    'typed, not opened': web('shop.test/login', { focused: true }),
    'an address field in the page': [ROOT, view(1), ...form(1), bar('shop.test/login', { in: 1, bounds: [0, 900, 1000, 1000] })],
  };
  for (const [name, rows] of Object.entries(pages)) {
    const { phone, used, heard } = await signIn(rows, CHROME, 'https://shop.test');
    assert.deepEqual([used, phone.filled, phone.did.filter((did) => did.startsWith('text'))], [[], '', []], name);
    assert.ok(!heard.includes('@shop'), name);
  }
});

test('a page an app shows inside itself gets nothing: it could be any site\'s', async () => {
  const { phone } = await signIn([ROOT, view(1), ...form(1)], 'com.shop', 'android://c2ln@com.shop/');
  assert.equal(phone.filled, '');
  assert.deepEqual(phone.did.filter((did) => did.startsWith('text')), []);
});

async function hands(phone: PretendPhone) {
  const page = await new MoonTabPage(new MoonPhone({ step: phone.step }).run, { apps: true, now: () => 0 }).open();
  await page.look();
  return { page, n: (name: string) => Number(Object.keys(page.names).find((key) => page.names[Number(key)] === name)) };
}

test('the hands check once more: another place, another kind of field, a page that changed, an app too old', async () => {
  const fill = async (field: string, more: { host?: string; open?: boolean; text?: string } = {}, change: (phone: PretendPhone) => void = () => {}) => {
    const phone = new PretendPhone(web('shop.test/login'), { pkg: CHROME });
    const { page, n } = await hands(phone);
    change(phone);
    const why = await page.do({ do: 'secret', n: n(field), text: PASSWORD, host: 'shop.test', ...more }) ?? '';
    assert.ok(!why.includes(PASSWORD));
    return { why, did: phone.did, filled: phone.filled };
  };
  assert.deepEqual(await fill('Password'), { why: '', did: [`text Password=set ${PASSWORD}`], filled: PASSWORD });
  const refused: [RegExp, ReturnType<typeof fill>][] = [
    [/^the screen changed/, fill('Password', { host: 'bank.test' })],
    [/^the screen changed/, fill('Password', { host: '' })],
    [/no password field, everybody could read it/, fill('User name')],
    [/a secret field, no user name/, fill('Password', { open: true })],
    [/can't be typed/, fill('Password', { text: 'two\nlines' })],
    [/^the screen changed/, fill('Password', {}, (phone) => { phone.before = () => phone.show(web('evil.test/login')); })],
    [/^the screen changed/, fill('Password', {}, (phone) => { phone.before = () => phone.show(web('shop.test/login', {}, 2)); })],
    [/too old to fill a login/, fill('Password', {}, (phone) => { phone.old = true; })],
  ];
  for (const [want, got] of refused) {
    const { why, did, filled } = await got;
    assert.match(why, want);
    assert.deepEqual([did, filled], [[], '']);
  }
});

test('the address can be ahead of the page: while the old one still stands there, its form gets nothing', async () => {
  const site = async (phone: PretendPhone, page: MoonTabPage, rows: Row[]) => { phone.show(rows); await page.look(); return page.site; };
  const open = async (rows: Row[]) => {
    const phone = new PretendPhone(rows, { pkg: CHROME });
    const page = await new MoonTabPage(new MoonPhone({ step: phone.step }).run, { apps: true, now: () => 0 }).open();
    await page.look();
    return { phone, page, first: page.site };
  };
  const { phone, page, first } = await open(web('evil.test/login'));
  assert.equal(first, 'evil.test');
  assert.equal(await site(phone, page, web('shop.test/login', { focused: true })), '', 'the new address is being typed');
  assert.equal(await site(phone, page, web('shop.test/login')), '', 'the shop has not answered yet');
  const password = Number(Object.keys(page.names).find((n) => page.names[Number(n)] === 'Password'));
  assert.match(await page.do({ do: 'secret', n: password, text: PASSWORD, host: 'shop.test' }) ?? '', /^the screen changed/);
  assert.equal(phone.filled, '');
  assert.equal(await site(phone, page, web('evil.test/login')), 'evil.test', 'given up, the old page is still the old one');
  assert.equal(await site(phone, page, web('shop.test/login', {}, 2)), 'shop.test', 'the shop is there');
  assert.equal(await site(phone, page, web('shop.test/orders', {}, 3)), 'shop.test', 'and its next page');

  assert.equal((await open([ROOT, bar('shop.test/login'), view(undefined), ...form(2)])).first, '', 'an app that does not number its pages');
  const typed = await open(web('shop.test/login', { focused: true }));
  assert.equal(await site(typed.phone, typed.page, web('shop.test/login')), '', 'first seen while an address was typed: nobody knows whose page it is');
});

test('the page of a browser is the first WebView, or the one right in it', () => {
  const page = (...rows: Row[]) => pageOn(rowsOf([ROOT, ...rows]));
  assert.equal(page(view(1), view(2, { in: 1 }), ...form(2)), 2, 'Android\'s view around the page keeps its number');
  assert.equal(page(view(1), { in: 1, cls: 'TextView', text: 'Shop' }, view(2, { in: 1 })), 1, 'a frame in the page is not the page');
  assert.equal(page(view(1), view(2)), 1);
  assert.equal(page(), undefined);
});

test('a login saved without a site may go into the app the job was opened with, also when the job does not name it', async () => {
  const { secrets, used } = vault();
  const { phone } = await work([ROOT, ...form(0)], ['shop', 'x "needs a login"'], { pkg: 'com.shop' }, undefined, { secrets, job: 'How many orders are open?', app: 'com.shop' });
  assert.equal(phone.filled, PASSWORD);
  assert.deepEqual(used.sort(), ['p1 app:com.shop', 'u1 app:com.shop']);
});

test('what a login put in stays hidden, also when the page shows the password as plain words', async () => {
  const phone = new PretendPhone(web('shop.test/login'), { pkg: CHROME });
  const { page, n } = await hands(phone);
  phone.onAct = () => phone.show(web('shop.test/login').map((row) => (row.password ? { ...row, password: false, text: PASSWORD } : row)));
  assert.equal(await page.do({ do: 'secret', n: n('Password'), text: PASSWORD, host: 'shop.test' }), null);
  assert.ok(!JSON.stringify(await page.look()).includes(PASSWORD));
});

test('the host in an address field', () => {
  for (const [text, host] of [
    ['shop.test', 'shop.test'], ['https://www.shop.test/a?b=c', 'www.shop.test'], ['Shop.Test:8443/x', 'shop.test'], ['shop shoes', ''], ['', ''],
    ['…shop.test/login', ''], ['shop.test@evil.test', ''], ['https://me:pw@evil.test/', ''], ['chrome://settings', ''], ['about:blank', ''], ['münchen.test', 'xn--mnchen-3ya.test'],
  ] as const) assert.equal(hostInBar(text), host, text);
  assert.equal(siteOn({ nodes: rowsOf([ROOT]), pkg: '', title: '', window: 1, width: 1, height: 1 }), '');
});

/** The shop refuses the password and leaves it standing in its field. */
const refused = (says: string): Row[] => web('shop.test/login').map((row) => {
  if (row.text === 'Sign in to the shop') return { ...row, text: says };
  return row.password ? { ...row, filled: true } : row;
});

test('a password the site refuses is sent twice at most, by the button or by Enter, and nobody is told it signed in', async () => {
  const again: Record<string, Parameters<typeof work>[1]> = {
    'the button': Array(6).fill((n: (name: string) => string) => `click ${n('Log in')}`),
    'button and Enter': Array(6).fill('').map((_, i) => (n: (name: string) => string) => (i % 2 ? `click ${n('Log in')}` : `s ${n('User name')} "mara"`)),
    'put in again, sent in the same answer': Array(6).fill((n: (name: string) => string) => `p ${n('Password')} @shop.password\nclick ${n('Log in')}`),
  };
  for (const [name, lines] of Object.entries(again)) {
    const { secrets } = vault('https://shop.test');
    let sent = 0;
    const { result, phone } = await work(web('shop.test/login'), lines, { pkg: CHROME }, (now, act) => {
      if (!(act === 'tap' && now.did.at(-1) === 'tap Log in') && !/enter|submit|go$/i.test(now.did.at(-1) ?? '')) return;
      sent += 1;
      now.show(refused(`Wrong password, attempt ${sent}`));
    }, { secrets, job: 'How many orders are open in the shop?' });
    assert.equal(sent, 2, `${name}: ${JSON.stringify(phone.did.map((did) => did.replaceAll(PASSWORD, '***')))}`);
    assert.ok(!/signed in with/.test(JSON.stringify(result)), name);
  }
});

test('a shown password stays hidden, also with signs this side writes in another way', async () => {
  for (const value of ['ab"cd7!kX', 'ab[cd7!kX', 'a]b"c[d7k', '#geheim7kX', 'cafe\u0301!7kX', 'ab  cd7!kX', ' abcd7!kX ']) for (const where of ['field', 'text']) {
    const phone = new PretendPhone(web('shop.test/login'), { pkg: CHROME });
    const { page, n } = await hands(phone);
    phone.onAct = () => phone.show(where === 'field'
      ? web('shop.test/login').map((row) => (row.password ? { ...row, password: false, text: value } : row))
      : [...web('shop.test/login'), { in: 2, cls: 'TextView', text: `You typed ${value} here`, bounds: [0, 900, 1000, 980] }]);
    await page.do({ do: 'secret', n: n('Password'), text: value, host: 'shop.test' });
    const seen = JSON.stringify(await page.look());
    assert.ok(!/cd7|b.c.d7|eheim7|caf/.test(seen), `${where} ${value}: ${seen}`);
    if (where === 'text') assert.match(seen, /You typed/);
  }
});
