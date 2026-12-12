// A calendar account's credential (a refresh token or an app password) behind `get` and `put` (rebuild C): a versioned
// entry, no lease. A writer that read version n stores its successor only while n is still the newest, so a refresh that
// answers late never overwrites a newer sign-in. Today's storage is the secrets catalog (the version in kv
// 'calendar-vault'); the person's own vault (rebuild A) takes its place behind the same two calls.
// Owns: the credential versions. Never: a value in kv, a log or an error text.

import { SYSTEM_ID } from '../../../shared/ids.ts';
import { KvRepo } from '../../store/kv.ts';
import type { RuntimeServices } from '../../contracts.ts';

export interface VaultEntry { value: string; version: number }

export interface TokenVault {
  /** The entry's value and version (`host`: the server the value goes to); undefined: no longer stored. */
  get(id: string, host: string): Promise<VaultEntry | undefined>;
  /**
   * Stores `value` – a new entry without `id`, else the next version of `id`. With `expect`, only while the entry is
   * still that version: else undefined, and the newer value stays.
   */
  put(id: string | undefined, value: string, about: { label: string; host?: string; kind?: 'token' | 'password' }, expect?: number): Promise<{ id: string; version: number } | undefined>;
  delete(id: string): Promise<void>;
}

const NS = 'calendar-vault';
/** One put at a time per catalog, so the version check and the save are one step. */
const chains = new WeakMap<object, Promise<unknown>>();

export function secretVault(s: Pick<RuntimeServices, 'secrets' | 'db' | 'clock'>): TokenVault {
  const kv = new KvRepo(s.db);
  const version = (id: string): number => kv.get<number>(NS, id) ?? 0;
  return {
    async get(id, host) {
      const at = version(id);
      try { return { value: await s.secrets.use(id, SYSTEM_ID, host), version: at }; } catch { return undefined; }
    },
    put(id, value, about, expect) {
      const run = (chains.get(s.secrets) ?? Promise.resolve()).catch(() => undefined).then(async () => {
        // a newer value, or the entry was removed (a disconnect): the older writer stores nothing
        if (id !== undefined && expect !== undefined && (version(id) !== expect || !s.secrets.list().some((entry) => entry.id === id))) return undefined;
        const kind = about.kind ?? 'token';
        // the app's own secret (createdBy SYSTEM_ID): Settings › Secrets does not list it, the calendar's Remove deletes it
        const saved = id === undefined
          ? await s.secrets.save({ label: about.label, kind, value, ...(about.host ? { source: about.host } : {}), createdBy: SYSTEM_ID })
          : await s.secrets.save({ id, label: about.label, kind, value });
        const next = version(saved.id) + 1;
        kv.set(NS, saved.id, next, s.clock.now());
        return { id: saved.id, version: next };
      });
      chains.set(s.secrets, run);
      return run;
    },
    async delete(id) {
      await (chains.get(s.secrets) ?? Promise.resolve()).catch(() => undefined); // a put under way lands first
      s.secrets.remove(id);
      kv.delete(NS, id);
    },
  };
}
