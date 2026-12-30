// A Moonwalk job on a phone that meets a sign-in page, with an invented saved login. No real phone, account or network.
// Owns: that only the right field of the right site gets the values, and nobody else: no model, report or event.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MoonTabPage } from '../../../src/runtime/browser/moon-page.ts';
import { MoonPhone } from '../../../src/runtime/phone/moon-run.ts';
import { hostInBar, siteOn } from '../../../src/runtime/phone/moon-site.ts';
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
const web = (address: string, more: Row = {}): Row[] => [ROOT, bar(address, more), { in: 0, cls: 'WebView', bounds: [0, 100, 1000, 2000] }, ...form(2)];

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
    'an address field in the page': [ROOT, { in: 0, cls: 'WebView', bounds: [0, 100, 1000, 2000] }, ...form(1), bar('shop.test/login', { in: 1, bounds: [0, 900, 1000, 1000] })],
  };
  for (const [name, rows] of Object.entries(pages)) {
    const { phone, used, heard } = await signIn(rows, CHROME, 'https://shop.test');
    assert.deepEqual([used, phone.filled, phone.did.filter((did) => did.startsWith('text'))], [[], '', []], name);
    assert.ok(!heard.includes('@shop'), name);
  }
});

test('a page an app shows inside itself gets nothing: it could be any site\'s', async () => {
  const { phone } = await signIn([ROOT, { in: 0, cls: 'WebView', bounds: [0, 100, 1000, 2000] }, ...form(1)], 'com.shop', 'android://c2ln@com.shop/');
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
    [/too old to fill a login/, fill('Password', {}, (phone) => { phone.old = true; })],
  ];
  for (const [want, got] of refused) {
    const { why, did, filled } = await got;
    assert.match(why, want);
    assert.deepEqual([did, filled], [[], '']);
  }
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
