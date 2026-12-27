// The model providers that plugins bring (autark.provider): the plugin's code signs in or renews a token, and what it answers
// becomes an ordinary connection – the key in the secrets catalog, an entry in the `providers` section of settings.json with
// its handle – so every engine, use and page treats it like one the person connected. The entry's id says whose it is
// (`plugin-<plugin>--<provider>`), and a record in kv (ns 'plugin-providers') says what was written: only what stands there is
// ever changed or taken out, and of an entry only what the person did not change. What an offer may bring into it, and why one
// is refused, is provider-offer.ts; while an offer is refused, the connection it once made stays as it was.
//   A new key is asked for five minutes before the old one ends (half its life, when that is shorter), after a failure with a
// growing distance, and once per start when the plugin named no end. It is stored under the same id, so chosen models stay.
//   The person's yes to the key (paid use off) goes on over a renewal, never to a first key, another address, another provider.
//   When it goes: a paused plugin's at once; a removed folder's after a minute, because a folder being replaced is gone for a
// moment; one that offers nothing for another reason (the start of the app, a mistake just saved, changed code waiting for its
// yes, a folder the store could not put back yet) after an hour, because agents may have chosen its models. Both only on a list
// of plugins read at that moment: one that could not be read says nothing, so nothing goes, and the wait begins anew with the
// first that can. One the person removed in Settings stays removed until its plugin is paused and resumed or added again, and
// one they gave a key of their own is theirs from then on.
// Owns: these connections, their keys and records. Never: a key's value, or the plugin's own error text (it may hold the key),
// in a log, an event or an error; an entry somebody else made.

import { createHash } from 'node:crypto';
import type { Clock, Logger, RuntimeServices } from '../contracts.ts';
import type { PluginCode } from '../contracts/plugins.ts';
import { checkEntry, readAnswer, Refused, wantedEntry, type Wanted } from './provider-offer.ts';
import { handleId } from '../accounts/connect.ts';
import { providersUnsaid } from '../accounts/provider-file.ts';
import { KvRepo } from '../store/kv.ts';
import { SYSTEM_ID } from '../../shared/ids.ts';
import { enteredKey } from '../../shared/model/charge.ts';
import type { ProviderEntries, ProviderEntry } from '../../shared/model/provider-entries.ts';
import type { SettingsPatch } from '../../shared/model/system.ts';

type Services = Pick<RuntimeServices, 'settings' | 'secrets' | 'accounts' | 'db' | 'bus' | 'plugins' | 'pluginStore'> & { clock: Clock; log: Logger };

export interface FollowOptions {
  /** Tests: calls `run` once after `ms`; returns how to stop it. */
  wait?(ms: number, run: () => void): () => void;
}

const NS = 'plugin-providers';
const MINUTE = 60_000;
const RETRY_FIRST = 30_000;
const RETRY_MOST = 10 * MINUTE;
const FOLDER_GONE = MINUTE;
const OFFERS_NOTHING = 60 * MINUTE;
const FIELDS = ['name', 'protocol', 'url', 'key', 'models'] as const;

/** One connection made here, as kv keeps it. */
interface Made {
  plugin: string;
  provider: string;
  entry: string;
  secret: string;
  /** The entry as it was last written; absent: it is not in the file now. */
  wrote?: ProviderEntry;
  renewAt?: number;
  /** The person took it out in Settings, or gave it a key of their own. */
  hands?: 'removed' | 'theirs';
  /** What the person had set at it when it was taken out, for its return. */
  off?: true;
  name?: string;
}

interface Offered { plugin: string; provider: string; want: ProviderEntry; problem?: string; left?: Wanted['left'] }

const keyOf = (plugin: string, provider: string): string => JSON.stringify([plugin, provider]);
const handle = (secret: string): string => `secret://${secret}`;
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const sameAddress = (a: ProviderEntry, b: ProviderEntry): boolean => a.url === b.url && a.protocol === b.protocol;

/** The entry id of a plugin's provider. A plugin's id is any folder name: what the id cannot hold is marked by a short hash. */
export function entryIdOf(plugin: string, provider: string): string {
  const slug = plugin.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const plain = `plugin-${slug}--${provider}`;
  if (slug === plugin && plain.length <= 40) return plain;
  const mark = createHash('sha256').update(keyOf(plugin, provider)).digest('hex').slice(0, 6);
  return `${`plugin-${slug}-${provider}`.slice(0, 33).replace(/-+$/, '')}-${mark}`;
}

class ProviderLogins {
  private readonly services: Services;
  private readonly code: PluginCode;
  private readonly wait: NonNullable<FollowOptions['wait']>;
  private readonly kv: KvRepo;
  private readonly made = new Map<string, Made>();
  private readonly asking = new Set<string>();
  /** Answered since this start. */
  private readonly answered = new Set<string>();
  private readonly failed = new Map<string, { count: number; at: number }>();
  /** Since when a connection's plugin offers it no more. Only of this start: the time the app was closed does not count. */
  private readonly absent = new Map<string, number>();
  private folders?: ReadonlySet<string>;
  /** `folders` was read for this very look: only then may a connection go. */
  private sure = false;
  private listing = false;
  /** The last list could not be read: it is tried again at every look. */
  private unread = false;
  /** Of which offers it was said that models are left out, and how many. */
  private readonly told = new Map<string, number>();
  private readonly offs: Array<() => void> = [];
  private stopTimer?: () => void;
  private busy = false;
  private again = false;
  private stopped = false;

  constructor(services: Services, code: PluginCode, options: FollowOptions) {
    this.services = services;
    this.code = code;
    this.wait = options.wait ?? ((ms, run) => { const timer = setTimeout(run, ms); timer.unref(); return () => clearTimeout(timer); });
    this.kv = new KvRepo(services.db);
    for (const { key, value } of this.kv.list<Made>(NS, '')) this.made.set(key, value);
    this.offs.push(
      code.onChange(() => this.look()),
      services.bus.on('settings.updated', () => this.look()),
      services.bus.on('plugins.updated', ({ plugins }) => { this.folders = new Set(plugins.map((plugin) => plugin.id)); this.look(); }),
    );
    this.list();
    this.look();
  }

  stop(): void {
    this.stopped = true;
    for (const off of this.offs) off();
    this.stopTimer?.();
  }

  // ---------------------------------------------------------------- what should stand

  private entries(): ProviderEntries { return this.services.settings.get().providers ?? {}; }

  private offered(): Map<string, Offered> {
    const paused = this.paused();
    const all = new Map<string, Offered>();
    for (const plugin of this.code.offers()) {
      if (paused.has(plugin.id)) continue;
      for (const offer of plugin.providers) {
        const { entry, ...about } = wantedEntry(plugin, offer);
        all.set(keyOf(plugin.id, offer.id), { plugin: plugin.id, provider: offer.id, want: entry, ...about });
      }
    }
    return all;
  }

  private paused(): ReadonlySet<string> { return new Set(this.services.settings.get().plugins?.paused ?? []); }

  /** Brings the connections in line with the offers. What it writes calls it again; that runs after, not inside. */
  private look(): void {
    if (this.stopped) return;
    if (this.busy) { this.again = true; return; }
    this.busy = true;
    try {
      do {
        this.again = false;
        if (!providersUnsaid(this.services.settings)) this.follow(); // a section that was not applied is the person's to mend first
      } while (this.again);
    } catch (error) {
      this.services.log.warn('plugin providers not followed', { reason: reasonOf(error) });
    } finally {
      this.busy = false;
      this.arm();
    }
  }

  private follow(): void {
    const now = this.services.clock.now();
    const offered = this.offered();
    const paused = this.paused();
    let unsure = this.unread;
    for (const [key, made] of [...this.made]) {
      if (offered.has(key)) { this.absent.delete(key); continue; }
      this.failed.delete(key);
      this.answered.delete(key);
      if (paused.has(made.plugin)) {
        this.takeOut(key, made);
        if (made.hands === 'theirs') this.forget(key); // resumed, it gets a connection of its own again, beside theirs
        else this.keep(key, { ...this.made.get(key)!, hands: undefined });
        continue;
      }
      const since = this.absent.get(key) ?? now;
      this.absent.set(key, since);
      const gone = this.folders !== undefined && !this.folders.has(made.plugin) && !this.services.pluginStore?.waiting().includes(made.plugin);
      if (now - since < (gone ? FOLDER_GONE : OFFERS_NOTHING)) continue;
      if (!this.sure) { unsure = true; continue; }
      this.takeOut(key, made);
      if (gone) this.forget(key);
    }
    if (unsure) this.list();
    for (const [key, offer] of offered) {
      this.tellLeft(key, offer);
      const made = this.made.get(key);
      if (made && !this.stands(key, made, offer)) continue;
      if (this.due(key, this.made.get(key), offer, now)) void this.ask(key, offer);
    }
  }

  /** Reads which plugins there are, then looks with that. After one that could not be read every wait for a plugin to go begins anew. */
  private list(): void {
    if (this.listing || !this.services.plugins) return;
    this.listing = true;
    void this.services.plugins.list().then((plugins) => {
      this.folders = new Set(plugins.map((plugin) => plugin.id));
      if (this.unread) this.absent.clear();
      this.unread = false;
      this.sure = true;
      try { this.look(); } finally { this.sure = false; }
    }, () => { this.unread = true; }).finally(() => { this.listing = false; });
  }

  private tellLeft(key: string, { plugin, provider, left }: Offered): void {
    if (!left) { this.told.delete(key); return; }
    if (this.told.get(key) === left.offered) return;
    this.told.set(key, left.offered);
    this.services.log.warn('a plugin offers more models than a connection takes', { plugin, provider, ...left });
  }

  /** Follows what the person did to the entry, then what the plugin changed in its name and models. False: it is the person's now. */
  private stands(key: string, made: Made, { want }: Offered): boolean {
    const entry = this.entries()[made.entry];
    if (made.hands) {
      if (made.hands === 'theirs' || !entry || entry.key !== handle(made.secret)) return false;
      this.keep(key, { ...made, hands: undefined, wrote: entry, renewAt: 0 }); // it came back as it was (an older settings.json, another PC)
      return true;
    }
    if (!made.wrote) return true;
    if (!entry || entry.key !== made.wrote.key) {
      this.keep(key, { ...made, hands: entry ? 'theirs' : 'removed', wrote: undefined, renewAt: undefined });
      this.dropKey(made);
      return false;
    }
    if (sameAddress(made.wrote, want) && !(same(made.wrote.name, want.name) && same(made.wrote.models, want.models))) {
      this.write(key, made, { ...want, ...(made.wrote.key ? { key: made.wrote.key } : {}) });
    }
    return true;
  }

  private due(key: string, made: Made | undefined, { want }: Offered, now: number): boolean {
    if (this.asking.has(key) || now < (this.failed.get(key)?.at ?? 0)) return false;
    if (!made?.wrote || !sameAddress(made.wrote, want)) return true;
    if (made.renewAt !== undefined && now >= made.renewAt) return true;
    return !this.answered.has(key) && (made.renewAt === undefined || !this.hasKey(made.secret));
  }

  /** Looks again when the next key is due, at the latest in a minute (a PC that slept wakes up late). */
  private arm(): void {
    this.stopTimer?.();
    this.stopTimer = undefined;
    if (this.stopped || (!this.made.size && !this.failed.size)) return;
    const now = this.services.clock.now();
    const times = [...[...this.made.values()].map((made) => made.renewAt), ...[...this.failed.values()].map((failed) => failed.at)];
    const next = Math.min(MINUTE, ...times.filter((at): at is number => at !== undefined && at > now).map((at) => at - now));
    this.stopTimer = this.wait(Math.max(1000, next), () => this.look());
  }

  // ---------------------------------------------------------------- asking for a key

  private async ask(key: string, offer: Offered): Promise<void> {
    this.asking.add(key);
    try {
      if (offer.problem) throw new Refused(offer.problem);
      const answer = await this.code.ask(offer.plugin, 'key', offer.provider, null);
      if (!this.current(key, offer)) return;
      await this.take(key, offer, readAnswer(answer, this.services.clock.now()));
      this.failed.delete(key);
    } catch (error) {
      if (this.stopped) return;
      const count = (this.failed.get(key)?.count ?? 0) + 1;
      const pause = Math.min(RETRY_MOST, RETRY_FIRST * 2 ** (count - 1));
      this.failed.set(key, { count, at: this.services.clock.now() + pause });
      this.services.log.warn('a plugin gave no key for its provider', { plugin: offer.plugin, provider: offer.provider, reason: reasonOf(error), againInSeconds: pause / 1000 });
    } finally {
      this.asking.delete(key);
      this.look();
    }
  }

  /** Whether the plugin still offers this provider at this address: time passed since the question. */
  private current(key: string, offer: Offered): boolean {
    if (this.stopped) return false;
    const now = this.offered().get(key);
    return now !== undefined && sameAddress(now.want, offer.want) && !this.made.get(key)?.hands;
  }

  private async take(key: string, offer: Offered, got: { value?: string; renewAt?: number }): Promise<void> {
    if (providersUnsaid(this.services.settings)) throw new Refused('settings.json has a providers section that was not applied');
    const known = this.made.get(key);
    const made = !known ? this.place(offer) : known.wrote || this.free(known.entry, known.secret) ? known : { ...known, ...this.place(offer) };
    if (!got.value && made.wrote?.key) throw new Refused('it gave none this time');
    const want: ProviderEntry = { ...offer.want, ...(got.value ? { key: handle(made.secret) } : {}) };
    checkEntry(made.entry, want);
    const renewal = made.wrote !== undefined && made.wrote.key === want.key && sameAddress(made.wrote, want);
    this.keep(key, made); // first the record: what is written from here on is known as ours, whatever happens
    if (got.value) await this.saveKey(made, want.name ?? made.entry, got.value, renewal);
    const now = this.made.get(key);
    if (!this.current(key, offer) || !now || (renewal && !now.wrote)) { // taken out while the key was being stored
      if (!now?.wrote) this.dropKey(made);
      return;
    }
    this.answered.add(key);
    if (!renewal) this.write(key, { ...now, renewAt: got.renewAt }, want);
    else this.keep(key, { ...now, renewAt: got.renewAt });
    const account = this.services.accounts.get(made.entry);
    if (renewal && account?.enabled && (account.state === 'key_refused' || account.state === 'needs_login')) void this.services.accounts.checkNow?.(account.id);
  }

  /**
   * The one place a key is stored. The same id takes the new value, so the entry and the chosen models stay. The catalog ends
   * the person's yes with every other value; it goes on only over a renewal for the address it was given for.
   */
  private async saveKey(made: Made, label: string, value: string, renewal: boolean): Promise<void> {
    const { accounts, secrets } = this.services;
    const mine = () => { const account = accounts.get(made.entry); return account?.secretId && handleId(account.secretId) === made.secret ? account : undefined; };
    const before = mine();
    const yes = renewal && before !== undefined && before.enabled && enteredKey(before) && before.baseUrl === made.wrote?.url && this.hasKey(made.secret);
    if (!yes && before?.personKey !== undefined) accounts.keyByPerson?.(before.id, false);
    await secrets.save({ id: made.secret, label: `${label} key`, kind: 'api_key', value, createdBy: SYSTEM_ID, description: `Brought and renewed by the plugin ${made.plugin}.` });
    if (yes && mine()?.enabled) accounts.keyByPerson?.(made.entry, true);
  }

  // ---------------------------------------------------------------- the entry, the key, the record

  /** The ids of a new connection: its own, or the next free one when somebody else's stands there. */
  private place({ plugin, provider }: Offered): Made {
    const base = entryIdOf(plugin, provider);
    const others = new Set([...this.made.values()].map((made) => made.entry));
    for (let n = 1; ; n += 1) {
      const entry = n === 1 ? base : `${base.slice(0, 37)}-${n}`;
      const secret = `${entry}-key`;
      if (!others.has(entry) && this.free(entry, secret)) return { plugin, provider, entry, secret };
    }
  }

  /** Nobody else's connection or secret has these ids. An entry with exactly this key was made here on another PC of the person. */
  private free(entry: string, secret: string): boolean {
    const info = this.services.secrets.list().find((item) => item.id === secret);
    if (info && info.createdBy !== SYSTEM_ID) return false;
    const entries = this.entries();
    return Object.hasOwn(entries, entry) ? entries[entry].key === handle(secret) : !this.services.accounts.get(entry);
  }

  /** Writes what is new in `want`; a name or a list of models the person changed stays as they left it. */
  private write(key: string, made: Made, want: ProviderEntry): void {
    const entry = this.entries()[made.entry];
    const patch: Record<string, unknown> = {};
    for (const field of FIELDS) {
      if (!entry) { if (want[field] !== undefined) patch[field] = want[field]; continue; }
      const theirs = (field === 'name' || field === 'models') && !same(entry[field], made.wrote?.[field]);
      if (!theirs && !same(entry[field], want[field])) patch[field] = want[field] ?? null;
    }
    if (!entry && made.name) patch.name = made.name;
    this.patch(made.entry, patch);
    if (made.off && !entry) this.services.accounts.update(made.entry, { enabled: false });
    this.keep(key, { ...made, wrote: want, off: undefined, name: undefined });
  }

  /** The entry goes, then its key; what the person had set at it is kept for its return. */
  private takeOut(key: string, made: Made): void {
    if (made.wrote) {
      const next: Made = { ...made, wrote: undefined, renewAt: undefined };
      const entry = this.entries()[made.entry];
      if (entry && entry.key === made.wrote.key) {
        if (this.services.accounts.get(made.entry)?.enabled === false) next.off = true;
        if (entry.name !== made.wrote.name) next.name = entry.name;
        this.patch(made.entry, null);
      }
      this.keep(key, next);
    }
    this.dropKey(made);
  }

  private forget(key: string): void {
    this.absent.delete(key);
    this.made.delete(key);
    this.kv.delete(NS, key);
  }

  private patch(id: string, entry: Record<string, unknown> | null): void {
    const outer = this.busy;
    this.busy = true; // the look this causes waits until the record says what was written
    try {
      this.services.settings.update({ providers: { [id]: entry } } as unknown as SettingsPatch);
    } finally { this.busy = outer; }
  }

  private hasKey(secret: string): boolean { return this.services.secrets.list().some((info) => info.id === secret && info.createdBy === SYSTEM_ID); }

  private dropKey(made: Made): void { if (this.hasKey(made.secret)) this.services.secrets.remove(made.secret); }

  private keep(key: string, made: Made): void {
    if (same(this.made.get(key), made) && this.kv.has(NS, key)) return;
    this.made.set(key, made);
    this.kv.set(NS, key, made, this.services.clock.now());
  }
}

/** A failure without anything the plugin wrote: its own message may hold the key. */
function reasonOf(error: unknown): string {
  if (error instanceof Refused) return error.message;
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && /^[a-z_]{1,40}$/i.test(code) ? code : 'failed';
}

/** Follows what the plugins' code offers until the returned function is called; the connections stay for the next start. */
export function followPluginProviders(services: Services, code: PluginCode, options: FollowOptions = {}): () => void {
  const logins = new ProviderLogins(services, code, options);
  return () => logins.stop();
}
