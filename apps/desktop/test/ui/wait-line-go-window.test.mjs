// 2.1.189: a long wait lets its agent go – and what it waits for stays readable, in the real window, over the scripted
// fake engine:
//  3. a command that ran in the turn moves to the background: the turn ends, the command runs on, its end wakes the agent;
//  4. a part whose turn is over waits for its command: its row (closed and opened), its column on the Activity page and its
//     page say for what and since when.
// The two waits of a whole agent are in wait-line-window.test.mjs; both share lib/wait-line.mjs (how a look works).
// Run: node --test --import ./test/ui/lib/env.mjs test/ui/wait-line-go-window.test.mjs (SCREENSHOTS=<dir> keeps the pictures).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { BARE, exec, openWaitWindow, PHONE, seen, SIZES, until, WIDE } from './lib/wait-line.mjs';

const skip = process.platform === 'win32' && 'its commands (sh, sleep) are for Linux and macOS';

/** An agents.split directive; the parts' own directives are escaped, so the parent does not run them. */
const splitCall = (goal, parts) => `[[tool:agents.split ${JSON.stringify({ goal, parts }).split('[[').join('\\u005b\\u005b').split(']]').join('\\u005d\\u005d')}]]`;

test('a long wait lets its agent go', { timeout: 900_000, skip }, async (t) => {
  const {
    shots, page, rpc, manager, errors, problems, expect, looks, go, openChat, openActivity, newChat, send, results, wakesOf,
    commandId, quiet, woken, waitingLine, checkLine, barGone,
  } = await openWaitWindow(t, 'wait-99-go-at-the-end.png');

  // ---- 3. A command that runs in the turn moves to the background. As a reading command it is held after 15 s
  // (command-kinds.ts); the pause after it keeps the turn alive until the line that moves it is there.
  const move = await newChat('Long read');
  await openChat(move);
  await send(move, `Read it. ${exec({ command: 'echo "$(sleep 80)done"' })} ${exec({ command: 'sleep 25' })}`);
  const held = await commandId(move, /\{wait: "(run_[0-9a-f]{8})"/, 'the reading command goes on past its first 15 s and gets an id', 45_000);
  await send(move, `Go on without it. ${exec({ wait: held.id, background: true })}`);
  await waitingLine('a pause of the turn itself');
  await looks('wait-05-pause', [WIDE], checkLine('Waiting for a pause of 25 s', 'Waiting for a pause'));
  await until(() => results(held.run), (texts) => texts.some((text) => text.includes(`runs on in the background as ${held.id}`)), 'the same turn moves the command to the background', 60_000);
  await barGone('the command moved to the background', 15_000);
  await quiet(move, 'the turn ends right after the move');
  assert.equal((await wakesOf(move)).length, 0, 'the turn is over while the command still runs');
  await woken(move, 'the end of the moved command wakes the agent', 120_000);

  // ---- 4. A part whose turn is over waits for its command. A second part works on, so the chat keeps its line and list.
  const parted = await newChat('App update');
  const GOAL = 'Update the app';
  await openChat(parted);
  await send(parted, `Split it. ${splitCall(GOAL, [
    { title: 'Fetch the app', brief: exec({ command: 'sleep 120 && echo ready', background: true, why: 'Waits for the new version of the app' }), context: 'brief' },
    { title: 'Write the notes', brief: 'Write the notes.\n[[hang:bash]]', context: 'brief' },
  ])}`);
  const group = async () => (await rpc.call('splits.list', { agentId: manager.id })).find((one) => one.goal === GOAL);
  /** A part's runs: how many, and the newest (`agents.runs` lists only an agent's own turns). */
  const partNow = async (id) => { const { split } = await rpc.call('splits.get', { id }); return { runs: split.runs ?? 0, run: split.run }; };
  const parts = await until(group, (one) => one?.splits[0]?.status === 'queued' && one.splits[0].run && one.splits[1]?.status === 'running', 'part 1 ended its turn and waits, part 2 works', 60_000);
  const item = page.locator('.live-bar-item', { has: page.locator('.live-bar-text', { hasText: 'Write the notes' }) });
  await item.waitFor({ timeout: 20_000 });
  const works = await item.locator('.live-bar-dot').evaluate((el) => ({ waiting: el.classList.contains('waiting'), animation: getComputedStyle(el).animationName, still: matchMedia('(prefers-reduced-motion: reduce)').matches }));
  expect(!works.waiting && (works.still || works.animation !== 'none'), `a part that works looks like one that waits: ${JSON.stringify(works)}`);
  const PART = /^Waiting for the new version of the app, since \d{1,2}[:.]\d{2}/;
  const row = item.locator('.live-bar-parts .split-row').nth(0);
  await looks('wait-06-part', SIZES, async (_size, where) => {
    if (await item.locator('.live-bar-caret').getAttribute('aria-expanded') !== 'true') await item.locator('.live-bar-caret').click();
    const head = row.locator('.split-row-head');
    await head.waitFor({ timeout: 10_000 });
    /** The line under the row, as a person sees it: the whole sentence, not one letter cut. */
    const under = async () => {
      const note = row.locator('.split-row-waits');
      await note.waitFor({ timeout: 10_000 });
      await note.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      const text = await page.evaluate(seen, '.live-bar-parts .split-row .split-row-waits');
      expect(PART.test(text ?? '') && text === (await note.innerText()).replace(/\s+/g, ' ').trim(), `${where}: under the row stands "${text}"`);
      return text;
    };
    if (await head.getAttribute('aria-expanded') === 'true') await head.click();
    await row.locator('.split-row-body').waitFor({ state: 'detached', timeout: 10_000 });
    const text = await under(); // closed: nobody clicked the row
    const title = await head.getAttribute('title');
    t.diagnostic(`${where}: "${text}"`);
    expect(/ – Waiting for the new version of the app, since /.test(title ?? ''), `${where}: the closed row's title: "${title}"`);
    await page.screenshot({ path: path.join(shots, `${where.replaceAll(', ', '-')}-closed.png`) });
    await head.click();
    await row.locator('.split-row-body').waitFor({ timeout: 10_000 });
    expect(await under() === text, `${where}: the opened row says something else than the closed one`);
    expect((await row.innerText()).split('Waiting for the new version of the app, since').length === 2, `${where}: the opened row says it more than once`);
    expect(!BARE.test(`${text}\n${title}`), `${where}: a bare id or the old words: "${text}"`);
    const icon = await row.locator('.split-row-head .split-icon').getAttribute('class');
    expect(/\bwaiting\b/.test(icon ?? ''), `${where}: the row's icon is not the waiting one: ${icon}`);
  });
  /** While its command runs, the part's own step says that the wait started, nowhere that it is over. */
  const stillWaits = async (where) => {
    const all = (await page.locator('body').innerText()).replace(/\s+/g, ' ');
    expect(all.includes('Started a wait for the new version of the app') && !all.includes('Waited for the new version'), `${where}: the part's step does not say that its wait only started: "${/.{0,60}the new version of the app.{0,20}/g[Symbol.match](all)?.join(' | ')}"`);
  };
  // The Activity page shows the parts as columns from the start: the sentence stands in part 1's newest column, once.
  await openActivity();
  await looks('wait-07-part-column', [WIDE, PHONE], async (_size, where) => {
    const notes = page.locator('.split-lane .split-lane-waits');
    await notes.first().waitFor({ timeout: 10_000 });
    expect(await notes.count() === 1, `${where}: ${await notes.count()} columns say what part 1 waits for, not one`);
    await notes.first().evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'center' }));
    const text = await page.evaluate(seen, '.split-lane .split-lane-waits');
    t.diagnostic(`${where}: "${text}"`);
    expect(PART.test(text ?? ''), `${where}: the part's column reads "${text}"`);
    await stillWaits(where);
  });
  await go(`#/team/${encodeURIComponent(manager.id)}/split/${encodeURIComponent(parts.splits[0].id)}`, '.split-facts .split-fact-why');
  await looks('wait-08-part-page', [WIDE, PHONE], async (_size, where) => {
    await page.locator('.split-fact-why').first().evaluate((el) => el.scrollIntoView({ block: 'center' }));
    const text = await page.evaluate(seen, '.split-fact-why');
    const status = await page.evaluate(seen, '.split-facts dd');
    expect(status === 'Waiting', `${where}: a part that ran and waits for its command has the status "${status}"`);
    expect(PART.test(text ?? ''), `${where}: the part's page reads "${text}"`);
    await stillWaits(where);
  });
  t.diagnostic(`problems so far: ${JSON.stringify(problems, null, 1)}`); // a later assertion must not hide what the looks found
  assert.equal((await partNow(parts.splits[0].id)).runs, 1, 'part 1 still waits after all looks (else they were too slow)');
  await until(() => partNow(parts.splits[0].id), (part) => part.runs > 1, 'the end of its command brings part 1 back', 150_000);
  // The scripted engine answers with what it was given. It is given the brief again too and so starts the command anew: the
  // part never gets "done" here, a real model goes on instead (test/unit/splits/part-commands.test.ts has that end).
  await until(async () => {
    const { run } = await partNow(parts.splits[0].id);
    return Boolean(run) && JSON.stringify(await rpc.call('runs.items', { runId: run.id })).includes('ended – exit 0');
  }, Boolean, 'part 1 goes on with the end of its command in its input', 60_000);
  await rpc.call('splits.stop', { groupId: parts.id });

  const relevant = errors.filter((error) => !/Autofill|DevTools|Electron Security Warning/i.test(error));
  assert.deepEqual({ problems, errors: relevant }, { problems: [], errors: [] }, 'every look shows what it should, with no renderer errors');
});
