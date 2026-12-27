// Owns: profile/day UI gates against real session.info rules. Never: browser, live account or changed production settings.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { sessionInfo } from '../../../src/runtime/rpc/handlers/session.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { canEditOwnerSettings, canUploadOwnerPhoto, session } from '../../../src/ui/lib/session.ts';

test('profile/day UI follows owner, secure paired device and colleague boundaries', () => {
  const table = createHandlerTable();
  const device: ClientScope = { kind: 'device', deviceId: 'dev_mobile', secure: true };
  const cases: Array<[ClientScope, boolean]> = [
    [{ kind: 'owner' }, true], [device, true],
    [{ ...device, secure: false }, false],
    [{ kind: 'person', personId: 'per_mobile', deviceId: 'dev_person', tokenId: 'token_mobile', secure: true }, false],
  ];
  try {
    session.value = null;
    assert.equal(canEditOwnerSettings(), false, 'unloaded phone does not assume owner');
    for (const [scope, expected] of cases) {
      session.value = sessionInfo(table, scope);
      assert.equal(canEditOwnerSettings(), expected, JSON.stringify(scope));
    }
  } finally { session.value = null; }
});

test('both settings views use the gate; host-window controls keep their desktop bridge', () => {
  for (const name of ['PersonPrefs.tsx', 'calendar-sources.tsx']) {
    const source = readFileSync(new URL(`../../../src/ui/settings/${name}`, import.meta.url), 'utf8');
    assert.ok(source.includes('const locked = !canEditOwnerSettings()'), name);
    assert.ok(source.includes('settingsLockNote()'), name);
    assert.ok(source.includes('disabled={locked}'), name);
  }
  // The own name is a field only with the right to change it (the profile menu's account view; no Profile page, 27.12.2026).
  const account = readFileSync(new URL('../../../src/ui/shell/AccountView.tsx', import.meta.url), 'utf8');
  assert.match(account, /if \(!canEditOwnerSettings\(\)\) return <><span class="profile-name">/);
  // Owner 12.11.: my secure phone changes the PC's login/tray behaviour too – since 19.12. on a page of its own, "Your PC"; a locked phone does not see them.
  const pc = readFileSync(new URL('../../../src/ui/settings/PcBehavior.tsx', import.meta.url), 'utf8');
  for (const key of ['openAtLogin', 'keepPcAwake', 'wakeForWork']) {
    const row = pc.slice(0, pc.indexOf(`setPrefs({ ${key} })`));
    assert.match(row.slice(row.lastIndexOf('      {mine && ')), /^      \{mine && [^\n]*\(\n        <Row /, `${key} shows on the PC or an authorised phone`);
  }
});

test('photo change needs profile authority plus small and chunked upload methods; removal does not', () => {
  const table = createHandlerTable();
  const device: ClientScope = { kind: 'device', deviceId: 'dev_photo', secure: true };
  try {
    session.value = sessionInfo(table, device);
    assert.equal(canEditOwnerSettings(), true);
    assert.equal(canUploadOwnerPhoto(), true, 'every paired device holds the upload methods (Einfach-Runde 2)');
    const full = session.value;
    for (const missing of ['files.upload', 'files.uploadChunk']) {
      session.value = { ...full, allowedMethods: full.allowedMethods.filter(method => method !== missing) };
      assert.equal(canUploadOwnerPhoto(), false, missing);
    }
    for (const scope of [
      { ...device, secure: false } as ClientScope,
      { kind: 'person', personId: 'per_photo', deviceId: 'dev_other', tokenId: 'tok_photo', secure: true } as ClientScope,
    ]) { session.value = sessionInfo(table, scope); assert.equal(canUploadOwnerPhoto(), false); }
    session.value = sessionInfo(table, { kind: 'owner' });
    assert.equal(canUploadOwnerPhoto(), true);
    const source = readFileSync(new URL('../../../src/ui/settings/own-profile.tsx', import.meta.url), 'utf8');
    assert.ok(source.includes('...(canUploadOwnerPhoto() ? { change: pick } : {})'));
    assert.ok(source.includes('if (!canUploadOwnerPhoto()) return;'));
    assert.ok(source.includes('...(canEditOwnerSettings() ? { clear: '), 'remove only needs profile authority');
    assert.ok(source.includes('Uploading a picture needs file access'));
  } finally { session.value = null; }
});
