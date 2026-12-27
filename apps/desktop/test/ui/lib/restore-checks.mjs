// Both Settings and repair can confirm a restore. Only Settings has a full runtime with a WebSocket.
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { IPC } from '../../../src/shared/api/desktop.ts';
import { unchanged } from '../../unit/db/replacement-refusal.ts';

// A test profile has no folder for other companies (main/index.ts), so opening the backup as one is refused there.
export const refusal = 'A backup opens as a new company only in the Autark desktop app.';

// Both Settings fixtures have rendered a new chat. RuntimeHost.receive hands over queued
// ports and publishes 'up' in the same main turn, so this later main turn follows the send.
// On this live document, wait for loading to stop if it hasn't already: window.ts
// calls finishedLoading at did-finish-load and desktop.ts synchronously resends link.status.
// A marker without a state is inert to RuntimeEpochs and travels through the same onRuntime
// listener as both sends. The closing marker drains any statuses queued during the check.
async function runtimeBarrier(page, win, events, marker) {
  await win.evaluate(({ webContents }, [channel, marker]) => {
    const send = () => webContents.send(channel, { restoreBarrier: marker });
    if (marker === 'start' && webContents.isLoading()) webContents.once('did-stop-loading', send);
    else send();
  }, [IPC.runtimeStatus, marker]);
  await page.waitForFunction(([log, marker]) => log.marker === marker, [events, marker], { timeout: 20_000 });
}

// Repair already observed its retry and watches immediately. Settings starts at the opening marker.
export async function watchRuntime(page, app) {
  const win = app && await app.browserWindow(page);
  const events = await page.evaluateHandle((loading) => {
    const log = { states: [], marker: loading ? null : 'start' };
    log.stop = window.workforce.onRuntime(({ state, restoreBarrier }) => {
      if (restoreBarrier === 'start' || restoreBarrier === 'end') { log.marker = restoreBarrier; return; }
      if (log.marker === null && (state === 'starting' || state === 'up')) return;
      log.states.push(state);
    });
    return log;
  }, Boolean(win));
  if (win) await runtimeBarrier(page, win, events, 'start');
  return async () => {
    if (win) await runtimeBarrier(page, win, events, 'end');
    const states = await events.evaluate(({ states, stop }) => { stop(); return states; });
    await events.dispose();
    await win?.dispose();
    assert.deepEqual(states, [], 'no runtime restart');
  };
}

export function assertNoReplacement(profile) {
  assert.deepEqual(readdirSync(profile).filter(name => /^(restore-|before-restore-|before-repair-)/.test(name)), []);
  assert.ok(!existsSync(path.join(path.dirname(profile), `.${path.basename(profile)}.workforce-replacing`)));
}

export async function checkSettingsRestore(app, page, profile, folder) {
  const row = page.locator('#settings-about .set-row', { has: page.locator('.set-row-label', { hasText: /^Restore$/ }) });
  await row.waitFor({ timeout: 20_000 });
  const input = row.locator('input[aria-label="Backup folder"]');
  const restore = row.getByRole('button', { name: 'Restore', exact: true });
  const checkBackup = unchanged(folder);
  const checkRuntime = await watchRuntime(page, app);
  await input.fill(folder);
  await restore.click();
  // The row asks in its own place (controls.tsx useInline): its hint holds the question, its controls Cancel and the yes.
  await row.locator('.set-row-hint', { hasText: 'Open this backup? The backup opens as a new company. This company stays as it is.' }).waitFor({ timeout: 10_000 });
  assert.equal(await row.locator('.set-asking, .danger-fill').count(), 0, 'nothing is destroyed, so nothing is red');
  await row.getByRole('button', { name: 'Open', exact: true }).click();
  await row.locator('.set-note.error', { hasText: refusal }).waitFor({ timeout: 20_000 });
  assert.equal(await input.inputValue(), folder);
  assert.equal(await restore.isEnabled(), true);
  assert.equal(await row.getByRole('button', { name: 'Restart now' }).count(), 0);
  assert.doesNotMatch(await row.locator('.set-row-hint').textContent(), /^Ready:/);
  assertNoReplacement(profile);
  checkBackup();
  return { row, checkRuntime };
}
