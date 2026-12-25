// What the tests of a plugin's settings share: the real vault and kv on one in-memory database, and small fakes of the
// plugins there are, of the other PCs and of what the app does when something changed.
// Owns: this set-up. Never: an assertion about one case, a real key or a plugin process.

import { SecretVault } from '../../../src/runtime/secrets/service.ts';
import { PluginSettingsStore } from '../../../src/runtime/plugins/settings.ts';
import { readSettings } from '../../../src/runtime/plugins/settings-fields.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import type { Clock } from '../../../src/runtime/contracts.ts';
import type { Db } from '../../../src/runtime/db/database.ts';

export const NS = 'plugin-settings';
export const KEY = 'tok-first-0123456789abcdef';
export const KEY2 = 'tok-second-0123456789abcdef';
export const WEATHER = { town: 'string: your town', unit: ['C', 'F'], token: 'key?: from your account at example.com' };

const flip = (byte: number) => byte ^ 0x5a;

export function world(h: { db: Db; clock: Clock & { now(): number } }, folders: Record<string, unknown> = { weather: WEATHER }) {
  const heard: string[] = [];
  const line = (level: string) => (message: string, data?: unknown) => { heard.push(JSON.stringify([level, message, data])); };
  const log = { debug: line('debug'), info: line('info'), warn: line('warn'), error: line('error') };
  const state = {
    /** Each folder's `settings`, as its plugin.json has them. */
    folders: { ...folders } as Record<string, unknown>,
    title: 'Weather', listUnreadable: false, elsewhere: false, keychain: true,
    /** Runs while a value is being encrypted. */
    whileEncrypting: undefined as (() => void) | undefined,
    restarts: [] as string[], updates: 0, timers: [] as Array<() => void>, heard,
  };
  const host = {
    encrypt: async (plain: string) => { state.whileEncrypting?.(); return Uint8Array.from(Buffer.from(plain, 'utf8'), flip); },
    decrypt: async (cipher: Uint8Array) => { if (!state.keychain) throw new Error('keychain locked'); return Buffer.from(Uint8Array.from(cipher, flip)).toString('utf8'); },
  };
  const kv = new KvRepo(h.db);
  const vault = new SecretVault({ db: h.db, host, clock: h.clock, log } as never);
  const store = new PluginSettingsStore({
    kv, secrets: vault, clock: h.clock, log,
    plugin: (id) => (Object.hasOwn(state.folders, id) ? { title: id === 'weather' ? state.title : id, fields: readSettings(state.folders[id]).fields } : undefined),
    here: () => (state.listUnreadable ? undefined : new Set(Object.keys(state.folders))),
    elsewhere: () => state.elsewhere,
    restart: (id) => { state.restarts.push(id); },
    updated: () => { state.updates++; },
    wait: (_ms, run) => { state.timers.push(run); },
  });
  return { ...h, state, kv, vault, store, row: (id = 'weather') => kv.get<{ fields: Record<string, { value?: unknown; secret?: string; made?: boolean }>; own: Record<string, string> }>(NS, id) };
}

/** Enough turns for a queued look at a changed entry. */
export const settled = async () => { for (let turn = 0; turn < 5; turn++) await new Promise<void>((resolve) => setImmediate(resolve)); };
