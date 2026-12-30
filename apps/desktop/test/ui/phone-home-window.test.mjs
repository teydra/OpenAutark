// The Android home at 360 px in a real renderer, with a stand-in for HomePage and PersonPage on the native port.
// A different slot gets a fresh page; navigation, saved users and My ID state live on the native side.
// The switches are turned on in this bundle only. Made-up names and numbers.
// SCREENSHOTS=<folder> keeps the pictures, light and dark.
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { TERMS_VERSION } from '../../src/shared/model/terms.ts';
import { isPersonNumber } from '../../src/shared/person/proof.ts';

const root = path.resolve(import.meta.dirname, '../..');
const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : '';
const NUMBER = [...'0123456789'].map((last) => `48291307${last}`).find((one) => isPersonNumber(one));
const APP = 'Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 Chrome/140.0.0.0 Mobile Safari/537.36 AutarkAndroid/0.3.76';
const base = { devices: [], companies: 0, news: [] };
const nobody = { ...base, is: 'ask', home: {} };
const here = { key: 'k-here', name: 'Phone', kind: 'phone', here: true };
const pc = { key: 'k-pc', name: 'Office PC', kind: 'pc', here: false };
const alex = { ...base, is: 'in', number: NUMBER, home: { name: 'Alex Berger' }, devices: [here] };
const joined = { ...alex, home: {}, devices: [here, pc] }; // the way in brings no name
const joining = { ...nobody, joining: { digits: '48', until: Date.now() + 300_000 } };
const FACE = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const nord = { key: 'k-nord', name: 'Nordwind', on: 'Office PC' };

/** The build with the switches on, as the app's walk turns them on. */
const switchedOn = {
  name: 'switched-on',
  setup(esbuild) {
    esbuild.onLoad({ filter: /shared[\\/]model[\\/]my-id\.ts$/ }, async ({ path: file }) => {
      const text = await readFile(file, 'utf8');
      const on = text.replace(/const (MY_ID_ON|HOME_ON|MY_ID_QR_ON)(: boolean)? = (?:true|false)/g, 'const $1: boolean = true');
      assert.equal(on.match(/const (MY_ID_ON|HOME_ON|MY_ID_QR_ON)(: boolean)? = true/g)?.length, 3, 'three switches are on');
      return { loader: 'ts', contents: on };
    });
  },
};

/** Runs in the page before its script: the app at the other end of the port. */
function setUp(given) {
  const { mine, accepted, ...flags } = given;
  // sessionStorage stands for native state across document loads, not the renderer's own storage.
  const key = 'native-test';
  const saved = sessionStorage.getItem(key);
  sessionStorage.removeItem(key);
  const phone = window.phone = saved ? JSON.parse(saved) : {
    heard: [], silent: [], refuse: {}, rows: [], pad: false, own: true, link: false, home: true,
    slot: 0, last: 0, picking: !flags.begin, ...flags,
    slots: { 0: { mine, accepted, name: mine.home?.name } },
  };
  if (!saved && phone.link && !mine.home?.name && !phone.last) {
    phone.begin = 'new';
    phone.picking = phone.creating = false;
  }
  const profile = () => phone.slots[phone.slot];
  const known = (one) => one?.name || one?.mine.is === 'in';
  const look = () => ({
    users: Object.entries(phone.slots).filter(([, one]) => known(one))
      .map(([slot, one]) => ({ slot: Number(slot), name: one.name ?? 'My ID on this phone' })),
    slot: phone.slot, picking: phone.picking, adding: phone.adding === true, returnMenu: phone.returnMenu === true,
    creating: phone.creating === true, paired: false, begin: phone.begin, creation: phone.own ? 'New company' : undefined,
    accepted: profile().accepted, app: '0.3.76', own: phone.own, name: profile().name, picture: profile().picture,
  });
  const switchSlot = (slot) => {
    if (slot === phone.slot) return look();
    phone.slot = slot;
    setTimeout(() => {
      const { port, ...state } = phone;
      sessionStorage.setItem(key, JSON.stringify(state));
      location.reload();
    }, 0);
    return {}; // Android answers, then replaces this document on a slot change.
  };
  const require = (condition) => {
    if (!condition) throw new Error('not here');
  };
  const home = {
    look,
    ready: () => ({}),
    company: () => { phone.link = false; return {}; },
    newCompany: ({ name, company }) => {
      require(!phone.picking && !phone.begin && phone.creating && profile().name === name && phone.own && company);
      phone.creating = false;
      return {};
    },
    feedback: () => ({}),
    done: () => ({}),
    accept: ({ version }) => { profile().accepted = version; return look(); },
    rename: ({ name, picture }) => {
      profile().name = name;
      profile().picture = picture ?? undefined;
      profile().mine = { ...profile().mine, home: { name } };
      return look();
    },
    choose: ({ begin, slot }) => {
      require(phone.picking);
      if (slot === undefined) {
        require(begin === 'new' || begin === 'connect');
        phone.previous = phone.slot;
        slot = phone.spare ?? (!phone.last && !known(phone.slots[0]) ? 0 : phone.last + 1);
        phone.last = Math.max(phone.last, slot);
        phone.spare = undefined;
        phone.slots[slot] ??= { mine: { ...given.empty }, accepted: 0 };
      } else require(!begin && known(phone.slots[slot]));
      phone.begin = begin;
      phone.picking = false;
      return switchSlot(slot);
    },
    pick: ({ creating }) => {
      let slot = phone.slot;
      if (phone.begin) {
        if (!known(profile())) phone.spare = slot;
        slot = phone.previous ?? slot;
        phone.begin = undefined;
      } else if (!phone.picking) phone.returnMenu = true;
      phone.picking = true;
      phone.creating = creating && !phone.link;
      return switchSlot(slot);
    },
    menu: () => { require(known(profile())); phone.picking = phone.creating = false; return look(); },
    setup: () => { require(known(profile())); phone.picking = false; phone.creating = !phone.link; return look(); },
  };
  const myId = {
    get: () => {
      // PersonPage confirms a linked user on a real My ID answer, not by a second request from JS.
      if (!phone.picking && profile().mine.is === 'in') phone.begin = undefined;
      return profile().mine;
    },
    newUser: ({ name, picture }) => {
      require(!phone.picking && phone.begin === 'new');
      phone.begin = undefined;
      Object.assign(profile(), { name, picture, mine: { ...phone.after, home: { name } } });
      return profile().mine;
    },
    connect: () => {
      profile().mine = { ...profile().mine, joining: { digits: '48', until: Date.now() + 300_000 } };
      return profile().mine;
    },
    cancel: () => {
      if (!profile().mine.joining?.proved) profile().mine = { ...profile().mine, joining: undefined };
      return profile().mine;
    },
    companies: () => ({ rows: phone.rows, older: [], loads: [] }),
    load: ({ key }) => { phone.rows = phone.rows.filter((row) => row.key !== key); return { ok: true, id: `c-${key}` }; },
    qr: () => null,
    making: () => ({ idle: true }), // no company is being made on one of the person's PCs
  };
  const send = (message) => phone.port.postMessage(JSON.stringify(message));
  const answer = (from, message) => {
    const name = `${message.t}.${message.call}`;
    if (phone.silent.includes(name)) return;
    const error = phone.refuse[name];
    if (error) { delete phone.refuse[name]; send({ t: message.t, id: message.id, error }); return; }
    const run = from[message.call];
    try {
      if (!run) throw new Error('unknown call');
      send({ t: message.t, id: message.id, result: run(message.params ?? {}) });
    } catch (error) {
      send({ t: message.t, id: message.id, error: error.message });
    }
  };
  phone.status = () => send({ t: 'status', connected: false, offers: true, myId: true, ...(phone.home ? { home: true, link: phone.link } : {}), ...(phone.pad ? { myIdPad: true } : {}) });
  phone.put = (next, picture = profile().picture) => {
    Object.assign(profile(), { mine: next, name: next.home?.name, picture });
    send({ t: 'myId.updated' });
  };
  phone.press = (call, value) => { // the app's own field over the empty place in the page
    const place = phone.heard.filter((one) => one.t === 'myId.pad').at(-1);
    send({ t: 'myId.pressed', id: place.id, call, value });
  };
  phone.connect = () => {
    const { port1, port2 } = new MessageChannel();
    phone.port = port1;
    port1.onmessage = ({ data }) => {
      const message = JSON.parse(data);
      phone.heard.push(message);
      if (message.t === 'home') answer(home, message);
      else if (message.t === 'myId') answer(myId, message);
      else if (message.t === 'offers') send({ t: 'offers', list: [] });
      else if (message.t === 'usage') { if (message.set) phone.usage = message.on; send({ t: 'usage', on: phone.usage === true, own: true, title: 'Share usage', text: 'Helps to find what does not work.' }); }
      else if (message.t === 'beta') { if ('on' in message) phone.beta = message.on; send({ t: 'beta', on: phone.beta === true }); }
    };
    window.postMessage('autark-port', location.origin, [port2]);
    phone.status();
  };
}

test('the app\'s page of a phone without a company', { timeout: 300_000 }, async (t) => {
  const bundle = (options) => build({
    bundle: true, write: false, jsx: 'automatic', jsxImportSource: 'preact', loader: { '.svg': 'text', '.woff2': 'dataurl' },
    define: { __APP_VERSION__: '"0.0.0-test"', __FEEDBACK_RECEIVER__: '""' }, ...options,
  });
  // The lines of main.tsx up to the return of the home.
  const { outputFiles: [script] } = await bundle({ plugins: [switchedOn], stdin: { resolveDir: root, loader: 'ts', contents: `
    import { applyTheme } from './src/ui/lib/theme.ts';
    import { watchLayout } from './src/ui/lib/platform.ts';
    import { watchTheme } from './src/ui/blocks/host.ts';
    import { startNativePort } from './src/ui/pwa/native-port.ts';
    import { startPhoneShell } from './src/ui/pwa/phone-companies.ts';
    import { wantsPhoneHome } from './src/ui/onboarding/phone-home.ts';
    import { startPhoneHome } from './src/ui/onboarding/PhoneHome.tsx';
    applyTheme();
    watchTheme();
    if (wantsPhoneHome()) { startNativePort(); startPhoneShell(); watchLayout(); startPhoneHome(); }
    else document.body.dataset.other = 'yes';
  ` } });
  const { outputFiles: [style] } = await bundle({ entryPoints: [path.join(root, 'src/ui/styles/index.css')], outdir: 'out' });
  const browser = await chromium.launch({ executablePath: process.env.AUTARK_TEST_CHROMIUM });
  t.after(() => browser.close());
  if (shots) await mkdir(shots, { recursive: true });

  const start = async (test, given = {}, { address = '/?home', userAgent = APP } = {}) => {
    const context = await browser.newContext({ viewport: { width: 360, height: 740 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent });
    test.after(() => context.close());
    const page = await context.newPage();
    await page.route('**/*', (route) => {
      const { pathname } = new URL(route.request().url());
      if (pathname === '/phone-test.js') return route.fulfill({ contentType: 'application/javascript', body: `${script.text}\nwindow.phone.connect();` });
      if (pathname === '/phone-test.css') return route.fulfill({ contentType: 'text/css', body: style.text });
      const icon = /\/icons\/([\w-]+\.svg)$/.exec(pathname)?.[1];
      return route.fulfill(icon ? { contentType: 'image/svg+xml', path: path.join(root, 'assets/icons', icon) }
        : { contentType: 'text/html', body: '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/phone-test.css"><script defer src="/phone-test.js"></script><body><div id="app"></div></body>' });
    });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.stack ?? error.message));
    await page.clock.install(); // it runs on as usual; a test can jump ahead
    await page.addInitScript(setUp, { mine: nobody, empty: nobody, after: alex, accepted: TERMS_VERSION, ...given });
    await page.goto(`http://127.0.0.1${address}`);
    const shows = (wanted) => wanted.waitFor({ timeout: 10_000 }).catch(async (error) => {
      const text = await page.evaluate(() => document.body.innerText.slice(0, 600));
      throw new Error([error.message, `The page shows: ${JSON.stringify(text)}`, ...errors].join('\n'));
    });
    return {
      page, errors, shows,
      button: (label) => page.getByRole('button', { name: label, exact: true }),
      item: (label) => page.getByRole('menuitem', { name: label }),
      /** The screen the page says it is on, and nothing wrong with it: no error, nothing past the edge, every button can be pressed. */
      on: async (stage) => {
        await shows(page.locator(`[data-phone-home="${stage}"]`));
        assert.deepEqual(errors, [], stage);
        const seen = await page.evaluate(() => ({
          past: document.documentElement.scrollWidth > innerWidth,
          covered: [...document.querySelectorAll('.first-run-column button')].filter((one) => {
            const { left, top, width, height } = one.getBoundingClientRect();
            const [x, y] = [left + width / 2, top + height / 2];
            return width && y > 0 && y < innerHeight && !one.contains(document.elementFromPoint(x, y));
          }).map((one) => one.textContent),
        }));
        assert.deepEqual(seen, { past: false, covered: [] }, stage);
      },
      /** The phone's Back; what it says: whether the page took it. */
      back: () => page.evaluate(() => window.autarkBack()),
      /** The calls of one kind the app heard, e.g. 'home.accept', 'myId.newUser', 'switch'. */
      heard: (name) => page.evaluate((wanted) => window.phone.heard.filter((one) => (one.call ? `${one.t}.${one.call}` : one.t) === wanted), name),
      until: (name, times = 1) => page.waitForFunction(([wanted, count]) => window.phone.heard.filter((one) => (one.call ? `${one.t}.${one.call}` : one.t) === wanted).length >= count, [name, times], { timeout: 5000 }),
      phone: (change) => page.evaluate((patch) => { Object.assign(window.phone, patch); }, change),
      put: (mine, picture = null) => page.evaluate(([next, face]) => window.phone.put(next, face), [mine, picture]),
      calls: () => page.evaluate(() => window.phone.heard.map(({ t, call }) => `${t}.${call}`)),
      late: () => page.clock.fastForward(11_000),
      shoot: async (file) => {
        if (!shots) return;
        for (const theme of ['light', 'dark']) {
          await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
          await page.waitForTimeout(250);
          await page.screenshot({ path: path.join(shots, `${file}-${theme}.png`) });
        }
      },
    };
  };

  await t.test('the terms, a new user, the menu without a company, and Back on each', async (test) => {
    const { page, on, button, item, back, heard, until, shoot, shows } = await start(test, { accepted: 0 });
    await on('terms');
    await until('home.ready');
    assert.equal(await back(), false, 'at the terms Back leaves the app');
    await page.getByRole('checkbox').check();
    await page.waitForFunction(() => window.phone.usage === true, undefined, { timeout: 5000 });
    await shoot('1-terms');
    await button('Accept and continue').click();
    await on('who');
    assert.deepEqual((await heard('home.accept')).map((one) => one.params), [{ version: TERMS_VERSION }]);
    assert.equal(await back(), false, 'at the first question too');
    await shoot('2-who');
    await page.getByRole('button', { name: 'Create a new user' }).click();
    await on('create');
    const name = page.getByRole('textbox', { name: 'Name' });
    await name.fill('Alex');
    await shoot('3-create');
    assert.equal(await back(), true);
    await on('who');
    await page.getByRole('button', { name: 'Create a new user' }).click();
    assert.equal(await name.inputValue(), 'Alex', 'Back keeps what was typed');
    await button('Create user').click();
    await on('home');
    assert.equal((await heard('myId.newUser'))[0].params.name, 'Alex');
    await shows(page.locator('.home-menu').getByText('Alex').first());
    await shows(page.getByText('No company yet'));
    await shoot('4-menu');
    assert.equal(await back(), false, 'the menu itself: Back leaves the app');
    await button('Your account').click();
    await shows(page.getByText('Autark 0.3.76'));
    await on('home');
    await shoot('5-settings');
    assert.equal(await back(), true, 'from the settings it leads to the menu');
    await shows(page.getByText('No company yet'));
    assert.equal((await heard('home.newCompany')).length, 0, 'saving a user alone does not start a company');
    await item('Connect to an existing company').click();
    await until('home.company');
    await item('Feedback').click();
    await until('home.feedback');
    await item('New company').click();
    await on('company');
    await shows(page.getByText('For Alex', { exact: true }));
    assert.equal(await back(), true);
    await on('home');
    await until('home.menu');
  });

  await t.test('from +, save only a new user, then choose the existing user again', async (test) => {
    const { page, on, button, item, back, heard, until, shows } = await start(test, { mine: alex, adding: true });
    const picker = page.locator('[data-card="phone-users"]');
    await on('who');
    await shows(picker.getByRole('button', { name: /Alex Berger/ }));
    await picker.getByRole('button', { name: /Create a new user/ }).click();
    await on('terms'); // the new slot has not accepted Alex's terms
    await button('Accept and continue').click();
    await on('create');
    await page.getByRole('textbox', { name: 'Name' }).fill('Robin');
    await button('Create user').click();
    await on('home');
    await shows(page.locator('.profile-head-row').getByText('Robin', { exact: true }));
    assert.equal((await heard('home.newCompany')).length, 0);
    await shows(item('Done'));

    await button('Add a company').click();
    await on('who');
    await shows(picker.getByRole('button', { name: /Robin/ }));
    assert.equal(await back(), true, 'the picker opened from the menu returns to that menu');
    await on('home');
    await until('home.menu');
    await button('Add a company').click();
    await on('who');
    await picker.getByRole('button', { name: /Alex Berger/ }).click();
    await on('home');
    await shows(page.locator('.profile-head-row').getByText('Alex Berger', { exact: true }));
    assert.deepEqual((await heard('home.choose')).map((one) => one.params), [{ begin: 'new' }, { slot: 0 }]);
    await item('Done').click();
    await until('home.done');
  });

  await t.test('New company keeps its intent through Back and a confirmed My ID link', async (test) => {
    const { page, on, button, back, heard, until, put, calls, shows } = await start(test, { mine: alex, adding: true });
    const picker = page.locator('[data-card="phone-users"]');
    const connect = () => picker.getByRole('button', { name: /Connect with My ID/ }).click();
    const request = async () => {
      await page.getByRole('textbox', { name: 'Type My ID' }).fill(NUMBER);
      await button('Connect').click();
      await shows(page.getByLabel('Your two numbers'));
    };
    await on('who');
    await picker.getByRole('button', { name: /New company/ }).click();
    await shows(page.getByRole('heading', { name: 'Who is the new company for?' }));
    await connect();
    await on('terms');
    await button('Accept and continue').click();
    await on('connect');
    await request();
    assert.equal(await back(), true);
    await on('who');
    await shows(page.getByRole('heading', { name: 'Who is the new company for?' }));
    assert.equal(await picker.getByRole('button', { name: /My ID on this phone/ }).count(), 0, 'a pending join is not a saved user');
    assert.deepEqual((await calls()).filter((call) => call === 'myId.cancel' || call === 'home.pick'), ['home.pick', 'myId.cancel', 'home.pick']);
    assert.deepEqual((await heard('home.pick')).at(-1).params, { creating: true });

    await connect();
    await on('connect');
    await request();
    assert.equal((await heard('home.newCompany')).length, 0);
    await put(joined);
    await on('company');
    await shows(page.getByText('Waiting for your name', { exact: false }));
    const next = button('Continue');
    const company = page.getByRole('textbox', { name: 'Company name' });
    await company.fill('Nordwind');
    assert.equal(await next.isDisabled(), true);
    await put({ ...joined, home: { name: 'Robin' } });
    await shows(page.getByText('For Robin', { exact: true }));
    await next.click();
    await until('home.newCompany');
    assert.deepEqual((await heard('home.newCompany')).map((one) => one.params), [{ name: 'Robin', company: 'Nordwind' }]);
    assert.equal((await heard('home.company')).length, 0, 'an incoming company link is a different path');
    assert.equal((await heard('home.linked')).length, 0, 'My ID confirmation belongs to PersonPage');
  });

  await t.test('connected by the number, a company of the other device loads and opens', async (test) => {
    const { page, on, button, item, back, heard, until, put, phone, calls, shoot, shows } = await start(test, { own: false });
    await on('who');
    await page.getByRole('button', { name: 'Connect with My ID' }).click();
    await on('connect');
    await shoot('6-connect');
    assert.equal(await back(), true);
    await on('who');
    assert.deepEqual((await calls()).filter((call) => call === 'myId.cancel' || call === 'home.pick'), ['myId.cancel', 'home.pick']);
    await page.getByRole('button', { name: 'Connect with My ID' }).click();
    await page.getByRole('textbox', { name: 'Type My ID' }).fill(NUMBER);
    await button('Connect').click();
    await shows(page.getByLabel('Your two numbers'));
    assert.equal((await heard('myId.connect'))[0].params.number.replace(/\D/g, ''), NUMBER);
    await on('connect');
    await shoot('7-digits');
    await phone({ rows: [nord] });
    await put(joined);
    await on('home');
    await shows(item('Nordwind'));
    await button('Your account').click();
    const name = page.getByRole('textbox', { name: 'Name' });
    assert.equal(await name.inputValue(), '');
    await put({ ...joined, home: { name: 'Alex Berger' } }, FACE); // from the other device, while the settings stand open
    await shows(page.locator('.profile-head-row').getByText('Alex Berger'));
    assert.equal(await name.inputValue(), 'Alex Berger');
    await shows(page.locator('.profile-head-row img'));
    await put({ ...joined, home: { name: 'Alex Berger' } }); // the same name, another picture
    await page.locator('.profile-head-row img').waitFor({ state: 'detached', timeout: 10_000 });
    assert.equal(await back(), true);
    assert.equal(await item('New company').count(), 1, 'a phone that hosts nothing creates it on the person\'s PC');
    await page.waitForTimeout(500); // a second tap right after the first is not a press
    await item('New company').click();
    await shows(page.getByRole('textbox', { name: 'Company name' }));
    assert.equal(await back(), true);
    await page.waitForTimeout(500);
    await item('Nordwind').click();
    await shoot('8-company');
    await page.waitForTimeout(500); // a second tap right after the first is not a press
    await item('Add to this device').click();
    await until('myId.load');
    await shows(item('Open'));
    await shoot('9-loaded');
    await page.waitForTimeout(500);
    await item('Open').click();
    await until('switch');
    assert.deepEqual((await heard('switch')).map((one) => one.id), ['c-k-nord']);
    await on('home');
  });

  await t.test('in the app, its own field over the page takes the number', async (test) => {
    const { page, on, until, heard, shows } = await start(test, { pad: true });
    await on('who');
    await page.getByRole('button', { name: 'Connect with My ID' }).click();
    await on('connect');
    await until('myId.pad');
    assert.equal(await page.getByRole('textbox').count(), 0, 'the page has no field beside the app\'s');
    const place = (await heard('myId.pad')).at(-1);
    assert.ok(place.width > 200 && place.x >= 0 && place.x + place.width <= 360 && place.height > 40, JSON.stringify(place));
    await page.evaluate((value) => window.phone.press('connect', value), NUMBER);
    await shows(page.getByLabel('Your two numbers'));
    assert.equal((await heard('myId.connect'))[0].params.number.replace(/\D/g, ''), NUMBER);
  });

  await t.test('a start in the middle opens the same screen', async (test) => {
    for (const [stage, given] of [['terms', { accepted: 0, mine: joining }], ['connect', { mine: joining, begin: 'connect' }], ['who', { mine: alex }], ['home', { mine: alex, picking: false }]]) {
      const { on } = await start(test, given);
      await on(stage);
    }
  });

  await t.test('a company\'s link asks for the name first, then for the company', async (test) => {
    const { page, on, button, back, heard, until, shoot, shows } = await start(test, { accepted: 0, link: true });
    await on('terms');
    await button('Accept and continue').click();
    await on('create');
    await shows(page.getByText('First your name, then the company.'));
    await shoot('10-link');
    assert.equal(await back(), true);
    await on('who'); // and stays there
    await page.waitForTimeout(300);
    await on('who');
    assert.equal((await heard('home.company')).length, 0);
    await page.getByRole('button', { name: 'Create a new user' }).click();
    await page.getByRole('textbox', { name: 'Name' }).fill('Alex');
    await button('Create user').click();
    await until('home.company');
    await page.waitForTimeout(300);
    assert.equal((await heard('home.company')).length, 1, 'the link leads there once');
  });

  await t.test('what is not answered or not saved has a way on', async (test) => {
    await test.test('My ID does not answer', async (inner) => {
      const { page, on, button, until, phone, late, shoot, shows, heard } = await start(inner, { silent: ['myId.get'], picking: false, begin: 'new' });
      await until('myId.get');
      await late();
      await shows(page.getByRole('heading', { name: 'Autark could not start here yet' }));
      await shoot('11-no-answer');
      await button('Enter a Company ID').click();
      await until('home.company');
      const reads = (await heard('myId.get')).length;
      await phone({ silent: [] });
      await button('Try again').click();
      await until('myId.get', reads + 1);
      await on('create');
    });
    await test.test('the terms and the name are not saved', async (inner) => {
      const { page, on, button, heard, shows, shoot } = await start(inner, { accepted: 0, refuse: { 'home.accept': 'no room', 'myId.newUser': 'no room' } });
      await on('terms');
      await button('Accept and continue').click();
      await shows(page.locator('.status-note').filter({ hasText: 'Could not save' }));
      await on('terms');
      await shoot('12-not-saved');
      await button('Accept and continue').click();
      await on('who');
      await page.getByRole('button', { name: 'Create a new user' }).click();
      await page.getByRole('textbox', { name: 'Name' }).fill('Alex');
      await button('Create user').click();
      await shows(page.getByText('Could not save. Try again.'));
      await button('Create user').click();
      await on('home');
      assert.equal((await heard('myId.newUser')).length, 2);
    });
    await test.test('a new name is not saved', async (inner) => {
      const { page, on, button, heard, until, shows } = await start(inner, { mine: alex, picking: false, refuse: { 'home.rename': 'no room' } });
      await on('home');
      await button('Your account').click();
      const name = page.getByRole('textbox', { name: 'Name' });
      await name.fill('Alex Meer');
      await name.press('Enter');
      await until('home.rename');
      await shows(page.locator('.status-note').filter({ hasText: 'Could not save' }));
      assert.equal(await name.inputValue(), 'Alex Berger');
      await name.fill('Alex Meer');
      await name.press('Enter');
      await until('home.rename', 2);
      await shows(page.locator('.profile-head-row').getByText('Alex Meer', { exact: true }));
      assert.equal((await heard('home.rename'))[1].params.name, 'Alex Meer');
    });
    await test.test('the app says nothing of itself: the page does not call itself ready', async (inner) => {
      const { on, heard, until } = await start(inner, { silent: ['home.look'] });
      await until('home.look');
      await on('waiting');
      assert.equal((await heard('home.ready')).length, 0);
    });
  });

  await t.test('a company\'s page, and a browser, are never the home', async (test) => {
    const { page } = await start(test, { home: false });
    await page.waitForURL('http://127.0.0.1/', { timeout: 5000 });
    for (const [address, userAgent] of [['/', APP], ['/?home', APP.replace(/ AutarkAndroid.*/, '')]]) {
      const other = await start(test, {}, { address, userAgent });
      assert.equal(await other.page.evaluate(() => document.body.dataset.other), 'yes', address);
      assert.equal(await other.page.locator('[data-phone-home]').count(), 0);
    }
  });
});
