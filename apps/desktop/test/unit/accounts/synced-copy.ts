// A plan home as sync makes it on this PC: recorded as a copy for this company's person, before its folder exists.
// Owns: that fixture. Never: a real company or login.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { claimHome } from '../../../src/runtime/accounts/home-access.ts';
import type { App } from '../../../src/runtime/root/person.ts';

export function syncedCopy(app: App, provider: string, id: string): string {
  const accounts = path.join(app.companies!.dir, 'logins');
  mkdirSync(app.dataDir, { recursive: true });
  writeFileSync(path.join(app.dataDir, '.local-profile.json'), JSON.stringify({ id: 'legacy', storeId: 'legacy' }));
  const home = claimHome(app, accounts, provider, id, true);
  assert.equal(home, path.join(accounts, provider, id));
  return home;
}
