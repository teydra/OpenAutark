// Both Settings and repair can confirm a restore. Only Settings has a full runtime with a WebSocket.
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { unchanged } from '../../unit/db/replacement-refusal.ts';

export const refusal = 'Replacement disabled until exclusive access by all clients is verified.';

// A runtime restart can leave the window open. Watch the same lifecycle events the renderer sees.
export async function watchRuntime(page) {
  const events = await page.evaluateHandle(() => {
    const states = [];
    const stop = window.workforce.onRuntime(({ state }) => { states.push(state); });
    return { states, stop };
  });
  return async () => {
    const states = await events.evaluate(({ states, stop }) => { stop(); return states; });
    await events.dispose();
    assert.deepEqual(states, [], 'no runtime restart');
  };
}

export function assertNoReplacement(profile) {
  assert.deepEqual(readdirSync(profile).filter(name => /^(restore-|before-restore-|before-repair-)/.test(name)), []);
  assert.ok(!existsSync(path.join(path.dirname(profile), `.${path.basename(profile)}.workforce-replacing`)));
}

export async function checkSettingsRestore(page, profile, folder) {
  const row = page.locator('#settings-about .set-row', { has: page.locator('.set-row-label', { hasText: /^Restore$/ }) });
  await row.waitFor({ timeout: 20_000 });
  const input = row.locator('input[aria-label="Backup folder"]');
  const restore = row.getByRole('button', { name: 'Restore', exact: true });
  const checkBackup = unchanged(folder);
  const checkRuntime = await watchRuntime(page);
  await input.fill(folder);
  await restore.click();
  await page.locator('dialog[open] .dialog-actions button', { hasText: 'Restore' }).click();
  await page.locator('.status-note.tone-error', { hasText: refusal }).waitFor({ timeout: 20_000 });
  assert.equal(await input.inputValue(), folder);
  assert.equal(await restore.isEnabled(), true);
  assert.equal(await row.getByRole('button', { name: 'Restart now' }).count(), 0);
  assert.doesNotMatch(await row.locator('.set-row-hint').textContent(), /^Ready:/);
  assertNoReplacement(profile);
  checkBackup();
  await checkRuntime();
  return row;
}
