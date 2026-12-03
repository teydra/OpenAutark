// Waiting cards and checklist actions at phone width in the PWA and isolated runtime profile.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { ownPageUrl, startRuntime, MESSAGE_EVENTS } from './lib/runtime-client.mjs';
import { detectChannel } from '../../src/runtime/browser/channel.ts';

function installedChannel() {
  try { return detectChannel(); } catch { return undefined; }
}
const channel = process.env.WORKFORCE_PWA_CHANNEL || installedChannel();

test('Waiting on you and checklist controls fit and work at 390 px', { timeout: 120_000, skip: !channel }, async (t) => {
  const runtime = await startRuntime();
  t.after(() => runtime.stop());
  const rpc = runtime.client;
  const browser = await chromium.launch({ channel, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const manager = (await rpc.call('agents.list')).find((agent) => agent.template === 'manager');
  const chat = await rpc.call('chats.create', { title: 'Waiting card fixture', agentIds: [manager.id] });
  await rpc.call('events.subscribe', { topics: ['chats', 'org', `chat:${chat.id}`] });
  const questions = ['Is the installer signed?', 'Is the phone connected?', 'Are the release notes ready?', 'Can we publish?'];
  const calls = questions.map((why, i) => `[[tool:tasks.add ${JSON.stringify({ title: `Wait ${i + 1}`, waiting: `person: ${why}` })}]]`).join('\n');
  const sent = await rpc.call('messages.send', { conversationId: chat.id, body: calls });
  await rpc.waitFor(MESSAGE_EVENTS, (msg) => msg.conversationId === chat.id && msg.authorId === manager.id
    && msg.seq > sent.seq && msg.state === 'final', 30_000);
  const pending = await rpc.call('tasks.list', { status: ['waiting'] });
  assert.equal(pending.filter((task) => task.waitingOn?.on === 'who').length, questions.length);

  await page.goto(ownPageUrl(runtime)); // identity-sync P5/P8: the profile's own token on loopback (ownPageUrl)
  await page.locator('.mobile-shell').waitFor();
  await page.evaluate(() => { location.hash = '#/tasks'; });
  const view = page.locator('.mobile-shell .tasks-page');
  const waiting = view.getByRole('region', { name: 'Waiting on you' });
  await waiting.waitFor();
  assert.equal(await waiting.locator('.wcard').count(), 3);
  await waiting.getByRole('button', { name: 'See all 4' }).click();
  assert.equal(await waiting.locator('.wcard').count(), 4);
  assert.equal(await page.evaluate(() => innerWidth), 390);
  assert.equal(await waiting.evaluate((el) => el.scrollWidth - el.clientWidth), 0);
  assert.ok(await waiting.getByRole('button').evaluateAll((buttons) => buttons.every((button) => {
    const { width, height } = button.getBoundingClientRect();
    return width >= 44 && height >= 44;
  })));
  const signed = waiting.locator('.wcard', { hasText: questions[0] });
  await signed.getByRole('button', { name: 'Later' }).click();
  await signed.getByText(/Follow up on/).waitFor();
  await signed.getByRole('button', { name: 'Yes, ready' }).click();
  await signed.waitFor({ state: 'detached' });

  const holder = await rpc.call('tasks.create', { title: 'Package the release', plan: ['Upload the installers'] });
  await view.locator('.todo-row', { hasText: holder.title }).locator('.todo-open').click();
  const detail = view;
  const hand = detail.getByRole('combobox', { name: 'Hand over: Upload the installers' });
  await hand.waitFor();
  assert.ok((await hand.boundingBox()).height >= 44);
  await hand.selectOption(manager.id);
  await detail.getByRole('button', { name: /Handed to .*open their task/ }).waitFor();
  const state = await rpc.call('tasks.get', { id: holder.id });
  assert.equal(state.ledger.checklist[0].owner, manager.id);
  assert.ok(state.ledger.checklist[0].taskId);
});



// Mika's S9 pass of 2.12.2026 (0.3.27 Lite): at 390 and 270 dp the detail's head buttons and Done are 44-px targets, the hand-over
// field shows its whole label and, once used, who has the item; words do not break mid-word; a ticked box is checked in the
// accessibility tree; a task shows one count for the work its checklist hands out.
for (const width of [390, 270]) {
  test(`A checklist detail fits and reads right at ${width} px`, { timeout: 120_000, skip: !channel }, async (t) => {
    const runtime = await startRuntime();
    t.after(() => runtime.stop());
    const rpc = runtime.client;
    const browser = await chromium.launch({ channel, headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width, height: 844 }, isMobile: true, hasTouch: true });
    const manager = (await rpc.call('agents.list')).find((agent) => agent.template === 'manager');
    const items = ['Hotel in Lissabon suchen', 'Zugfahrt von Wien nach Porto vergleichen', 'Reiseversicherung prüfen'];
    const holder = await rpc.call('tasks.create', { title: 'Beispielreise planen (nur Test)', plan: items });

    await page.goto(ownPageUrl(runtime));
    await page.locator('.mobile-shell').waitFor();
    await page.evaluate(() => { location.hash = '#/tasks'; });
    const view = page.locator('.mobile-shell .tasks-page');
    await view.locator('.todo-row', { hasText: holder.title }).locator('.todo-open').click();
    const hand = view.getByRole('combobox', { name: `Hand over: ${items[0]}` });
    await hand.waitFor();
    assert.equal(await page.evaluate(() => innerWidth), width);
    assert.equal(await page.evaluate(() => matchMedia('(pointer: coarse)').matches), true);

    const small = async (locator) => locator.evaluateAll((els) => els.map((el) => { const b = el.getBoundingClientRect(); return { name: el.getAttribute('aria-label') ?? el.textContent, w: Math.round(b.width), h: Math.round(b.height) }; }).filter((b) => b.w < 44 || b.h < 44));
    assert.deepEqual(await small(view.locator('.detail-top button')), [], 'Close, More and the parent chip are 44 px');
    assert.deepEqual(await small(view.locator('.w-actions .button')), [], 'Done is 44 px');

    // the field keeps its whole label, the words keep whole
    const fit = await view.locator('.task-plan-hand-over').first().evaluate((select) => {
      const style = getComputedStyle(select);
      const probe = document.createElement('canvas').getContext('2d');
      probe.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const widest = Math.max(...[...select.options].map((option) => probe.measureText(option.textContent).width));
      return { box: select.getBoundingClientRect().width, widest, padding: parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) };
    });
    assert.ok(fit.box >= fit.widest + fit.padding, `the field is ${fit.box} px for a label of ${fit.widest}`);
    const words = await view.locator('.task-plan-text').evaluateAll((els) => els.map((el) => {
      const style = getComputedStyle(el);
      const probe = document.createElement('canvas').getContext('2d');
      probe.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const longest = Math.max(...el.textContent.split(/\s+/).map((word) => probe.measureText(word).width));
      return { text: el.textContent, room: el.getBoundingClientRect().width, longest };
    }));
    for (const word of words) assert.ok(word.room >= word.longest - 1, `"${word.text}" has ${word.room} px for a word of ${word.longest}`);
    assert.equal(await view.evaluate((el) => el.scrollWidth - el.clientWidth), 0);

    // handed over: the field says to whom; one count for the checklist, not a second one for the same part
    await hand.selectOption(manager.id);
    const owner = view.getByRole('button', { name: /Handed to .*open their task/ });
    await owner.waitFor();
    assert.deepEqual(await small(view.locator('.task-plan-owner')), []);
    assert.match(await hand.locator('option').first().textContent(), /^Handed to /);
    assert.equal(await view.locator('.task-plan-summary').count(), 1);
    assert.equal(await view.locator('.quest-done-count').count(), 0, 'the handed-over item is not counted a second time as a part');

    // a ticked box is checked for a screen reader
    const second = view.getByRole('checkbox', { name: items[1] });
    await second.click();
    await view.locator('.task-plan li.done').waitFor();
    assert.match(await view.locator('.task-plan').ariaSnapshot(), /checkbox "Zugfahrt[^"]*" \[checked\]/);
    assert.deepEqual(await small(view.locator('.task-plan label')), []);
  });
}