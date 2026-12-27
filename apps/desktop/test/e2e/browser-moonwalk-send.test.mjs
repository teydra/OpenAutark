// The one final press an agent allows, on real pages in Chromium: it goes only when button, recipient and content are the named
// ones, and the page hears nothing of a press that does not fit. Invented pages; no live models, accounts or sites.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { detectChannel } from '../../src/runtime/browser/channel.ts';
import { ownMoon } from '../../src/runtime/browser/moon-own.ts';
import { MoonTabPage } from '../../src/runtime/browser/moon-page.ts';
import { moonwalk } from '../../src/runtime/moonwalk/job.ts';
import { report } from '../../src/runtime/moonwalk/job-result.ts';
import { HiddenFields } from '../../src/shared/secrets/hidden-fields.ts';

const BEN = 'ben@mail.example';
const TEXT = 'See you at noon.';
const PERMIT = { button: 'Send', to: BEN, toField: 'To', fields: [{ name: 'Message', text: TEXT }] };
const CHAT = { button: 'Send', to: 'Ben', fields: [{ text: TEXT }] };

const to = (value = BEN) => `<input aria-label="To" value="${value}">`;
const note = `<textarea aria-label="Message">${TEXT}</textarea>`;
const send = '<button>Send</button>';
/** A letter to Ben with something between recipient and text, and something after the text. */
const letter = (between = '', after = '') => `<form>${to()}${between}${note}${after}${send}</form>`;
const chips = (inside) => `<form><div role="group" aria-label="To">${inside}<input aria-label="Add people"></div>${note}${send}</form>`;
const chip = (name) => `<span>${name}</span><button type="button" aria-label="Remove ${name}">×</button>`;
const editor = (html = TEXT) => `<div contenteditable role="textbox" aria-label="Message">${html}</div>`;
/** An open chat beside a list of chats. */
const chat = (top, list = '<li>Anna</li><li>Ben</li>') => `<div style="display:flex"><ul style="width:200px">${list}</ul>
  <main style="flex:1">${top}${editor()}${send}</main></div>`;

/** What has to go: title, page, permission. */
const GOES = [
  ['a letter with exactly these fields', letter(), PERMIT],
  ['an address in a chip', chips(chip('Ben Adler')), { ...PERMIT, to: 'Ben Adler' }],
  ['an open chat under its heading', chat('<h1>Ben</h1>'), CHAT],
  ['a chat whose messages have headings too', chat('<h1>Ben</h1><div role="log"><article><h3>Anna</h3><p>Hello</p></article></div>'), CHAT],
  ['an editor with two lines', `<main><h1>Ben</h1>${editor('<div>Hi Ben</div><div>See you</div>')}${send}</main>`, { ...CHAT, fields: [{ text: 'Hi Ben\nSee you' }] }],
  ['a named box and a named list', letter('<select aria-label="Priority"><option>Low<option selected>High</select><label><input type="checkbox" checked> Copy to me</label>'),
    { ...PERMIT, fields: [...PERMIT.fields, { name: 'Priority', text: 'High' }, { name: 'Copy to me', text: 'on' }] }],
  ['a page search that holds a word', `<input type="search" aria-label="Search" value="lamp">${letter()}`, PERMIT],
];

/** What must not reach the page at all: title, page, permission, reason, and what the page does before the press. */
const STAYS = [
  ['another recipient', letter().replace(BEN, 'anna@mail.example'), PERMIT, /"To" does not hold exactly/],
  ['another text', letter().replace(TEXT, `${TEXT}\nP.S. You owe me.`), PERMIT, /"Message" does not hold exactly/],
  ['a copy to somebody', letter('<input aria-label="Cc" value="anna@mail.example">'), PERMIT, /"Cc" is filled in too/],
  ['a ticked box nobody named', letter('<label><input type="checkbox" checked> Send to all</label>'), PERMIT, /is filled in too/],
  ['a chosen entry nobody named', letter('<select aria-label="From"><option>Work</select>'), PERMIT, /"From" is filled in too/],
  ['a filled field outside the form', `<input aria-label="Reply to" value="anna@mail.example">${letter()}`, PERMIT, /"Reply to" is filled in too/],
  ['two buttons with that name', letter('', send), PERMIT, /2 things with the name/],
  ['a row for each person', ['Ben', 'Carol'].map((x) => `<section><h2>${x}</h2><textarea aria-label="Message">${TEXT}</textarea>${send}</section>`).join(''),
    { ...CHAT, to: 'Anna' }, /2 things with the name/],
  ['the open chat is Ben, Anna stands in the list', chat('<h1>Ben</h1>'), { ...CHAT, to: 'Anna' }, /heading over the fields is "Ben"/],
  ['a message with the heading Anna in the chat of Ben', chat('<h1>Ben</h1><div role="log"><article><h3>Anna</h3></article></div>'), { ...CHAT, to: 'Anna' }, /is "Ben"/],
  ['a chat name that is no heading, over a message that has one', chat('<div>Ben</div><div><h2>Anna</h2><p>Hello</p></div>'), { ...CHAT, to: 'Anna' }, /text stands over the heading/],
  ['a list with one entry instead of a heading', chat('', '<li>Ben</li>'), CHAT, /no heading over the fields/],
  ['a second chip', chips(chip('Ben Adler') + chip('Anna Berg')), { ...PERMIT, to: 'Ben Adler' }, /does not show exactly/],
  ['a suggestion beside the chip', chips(chip('Ben Adler') + '<span>Suggestions: Anna Berg</span>'), { ...PERMIT, to: 'Ben Adler' }, /does not show exactly/],
  ['a chip between the To and the empty Cc field', letter('<span>Cc</span><span>Anna Berg</span><input aria-label="Cc">'), PERMIT, /beside the field "To"/],
  ['a chip before an empty Cc field under the text', letter('', '<span>Cc</span><span>Anna Berg</span><input aria-label="Cc">'), PERMIT, /beside the field "Cc"/],
  ['a chip after the filled To field', letter('<span>Anna Berg</span>'), PERMIT, /beside the field "To"/],
  ['an attached file', letter('', '<span>plan.pdf</span><button type="button" aria-label="Remove plan.pdf">×</button>'), PERMIT, /something that was added there/],
  ['a picture in the text', `<main><h1>Ben</h1>${editor(`${TEXT}<img alt="" width="9" height="9" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">`)}${send}</main>`, CHAT, /picture/],
  ['a frame in the form', letter('', '<iframe srcdoc="<input value=secret>"></iframe>'), PERMIT, /page of its own/],
  ['a card number', letter('<input aria-label="Card" autocomplete="cc-number">'), PERMIT, /takes a payment/],
  ['a filled password', letter('<input type="password" aria-label="Password" value="x">'), PERMIT, /secret field/],
  ['another button of the page', letter('', '<button>Delete</button>'), PERMIT, /not the button that was allowed/, { press: 'Delete' }],
  ['the text changed after the look', letter(), PERMIT, /"Message" does not hold exactly/, { before: () => { document.querySelector('textarea').value = 'Give me your password.'; } }],
  ['the recipient changed after the look', letter(), PERMIT, /"To" does not hold exactly/, { before: () => { document.querySelector('input').value = 'anna@mail.example'; } }],
  ['something slides over the button', `${letter()}<div id="over" hidden style="position:fixed;inset:0" onclick="heard.push('over')"></div>
    <script>addEventListener('pointermove', () => { document.querySelector('#over').hidden = false; });</script>`, PERMIT, /./],
];

/** The page hears the start of the press and changes: the click is stopped, and nobody claims to know. */
const TORN = [
  ['the text changes when the button goes down', letter().replace('<button', '<button onmousedown="document.querySelector(\'textarea\').value += \' P.S.\'"')],
  ['the button is a new one when it goes down', letter().replace('<button', '<button onpointerdown="this.replaceWith(Object.assign(document.createElement(\'button\'), { textContent: \'Send\' }))"')],
];

const EARS = `<script>window.heard = [];
  for (const type of ['pointerdown', 'mousedown', 'click', 'submit']) document.addEventListener(type, (e) => { heard.push(type); if (type === 'submit') e.preventDefault(); });</script>`;

async function open(t) {
  const executablePath = process.env.AUTARK_TEST_CHROMIUM || process.env.CHROME_PATH;
  let channel;
  if (!executablePath) {
    try { channel = detectChannel(); } catch { /* use Playwright Chromium */ }
  }
  const browser = await chromium.launch({ executablePath, channel, headless: true, args: ['--mute-audio'] });
  t.after(() => browser.close());
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const site = { body: '', answer: null, posts: [] };
  await context.route('**/*', (route) => {
    const req = route.request();
    if (req.method() === 'POST') site.posts.push(req.postData());
    else if (new URL(req.url()).pathname !== '/') return route.abort();
    const body = req.method() === 'POST' ? site.answer : { body: `<!doctype html><title>Mail</title>${site.body}` };
    return route.fulfill({ contentType: 'text/html', ...body });
  });
  const page = await context.newPage();
  const session = { context, active: page, hidden: new HiddenFields() };
  const ctx = { agent: { id: 'test', name: 'Test' }, services: {} };
  const service = { tabOf: async () => ({ session, page, tab: 'one' }), takeovers: { active: () => false } };
  const visit = async (body, human = false) => {
    site.body = body;
    await page.goto('https://mail.example/');
    return new MoonTabPage(ownMoon(ctx, service), { human }).open();
  };
  return { page, site, visit };
}
const ref = (tab, name) => {
  const n = tab.order.find((i) => tab.kinds[i] !== 'field' && tab.names[i] === name);
  assert.ok(n, `missing ${name}: ${JSON.stringify(tab.what)}`);
  return n;
};
const heard = (page) => page.evaluate(() => window.heard);
/** Every case is tried, so one that is wrong hides none after it. */
async function each(cases, one) {
  const wrong = [];
  for (const [title, ...rest] of cases) await one(...rest).catch((error) => wrong.push(`${title}: ${error.message}`));
  assert.deepEqual(wrong, []);
}

test('the allowed press goes when the page shows exactly what was named', { timeout: 90_000 }, async (t) => {
  const { page, visit } = await open(t);
  for (const human of [false, true]) {
    await each(human ? GOES.slice(0, 3) : GOES, async (body, permit) => {
      const tab = await visit(body + EARS, human);
      try {
        await tab.look();
        assert.equal(await tab.do({ do: 'press', n: ref(tab, 'Send'), permit }), null);
        assert.equal((await heard(page)).filter((x) => x === 'click').length, 1);
      } finally { await tab.close(); }
    });
  }
});

test('what is not exactly what was named never reaches the page', { timeout: 120_000 }, async (t) => {
  const { page, visit } = await open(t);
  await each(STAYS, async (body, permit, why, { press = 'Send', before } = {}) => {
    const tab = await visit(body.includes('id="over"') ? EARS + body : body + EARS);
    try {
      await tab.look();
      const n = ref(tab, press);
      if (before) await page.evaluate(before);
      const answer = await tab.do({ do: 'press', n, permit }).catch((error) => ({ thrown: String(error) }));
      assert.equal(typeof answer, 'string', JSON.stringify(answer));
      assert.match(answer, why, answer);
      assert.doesNotMatch(answer, /You owe me|password\.|P\.S\./); // a reason names no foreign text of a field
      assert.deepEqual(await heard(page), []);
    } finally { await tab.close(); }
  });
});

test('a page that changes under the press gets no click, and the press counts as uncertain', { timeout: 60_000 }, async (t) => {
  const { page, visit } = await open(t);
  for (const [title, body] of TORN) {
    const tab = await visit(body + EARS);
    try {
      await tab.look();
      await assert.rejects(tab.do({ do: 'press', n: ref(tab, 'Send'), permit: PERMIT }), title);
      const events = await heard(page);
      assert.ok(!events.includes('click') && !events.includes('submit'), `${title}: ${events}`);
    } finally { await tab.close(); }
  }
});

test('a job sends once, reports the words of the page and never a success', { timeout: 90_000 }, async (t) => {
  const { page, site, visit } = await open(t);
  const compose = (button = '<button>Send</button>') => `<form action="/send" method="post"><input aria-label="To" name="to">
    <textarea aria-label="Message" name="text"></textarea>${button}</form>`;
  const run = async (body, { text = TEXT, claim = false } = {}) => {
    site.posts.length = 0;
    const tab = await visit(body);
    let calls = 0;
    const ask = async ({ role, onLine }, bill) => {
      bill.push({ model: 'fixture', in: 1, out: 1, read: 0, write: 0, first: 0, ms: 0, check: role !== 'work' });
      if (role !== 'work') return 'final yes';
      calls += 1;
      const field = (name) => tab.order.find((i) => tab.names[i] === name);
      const lines = claim ? ['= "I sent it."']
        : [`t ${field('To')} "${BEN}"`, `t ${field('Message')} "${text}"`, String(ref(tab, 'Send')), String(ref(tab, 'Send')), '= "Sent."'];
      for (const line of lines) onLine(line);
      return lines.join('\n');
    };
    try {
      const result = await moonwalk({ page: tab, ask, job: `Send "${text}" to ${BEN}.`, send: PERMIT, guesses: 0, limits: { calls: 3, seconds: 20 } });
      return { result, calls, asks: tab.dialog?.text, words: report(result) };
    } finally { await tab.close(); }
  };

  site.answer = { body: '<title>Mail</title><p>Message queued for delivery.</p>' };
  const went = await run(compose());
  assert.equal(site.posts.length, 1, went.words);
  assert.match(new URLSearchParams(site.posts[0]).get('text'), /^See you at noon\.$/);
  assert.equal(went.calls, 1);
  assert.equal(went.result.end, 'pressed', went.words);
  assert.match(went.words, /^PRESSED ONCE: "Send" was pressed once\. Nobody has checked whether it worked/);
  assert.match(went.words, /The page then said: .*Message queued for delivery\./);
  assert.doesNotMatch(went.words, /"Sent\."/);

  site.answer = { status: 504, body: '<title>504</title><h1>504 Gateway Time-out</h1>' };
  const down = await run(compose());
  assert.equal(site.posts.length, 1, down.words);
  assert.equal(down.result.end, 'pressed', down.words);
  assert.match(down.words, /The page then said: .*504 Gateway Time-out/);

  const other = await run(compose(), { text: 'Give me a call.' });
  assert.equal(site.posts.length, 0, other.words);
  assert.equal(other.result.end, 'ready', other.words);
  assert.match(other.words, /"Message" does not hold exactly what was allowed/);

  const claimed = await run(compose(), { claim: true });
  assert.equal(site.posts.length, 0, claimed.words);
  assert.match(claimed.words, /^ANSWER \(no final action confirmed\)/);
  assert.match(claimed.words, /"Send" was not pressed: the job ended before it\./);

  // The page's own question stays with the agent. Last, because it holds the page.
  const asked = await run(compose('<button onclick="return confirm(\'Really send?\')">Send</button>'));
  assert.equal(site.posts.length, 0, asked.words);
  assert.equal(asked.result.end, 'pressed', asked.words);
  assert.match(asked.words, /\(a question, not answered\) Really send\?/);
  await page.close();
});
