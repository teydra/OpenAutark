// What the person gave a plugin (the fields of settings-fields.ts), and the keys its own program keeps with autark.secret.
// One row per plugin in the kv namespace plugin-settings: a plain value stands in it, a key only as the id of its entry in
// the secrets catalog. `made`: this plugin's form saved that entry; without it the person picked one that was there.
//   A stored id says nothing by itself: it is read only for a field that plugin.json calls a key now, and only when the
// entry is a single key, token or password. A value that no longer fits its field counts as not given.
//   When the plugin goes, the row goes, so a new folder with an old name starts with nothing. An entry the person picked
// stays. One that its form made goes too – unless another PC of the person may have the plugin (a removal reaches every
// linked PC), or another plugin here uses it: then it stays, and the answer names it. So does one the person takes out of its
// field. What the program kept with autark.secret always goes: no row on another PC can name it.
//   The catalog is open to every agent, so nothing here says that only the plugin can reach a key.
// Owns: the rows, the entries made for them, what the program and the window get. Never: a key's value or its id in an
// answer, an error or the log (secret() and code() give the value to the program itself), or when code starts (code.ts).

import { createHash, createHmac, randomBytes } from 'node:crypto';
import type { PluginField, PluginSettings, PluginValue } from '../../shared/api/methods-plugin-settings.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { newId, SYSTEM_ID } from '../../shared/ids.ts';
import type { SecretInfo } from '../../shared/model/security.ts';
import type { SecretService } from '../contracts/safety.ts';
import type { KvRepo } from '../store/kv.ts';
import { HandedKeys } from './handed-keys.ts';
import { fits, HANDLE_IN, MAX_KEY_BYTES, needOf, takes, type SettingsField } from './settings-fields.ts';

const NS = 'plugin-settings';
/** So long a folder has to be missing: an update takes it away for a moment. */
export const FOLDER_GONE = 60_000;
export const MAX_OWN_KEYS = 20;
const OWN_NAME = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$/;
const HANDLE = /^secret:\/\/([A-Za-z0-9_-]{1,128})$/;
const KEY_KINDS: ReadonlySet<string> = new Set(['api_key', 'token', 'password']);
const TAG = 'plugin settings: ';

interface Kept { value?: PluginValue; secret?: string; made?: boolean }
interface Stored { fields?: Record<string, Kept>; own?: Record<string, string> }
/** Maps, because a name may be "constructor". */
interface Row { fields: Map<string, Kept>; own: Map<string, string> }

export interface PluginSettingsDeps {
  kv: Pick<KvRepo, 'get' | 'set' | 'delete' | 'list'>;
  secrets: Pick<SecretService, 'list' | 'save' | 'use' | 'remove' | 'observe' | 'redact'>;
  clock: { now(): number };
  /** The plugin as its folder says now; undefined when there is none. */
  plugin(id: string): { title: string; fields: readonly SettingsField[] } | undefined;
  /** The plugins that are there or will be put back, read at this moment; undefined when they could not be read. */
  here(): ReadonlySet<string> | undefined;
  /** Whether another PC of the person has this plugin, or may have it. */
  elsewhere(id: string, storeId?: string): boolean;
  /** What the program gets is no longer what it got: start it again once. Called after everything is written. */
  restart(id: string): void;
  /** An open form may show something old: the windows read again. */
  updated(): void;
  wait?(ms: number, run: () => void): void;
  log?: { warn(message: string, data?: unknown): void };
}

/** What the program gets with its start. `needs`: the labels of what is missing; then it must not start. */
export interface SettingsForCode { values: Record<string, PluginValue>; needs: string[] }

type Change = { field: SettingsField; to: 'nothing' } | { field: SettingsField; to: 'value'; value: PluginValue }
  | { field: SettingsField; to: 'key'; value: string } | { field: SettingsField; to: 'entry'; id: string };

const codeOf = (error: unknown) => (error instanceof WorkforceError ? error.code : 'internal');
const bad = (text: string) => new WorkforceError('bad_request', text);
/** A name in the catalog may hold a handle (the vault puts one where a known value stood). */
const plainLabel = (text: string) => text.replace(/secret:\/\/[A-Za-z0-9_-]*/gi, '…');
const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).replace(/[\ud800-\udbff]$/, '')}…` : text);
/** By this an entry is offered to the same plugin on another PC. It gives no right: the person picks it. */
const tagOf = (id: string, field: string) => `${TAG}${/^[A-Za-z0-9._-]{1,60}$/.test(id) ? id : createHash('sha256').update(id).digest('hex').slice(0, 20)}/${field}`;
/** One single key: a card, a 2FA key, an input recording, a note or a whole login never is. */
const isKey = (entry: SecretInfo | undefined): entry is SecretInfo => !!entry && KEY_KINDS.has(entry.kind) && entry.group?.kind !== 'card';

export class PluginSettingsStore {
  private readonly deps: PluginSettingsDeps;
  private readonly queue = new Map<string, Promise<void>>();
  /** What each program got last, as a print that says nothing about it. */
  private readonly last = new Map<string, string>();
  private readonly printKey = randomBytes(32);
  /** Entries found without a value; an entry that changes is looked at again. */
  private readonly empty = new Set<string>();
  private readonly absent = new Map<string, number>();
  private readonly handed = new HandedKeys();
  private waiting = false;
  private closed = false;

  constructor(deps: PluginSettingsDeps) {
    this.deps = deps;
  }

  /** Follows the catalog and looks for rows without a folder; returns how to stop. */
  follow(): () => void {
    const stop = this.deps.secrets.observe?.((id) => this.entryChanged(id));
    this.look();
    return () => { this.closed = true; stop?.(); };
  }

  // ---------------------------------------------------------------- what is there

  /** plugins.settings: never a key, never the id of the one in use. */
  view(id: string): PluginSettings {
    const { fields } = this.plugin(id);
    const row = this.read(id);
    const entries = this.entries();
    const out = fields.map((field): PluginField => {
      const base = { name: field.name, type: field.type, label: field.label, optional: field.optional, ...(field.choices ? { choices: [...field.choices] } : {}) };
      const kept = row.fields.get(field.name);
      if (field.type !== 'key') {
        const value = plainValue(field, kept);
        return { ...base, set: value !== undefined, ...(value !== undefined ? { value } : {}) };
      }
      if (this.usable(entries, kept?.secret)) return { ...base, set: true };
      const tag = tagOf(id, field.name).toLowerCase();
      // Only what a person's form made: an agent can write any tag, and what it made is offered nowhere.
      const from = [...entries.values()].filter((entry) => !entry.group && !entry.createdBy && this.usable(entries, entry.id) && entry.tags?.some((one) => one.toLowerCase() === tag))
        .map((entry) => ({ id: entry.id, label: plainLabel(entry.label) }));
      return { ...base, set: false, ...(from.length ? { from } : {}) };
    });
    return { fields: out, needs: this.missing(fields, row, entries) };
  }

  /** The labels of what is missing, for the list of plugins and the hold; [] for a plugin that is not there. */
  needs(id: string): string[] {
    const fields = this.deps.plugin(id)?.fields ?? [];
    return fields.some((field) => !field.optional && field.default === undefined) ? this.missing(fields, this.read(id), this.entries()) : [];
  }

  /** What the program gets, read right before each start. It goes over stdin, never into env, arguments or a file. */
  code(id: string): Promise<SettingsForCode> {
    return this.locked(id, async () => {
      const got = await this.collect(id);
      this.last.set(id, this.print(got));
      for (const { name, type } of this.plugin(id).fields) if (type === 'key') this.handed.add(id, got.values[name]);
      return got;
    });
  }

  /** What the program says, without a key it was given or saved: also one that has changed since. */
  mask(id: string, text: string): string { return this.handed.mask(id, this.deps.secrets.redact(text)); }

  /** plugin.json changed: a program that got something else than it would get now starts again; one that never started does not. */
  async check(id: string): Promise<void> {
    if (await this.locked(id, async () => this.last.has(id) && !!this.deps.plugin(id) && this.differs(id))) this.deps.restart(id);
  }

  // ---------------------------------------------------------------- what the person gives

  /** plugins.set: everything is checked before anything is written. `kept`: the names of keys taken out that stay in the catalog. */
  async set(id: string, values: Record<string, unknown>): Promise<PluginSettings & { kept?: string[] }> {
    const { differs, kept } = await this.locked(id, async () => {
      const { title, fields } = this.plugin(id);
      const changes = Object.entries(values).map(([name, value]) => changeOf(fields, name, value));
      for (const change of changes) if (change.to === 'entry') await this.checkEntry(id, change.field, change.id);
      const row = this.read(id);
      const next = new Map<string, Kept | undefined>();
      const fresh: string[] = [];
      try {
        for (const change of changes) {
          const old = row.fields.get(change.field.name);
          next.set(change.field.name, change.to === 'nothing' ? undefined : change.to === 'value' ? { value: change.value }
            : change.to === 'entry' ? { secret: change.id, made: old?.secret === change.id && old.made === true }
            : { secret: await this.keep(old?.made && !this.deps.elsewhere(id) ? old.secret : undefined, change.value, {
              label: `${title}: ${needOf(change.field)}`, description: `The person gave this key to the plugin ${title}, in its settings.`, tags: [tagOf(id, change.field.name)],
            }, fresh), made: true });
        }
        this.plugin(id); // removed while the keys were encrypted
      } catch (error) {
        for (const secret of fresh) this.deps.secrets.remove(secret); // nothing points at them
        throw error;
      }
      const left: string[] = [];
      for (const [name, kept] of next) {
        const old = row.fields.get(name);
        if (old?.made && old.secret && old.secret !== kept?.secret) left.push(old.secret);
        if (kept) row.fields.set(name, kept);
        else row.fields.delete(name);
      }
      this.write(id, row);
      const stay = left.map((secret) => this.letGo(id, secret)).filter((label) => label !== undefined);
      return { differs: await this.differs(id), kept: stay };
    });
    if (differs) this.deps.restart(id);
    this.deps.updated();
    return { ...this.view(id), ...(kept.length ? { kept } : {}) };
  }

  // ---------------------------------------------------------------- autark.secret

  /** A key the plugin's program got by itself. Who may call is the handler's: the program of this very plugin. */
  own(id: string, name: unknown, value?: unknown): Promise<{ value?: string }> {
    return this.locked(id, async () => {
      const { title } = this.plugin(id);
      if (typeof name !== 'string' || !OWN_NAME.test(name)) throw bad('The name of a key has 1 to 64 letters, digits, _, . or -, for example autark.secret.get("refresh-token").');
      const row = this.read(id);
      const old = row.own.get(name);
      const entry = this.entries().get(old ?? '');
      if (value === undefined) {
        if (!old || !isKey(entry)) return {};
        const found = await this.open(id, old);
        if (found === undefined) throw new WorkforceError('unavailable', 'This key cannot be read on this PC. Get a new one and save it with autark.secret.set(name, value).');
        this.handed.add(id, found);
        return { value: found };
      }
      if (value === null) {
        if (!old) return {};
        row.own.delete(name);
        this.write(id, row);
        this.letGo(id, old, true);
        return {};
      }
      if (typeof value !== 'string' || !value) throw bad('autark.secret.set(name, value) keeps a text. To take a key out, give null.');
      if (HANDLE_IN.test(value)) throw bad('autark.secret keeps the key itself, not a secret:// handle. An entry of the secrets catalog is given by the person: ask for it in "settings" of plugin.json, as a "key".');
      if (Buffer.byteLength(value) > MAX_KEY_BYTES) throw bad(`A key has at most ${MAX_KEY_BYTES / 1024} KB. Keep larger data in autark.data.`);
      if (!old && row.own.size >= MAX_OWN_KEYS) throw bad(`A plugin keeps at most ${MAX_OWN_KEYS} keys. Take one out with null first.`);
      this.handed.add(id, value);
      if (old && isKey(entry) && await this.open(id, old) === value) return {};
      const fresh: string[] = [];
      const secret = await this.keep(old, value, { label: `${title}: ${name}`, description: `The plugin ${title} got this key by itself and keeps it here.`, tags: [] }, fresh);
      if (!this.deps.plugin(id)) {
        for (const one of fresh) this.deps.secrets.remove(one);
        this.plugin(id);
      }
      row.own.set(name, secret);
      this.write(id, row);
      if (old && old !== secret) this.letGo(id, old, true);
      return {};
    });
  }

  // ---------------------------------------------------------------- going away

  /** The plugin was removed. `kept`: the names of entries made for it that stay in the catalog. */
  remove(id: string, storeId?: string): Promise<{ kept: string[] }> {
    return this.locked(id, async () => this.forget(id, storeId));
  }

  /** To be called on every plugins.updated: a row whose folder has been missing for a minute goes. */
  look(): void {
    const here = this.closed ? undefined : this.deps.here();
    if (!here) return; // a list that could not be read says nothing
    const now = this.deps.clock.now();
    let more = false;
    for (const { key: id } of this.deps.kv.list<Stored>(NS, '')) {
      if (here.has(id)) { this.absent.delete(id); continue; }
      const since = this.absent.get(id) ?? now;
      this.absent.set(id, since);
      if (now - since < FOLDER_GONE) { more = true; continue; }
      void this.locked(id, async () => {
        if (this.deps.here()?.has(id) !== false) return;
        const { kept } = this.forget(id);
        if (kept.length) this.deps.log?.warn('a plugin is gone and keys given to it stay in the secrets catalog', { id, kept });
        this.deps.updated();
      })
        .catch((error: unknown) => this.deps.log?.warn('plugin settings not removed', { id, error: codeOf(error) }));
    }
    if (!more || this.waiting) return;
    this.waiting = true;
    (this.deps.wait ?? later)(FOLDER_GONE, () => { this.waiting = false; this.look(); });
  }

  private forget(id: string, storeId?: string): { kept: string[] } {
    const row = this.read(id);
    this.deps.kv.delete(NS, id);
    this.last.delete(id);
    this.absent.delete(id);
    this.handed.forget(id);
    const made = new Set([...row.fields.values()].flatMap((kept) => (kept.made && kept.secret ? [kept.secret] : [])));
    const labels = [...[...made].map((secret) => this.letGo(id, secret, false, storeId)), ...[...row.own.values()].map((secret) => this.letGo(id, secret, true))];
    return { kept: labels.filter((label) => label !== undefined) };
  }

  /** An entry made for this plugin that its row no longer names: gone (undefined), or its name when it stays. `own`: of autark.secret. */
  private letGo(id: string, secret: string, own = false, storeId?: string): string | undefined {
    const entry = this.entries().get(secret);
    if (!entry) return undefined;
    try {
      if (isKey(entry) && !entry.group && !this.uses(secret) && (own || !this.deps.elsewhere(id, storeId))) {
        this.deps.secrets.remove(secret);
        return undefined;
      }
    } catch (error) {
      this.deps.log?.warn('plugin key not removed', { id, error: codeOf(error) });
    }
    return plainLabel(entry.label);
  }

  /** How often the plugins on this PC name this entry. */
  private uses(secret: string): number {
    return this.deps.kv.list<Stored>(NS, '').map(({ key }) => this.read(key))
      .flatMap((row) => [...[...row.fields.values()].map((kept) => kept.secret), ...row.own.values()]).filter((one) => one === secret).length;
  }

  // ---------------------------------------------------------------- the catalog

  private entries(): Map<string, SecretInfo> {
    return new Map(this.deps.secrets.list().map((entry) => [entry.id, entry]));
  }

  private usable(entries: ReadonlyMap<string, SecretInfo>, secret: string | undefined): boolean {
    const entry = entries.get(secret ?? '');
    return isKey(entry) && !entry.unreadable && !this.empty.has(entry.id);
  }

  /** The value of an entry, or undefined when it cannot be had; why stays unsaid, the vault's text names the entry. */
  private async open(id: string, secret: string): Promise<string | undefined> {
    for (let again = true; ; again = false) {
      try {
        return await this.deps.secrets.use(secret, SYSTEM_ID, `plugin ${id}`) || undefined;
      } catch (error) {
        const code = codeOf(error);
        if (code === 'conflict' && again) continue; // changed while it was read
        if (code === 'bad_request') this.empty.add(secret);
        return undefined;
      }
    }
  }

  private async checkEntry(id: string, field: SettingsField, secret: string): Promise<void> {
    if (!isKey(this.entries().get(secret))) throw wrong(field);
    if (await this.open(id, secret) === undefined) throw bad(`The entry chosen for "${field.name}" cannot be read on this PC. Choose another one, or give the key itself.`);
  }

  /** Saves a key: in the entry made for it before, else in a new one with a free id (then in `fresh`). */
  private async keep(old: string | undefined, value: string, about: { label: string; description: string; tags: string[] }, fresh: string[]): Promise<string> {
    const entries = this.entries();
    const entry = entries.get(old ?? '');
    // An entry the person has since put into a login, or that another plugin uses too, is no longer this one's to change.
    const same = isKey(entry) && !entry.group && this.uses(entry.id) <= 1;
    try {
      if (same) {
        this.empty.delete(entry.id);
        return (await this.deps.secrets.save({ id: entry.id, label: entry.label, kind: entry.kind, value })).id;
      }
      // A linked PC may have chosen the earlier entry. Keep it intact and distinguish the two in the form.
      let label = cut(about.label, 120);
      if (about.tags.length) {
        const used = new Set([...entries.values()].map((one) => one.label));
        for (let n = 2; used.has(label); n++) {
          const suffix = ` (${n})`;
          label = cut(about.label, 120 - suffix.length) + suffix;
        }
      }
      const saved = await this.deps.secrets.save({ id: newId('sec'), createOnly: true, ...about, label, kind: 'api_key', value, route: 'keys' });
      fresh.push(saved.id);
      return saved.id;
    } catch (error) {
      throw new WorkforceError(codeOf(error), 'The key could not be saved in the secrets catalog. Try again.'); // the vault's text could quote it
    }
  }

  /** Someone changed, removed or brought an entry (this PC's catalog, or the sync from another PC). */
  private entryChanged(secret: string): void {
    if (this.closed) return;
    this.empty.delete(secret);
    let shown = this.entries().get(secret)?.tags?.some((tag) => tag.startsWith(TAG)) ?? false;
    for (const { key: id } of this.deps.kv.list<Stored>(NS, '')) {
      if (![...this.read(id).fields.values()].some((kept) => kept.secret === secret)) continue;
      shown = true;
      void this.locked(id, async () => !!this.deps.plugin(id) && this.differs(id))
        .then((differs) => { if (differs && !this.closed) this.deps.restart(id); })
        .catch((error: unknown) => this.deps.log?.warn('plugin settings not read again', { id, error: codeOf(error) }));
    }
    if (shown) this.deps.updated();
  }

  // ---------------------------------------------------------------- rows

  private plugin(id: string): { title: string; fields: readonly SettingsField[] } {
    const found = this.deps.plugin(id);
    if (!found) throw new WorkforceError('not_found', 'This plugin is not there any more.');
    return found;
  }

  private read(id: string): Row {
    const stored = this.deps.kv.get<Stored>(NS, id);
    return { fields: new Map(Object.entries(stored?.fields ?? {})), own: new Map(Object.entries(stored?.own ?? {})) };
  }

  private write(id: string, row: Row): void {
    if (!row.fields.size && !row.own.size) this.deps.kv.delete(NS, id);
    else this.deps.kv.set(NS, id, { fields: Object.fromEntries(row.fields), own: Object.fromEntries(row.own) } satisfies Stored, this.deps.clock.now());
  }

  private missing(fields: readonly SettingsField[], row: Row, entries: ReadonlyMap<string, SecretInfo>): string[] {
    return fields.filter((field) => {
      const kept = row.fields.get(field.name);
      return !field.optional && !(field.type === 'key' ? this.usable(entries, kept?.secret) : plainValue(field, kept) !== undefined);
    }).map(needOf);
  }

  private async collect(id: string): Promise<SettingsForCode> {
    const { fields } = this.plugin(id);
    const row = this.read(id);
    const values = new Map<string, PluginValue>();
    const needs: string[] = [];
    for (const field of fields) {
      const kept = row.fields.get(field.name);
      const value = field.type !== 'key' ? plainValue(field, kept)
        : kept?.secret && this.usable(this.entries(), kept.secret) ? await this.open(id, kept.secret) : undefined;
      if (value !== undefined) values.set(field.name, value);
      else if (!field.optional) needs.push(needOf(field));
    }
    return { values: Object.fromEntries(values), needs };
  }

  private print(got: SettingsForCode): string {
    return createHmac('sha256', this.printKey).update(JSON.stringify([got.values, got.needs])).digest('hex');
  }

  private async differs(id: string): Promise<boolean> {
    const now = this.print(await this.collect(id));
    const before = this.last.get(id);
    this.last.set(id, now);
    return before !== now;
  }

  /** One thing after the other for each plugin: a key takes a moment to encrypt. */
  private locked<T>(id: string, run: () => Promise<T>): Promise<T> {
    const mine = (this.queue.get(id) ?? Promise.resolve()).then(run);
    const tail: Promise<void> = mine.then(() => {}, () => {}).then(() => { if (this.queue.get(id) === tail) this.queue.delete(id); });
    this.queue.set(id, tail);
    return mine;
  }
}

const plainValue = (field: SettingsField, kept: Kept | undefined): PluginValue | undefined => (fits(field, kept?.value) ? kept!.value : field.default);
const wrong = (field: SettingsField) => bad(`The setting "${field.name}" takes ${takes(field)}.`);
const later = (ms: number, run: () => void): void => { setTimeout(run, ms).unref(); };

/** One word of plugins.set against its field. An error never repeats what was given, not even a wrong name. */
function changeOf(fields: readonly SettingsField[], name: string, given: unknown): Change {
  const field = fields.find((one) => one.name === name);
  if (!field) throw bad(fields.length ? `This plugin has no setting of that name. It has ${fields.map((one) => `"${one.name}"`).join(', ')}.` : 'This plugin has no settings.');
  const value = typeof given === 'string' && (field.type === 'string' || field.type === 'key') ? given.trim() : given;
  if (value === null || value === '') return { field, to: 'nothing' };
  if (field.type !== 'key') {
    if (!fits(field, value)) throw wrong(field);
    return { field, to: 'value', value };
  }
  if (typeof value !== 'string' || Buffer.byteLength(value) > MAX_KEY_BYTES) throw wrong(field);
  const handle = HANDLE.exec(value)?.[1];
  if (handle) return { field, to: 'entry', id: handle };
  if (HANDLE_IN.test(value)) throw wrong(field);
  return { field, to: 'key', value };
}
