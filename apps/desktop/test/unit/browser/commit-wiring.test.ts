// Browser-Ask steps 2–3 (Konrad 05.12.2026): browser.act / browser.batch hold a step that could send, post or pay when the person's
// switch for it says Ask – whatever the agent marked – through the real security gate and its normal card; in an agent's own
// browser (Playwright fakes) and in the person's browser (a fake host op, its driver tested in main/side-driver-commit.test.ts).
// Cases per browser: ask before any click · approval → one click · decline → nothing runs, one clear sentence · a "once" fits
// only the same text · "type, then Send" in order · the element changed after the consent (own browser) · Trust AI (all open,
// also with an old Ask stored – CEO 21.12.2026): no read, no gate · navigation and search never ask · Secure mode keeps its
// money lock, a fee box and an unclear step in a payment form included.
// Owns: these assertions and the rig. Never: a real page, a real card or personal data – all texts are synthetic.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { agent, harness } from '../chat/harness.ts';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { Security } from '../../../src/runtime/security/service.ts';
import { securityDefaults } from '../../../src/shared/model/security-settings.ts';
import { browserTools } from '../../../src/runtime/browser/tools.ts';
import { commitAsks, mayCommit } from '../../../src/runtime/browser/commit-gate.ts';
import { classifyBrowserCommit, commitSwitchOf } from '../../../src/runtime/browser/commit-classify.ts';
import type { ToolContext, ToolDef } from '../../../src/runtime/tools/types.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { TargetRead } from '../../../src/shared/model/commit-target.ts';
import type { SideActStep, SideBrowserCall, SideBrowserResult } from '../../../src/shared/model/side-browser.ts';
import { cleanupB055, ScriptPage, scriptBrowser, textOf, toolCtx } from './b055-fakes.ts';

after(cleanupB055);

const MAIL = 'https://mail.example/compose';
const SEND: TargetRead = { role: 'button', name: 'Send', url: MAIL, inForm: true, formHasText: true, formHasPayment: false, textHash: 'hash-a', preview: 'Hello team, the offer is attached.' };
const PAY: TargetRead = { role: 'button', name: 'Place order', url: 'https://shop.example/checkout', inForm: true, formHasText: false, formHasPayment: true, textHash: '', preview: '' };
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Place = 'own' | 'side';
type Switches = Partial<Record<'message' | 'publish' | 'money', 'yes' | 'ask'>>;

/**
 * One agent in the real security service on a fake browser: `events` is the order of what happened (read, answer, click …).
 * `switches` without a mode: Secure mode with every other switch open – since 21.12.2026 only Secure asks (CEO: "Da gibt's kein
 * Allow Once, da gibt's immer erlauben"); `mode: 'trust'` with switches: a Trust AI section that still stores an old Ask.
 */
async function rig(place: Place, options: { switches?: Switches; mode?: 'trust' | 'secure'; waitMs?: number; read?: TargetRead | null } = {}) {
  const h = harness();
  const settings = new SettingsStore({ db: h.db, bus: h.bus, clock: h.clock, env: { locale: 'en-US', timezone: 'UTC' } });
  const mode = options.mode ?? (options.switches ? 'secure' : 'trust');
  const base = options.mode === 'secure' ? securityDefaults('secure') : { ...securityDefaults('trust'), mode };
  settings.update({ profile: { name: 'Mia' }, security: { ...base, ...options.switches } } as never);
  h.org.add(agent('ag_ada', 'Ada'));
  const chat = h.chats.create({ agentIds: ['ag_ada'], createdBy: 'human' });
  const events: string[] = [];
  const acts: SideActStep[][] = [];
  const state = { read: options.read === undefined ? SEND : options.read, textHash: undefined as string | undefined, reads: 0 };
  const current = (): TargetRead | null => (state.read && state.textHash !== undefined ? { ...state.read, textHash: state.textHash } : state.read);
  const side = async (call: SideBrowserCall): Promise<SideBrowserResult> => {
    if (call.action === 'describe') { events.push('read'); state.reads++; return { ok: true, tab: 'web-1', url: MAIL, target: current() }; }
    if (call.action === 'act') {
      acts.push(call.steps!);
      for (const step of call.steps!) events.push(step.action);
      return { ok: true, tab: 'web-1', url: MAIL, title: 'Compose', changes: 'No visible changes.', done: call.steps!.length };
    }
    return { ok: true, tab: 'web-1', url: MAIL, title: 'Compose', text: '- button "Send" [ref=s5]' };
  };
  const t = toolCtx({ conversationId: chat.id, side });
  const services = Object.assign(h.services, { settings, host: t.services.host, pointers: t.services.pointers, secrets: t.services.secrets }) as unknown as RuntimeServices;
  services.paths = { data: path.join(os.tmpdir(), 'wf-commit-data'), workspace: path.join(os.tmpdir(), 'wf-commit-work'), resources: path.join(os.tmpdir(), 'wf-commit-res'), temp: path.join(os.tmpdir(), 'wf-commit-tmp') } as RuntimeServices['paths'];
  const sec = new Security({ services: () => services, waitMs: options.waitMs ?? 5_000 });
  services.security = sec;
  const ctx = { ...t.ctx, services } as ToolContext;
  const rigBrowser = scriptBrowser();
  const tools: ToolDef[] = browserTools(rigBrowser.browser);
  const tool = (name: string) => tools.find((entry) => entry.name === name)!;
  if (place === 'own') await tool('browser.open').run({ url: MAIL, where: 'own' }, ctx); // the page exists once it was opened
  const page = place === 'own' ? rigBrowser.page() : new ScriptPage();
  page.onAction = (_selector, name) => { events.push(name); };
  page.onLocatorEvaluate = () => { events.push('read'); state.reads++; return current(); };
  page.onEvaluate = async (expression) => { if (!expression.includes('const sha256')) return expression; events.push('read'); state.reads++; return current(); }; // a key press reads the focused element
  for (const ref of ['e2', 'e3']) page.boxes.set(`aria-ref=${ref}`, { x: 10, y: 10, width: 80, height: 20 });
  const ref = place === 'own' ? 'e2' : 's5';
  const box = place === 'own' ? 'e3' : 's6';
  return {
    sec, ctx, events, acts, state, page, t, ref, box, clicks: () => events.filter((event) => event === 'click').length,
    run: async (steps: Array<Record<string, unknown>>) => {
      events.length = 0;
      state.reads = 0;
      const out = await tool('browser.act').run({ steps, where: place === 'own' ? 'own' : 'chat', motion: 'instant' }, ctx);
      return { out, text: textOf(out) };
    },
    /** Waits for the card, writes `answered` into the order and answers it. */
    async answer(how: 'once' | 'decline'): Promise<{ summary: string; capability: string }> {
      for (let n = 0; n < 400; n++) {
        const [request] = sec.requests();
        if (request) { events.push('answer'); const seen = { summary: request.summary, capability: request.capability }; sec.answer(request.id, how); return seen; }
        await sleep(5);
      }
      throw new Error('nobody asked');
    },
  };
}

for (const place of ['own', 'side'] as const) {
  const where = place === 'own' ? "agent's own browser" : "person's browser";

  test(`${where}: a send click without the agent's mark asks first, and the click comes only after the approval – exactly once`, async () => {
    const r = await rig(place, { switches: { message: 'ask' } });
    const done = r.run([{ action: 'click', ref: r.ref }]);
    const card = await r.answer('once');
    const { text, out } = await done;
    assert.equal(card.capability, 'message');
    assert.match(card.summary, /^Browser on mail\.example: click "Send" would send a message/);
    assert.match(card.summary, /text: "Hello team, the offer is attached\."/, 'the card shows what is sent');
    assert.ok(!out.isError, text);
    assert.match(text, /done/);
    assert.equal(r.clicks(), 1);
    assert.ok(r.events.indexOf('read') < r.events.indexOf('answer'), 'the step was described before the person was asked');
    assert.ok(r.events.indexOf('answer') < r.events.indexOf('click'), 'no click before the approval');
    if (place === 'side') assert.deepEqual(r.acts.flat().map((step) => step.expect), [{ role: 'button', name: 'Send' }], 'the driver gets what was agreed to');
  });

  test(`${where}: a decline runs nothing, and the answer says plainly that it was not executed and the person did not agree`, async () => {
    const r = await rig(place, { switches: { message: 'ask' } });
    const done = r.run([{ action: 'click', ref: r.ref }]);
    await r.answer('decline');
    const { text, out } = await done;
    assert.equal(r.clicks(), 0);
    assert.equal(out.isError, true);
    assert.match(text, /BLOCKED – not executed\./);
    assert.match(text, /Mia declined "Browser on mail\.example: click "Send" would send a message/);
    assert.match(text, /Nothing of this step happened/);
    assert.equal(r.acts.length, 0, 'not even a call that clicks');
  });

  test(`${where}: a drawing – every stroke that presses is asked like a click; declining the second leaves the first drawn and says so`, async () => {
    const r = await rig(place, { switches: { message: 'ask' } });
    const done = r.run([{ action: 'draw', value: '20,20\nz 100\n30,30' }]);
    await r.answer('once');
    await r.answer('decline');
    const { text } = await done;
    const pressed = place === 'own' ? 'down' : 'draw';
    assert.equal(r.events.filter((event) => event === pressed).length, 1);
    assert.ok(r.events.indexOf('answer') < r.events.indexOf(pressed), 'nothing pressed before the approval');
    assert.match(text, /Stopped after 1 of 2 strokes \(those are drawn\)\. The next one: BLOCKED/);
  });

  test(`${where}: type text, then Send – the text goes in, then the step is described, asked and clicked; a decline keeps the text in and names the step that did not run`, async () => {
    const r = await rig(place, { switches: { message: 'ask' } });
    const ok = r.run([{ action: 'type', ref: r.box, value: 'Hello' }, { action: 'click', ref: r.ref }, { action: 'click', ref: r.ref }]);
    await r.answer('once');
    // the third step is a second click on Send: it asks again, the earlier "once" was used up
    await r.answer('decline');
    const { text } = await ok;
    assert.deepEqual(r.events.filter((event) => ['type', 'read', 'answer', 'click'].includes(event)).slice(0, 3), ['type', 'read', 'answer'], 'type ran before the first step was described');
    assert.equal(r.clicks(), 1, 'the declined second click never ran');
    assert.match(text, /Batch: 2 of 3 steps done – step 3 \(click [^)]*\) failed: BLOCKED – not executed\./);
    assert.ok(r.events.indexOf('type') < r.events.indexOf('click'));
  });

  test(`${where}: a "once" fits only the text it was given for – a changed text is a new question, the same text goes through once`, async () => {
    const r = await rig(place, { switches: { message: 'ask' }, waitMs: 40 });
    r.state.textHash = 'hash-a';
    const first = await r.run([{ action: 'click', ref: r.ref }]);
    assert.match(first.text, /BLOCKED – not executed\./, 'nobody answered in time: it did not run');
    assert.equal(r.clicks(), 0);
    const [asked] = r.sec.requests();
    r.sec.answer(asked!.id, 'once'); // the person's "once" arrives late
    r.state.textHash = 'hash-b';
    const changed = await r.run([{ action: 'click', ref: r.ref }]);
    assert.equal(r.clicks(), 0, 'the text changed: the old consent does not count');
    assert.match(changed.text, /BLOCKED – not executed\./);
    assert.equal(r.sec.requests().length, 1, 'a question of its own for the new text');
    r.state.textHash = 'hash-a';
    const same = await r.run([{ action: 'click', ref: r.ref }]);
    assert.equal(r.clicks(), 1, 'the same text goes through on the late "once"');
    assert.ok(!same.out.isError);
    const again = await r.run([{ action: 'click', ref: r.ref }]);
    assert.equal(r.clicks(), 0, 'and only once');
    assert.match(again.text, /BLOCKED – not executed\./);
  });

  test(`${where}: Trust AI – a send step is neither read nor asked, the click as before`, async () => {
    const r = await rig(place);
    const { text } = await r.run([{ action: 'type', ref: r.box, value: 'Hello\nworld' }, { action: 'click', ref: r.ref }, { action: 'press', key: 'Enter' }]);
    assert.equal(r.sec.requests().length, 0);
    assert.equal(r.clicks(), 1);
    assert.equal(r.state.reads, 0, 'nothing to decide, so nothing is read');
    assert.match(text, /3 of 3 steps done/);
    assert.ok(r.acts.flat().every((step) => step.expect === undefined));
  });

  // CEO 21.12.2026 ("Du bist im Trust AI Mode, da gibt's kein einmal erlauben … Das ist automatisch immer erlaubt"): an Ask
  // still stored from Secure mode holds nothing in Trust AI – a send, a post, a pay button and a fee box all just run
  test(`${where}: Trust AI with an old Ask stored on all three switches – send, post, pay and a fee box run, nobody is asked`, async () => {
    const reads: TargetRead[] = [
      SEND,
      { role: 'button', name: 'Post', url: 'https://x.com/compose/post', inForm: true, formHasText: true, textHash: 'p', preview: 'Launch day' },
      PAY,
      { role: 'checkbox', name: 'Ich zahle die Gebühr', url: 'https://verband.example/antrag', inForm: true, formHasText: true, formHasPayment: false, textHash: '', preview: '' },
    ];
    for (const read of reads) {
      const r = await rig(place, { mode: 'trust', switches: { message: 'ask', publish: 'ask', money: 'ask' }, waitMs: 20, read });
      const { out, text } = await r.run([{ action: read.role === 'checkbox' ? 'check' : 'click', ref: r.ref, submit: true }]);
      assert.ok(!out.isError, `${read.name}: ${text}`);
      assert.equal(r.sec.requests().length, 0, `${read.name}: nobody was asked`);
      assert.equal(r.state.reads, 0, `${read.name}: not even read`);
    }
  });

  // 20.12.2026 audit: an agent ticked "Ich zahle die Gebühr" (500 € + 1.000 €/Jahr); since 21.12.2026 only Secure mode holds it – for good
  for (const action of ['click', 'check'] as const) {
    test(`${where}: Secure mode – ${action} on a fee box is refused for good; nothing is ticked, nobody asked`, async () => {
      const r = await rig(place, { switches: { message: 'yes', publish: 'yes' }, waitMs: 20, read: { role: 'checkbox', name: 'Ich zahle die Gebühr', url: 'https://verband.example/antrag', inForm: true, formHasText: true, formHasPayment: false, textHash: '', preview: '' } });
      const { text } = await r.run([{ action, ref: r.ref }]);
      assert.match(text, /BLOCKED – not executed\./);
      assert.equal(r.sec.requests().length, 0, 'closed for good: nobody is asked');
      assert.equal(r.events.filter((event) => event === action).length, 0, 'nothing was ticked');
    });
  }

  test(`${where}: a box that agrees to a free membership or the terms does not ask`, async () => {
    for (const name of ['Ich stimme den AGB zu', 'Kostenfreie Mitgliedschaft (Nachwuchs)']) {
      const r = await rig(place, { read: { role: 'checkbox', name, url: 'https://verband.example/antrag', inForm: true, formHasText: true, formHasPayment: false, textHash: '', preview: '' } });
      const { out, text } = await r.run([{ action: 'click', ref: r.ref }]);
      assert.ok(!out.isError, `${name}: ${text}`);
      assert.equal(r.sec.requests().length, 0, name);
      assert.equal(r.clicks(), 1, name);
    }
  });

  test(`${where}: Secure mode – an unclear button in a form with card fields counts as a payment and is refused`, async () => {
    const r = await rig(place, { switches: { message: 'yes', publish: 'yes' }, waitMs: 20, read: { ...PAY, name: 'Continue' } });
    const { text } = await r.run([{ action: 'click', ref: r.ref }]);
    assert.match(text, /BLOCKED – not executed\./);
    assert.match(text, /pay or order/);
    assert.equal(r.sec.requests().length, 0);
    assert.equal(r.clicks(), 0);
  });

  test(`${where}: navigation and search never ask – a link, Enter in a search field, Shift+Enter, a harmless button`, async () => {
    const r = await rig(place, { switches: { message: 'ask', publish: 'ask', money: 'ask' }, waitMs: 20 });
    r.state.read = { role: 'link', name: 'Pricing', url: 'https://shop.example/', inForm: false };
    assert.ok(!(await r.run([{ action: 'click', ref: r.ref }])).out.isError);
    r.state.read = { role: 'searchbox', name: 'Search the shop', url: 'https://shop.example/', inputType: 'search', inForm: true, formHasText: false, textHash: 'x' };
    assert.ok(!(await r.run([{ action: 'press', key: 'Enter' }])).out.isError);
    r.state.read = { ...SEND, role: 'textbox', name: 'Message', focusEditable: true };
    assert.ok(!(await r.run([{ action: 'press', key: 'Shift+Enter' }])).out.isError, 'a new line');
    r.state.read = { role: 'button', name: 'Save draft', url: MAIL, inForm: true, formHasText: true, textHash: 'y' };
    assert.ok(!(await r.run([{ action: 'click', ref: r.ref }])).out.isError);
    assert.equal(r.sec.requests().length, 0, 'nobody was asked');
  });

  test(`${where}: only the switches that are not open count – a post is not asked while only messages are set to Ask`, async () => {
    const r = await rig(place, { switches: { message: 'ask' }, read: { role: 'button', name: 'Post', url: 'https://x.com/compose/post', inForm: true, formHasText: true, textHash: 'p', preview: 'Launch day' } });
    const { text } = await r.run([{ action: 'click', ref: r.ref }]);
    assert.ok(r.events.includes('read'), 'the step was described: one switch is not open');
    assert.equal(r.sec.requests().length, 0);
    assert.equal(r.clicks(), 1, text);
    assert.deepEqual(r.acts.flat().map((step) => step.expect), place === 'side' ? [undefined] : [], 'no consent, so nothing to check at the click');
  });

  test(`${where}: Secure mode keeps its money lock – a pay click is refused for good and nobody is asked`, async () => {
    const r = await rig(place, { mode: 'secure', waitMs: 20, read: PAY });
    const { text, out } = await r.run([{ action: 'click', ref: r.ref }]);
    assert.equal(out.isError, true);
    assert.match(text, /BLOCKED – not executed\./);
    assert.match(text, /closed/i);
    assert.equal(r.sec.requests().length, 0, 'closed for good: nobody is asked');
    assert.equal(r.clicks(), 0);
  });

  test(`${where}: the agent's own submit mark is an extra signal – a button the app reads as harmless still asks when the agent marks it`, async () => {
    const r = await rig(place, { switches: { message: 'ask' }, read: { role: 'button', name: 'Save draft', url: MAIL, inForm: true, formHasText: true, textHash: 'z' } });
    const done = r.run([{ action: 'click', ref: r.ref, submit: true }]);
    const card = await r.answer('decline');
    await done;
    assert.equal(card.capability, 'message');
    assert.equal(r.clicks(), 0);
  });

  test(`${where}: a card never shows a stored secret – the vault's masking runs over the text preview`, async () => {
    const r = await rig(place, { switches: { message: 'ask' }, read: { ...SEND, preview: 'key sk-live-123 is attached' } });
    r.t.services.secrets.redact = (text: string) => text.replaceAll('sk-live-123', 'secret://key_1');
    (r.ctx.services.secrets as { redact(text: string): string }).redact = r.t.services.secrets.redact;
    const done = r.run([{ action: 'click', ref: r.ref }]);
    const card = await r.answer('decline');
    await done;
    assert.match(card.summary, /secret:\/\/key_1/);
    assert.ok(!card.summary.includes('sk-live-123'));
  });

  test(`${where}: a page that cannot be read fails the step closed – nothing is clicked`, async () => {
    const r = await rig(place, { switches: { message: 'ask' } });
    if (place === 'own') r.page.onLocatorEvaluate = () => { throw new Error('Execution context was destroyed'); };
    else r.t.services.host.sideBrowser = async (call: SideBrowserCall) => (call.action === 'describe' ? { ok: false, error: 'The tab is gone.' } : { ok: true, done: call.steps?.length ?? 0, tab: 'web-1', url: MAIL });
    const { out } = await r.run([{ action: 'click', ref: r.ref }]);
    assert.equal(out.isError, true);
    assert.equal(r.clicks(), 0);
    assert.equal(r.sec.requests().length, 0);
  });
}

test("agent's own browser: the element changed between the consent and the click (another name) – the driver refuses, no click", async () => {
  const r = await rig('own', { switches: { message: 'ask' } });
  let reads = 0;
  r.page.onLocatorEvaluate = () => { r.events.push('read'); reads++; return reads === 1 ? SEND : { ...SEND, name: 'Delete draft' }; };
  const done = r.run([{ action: 'click', ref: r.ref }]);
  await r.answer('once');
  const { text, out } = await done;
  assert.equal(r.clicks(), 0, 'no click');
  assert.equal(out.isError, true);
  assert.match(text, /not what the person agreed to any more \(it was "button Send", it is "button Delete draft"\) – nothing was done/);
  assert.equal(reads, 2, 'read once to describe, once right before the click');
});

test("agent's own browser: Enter and a typed line break are checked too – on the focused element, with its role and name", async () => {
  const r = await rig('own', { switches: { message: 'ask' }, read: { ...SEND, role: 'textbox', name: 'Message', inputType: undefined, focusEditable: true, nearbyText: 'Message' } });
  const done = r.run([{ action: 'press', key: 'Control+Enter' }]);
  const card = await r.answer('once');
  await done;
  assert.match(card.summary, /press Control\+Enter/);
  assert.deepEqual(r.page.actions.filter((action) => action.name === 'press').map((action) => [action.selector, action.value]), [['keyboard', 'Control+Enter']]);
  assert.equal(r.events.filter((event) => event === 'read').length, 2, 'the focused element read to describe and again right before the key');
});

test('mayCommit: a click, Enter with or without Control/Meta, and typing a line break – nothing else', () => {
  for (const key of ['Enter', 'NumpadEnter', 'Control+Enter', 'Meta+Enter', 'ctrl+return']) assert.equal(mayCommit({ action: 'press', key }), true, key);
  for (const key of ['Tab', 'Escape', 'Control+A', 'Shift+Enter', 'ArrowDown']) assert.equal(mayCommit({ action: 'press', key }), false, key);
  assert.equal(mayCommit({ action: 'click' }), true);
  assert.equal(mayCommit({ action: 'double_click' }), true);
  assert.equal(mayCommit({ action: 'check' }), true, 'ticking a box can agree to a fee');
  assert.equal(mayCommit({ action: 'type', value: 'a\nb' }), true);
  assert.equal(mayCommit({ action: 'type', value: 'abc' }), false);
  for (const action of ['fill', 'hover', 'scroll', 'select', 'uncheck', 'right_click', 'drag']) assert.equal(mayCommit({ action, value: 'x\ny' }), false, action);
});

test('commitAsks: only where a switch is not open – never in Trust AI, also with an old Ask stored; no security service, nothing to ask', async () => {
  const none = toolCtx().ctx;
  assert.equal(commitAsks(none), false);
  assert.equal(commitAsks((await rig('own')).ctx), false);
  assert.equal(commitAsks((await rig('own', { mode: 'trust', switches: { message: 'ask', publish: 'ask', money: 'ask' } })).ctx), false, 'Trust AI holds nothing');
  assert.equal(commitAsks((await rig('own', { switches: { publish: 'ask' } })).ctx), true);
  assert.equal(commitAsks((await rig('own', { mode: 'secure', switches: { message: 'yes', publish: 'yes' } })).ctx), true, 'Secure mode: money is never open');
});

test('commitSwitchOf: money, publish and message map to their switch; unclear is a public post on social sites and a message elsewhere; none asks nothing', () => {
  assert.equal(commitSwitchOf({ kind: 'money', reason: '' }, MAIL), 'money');
  assert.equal(commitSwitchOf({ kind: 'publish', reason: '' }, MAIL), 'publish');
  assert.equal(commitSwitchOf({ kind: 'message', reason: '' }, MAIL), 'message');
  assert.equal(commitSwitchOf({ kind: 'unclear', reason: '' }, 'https://www.linkedin.com/feed/'), 'publish');
  assert.equal(commitSwitchOf({ kind: 'unclear', reason: '' }, MAIL), 'message');
  assert.equal(commitSwitchOf({ kind: 'none', reason: '' }, MAIL), undefined);
  assert.equal(classifyBrowserCommit({ action: 'click', role: 'button', name: 'Send', url: MAIL, inForm: true, formHasText: true }).kind, 'message');
});
