// SharedValues: the settings one value of which serves all companies of this PC (shared/model/settings-scope.ts
// sharedHere) – <companies dir>/.settings, beside the company folders:
//   device/<section.key>.json             this PC's values, and its switch for agents (AGENTS_OFF, devices/agents-off.ts)
//   people/<person>.<section.key>.json    a person's values, for their companies on this PC
//   before/<company>.json                 what a company's settings.json said before its values were first shared
// One small file per key ({"value": …}, null: not set): a change writes only its own key, whole and atomically, so two
// companies changing different keys at once lose nothing, nobody needs a lock, and a key of a newer version stays.
// The person is the local profile plus the name – only where both agree do two companies share; a company without a
// name, or one whose profile cannot be read, keeps its own values.
// seed() fills a missing key once, from every company's settings.json, by a rule that does not depend on which company
// starts first: a value somebody set wins over the default, the first company's over a later one's; for who uses this PC
// the stricter 'shared' wins. The file is created exclusively, so of two processes starting at once one wins and both read it.
// Owns: these files and their watcher. Never: a company's settings.json (service.ts), a secret, polling.

import { createHash, randomUUID } from 'node:crypto';
import { existsSync, linkSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { AppInfo } from '../../shared/api/host-bridge.ts';
import { AGENTS_OFF, LOCAL_SETTINGS_DIR, sharedValueFile } from '../../shared/model/settings-files.ts';
import { scopeOf, sharedHere } from '../../shared/model/settings-scope.ts';
import type { Settings } from '../../shared/model/system.ts';
import type { Clock, Logger } from '../contracts.ts';
import { companyFolder, listCompanies } from '../root/companies.ts';
import { ROOT_SETTINGS } from '../root/layout.ts';
import { localProfile } from '../root/profiles.ts';
import { readText, writeAtomic } from '../root/text-doc.ts';
import { RootWatcher } from '../root/watcher.ts';
import { SECTIONS, defaultOf, keyDef, parseText, type PcDefaults } from './schema.ts';
import { unsetUtc } from './validate.ts';

type App = Pick<AppInfo, 'dataDir' | 'companies'>;
type Plain = Record<string, unknown>;

/** A value file is never larger (the longest is the notes about the person). */
const VALUE_MAX_BYTES = 256 * 1024;
const DEVICE = 'device';
const PEOPLE = 'people';
const BEFORE = 'before';

/** Every 'section.key' shared between the companies of this PC. */
export const SHARED_PATHS: readonly string[] = SECTIONS.flatMap((section) => section.keys.map((def) => `${section.key}.${def.key}`)).filter(sharedHere);

/** Who uses this PC: 'shared' is the stricter value and wins wherever two companies differ. */
export const PC_USE = 'security.pcUse';

/**
 * Review 907 (21.12.2026, one picture on every PC): the keys a company that takes them over sends on as its own change,
 * when the person made it here – so a PC that holds only that company gets it too. A value another PC sent (written
 * `synced`) is taken over quietly, as every other key: each person's change makes at most one line per company of the PC
 * it was made on, and nothing goes round. 23.12.2026 (task 2.1.200): the time zone and the notes about the person too –
 * changed in one company, a phone's Linux that held only another one kept UTC and the notes from before. 25.12.2026: that
 * the person has read about plugins – else a device with only another company explains them again. 2.1.2027: their answer
 * about meeting invitations – it is asked once.
 */
export const CARRIED: ReadonlySet<string> = new Set(['profile.avatarFileId', 'profile.timezone', 'profile.notes', 'profile.deviceUse', 'preferences.pluginsIntroSeen', 'preferences.meetingInvites']);
const ZONE = 'profile.timezone';

/** Does a company that takes `value` over under `key` send it on: a carried key the person changed here (not `synced`) – never a UTC nobody picked. */
export function carries(key: string, held: { value: unknown; synced: boolean }, pc: PcDefaults): boolean {
  return CARRIED.has(key) && !held.synced && !(key === ZONE && unsetUtc(held.value, valueAt({}, ZONE, pc)));
}

const isPlain = (value: unknown): value is Plain => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The value of 'section.key' in force in `settings` (its default when absent, null when it has none). */
export function valueAt(settings: Settings | Plain, name: string, pc: PcDefaults): unknown {
  const [section = '', key = ''] = name.split('.');
  const part = (settings as Plain)[section];
  const value = isPlain(part) ? part[key] : undefined;
  const def = keyDef(name);
  return value ?? (def ? defaultOf(def, pc) : undefined) ?? (name === PC_USE ? 'shared' : null); // absent: pcUseOf
}

/** Puts `value` at 'section.key' (null: not set). A section that is absent stays so for a value that is the default. */
export function putValue(settings: Settings, name: string, value: unknown, pc: PcDefaults): void {
  const [section = '', key = ''] = name.split('.');
  const all = settings as unknown as Plain;
  if (!isPlain(all[section])) {
    if (isDeepStrictEqual(value, valueAt(settings, name, pc))) return;
    all[section] = {};
  }
  const part = all[section] as Plain;
  if (value === null) delete part[key]; else part[key] = structuredClone(value);
}

export interface SharedDeps {
  clock: Clock;
  log?: Logger;
  pc: PcDefaults;
  /** Tests: a watcher without the operating system (nudged by hand). */
  watcher?: (root: string) => RootWatcher;
}

export class SharedValues {
  readonly dir: string;
  readonly watcher: RootWatcher;
  private readonly app: App;
  private readonly deps: SharedDeps;
  /** Files said to be unusable (once per start). */
  private readonly said = new Set<string>();
  private offs: (() => void)[] = [];

  private constructor(app: App, deps: SharedDeps) {
    this.app = app;
    this.deps = deps;
    this.dir = path.join(app.companies!.dir, LOCAL_SETTINGS_DIR);
    this.watcher = deps.watcher?.(this.dir) ?? new RootWatcher({ root: this.dir, clock: deps.clock, log: deps.log });
  }

  /** The shared values of this PC (undefined without a companies folder: a test profile, a headless run). */
  static of(app: App | undefined, deps: SharedDeps): SharedValues | undefined {
    return app?.companies ? new SharedValues(app, deps) : undefined;
  }

  /** Calls `changed` when another company changed a value. */
  follow(changed: () => void): void {
    for (const name of [DEVICE, PEOPLE]) {
      try { mkdirSync(path.join(this.dir, name), { recursive: true, mode: 0o700 }); } catch { /* said by the first write */ }
      this.offs.push(this.watcher.register(name, changed));
    }
    this.watcher.start();
  }

  /** Also calls `changed` when a value of this PC changed (devices/agents-off.ts). */
  onDevice(changed: () => void): void {
    this.offs.push(this.watcher.tap((name) => { if (name === DEVICE) changed(); }));
  }

  /** Calls `run` once in `ms`, unless this closes before (a failed write is tried again: devices/agents-off.ts). */
  later(run: () => void, ms: number): void {
    const timer = setTimeout(() => { this.offs.splice(this.offs.indexOf(off), 1); run(); }, ms);
    timer.unref?.();
    const off = (): void => clearTimeout(timer);
    this.offs.push(off);
  }

  close(): void {
    for (const off of this.offs.splice(0)) off();
    this.watcher.stop();
  }

  /** The keys shared by a company whose person is called `name`: the device's, and theirs when the person is certain. */
  paths(name: string | undefined): string[] {
    return this.person(this.app.dataDir, name) ? [...SHARED_PATHS] : SHARED_PATHS.filter((key) => scopeOf(key) === 'device');
  }

  /** The value shared under `key` (undefined: none yet, or one that cannot be read); `synced`: another PC sent it. */
  read(key: string, name: string | undefined): { value: unknown; synced: boolean } | undefined {
    const file = this.file(key, name);
    if (!file) return undefined;
    const read = readText(file, { maxBytes: VALUE_MAX_BYTES });
    if (read.kind === 'missing') return undefined;
    const data = read.kind === 'ok' ? parseText(read.text).data : undefined;
    if (data && Object.hasOwn(data, 'value')) { this.said.delete(file); return { value: data.value, synced: data.synced === true }; }
    if (!this.said.has(file)) this.deps.log?.warn('shared setting not usable, the last value stays', { file });
    this.said.add(file);
    return undefined;
  }

  /** Whether `key` has a file, also one that cannot be read. */
  has(key: string, name: string | undefined): boolean {
    const file = this.file(key, name);
    return file !== undefined && existsSync(file);
  }

  /** What this company's own file said for `key` before its values were first shared (null: not set, undefined: not known). */
  before(key: string): unknown {
    const mine = listCompanies(this.app).find((entry) => { const dir = companyFolder(this.app, entry.id); return dir && path.relative(dir, this.app.dataDir) === ''; });
    const read = mine && readText(path.join(this.dir, BEFORE, `${mine.id ?? 'first'}.json`), { maxBytes: VALUE_MAX_BYTES * 4 });
    const data = read?.kind === 'ok' ? parseText(read.text).data : undefined;
    return data && Object.hasOwn(data, key) ? data[key] : undefined;
  }

  /** Writes `value` under `key` (`synced`: another PC sent it); throws when it cannot be written. */
  write(key: string, name: string | undefined, value: unknown, synced = false): void {
    const file = this.file(key, name);
    if (file) writeAtomic(file, textOf(value, synced), this.watcher);
  }

  /** Gives every key that has no value yet its first one (see the header); `mine` stands in for a person just named. */
  seed(name: string | undefined, mine?: Settings): void {
    const missing = this.paths(name).filter((key) => !existsSync(this.file(key, name)!));
    if (!missing.length) return;
    const companies = this.companies();
    for (const company of companies) this.keepBefore(company);
    const me = this.person(this.app.dataDir, name);
    for (const key of missing) {
      const from = scopeOf(key) === 'device' ? companies : companies.filter((company) => me !== undefined && company.person === me);
      const values = from.map((company) => valueAt(company.data, key, this.deps.pc));
      if (!values.length && mine) values.push(valueAt(mine, key, this.deps.pc));
      const file = this.file(key, name)!;
      const value = firstValue(key, values, this.deps.pc);
      const text = textOf(value);
      try {
        if (!create(file, text)) continue;
        this.watcher.wrote(file, text);
        // Review 907: a company whose own value gives way (two pictures of one person) keeps it in before/<company>.json
        // (keepBefore above), and the log says so once – never the value itself, which can be the notes about the person.
        const usual = valueAt({}, key, this.deps.pc);
        const gave = from.filter((_, i) => !isDeepStrictEqual(values[i], value) && !isDeepStrictEqual(values[i], usual));
        if (gave.length) this.deps.log?.info('a company\'s own setting gave way to the shared one, kept in its earlier settings', { key, companies: gave.map((company) => company.id), kept: BEFORE });
      } catch (error) {
        this.deps.log?.warn('shared setting not written', { key, error: String(error) });
      }
    }
  }

  // ---------------------------------------------------------------- internals

  private file(key: string, name: string | undefined): string | undefined {
    if (key === AGENTS_OFF || scopeOf(key) === 'device') return path.normalize(sharedValueFile(this.app.companies!.dir, key));
    const person = this.person(this.app.dataDir, name);
    return person && path.join(this.dir, PEOPLE, `${person}.${key}.json`);
  }

  /** The person of the company at `dataDir`, as a file name (undefined: not certain). */
  private person(dataDir: string, name: string | undefined): string | undefined {
    const plain = name?.trim().toLowerCase().replace(/\s+/g, ' ');
    if (!plain) return undefined;
    try {
      const id = localProfile({ ...this.app, dataDir })?.id;
      return id && createHash('sha256').update(`${id}\n${plain}`).digest('hex').slice(0, 16);
    } catch { return undefined; }
  }

  private companies(): { id: string; data: Plain; person?: string }[] {
    return listCompanies(this.app).flatMap((entry) => {
      const dir = companyFolder(this.app, entry.id);
      const read = dir ? readText(path.join(dir, ROOT_SETTINGS), { maxBytes: 1024 * 1024 }) : undefined;
      const data = read?.kind === 'ok' ? parseText(read.text).data : undefined;
      if (!dir || !data) return [];
      const name = isPlain(data.profile) && typeof data.profile.name === 'string' ? data.profile.name : undefined;
      return [{ id: entry.id ?? 'first', data, person: this.person(dir, name) }];
    });
  }

  /**
   * Keeps what a company's own file said for the shared keys, once each: a key shared since the record was made (review
   * 907: profile.avatarFileId, 21.12.2026) is added to it, before any company takes the shared value over.
   */
  private keepBefore(company: { id: string; data: Plain }): void {
    const kept: Plain = {};
    for (const key of SHARED_PATHS) kept[key] = valueAt(company.data, key, this.deps.pc);
    const file = path.join(this.dir, BEFORE, `${company.id}.json`);
    try {
      if (create(file, beforeText(kept))) return;
      const read = readText(file, { maxBytes: VALUE_MAX_BYTES * 4 });
      const data = read.kind === 'ok' ? parseText(read.text).data : undefined;
      const added = data ? SHARED_PATHS.filter((key) => !Object.hasOwn(data, key)) : [];
      if (!data || !added.length) return; // unreadable: left as it is
      for (const key of added) data[key] = kept[key];
      writeAtomic(file, beforeText(data));
    } catch (error) {
      this.deps.log?.warn('earlier settings not kept', { company: company.id, error: String(error) });
    }
  }
}

/** A value file; an older version reads only its value. */
const textOf = (value: unknown, synced = false): string => `${JSON.stringify({ value: value ?? null, ...(synced ? { synced } : {}) })}\n`;
const beforeText = (kept: Plain): string => `${JSON.stringify(kept, null, 2)}\n`;

/** The first value of `key` from what the companies say, in their order. */
function firstValue(key: string, values: readonly unknown[], pc: PcDefaults): unknown {
  const usual = valueAt({}, key, pc);
  if (key === PC_USE) return values.length && values.every((value) => value === 'team') ? 'team' : 'shared';
  return values.find((value) => !isDeepStrictEqual(value, usual)) ?? usual;
}

/** Writes `file` only when it does not exist, whole for every reader; false when another process was first. */
function create(file: string, text: string): boolean {
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${randomUUID()}.tmp`;
  writeFileSync(temp, text, { encoding: 'utf8', mode: 0o600 });
  try {
    try { linkSync(temp, file); } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false;
      writeFileSync(file, text, { encoding: 'utf8', mode: 0o600, flag: 'wx' }); // a disk without links
    }
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw error;
  } finally {
    rmSync(temp, { force: true });
  }
}
