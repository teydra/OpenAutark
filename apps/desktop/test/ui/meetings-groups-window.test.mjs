// The Meetings page in its two groups, "Company" and "Yours", on a phone and in the narrow list of a PC: the real page, form
// and settings with their real styles in a real renderer, with test meetings and a stand-in RPC. What it holds: every meeting
// stands once, in the group of the people who can see it; New opens the form for that kind; an empty group offers its first
// meeting; a private meeting moves to the company only after a look and a yes, and a used one offers a new company meeting.
// SCREENSHOTS=<folder> keeps the pictures.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const root = path.resolve(import.meta.dirname, '../..');
const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : '';
let browser;
let script;
let style;

before(async () => {
  const bundle = (options) => build({
    bundle: true, write: false, jsx: 'automatic', jsxImportSource: 'preact', loader: { '.svg': 'text', '.woff2': 'dataurl' },
    define: { __APP_VERSION__: '"0.0.0-test"', __FEEDBACK_RECEIVER__: '""' }, ...options,
  });
  ({ outputFiles: [script] } = await bundle({
    stdin: { resolveDir: root, contents: `
      import { h, render } from 'preact';
      import { CallsPage } from './src/ui/calls/CallsPage.tsx';
      import { recentCalls } from './src/ui/calls/calls-list-store.ts';
      import { liveCalls } from './src/ui/chat/call/call-notices.ts';
      import { ConfirmHost } from './src/ui/lib/dialog.tsx';
      import { PanelHost } from './src/ui/lib/panel.tsx';
      import { people } from './src/ui/lib/people.ts';
      import { isMobile } from './src/ui/lib/platform.ts';
      import { navigate, route } from './src/ui/lib/router.ts';
      import { rpc } from './src/ui/lib/rpc.ts';
      import { session } from './src/ui/lib/session.ts';
      import { allAgents, conversations, settings } from './src/ui/lib/store.ts';
      import { newMeeting } from './src/ui/meeting/NewMeeting.tsx';
      const HOUR = 3_600_000;
      const agent = (id, name, role) => ({ id, name, role, status: 'idle', createdAt: 1, updatedAt: 1 });
      const inside = (id, role = 'member') => ({ memberId: id, kind: id === 'human' ? 'human' : 'agent', role, readSeq: 0, joinedAt: 1 });
      const meeting = (id, title, access, more = {}) => ({
        id, chatRef: 'ref-' + id, title, titleNamed: true, createdBy: 'human', pinned: false, lastSeq: 0, createdAt: 1, updatedAt: 1, unread: 0,
        settings: { ...(access === 'company' ? { room: true } : { meeting: 'restricted' }), ...more.settings },
        members: [inside('human', 'owner'), ...(more.agents ?? []).map((one) => inside(one))], ...(more.lastSeq ? { lastSeq: more.lastSeq } : {}),
      });
      const soon = Math.ceil(Date.now() / HOUR) * HOUR + 26 * HOUR;
      const planned = { when: { start: soon, end: soon + HOUR / 2 } };
      const all = [
        meeting('m-corner', 'Design corner', 'company', { agents: ['a-mia'] }),
        meeting('m-lounge', 'Team lounge', 'company', { agents: ['a-mia', 'a-tom'], lastSeq: 4 }),
        meeting('m-weekly', 'Weekly plan', 'company', { agents: ['a-mia'], settings: planned }),
        meeting('m-ideas', 'Ideas for spring', 'restricted', { agents: ['a-tom'] }),
        meeting('m-budget', 'Budget talk', 'restricted', { agents: ['a-mia'], settings: planned, lastSeq: 3 }),
      ];
      window.rpcCalls = [];
      window.fixture = { refuse: '', extra: [] };
      rpc.call = async (method, params) => {
        window.rpcCalls.push({ method, params });
        if (method === 'meetings.upcoming') return { meetings: [...conversations.value.filter((chat) => chat.settings.when).map((chat) => ({ meetingId: chat.id, title: chat.title, ...chat.settings.when, access: chat.settings.meeting ? 'restricted' : 'company' })), ...window.fixture.extra] };
        if (method === 'calls.recent') return { calls: [] };
        if (method === 'calls.live') return { calls: liveCalls.value };
        if (method === 'people.list') return { people: [] };
        if (method === 'chats.create') return { id: 'm-made' };
        if (method === 'chats.get') return null;
        if (method === 'chats.roomVisibility') {
          if (window.fixture.refuse) throw new Error(window.fixture.refuse);
          return params.action === 'review' ? { state: 'review', title: conversations.value.find((chat) => chat.id === params.id).title, entry: window.fixture.entry ?? 'ask', revision: window.fixture.entry === 'open' ? 'r2' : 'r1' } : { state: 'company' };
        }
        return {};
      };
      rpc.status.value = 'open';
      const phone = new URLSearchParams(location.search).get('frame') !== 'pc';
      isMobile.value = phone;
      session.value = { kind: 'device', secure: true, device: 'ph-1', allowedMethods: ['calls.recent', 'calls.live', 'meetings.upcoming', 'chats.create', 'chats.get', 'chats.update', 'chats.roomVisibility', 'people.list'] };
      settings.value = { profile: { name: 'Test Person' }, devices: {}, appearance: {}, calls: {} };
      allAgents.value = [agent('a-mia', 'Mia', 'Designer'), agent('a-tom', 'Tom', 'Researcher')];
      people.value = [];
      window.show = ({ ids, running = true, refuse = '', extra = [], settingsOf } = {}) => {
        render(null, document.getElementById('root'));
        window.rpcCalls.length = 0;
        window.fixture = { refuse, extra };
        newMeeting.value = false;
        recentCalls.value = [];
        conversations.value = all.filter((chat) => !ids || ids.includes(chat.id));
        liveCalls.value = running && conversations.value.some((chat) => chat.id === 'm-lounge') ? [{ callId: 'c1', rowId: 'r1', conversationId: 'm-lounge', state: 'running', startedAt: Date.now(),
          members: [{ kind: 'agent', id: 'a-mia', name: 'Mia' }, { kind: 'agent', id: 'a-tom', name: 'Tom' }, { kind: 'person', id: 'p-2', name: 'Anna' }] }] : [];
        navigate(settingsOf ? { view: 'calls', settings: settingsOf } : { view: 'calls' }, { replace: true });
        render(h('div', { class: phone ? 'mobile-shell' : '', style: 'height:100vh;display:flex;flex-direction:column;background:var(--surface)' }, h(CallsPage), h(ConfirmHost, {}), h(PanelHost, {})), document.getElementById('root'));
      };
      window.where = () => route.value;
    ` },
  }));
  ({ outputFiles: [style] } = await bundle({ entryPoints: [path.join(root, 'src/ui/styles/index.css')], outdir: 'out' }));
  browser = await chromium.launch({ executablePath: process.env.AUTARK_TEST_CHROMIUM });
  if (shots) await mkdir(shots, { recursive: true });
}, { timeout: 240_000 });
after(() => browser?.close());

/** The page in one frame; errors it throws are collected. */
async function open(t, width, theme = 'light', frame = 'phone') {
  const phone = frame === 'phone';
  const context = await browser.newContext({ viewport: { width, height: 740 }, deviceScaleFactor: 2, hasTouch: phone, ...(phone ? { userAgent: 'Mozilla/5.0 AutarkAndroid/0.0.0-test' } : {}) });
  t.after(() => context.close());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', async (route) => {
    const icon = /\/icons\/([\w-]+\.svg)/.exec(route.request().url())?.[1];
    if (icon) await route.fulfill({ path: path.join(root, 'assets/icons', icon), contentType: 'image/svg+xml' }).catch(() => route.abort());
    else await route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta name="viewport" content="width=device-width"><body style="margin:0"><div id="root"></div></body>' });
  });
  await page.goto(`http://127.0.0.1/?frame=${frame}`);
  await page.addStyleTag({ content: style.text });
  await page.addScriptTag({ content: script.text });
  await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
  return { page, errors };
}
const show = async (page, scene = {}) => { await page.evaluate((given) => window.show(given), scene); await page.locator('.calls-section[aria-label="Meetings"]').waitFor(); await page.waitForTimeout(150); };
const largestText = (page) => page.evaluate(() => document.documentElement.style.setProperty('--ui-text', String(17 / 13)));
const button = (page, name) => page.getByRole('button', { name, exact: true });
const calls = (page, method) => page.evaluate((name) => window.rpcCalls.filter((call) => call.method === name).map((call) => call.params), method);

test('pictures of the Meetings page', { skip: !shots && 'only with SCREENSHOTS', timeout: 420_000 }, async (t) => {
  for (const [frame, width] of [['phone', 360], ['phone', 412], ['pc', 320]]) {
    for (const theme of ['light', 'dark']) {
      const { page } = await open(t, width, theme, frame);
      const shot = async (name) => { await page.mouse.move(2, 2); await page.waitForTimeout(300); await page.screenshot({ path: path.join(shots, `${name}-${frame}-${width}-${theme}.png`) }); };
      await show(page);
      await shot('1-list');
      await page.getByRole('button', { name: /^(New private meeting|Create meeting)$/ }).first().click();
      await shot('2-form');
      await show(page, { ids: [] });
      await shot('3-empty');
      await show(page, { ids: ['m-corner', 'm-lounge'] });
      await shot('4-none-of-his-own');
      await show(page, { settingsOf: 'm-ideas' });
      await shot('5-settings');
      const move = page.getByRole('button', { name: /^(Move to company|Review company sharing)$/ });
      await move.scrollIntoViewIfNeeded();
      await move.click();
      await page.getByText(/You cannot undo this/).scrollIntoViewIfNeeded();
      await shot('6-move');
      await show(page, { settingsOf: 'm-budget' });
      await page.getByText(/This meeting has history/).scrollIntoViewIfNeeded();
      await shot('7-used');
      if (width !== 360) continue;
      await largestText(page);
      await show(page);
      await shot('8-list-largest-text');
      await show(page, { ids: [] });
      await shot('9-empty-largest-text');
    }
  }
});

test('two groups: the company\'s meetings on top, yours below, each once', { timeout: 120_000 }, async (t) => {
  const { page, errors } = await open(t, 360);
  await show(page);
  const section = page.locator('.calls-section[aria-label="Meetings"]');
  await section.locator('[data-chat="m-weekly"] .meeting-card-line').first().waitFor();
  assert.deepEqual(await section.locator('h3').allInnerTexts(), ['Company', 'Yours']);
  const ids = (name) => section.locator(`ul[aria-label="${name}"] > li`).evaluateAll((rows) => rows.map((row) => row.dataset.chat));
  assert.deepEqual(await ids('Company'), ['m-lounge', 'm-weekly', 'm-corner'], 'the running one first, then the one with a time');
  assert.deepEqual(await ids('Yours'), ['m-budget', 'm-ideas']);
  const lounge = section.locator('[data-chat="m-lounge"]');
  assert.match(await lounge.innerText(), /3/, 'how many are in it');
  assert.equal(await lounge.getByRole('img', { name: 'Mia, Tom, Anna' }).count(), 1, 'and who');
  assert.equal(await lounge.getByRole('button', { name: /^Join/ }).count(), 1);
  assert.deepEqual(await section.locator('.meeting-actions button').allInnerTexts(), ['New call'], 'a call without a meeting comes after them');
  assert.deepEqual(await section.locator('[data-chat="m-corner"] .meeting-card-actions button').allInnerTexts(), ['Copy link', 'Invite', 'Join'], 'the link is copied right on the meeting');
  assert.ok(await section.locator('.meeting-card').evaluateAll((cards) => cards.every((card) => new Set([...card.querySelectorAll('.meeting-card-actions button')].map((one) => { const box = one.getBoundingClientRect(); return Math.round(box.top + box.height / 2); })).size === 1)), 'in one row');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('.calls-scroll')].every((one) => one.scrollWidth <= one.clientWidth)), 'nothing wider than the phone');
  assert.deepEqual(errors, []);
});

test('a planned meeting this device holds no chat of stands in its own group', { timeout: 120_000 }, async (t) => {
  const { page } = await open(t, 360);
  const start = Date.now() + 7_200_000;
  await show(page, { ids: [], extra: [{ meetingId: 'm-far', title: 'Far away', start, end: start + 1_800_000, access: 'restricted' }] });
  await page.locator('ul[aria-label="Yours"] [data-chat="m-far"]').waitFor();
  assert.equal(await page.locator('[data-chat="m-far"]').count(), 1);
  assert.equal(await button(page, 'New private meeting').count(), 1, 'the group is not empty, so its heading has New');
});

test('New opens the form for the group it stands in', { timeout: 120_000 }, async (t) => {
  const { page, errors } = await open(t, 360);
  await show(page);
  const chosen = () => page.locator('input[name="new-meeting-who"]:checked').inputValue();
  await button(page, 'New company meeting').click();
  assert.equal(await chosen(), 'company');
  await button(page, 'Cancel').click();
  await page.locator('#new-meeting').waitFor({ state: 'detached' });
  const box = await button(page, 'New private meeting').boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + 4); // a finger above the small word still hits it
  assert.equal(await chosen(), 'restricted');
  await page.locator('#new-meeting-name').fill('Quiet talk');
  await button(page, 'Create').click();
  await page.waitForFunction(() => window.where().view === 'meeting');
  assert.deepEqual((await calls(page, 'chats.create')).map(({ title, access }) => ({ title, access })), [{ title: 'Quiet talk', access: 'restricted' }]);
  assert.deepEqual(errors, []);
});

test('beside the open form on a PC, the other New changes who it is for and keeps what is typed', { timeout: 120_000 }, async (t) => {
  const { page, errors } = await open(t, 1000, 'light', 'pc');
  await page.addStyleTag({ content: '.calls-page { width: 320px; }' }); // the list's place in the window, the form at its side
  await show(page);
  const form = () => page.evaluate(() => ({ who: document.querySelector('input[name="new-meeting-who"]:checked').value, name: document.querySelector('#new-meeting-name').value }));
  await button(page, 'New company meeting').click();
  await page.locator('#new-meeting-name').fill('Quiet talk');
  assert.deepEqual(await form(), { who: 'company', name: 'Quiet talk' });
  await button(page, 'New private meeting').click();
  await page.waitForTimeout(150);
  assert.deepEqual(await form(), { who: 'restricted', name: 'Quiet talk' });
  await page.locator('input[name="new-meeting-who"][value="company"]').check();
  await button(page, 'New private meeting').click();
  await page.waitForTimeout(150);
  assert.deepEqual(await form(), { who: 'restricted', name: 'Quiet talk' }, 'the same New again counts too');
  await button(page, 'Settings for Budget talk').click();
  await page.locator('.panel-host').getByRole('button', { name: 'New company meeting', exact: true }).click();
  await page.waitForTimeout(150);
  assert.deepEqual(await form(), { who: 'company', name: 'Budget talk' }, 'a name that comes along is taken');
  assert.equal(await page.locator('#new-meeting').count(), 1);
  assert.deepEqual(errors, []);
});

test('New and the same gear bring their own draft back to the front on a PC', { timeout: 120_000 }, async (t) => {
  const { page, errors } = await open(t, 1000, 'light', 'pc');
  await page.addStyleTag({ content: '.calls-page { width: 320px; }' });
  await show(page);
  const list = page.locator('.calls-section[aria-label="Meetings"]');
  const name = page.locator('#new-meeting-name');
  const start = page.locator('.meeting-time-form input');
  const gear = button(list, 'Settings for Budget talk');
  await button(list, 'New private meeting').click();
  await name.fill('Quiet talk');
  await gear.click();
  await button(page.locator('.meeting-settings .set-row').filter({ has: page.getByText('Time', { exact: true }) }), 'Change').click();
  await start.fill('2035-02-05T14:30');
  assert.equal(await name.isVisible(), false);
  await button(list, 'New private meeting').click(); // same group as before
  await name.waitFor({ timeout: 3_000 });
  assert.equal(await name.inputValue(), 'Quiet talk');
  assert.equal(await page.locator('input[name="new-meeting-who"]:checked').inputValue(), 'restricted');
  await gear.click();
  await start.waitFor({ timeout: 3_000 });
  assert.equal(await start.inputValue(), '2035-02-05T14:30');
  await button(list, 'New company meeting').click();
  await name.waitFor({ timeout: 3_000 });
  await page.locator('input[name="new-meeting-who"][value="company"]:checked').waitFor();
  assert.equal(await name.inputValue(), 'Quiet talk');
  assert.ok(await name.evaluate((field) => document.activeElement === field));
  if (shots) await page.screenshot({ path: path.join(shots, 'draft-pc-new-again.png'), animations: 'disabled' });
  await page.keyboard.press('Escape');
  await name.waitFor({ state: 'detached', timeout: 3_000 });
  await start.waitFor({ timeout: 3_000 });
  assert.equal(await start.inputValue(), '2035-02-05T14:30', 'Escape closed only the form in front');
  if (shots) await page.screenshot({ path: path.join(shots, 'draft-pc-settings-again.png'), animations: 'disabled' });
  assert.deepEqual(errors, []);
});

// The picker is a native button inside Chromium's shadow tree. Measuring only the input misses
// the case where the picker keeps its place by covering the last digit or the AM/PM field.
async function startGeometry(page, cdp) {
  const field = page.locator('.meeting-time-form input');
  const controls = await field.evaluate((input) => {
    const form = input.form;
    const natural = input.cloneNode();
    natural.style.cssText = 'visibility:hidden;position:absolute;inset:0 auto auto 0;width:max-content;max-width:none';
    form.append(natural);
    const fits = input.offsetWidth >= natural.offsetWidth;
    natural.remove();
    const rect = (element) => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return { x, y, width, height };
    };
    return { fits, start: rect(input), save: rect(form.querySelector('[type=submit]')), length: rect(form.querySelector('select')) };
  });
  assert.ok(controls.fits, 'Start fits its native value and picker: ' + JSON.stringify(controls));
  assert.ok(controls.start.y + controls.start.height <= controls.length.y, 'Length never competes for the same row');
  const { root } = await cdp.send('DOM.getDocument');
  const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: '.meeting-time-form input' });
  const { node } = await cdp.send('DOM.describeNode', { nodeId, depth: -1, pierce: true });
  const nodes = (root) => [root, ...(root.children ?? []).flatMap(nodes)];
  const picker = node.shadowRoots.flatMap(nodes).find((n) => n.attributes?.some((v) => /^(?:picker|-webkit-calendar-picker-indicator)$/.test(v)));
  assert.ok(picker, 'native calendar button');
  const { model } = await cdp.send('DOM.getBoxModel', { backendNodeId: picker.backendNodeId });
  return { ...controls, calendar: model.border };
}

for (const [frame, width] of [['pc', 1000], ['phone', 320]]) {
  test('the whole start time fits without moving the buttons on ' + frame, { timeout: 120_000 }, async (t) => {
    const { page, errors } = await open(t, width, 'light', frame);
    // Supply the desktop shell variable absent in this standalone fixture. Test the narrowest real side panel.
    if (frame === 'pc') await page.addStyleTag({ content: ':root { --pane-size: 360px; } .calls-page { width: 320px; }' });
    await show(page, { settingsOf: 'm-budget' });
    await button(page.locator('.meeting-settings .set-row').filter({ has: page.getByText('Time', { exact: true }) }), 'Change').click();
    const form = page.locator('.meeting-time-form');
    const start = form.locator('input');
    const cdp = await page.context().newCDPSession(page);
    await start.fill('');
    await start.blur();
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const empty = await startGeometry(page, cdp);
    await start.focus();
    assert.deepEqual(await startGeometry(page, cdp), empty, 'empty and focused');
    await start.fill('2035-02-05T14:37');
    assert.deepEqual(await startGeometry(page, cdp), empty, 'filled and focused');
    await start.blur();
    assert.deepEqual(await startGeometry(page, cdp), empty, 'filled');
    if (shots) await page.screenshot({ path: path.join(shots, 'start-time-' + frame + '.png'), animations: 'disabled' });
    const at = await start.evaluate((field) => new Date(field.value).getTime());
    await button(form, 'Save').click();
    await start.waitFor({ state: 'detached' });
    const updates = await page.evaluate(() => window.rpcCalls.filter(({ method }) => method === 'chats.update').map(({ params }) => [params.id, params.when]));
    assert.deepEqual(updates, [['m-budget', { start: at, end: at + 30 * 60_000 }]]);
    assert.deepEqual(errors, []);
  });
}

test('New is a finger high on a phone', { timeout: 120_000 }, async (t) => {
  const { page } = await open(t, 360);
  await show(page);
  for (const name of ['New company meeting', 'New private meeting']) {
    const high = await button(page, name).evaluate((one) => {
      const box = one.getBoundingClientRect();
      let hits = 0;
      for (let y = box.top - 40; y < box.bottom + 40; y += 0.5) if (one.contains(document.elementFromPoint(box.left + box.width / 2, y))) hits += 1;
      return hits / 2;
    });
    assert.ok(high >= 44, `${name}: ${high} px`);
  }
});

test('an empty group says in full who can see its meetings', { timeout: 120_000 }, async (t) => {
  for (const [frame, width, large] of [['pc', 320, false], ['pc', 320, true], ['phone', 360, false], ['phone', 360, true]]) {
    const { page } = await open(t, width, 'light', frame);
    if (large) await largestText(page);
    await show(page, { ids: [] });
    const cut = await page.locator('.meeting-first .calls-words, .meeting-first .calls-words *').evaluateAll((all) => all
      .filter((one) => one.scrollWidth > one.clientWidth + 1 || one.scrollHeight > one.clientHeight + 1).map((one) => one.textContent));
    assert.deepEqual(cut, [], `${frame} ${width}${large ? ', largest text' : ''}`);
  }
});

test('an empty group offers its first meeting', { timeout: 120_000 }, async (t) => {
  const { page } = await open(t, 360);
  const chosen = () => page.locator('input[name="new-meeting-who"]:checked').inputValue();
  for (const [name, kind] of [[/^Create a company meeting/, 'company'], [/^Create your own meeting/, 'restricted']]) {
    await show(page, { ids: [] });
    assert.deepEqual(await page.locator('.meetings h3').allInnerTexts(), ['Company', 'Yours']);
    assert.equal(await page.getByRole('button', { name: /^New (company|private) meeting$/ }).count(), 0, 'one way in, not two');
    await page.getByRole('button', { name }).click();
    assert.equal(await chosen(), kind);
  }
});

test('a private meeting moves to the company after a look and a yes', { timeout: 120_000 }, async (t) => {
  const { page, errors } = await open(t, 360);
  await show(page, { settingsOf: 'm-ideas' });
  await button(page, 'Move to company').click();
  await page.getByText(/Everyone in the company will see “Ideas for spring”.*Entry: Ask to join\. The host must approve requests\./).waitFor();
  assert.deepEqual((await calls(page, 'chats.roomVisibility')).map((one) => one.action), ['review'], 'the first tap changes nothing');
  await button(page, 'Cancel').click();
  await page.evaluate(() => { window.fixture.entry = 'open'; });
  await button(page, 'Move to company').click();
  await page.getByText(/Entry: Join directly\. No approval is needed\./).waitFor();
  await button(page, 'Yes, move to company').click();
  await page.waitForFunction(() => window.rpcCalls.filter((call) => call.method === 'chats.roomVisibility').length === 3);
  assert.deepEqual((await calls(page, 'chats.roomVisibility')).at(-1), { id: 'm-ideas', chatRef: 'ref-m-ideas', action: 'company', revision: 'r2' });
  assert.deepEqual(errors, []);
});

test('where it can\'t move, a new company meeting with the same name is one tap away', { timeout: 120_000 }, async (t) => {
  const { page } = await open(t, 360);
  const offered = async (name) => {
    await button(page, 'New company meeting').last().click();
    await page.locator('#new-meeting').waitFor();
    assert.equal(await page.locator('#new-meeting-name').inputValue(), name);
    assert.equal(await page.locator('input[name="new-meeting-who"]:checked').inputValue(), 'company');
    assert.equal(await page.evaluate(() => window.where().settings), undefined, 'the settings are closed');
  };
  await show(page, { settingsOf: 'm-budget' });
  assert.equal(await button(page, 'Move to company').count(), 0, 'its history stays private');
  await offered('Budget talk');
  assert.deepEqual(await calls(page, 'chats.roomVisibility'), []);
  await show(page, { settingsOf: 'm-ideas', refuse: 'This meeting is already used on another PC.' });
  await button(page, 'Move to company').click();
  await page.getByText('This meeting is already used on another PC.').waitFor();
  await offered('Ideas for spring');
});
