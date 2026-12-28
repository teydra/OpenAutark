// 2.1.189 (owner, "Step 17 minutes": working or stuck?): a step that waits says what it waits for and since when, in
// words a person understands – in the real window, over the scripted fake engine:
//  1. a command in the background with a why, waited on: the chat's live line, the Activity page; the wait ends, the
//     line goes, and the command's end wakes the agent with nobody writing;
//  2. the same without a why: the words come from the command, never its bare id.
// The moved command and the waiting part are in wait-line-go-window.test.mjs; both share lib/wait-line.mjs (how a look
// works). Two files because the waits are real ones: apart, they run side by side.
// Run: node --test --import ./test/ui/lib/env.mjs test/ui/wait-line-window.test.mjs (SCREENSHOTS=<dir> keeps the pictures).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { exec, openWaitWindow, PHONE, SIZES, WIDE } from './lib/wait-line.mjs';

const skip = process.platform === 'win32' && 'its commands (sh, sleep) are for Linux and macOS';

test('a waiting step says what it waits for and since when', { timeout: 900_000, skip }, async (t) => {
  const {
    profile, page, errors, problems, looks, openChat, openActivity, newChat, send, wakesOf, commandId, quiet, woken,
    waitingLine, checkLine, checkNow, checkStep, barGone,
  } = await openWaitWindow(t, 'wait-99-at-the-end.png');

  // ---- 1. A command with a why, waited on. The wait ends well before the command: only then its end wakes the agent.
  const login = await newChat('Login fix');
  await openChat(login);
  assert.equal(await page.locator('.work-view').count(), 0, 'nobody works: no line');
  await send(login, `Start the checks. ${exec({ command: 'sleep 125 && echo ok', background: true, why: 'Waits for the checks of the login fix' })}`);
  const first = await commandId(login, /Started in the background as (bg_[0-9a-f]{8})/, 'the command starts in the background');
  const startedAt = Date.now();
  await quiet(login, 'the turn that started the command ends');
  await send(login, `Wait a little. ${exec({ wait: first.id, seconds: 75 })}`);
  await waitingLine('a wait with a why');
  const loginWords = 'Waiting for the checks of the login fix';
  await looks('wait-01-line', SIZES, checkLine(loginWords, 'Waiting for the c'));
  await openActivity();
  await checkStep(loginWords, 'while it waits');
  await checkStep('Started a wait for the checks of the login fix', 'the turn that left the command in the background');
  await looks('wait-02-activity', SIZES, checkNow(loginWords, 'Waiting for the checks'));
  await openChat(login);
  assert.equal(await page.locator('.work-say', { hasText: loginWords }).count(), 1, `the wait lasts for all looks (${Math.round((Date.now() - startedAt) / 1000)} s after the command began; the runner was too slow if not)`);
  await barGone('the wait is over', 90_000);
  await quiet(login, 'the turn that waited ends');
  assert.equal((await wakesOf(login)).length, 0, 'the command still runs when the wait is over (else the next step proves nothing)');
  await openActivity();
  await page.locator('.activity-now', { hasText: 'Not working right now.' }).waitFor({ timeout: 10_000 });
  await checkStep('Waited for the checks of the login fix', 'after the wait');
  await woken(login, 'the end of the command wakes the agent, with no message from anyone', 120_000);

  // ---- 2. Without a why the words come from the command.
  const script = path.join(profile, 'check-login.sh');
  await writeFile(script, 'sleep 50\necho ok\n');
  const plain = await newChat('Login check');
  await openChat(plain);
  await send(plain, `Start the script. ${exec({ command: `sh "${script}"`, background: true })}`);
  const second = await commandId(plain, /Started in the background as (bg_[0-9a-f]{8})/, 'the script starts in the background');
  await quiet(plain, 'the turn that started the script ends');
  await send(plain, `Wait for it. ${exec({ wait: second.id, seconds: 120 })}`);
  await waitingLine('a wait without a why');
  const scriptWords = 'Waiting for the script check-login.sh';
  await looks('wait-03-no-why', [WIDE, PHONE], checkLine(scriptWords, 'Waiting for some', 'Waiting for something to finish'));
  await openActivity();
  await checkStep(scriptWords, 'while it waits without a why');
  await looks('wait-04-no-why-activity', [WIDE], checkNow(scriptWords, scriptWords));
  await openChat(plain);
  await barGone('the script ended', 90_000); // the wait would last 120 s: the line goes with the command, not with the clock

  const relevant = errors.filter((error) => !/Autofill|DevTools|Electron Security Warning/i.test(error));
  assert.deepEqual({ problems, errors: relevant }, { problems: [], errors: [] }, 'every look shows what it should, with no renderer errors');
});
