// The services the kinds of the version-vector sync read, for the rig's devices (sync-net.ts): a settings store, an
// accounts list and data folders. Each is put on a device's harness before its sync starts again (pc.restart()), so
// syncKinds brings that kind (kinds/index.ts leaves out a kind whose service a runtime lacks).
// Owns: these fakes. Never: a real store, keychain or CLI.

import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Account, AccountLimits } from '../../../src/shared/model/providers.ts';
import type { Settings } from '../../../src/shared/model/system.ts';
import { deepMerge } from '../../../src/runtime/settings/validate.ts';
import { makePc, type Net, type Pc, settle } from './sync-net.ts';

export const RESOURCES = path.resolve(import.meta.dirname, '../../../resources');

/** A settings store on `pc` like the real one: a patch is merged in and announced. */
export function withSettings(pc: Pc, initial: Record<string, unknown>): { current: Settings } {
  const store = { current: initial as unknown as Settings };
  Object.assign(pc.h.services, {
    settings: { get: () => store.current, update: (patch: unknown) => { store.current = deepMerge(store.current, patch); pc.h.bus.emit('settings.updated', store.current); return store.current; } },
  });
  return store;
}

export type SettingsPc = Pc & { store: { current: Settings } };

/** A device with a settings store, its sync started again so the settings kind is on. */
export function withStore(net: Net, id: string, settings: Record<string, unknown>): SettingsPc {
  const pc = makePc(net, id);
  const store = withSettings(pc, settings);
  pc.restart();
  return Object.assign(pc, { store });
}
/** A settings edit on `pc`, `later` ms after now (any keys: the fake store takes them like the real one's patch). */
export const edit = (pc: SettingsPc, patch: Record<string, unknown>, later = 1) => { pc.h.clock.advance(later); pc.h.services.settings.update(patch as never); };
export const settled = async () => { for (let i = 0; i < 4; i++) await settle(); };
/** A unit as `from` would send it (its stamp `c`, its time `later` ms after now). */
export const unit = (from: Pc, name: string, value: unknown, c: number, later: number) => ({ k: 'settings', id: name, l: c, by: from.id, at: from.h.clock.now() + later, s: { value } });
export const send = (to: Pc, from: Pc, rows: unknown[]) => to.sync.receive(rows, from.id);
/** What `pc` holds of a unit (what goes on from it). */
export const heldOf = async (pc: Pc, name: string) => (await pc.sync.core.kinds.get('settings')!.read(name))?.value;

export const plan = (id: string, extra: Partial<Account> = {}): Account => ({
  id, provider: 'codex', label: 'Codex', auth: 'cli', state: 'ok', priority: 0, enabled: true, detected: false, createdAt: 0, ...extra,
});

export const limits = (used: number, readAt: number): AccountLimits => ({ windows: [{ name: 'weekly', windowMinutes: 10_080, usedPercent: used, resetsAt: 1_900_000_000_000 }], readAt });

/** An accounts list on `pc` (changed through `set`, announced like the service does); `checked` collects checkNow calls. */
export function withAccounts(pc: Pc, accounts: Account[] = []) {
  const checked: string[] = [];
  const set = (account: Account) => {
    const index = accounts.findIndex((entry) => entry.id === account.id);
    if (index >= 0) accounts[index] = account; else accounts.push(account);
    pc.h.bus.emit('account.upserted', account);
  };
  Object.assign(pc.h.services, {
    accounts: {
      list: () => accounts,
      get: (id: string) => accounts.find((account) => account.id === id),
      updateLimits: (id: string, next: AccountLimits) => { const account = accounts.find((entry) => entry.id === id); if (account) set({ ...account, limits: next }); },
      checkNow: async (id: string) => { checked.push(id); },
    },
  });
  return { accounts, set, checked };
}

/** A data folder, a workspace and an accounts folder for `pc` under one temp root; `done` removes them. */
export function withFolders(pc: Pc): { root: string; data: string; workspace: string; accounts: string; done(): void } {
  const root = mkdtempSync(path.join(os.tmpdir(), `sync-${pc.id}-`));
  const [data, workspace, accounts] = ['data', 'workspace', 'accounts'].map((name) => path.join(root, name));
  for (const dir of [data, workspace, accounts]) mkdirSync(dir, { recursive: true });
  Object.assign(pc.h.services, { paths: { data, workspace, accounts, blobs: path.join(data, 'blobs'), resources: RESOURCES } });
  return { root, data, workspace, accounts, done: () => rmSync(root, { recursive: true, force: true }) };
}

/** Until `check` holds (a scan gathers 1 s; a busy machine adds more), at most `ms`. */
export async function until(check: () => boolean | Promise<boolean>, ms = 10_000): Promise<void> {
  for (const end = Date.now() + ms; !(await check()) && Date.now() < end;) await new Promise((resolve) => setTimeout(resolve, 10));
}
