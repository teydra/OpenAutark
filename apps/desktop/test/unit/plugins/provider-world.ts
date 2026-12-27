// What the tests of a plugin's provider share (provider-login.test.ts, provider-offer.test.ts): the real settings store, vault
// and account service on one in-memory database, and a small fake of what plugin code offers and of the list of plugins.
// Owns: this set-up. Never: an assertion about one case, a real key, provider, account or plugin process.

import assert from 'node:assert/strict';
import { Bus } from '../../../src/runtime/bus.ts';
import type { Logger, RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { PluginCode, PluginOffers } from '../../../src/runtime/contracts/plugins.ts';
import type { Db } from '../../../src/runtime/db/database.ts';
import { CompatibleEngine } from '../../../src/runtime/engines/http/compatible.ts';
import type { ProviderOffer } from '../../../src/runtime/plugins/host/protocol.ts';
import { followPluginProviders } from '../../../src/runtime/plugins/provider-login.ts';
import { SecretVault } from '../../../src/runtime/secrets/service.ts';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { SYSTEM_ID } from '../../../src/shared/ids.ts';
import type { ProviderEntry } from '../../../src/shared/model/provider-entries.ts';
import { harness } from '../accounts/harness.ts';

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const ID = 'plugin-corp--main';
export const FIRST = 'tok-first-0123456789abcdef';
export const SECOND = 'tok-second-0123456789abcdef';
export const URL = 'https://ai.example.com/v1';

const host = {
  encrypt: async (plain: string) => Uint8Array.from(Buffer.from(plain, 'utf8'), (byte) => byte ^ 0x5a),
  decrypt: async (cipher: Uint8Array) => Buffer.from(Uint8Array.from(cipher, (byte) => byte ^ 0x5a)).toString('utf8'),
};

export const offer = (patch: Partial<ProviderOffer> = {}): ProviderOffer => ({ id: 'main', name: 'Corp AI', protocol: 'openai-chat', url: URL, ...patch });
export const plugin = (providers: ProviderOffer[] = [offer()], id = 'corp'): PluginOffers => ({ id, title: 'Corp login', tools: [], turns: false, providers } as unknown as PluginOffers);

export type Answer = unknown | (() => unknown);

/** Everything around the connections. `db`: a restart of the app on what the last one left. */
export function world(options: { db?: Db; offers?: PluginOffers[]; answer?: Answer; real?: boolean; folders?: string[]; providers?: unknown; ask?: (name: string) => Promise<unknown> } = {}) {
  let settings!: SettingsStore;
  let vault!: SecretVault;
  const heard: string[] = [];
  const line = (level: string) => (message: string, data?: unknown) => { heard.push(JSON.stringify([level, message, data])); };
  const log = { debug: line('debug'), info: line('info'), warn: line('warn'), error: line('error') } as unknown as Logger;
  const bus = new Bus((error) => { throw error; });
  bus.onAny((event: unknown, payload: unknown) => { heard.push(JSON.stringify([event, payload])); });
  const h = harness({
    db: options.db, bus, log,
    realEngine: (id) => (options.real && id === 'compatible' ? new CompatibleEngine({ apiKey: (account) => h.service.apiKey(account.id) }) : undefined),
    real: ({ db, clock }) => {
      settings = new SettingsStore({ bus, clock, db, env: { locale: 'en', timezone: 'UTC' } } as never);
      if (options.providers) settings.update({ providers: options.providers } as never); // the file is read before the accounts start
      vault = new SecretVault({ db, host, clock, log } as never);
      return { settings, secrets: { // as compose/services.ts hands it over
        save: async (input) => ({ id: (await vault.save(input)).id }), read: (id) => vault.use(id, SYSTEM_ID), remove: (id) => vault.remove(id),
        has: (id) => vault.list().some((entry) => entry.id === id), observe: (listener) => vault.observe(listener),
      } };
    },
  });
  const plug = {
    offers: options.offers ?? [plugin()], answer: options.answer ?? FIRST as Answer, asks: [] as string[], listeners: new Set<() => void>(),
    folders: options.folders ?? ['corp'], waiting: [] as string[], unreadable: false,
  };
  const code: PluginCode = {
    offers: () => plug.offers,
    ask: async (id, kind, name) => {
      plug.asks.push(`${id}/${kind}/${name}`);
      if (options.ask) return options.ask(name);
      await undefined; // the first ask comes inside world(): the test sets its answer right after
      return typeof plug.answer === 'function' ? (plug.answer as () => unknown)() : plug.answer;
    },
    onChange: (listener) => { plug.listeners.add(listener); return () => { plug.listeners.delete(listener); }; },
  };
  const services = {
    db: h.db, bus, clock: h.clock, log, settings, secrets: vault, accounts: h.service,
    plugins: { list: async () => { if (plug.unreadable) throw new Error('EBUSY'); return plug.folders.map((id) => ({ id })); } },
    pluginStore: { waiting: () => plug.waiting },
  } as unknown as RuntimeServices;
  let timer: { ms: number; run: () => void } | undefined;
  const waits: number[] = [];
  const stop = followPluginProviders(services, code, { wait: (ms, run) => { const mine = { ms, run }; timer = mine; waits.push(ms); return () => { if (timer === mine) timer = undefined; }; } });
  const settle = h.settle;
  return {
    ...h, settings, vault, plug, heard, stop, settle, services, waits,
    entry: (id = ID): ProviderEntry | undefined => settings.get().providers?.[id],
    account: (id = ID) => h.repo.get(id),
    key: async (id = ID) => h.service.apiKey(id),
    secrets: () => vault.list().map((info) => info.id),
    offers: async (offers: PluginOffers[]) => { plug.offers = offers; for (const listener of plug.listeners) listener(); await settle(); },
    pause: async (paused: string[]) => { settings.update({ plugins: { paused } } as never); await settle(); },
    remove: async () => { plug.folders = []; plug.offers = []; for (const listener of plug.listeners) listener(); bus.emit('plugins.updated', { plugins: [] }); await settle(); },
    /** Time passes: every timer that comes due on the way runs. */
    pass: async (ms: number) => {
      const end = h.clock.now() + ms;
      while (timer && h.clock.now() + timer.ms <= end) {
        const due = timer;
        timer = undefined;
        h.clock.set(h.clock.now() + due.ms);
        due.run();
        await settle();
      }
      h.clock.set(end);
    },
    secretFree: (...values: string[]) => { for (const value of values) assert.equal(heard.some((text) => text.includes(value)), false, 'the key in a log or an event'); },
  };
}
