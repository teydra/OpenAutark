// SettingsStore: every setting of the app – <data>/settings.json, the one store. The app writes the file whole:
// every key with its current value and a comment line above it (what it does, the allowed values, the default –
// schema.ts), and settings.schema.json beside it. The person, an agent or a script edits the file with any editor;
// the data folder watcher hands the edit over (fromDisk) and it applies like an update (a missing key or null: the
// default). Each section is checked on its own: one that is not valid is not applied – its last good value stays,
// the file keeps it as written with the reason above it – and a quiet notice names it (notice(), read by system.info; held() lists
// such sections, so a writer of one key can leave a section alone that an update would replace); a key no
// section knows is left out. After every read and change the file is written again when its text differs from the
// whole, current one (comments never stale; an older file holding only the values that differ from the defaults
// becomes whole once, every value kept). update() merges (null: the default, as in the file), validates, writes the file atomically and emits
// 'settings.updated'; one stat before makes sure an edit not handed over yet comes first. A missing file is
// written again from the current values; a file that is no JSON object at all is copied to settings.rejected.json
// before the app writes over it (until then nothing is written).
// Without a data folder (tests) the settings live in memory only.
// Sicher-Runde 19.11.2026: a disk edit of the `security` section is refused in every mode (keepSecurity; FX1 H4: Trust AI
// mode's three Ask switches and the Secure lists kept ready in it are the person's too). REVIEW-2 9: the section last applied
// is also kept in the database (kv 'settings.security'), so the first read after a start puts back an edit made while the
// app was closed; with no record yet (the first start of this version, a new company) the file's section is taken. The AI and
// lifecycle sections are kept beside it (last-applied.ts) for a file that cannot be used: applies() tells whoever deletes by them.
// A key that serves all companies of this PC (shared/model/settings-scope.ts) has its value in shared-values.ts; the file
// shows the one in force. At a start the shared value wins; afterwards an edit of such a key in the file, like an update,
// goes on to the others, and what another company changed is taken over here (fromShared). Who uses this PC: the stricter
// 'shared' is taken at once, 'team' waits for the person's yes in this company (a notice says so).
// Owns: these rules and the 'settings.updated' event. Never: secret values (only ids such as
// calendar.googleSecretId), a partial write of an invalid result, or polling.

import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { AppInfo } from '../../shared/api/host-bridge.ts';
import type { Bus } from '../bus.ts';
import type { Clock, Logger, SettingsService } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import { retentionOf } from '../../shared/model/lifecycle.ts';
import { type Settings, type SettingsPatch } from '../../shared/model/system.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { ROOT_SETTINGS } from '../root/layout.ts';
import { TextDoc, canonical, readText, statFile, writeAtomic, type TextProblem, type TextRead } from '../root/text-doc.ts';
import type { RootWatcher } from '../root/watcher.ts';
import { defaultSettings, type SystemEnvironment } from './defaults.ts';
import { SETTINGS_SCHEMA_FILE, parseText, type PcDefaults } from './schema.ts';
import { schemaText, settingsText } from './schema-text.ts';
import { LastApplied } from './last-applied.ts';
import { noticeText, pcOf, sameSettings, sectionProblem, settingsFrom, settled, withoutOldDefault, type FileProblem } from './read.ts';
import { PC_USE, SharedValues, carries, putValue, valueAt, type SharedDeps } from './shared-values.ts';
import { checkPatchShape, deepMerge, validateSettings } from './validate.ts';

/** settings.json is never larger (1000 learned words fit many times). */
export const SETTINGS_FILE_MAX_BYTES = 1024 * 1024;

/** The keys gathered since the last call, and an empty set for the next ones. */
const drained = (keys: Set<string>): string[] => { const list = [...keys]; keys.clear(); return list; };

export interface SettingsDeps {
  bus: Bus;
  clock: Clock;
  /** Where the security section last applied is kept (kv; absent: not kept – tests, fakes). */
  db?: Db;
  env?: SystemEnvironment; // OS locale/timezone (tests pass fixed values)
  /** <data>, home of settings.json (absent: memory only – tests, fakes). */
  dataDir?: string;
  /** The data folder watcher: own writes and the owner of settings.json. */
  root?: RootWatcher;
  /** This company and the folder of the PC's others: where the values they share lie (absent: every key is this company's alone). */
  app?: Pick<AppInfo, 'dataDir' | 'companies'>;
  /** Tests: the watcher of that folder. */
  sharedWatcher?: SharedDeps['watcher'];
  log?: Logger;
}

type Plain = Record<string, unknown>;

const READ_PROBLEM: Record<TextProblem, string> = {
  'too-large': 'settings.json is too large to use',
  'not-text': 'settings.json is not a text file',
  unreadable: 'settings.json cannot be read',
};

/** What a read found, as one comparable key. */
const readKey = (read: TextRead): string => (read.kind === 'ok' ? `text:${read.text}` : read.kind === 'missing' ? 'missing' : `sig:${read.sig}`);

export class SettingsStore implements SettingsService {
  private readonly deps: SettingsDeps;
  private readonly defaults: Settings;
  /** This PC's language and time zone (the defaults' comments show them). */
  private readonly pc: PcDefaults;
  private readonly doc?: TextDoc;
  private readonly kept: LastApplied;
  /** settings.schema.json is current (checked once per start). */
  private schemaDone = false;
  private cache: Settings | undefined;
  /** What the file held when the app last took it over or wrote it (readKey). */
  private seen: string | undefined;
  /** Sections of the file that are not applied, as written (kept in the file until fixed). */
  private rejected: Plain = {};
  /** What the notice says was not applied. */
  private problems: FileProblem[] = [];
  /** The file is no usable JSON object (copied aside before the app writes over it). */
  private unusable = false;
  /** The days for old work are read as an older version's default (withoutOldDefault), and the file does not say the new ones yet. */
  private guessedDays = false;
  private noticeText: string | undefined;
  /** Why the file cannot be used at all (undefined: it can). */
  private whole: string | undefined;
  /** While it says yes, no save writes over the file in its place (keepWhole). */
  private wholeWhile: (() => boolean) | undefined;
  private offWatch?: () => void;
  private readonly shared?: SharedValues;
  /** Keys whose value came from another company of this PC since drainAdopted was last asked. */
  private readonly adopted = new Set<string>();
  /** Keys taken over likewise that the person changed in the other company here (CARRIED): this company sends them on too. */
  private readonly carried = new Set<string>();
  /** What the notice says about who uses this PC, when another company says it differently. */
  private sharedNote: string | undefined;

  constructor(deps: SettingsDeps) {
    this.deps = deps;
    this.kept = new LastApplied(deps);
    this.defaults = defaultSettings(deps.env);
    this.pc = pcOf(this.defaults);
    if (deps.dataDir) {
      this.doc = new TextDoc({ file: path.join(deps.dataDir, ROOT_SETTINGS), limits: { maxBytes: SETTINGS_FILE_MAX_BYTES }, clock: deps.clock, writes: deps.root });
      this.offWatch = deps.root?.register(ROOT_SETTINGS, () => this.fromDisk());
      this.shared = SharedValues.of(deps.app, { clock: deps.clock, log: deps.log, pc: this.pc, watcher: deps.sharedWatcher });
      this.shared?.follow(() => this.fromShared());
    }
  }

  get(): Settings {
    this.cache ??= this.load();
    return structuredClone(this.cache);
  }

  /** get() with what the files say this moment: an edit, or another company's change, that the watcher has not handed over yet. */
  latest(): Settings { this.get(); this.fromDisk(); this.fromShared(); return this.get(); }

  /** The quiet notice of settings.json (a part not applied), when there is one. */
  notice(): string | undefined {
    return this.noticeText;
  }

  /** The sections of settings.json not applied right now, kept there as written; an update of one replaces it. */
  held(): string[] {
    if (this.cache) this.fromDisk(); // an edit not handed over yet counts
    this.cache ??= this.load();
    return Object.keys(this.rejected);
  }

  /** Whether get() answers for this section with what settings.json says; not while the file, or this part of it, cannot be used. */
  applies(section: keyof Settings): boolean {
    this.cache ??= this.load();
    if (section === 'lifecycle' && this.guessedDays) return false; // the number there may be the person's own
    if (this.unusable || Object.hasOwn(this.rejected, section) || this.problems.some((problem) => problem.section === 'settings')) return false;
    // A save can precede its watcher by a whole cleanup round. Before deleting, compare the actual
    // text, even when size and time did not change. Never apply or write it from a delete transaction.
    if (!this.doc) return true;
    const read = readText(this.doc.file, { maxBytes: SETTINGS_FILE_MAX_BYTES });
    return read.kind === 'ok' && readKey(read) === this.seen;
  }

  /** Stops hearing about edits of settings.json (the runtime's stop). */
  close(): void {
    this.offWatch?.();
    this.offWatch = undefined;
    this.shared?.close();
  }

  /** The keys taken over from another company of this PC since the last call: no change made here (the sync notes them without a new time). */
  drainAdopted(): string[] { return drained(this.adopted); }

  /** The keys taken over from the person's own change in another company here since the last call: sent on from this one too (CARRIED). */
  drainCarried(): string[] { return drained(this.carried); }

  /** The values the companies of this PC share (undefined: no companies folder) – for its switch that is no setting (devices/agents-off.ts). */
  get onThisPc(): SharedValues | undefined {
    return this.shared;
  }

  /** What this company's own file said for 'section.key' before its values were first shared (null: not set, undefined: not known). */
  valueBefore(key: string): unknown {
    return this.shared?.before(key);
  }

  /** While `when` holds, a save that cannot take the file's place fails and leaves the file as it is, as with update's `whole`. */
  keepWhole(when: () => boolean): void { this.wholeWhile = when; }
  trySave(): void { if (this.doc) { this.fromDisk(); this.write(this.get(), true, this.rejected, true); } } // throws like a save with `whole`, changes nothing

  update(patch: SettingsPatch, how: { synced?: boolean; whole?: boolean } = {}): Settings {
    checkPatchShape(patch);
    let taken = false;
    if (this.doc) {
      this.deps.root?.ensure();
      taken = !!this.cache && this.take(); // an edit on disk not handed over yet comes first (read fresh: a copy can keep size and time)
    }
    try {
      const next = deepMerge(this.get(), patch, this.defaults); // null: the key's default, as the file and a restart read it
      validateSettings(next);
      settled(next, this.pc);
      const rejected = Object.fromEntries(Object.entries(this.rejected).filter(([section]) => !(section in patch))); // the change replaces what was not applied
      const undo = this.share(next, patch, how.synced === true);
      const unkeep = this.kept.ahead(next);
      try { if (this.doc) this.write(next, true, rejected, how.whole); } catch (error) { unkeep(); undo(); throw error; }
      if (patch.security && 'pcUse' in patch.security) this.sharedNote = undefined; // the person answered here
      this.rejected = rejected; // only once the file says so: a failed save keeps what is held
      this.cache = next;
      this.kept.keep(next);
      this.problems = this.problems.filter((problem) => !(problem.section in patch) && problem.section in this.rejected);
      this.setNotice(undefined);
    } catch (error) {
      if (taken) this.deps.bus.emit('settings.updated', this.get()); // the patch failed, the edit it took over is in force: say so
      throw error;
    }
    const result = this.get();
    this.deps.bus.emit('settings.updated', result);
    if (!this.shared || patch.profile?.name === undefined) return result;
    this.fromShared(); // another name: that person's values hold from now on
    return this.get();
  }

  /** Another company of this PC changed a shared value: it holds here too and is announced. */
  fromShared(): void {
    if (!this.shared || !this.cache) return; // not read yet: the first read takes it
    this.fromDisk(); // an edit not handed over yet goes out first
    const next = this.get();
    const changed = this.overlay(next);
    if (changed) {
      this.cache = settled(next, this.pc);
      this.write(this.cache, false);
      this.kept.keep(this.cache, this.guessedDays);
    }
    this.setNotice(this.whole);
    if (changed) this.deps.bus.emit('settings.updated', this.get());
  }

  /** The watcher saw settings.json change: the edit is taken over and announced (nothing when it says the same). */
  fromDisk(): void {
    if (this.take()) this.deps.bus.emit('settings.updated', this.get());
  }

  // ---------------------------------------------------------------- internals

  /** Takes over an edit of the file read fresh; true when it changed what is in force (the caller announces it). */
  private take(): boolean {
    if (!this.doc) return false;
    this.doc.forget();
    if (readKey(this.doc.safeCheck()) === this.seen) return false;
    const before = this.cache;
    this.cache = this.load();
    return !before || !sameSettings(before, this.cache);
  }

  /**
   * Writes the shared keys `patch` names for the other companies, also one this company says already: chosen again, it
   * corrects what another company said; `synced`: another PC sent it. Returns the way back for a save that fails after it.
   */
  private share(next: Settings, patch: SettingsPatch, synced: boolean): () => void {
    const shared = this.shared;
    if (!shared) return () => {};
    const name = next.profile.name;
    const done: [string, { value: unknown; synced: boolean }][] = [];
    const undo = () => { for (const [key, held] of done) try { shared.write(key, name, held.value, held.synced); } catch { /* the save that failed is said */ } };
    try {
      for (const key of shared.paths(name)) {
        const [section = '', part = ''] = key.split('.');
        if (!Object.hasOwn((patch as Plain)[section] as Plain ?? {}, part)) continue;
        const value = valueAt(next, key, this.pc);
        const held = shared.read(key, name);
        if (held && isDeepStrictEqual(value, held.value)) continue; // the PC says so already
        shared.write(key, name, value, synced);
        if (held) done.push([key, held]);
      }
    } catch (error) {
      undo();
      this.deps.log?.warn('shared setting not written', { error: String(error) });
      throw new WorkforceError('unavailable', 'The settings could not be saved: the ones shared by the companies of this PC cannot be written.');
    }
    return undo;
  }

  /**
   * Puts the values shared on this PC into `settings`; true when one changed it. With `before` (the settings in force) a
   * shared key that `settings` says differently is an edit by hand: it goes on to the others.
   */
  private overlay(settings: Settings, before?: Settings): boolean {
    const shared = this.shared;
    if (!shared) return false;
    const name = settings.profile.name;
    shared.seed(name, settings);
    this.sharedNote = undefined;
    const sections = new Map<string, string[]>();
    for (const key of shared.paths(name)) {
      const section = key.slice(0, key.indexOf('.'));
      sections.set(section, [...(sections.get(section) ?? []), key]);
    }
    let changed = false;
    for (const [section, keys] of sections) {
      const next = structuredClone(settings);
      const taken: string[] = [];
      const sentOn = new Set<string>(); // the person changed it in the other company here, not another PC
      for (const key of keys) {
        const mine = valueAt(settings, key, this.pc);
        if (before && key !== PC_USE && !isDeepStrictEqual(mine, valueAt(before, key, this.pc))) {
          try { shared.write(key, name, mine); } catch (error) { this.deps.log?.warn('shared setting not written', { key, error: String(error) }); }
          continue;
        }
        const held = shared.read(key, name);
        if (!held || isDeepStrictEqual(held.value, mine)) continue;
        if (key === PC_USE) {
          const team = held.value === 'team';
          this.sharedNote = team
            ? 'Another company here says one team uses it alone. This company keeps the stricter choice until you change it in Settings › Security.'
            : 'Another company here says other people use it too, so this company treats it that way now.';
          if (team) continue; // looser: only with the person's yes in this company
        }
        const one = structuredClone(settings);
        putValue(one, key, held.value, this.pc);
        const problem = sectionProblem(section, (one as unknown as Plain)[section] ?? {}, settings, this.defaults);
        if (problem) { this.deps.log?.warn('shared setting not usable, the last value stays', { key, detail: problem }); continue; }
        putValue(next, key, held.value, this.pc);
        taken.push(key);
        if (carries(key, held, this.pc)) sentOn.add(key);
      }
      if (!taken.length || sectionProblem(section, (next as unknown as Plain)[section] ?? {}, settings, this.defaults)) continue;
      (settings as unknown as Plain)[section] = (next as unknown as Plain)[section];
      if (!before) for (const key of taken) (sentOn.has(key) ? this.carried : this.adopted).add(key);
      changed = true;
    }
    return changed;
  }

  private load(): Settings {
    const base = this.cache ?? this.kept.into(structuredClone(this.defaults)); // after a start: what was applied last stands in for a section not applied
    if (!this.doc) return settingsFrom({}, base, this.defaults).settings;
    const read = this.doc.safeCheck();
    this.seen = readKey(read);
    if (read.kind === 'missing') {
      const settings = structuredClone(this.cache) ?? this.kept.into(settingsFrom({}, base, this.defaults).settings);
      this.overlay(settings, this.cache);
      settled(settings, this.pc);
      this.rejected = {};
      this.problems = [];
      this.unusable = false;
      this.setNotice(undefined);
      this.write(settings, false);
      return settings;
    }
    const parsed = read.kind === 'ok' ? parseText(read.text) : { whole: READ_PROBLEM[read.problem] };
    if (!parsed.data) { // nothing of it can be used: the last good values stay
      this.unusable = true;
      this.rejected = {};
      this.problems = [];
      const settings = structuredClone(base);
      this.overlay(settings, this.cache);
      this.setNotice(parsed.whole);
      return settled(settings, this.pc);
    }
    const days = (parsed.data as Partial<Settings>).lifecycle?.retention?.traceDays;
    const kept = this.kept.read();
    const recorded = kept && Object.hasOwn(kept, 'lifecycle') ? retentionOf(kept).traceDays : undefined;
    // An older version, or an older copy of the file, names its own default above a number this version already applied: that one was chosen.
    const file = read.kind === 'ok' && recorded !== days ? withoutOldDefault(read.text, parsed.data, recorded !== undefined) : parsed.data;
    const { settings, problems, rejected, dropped } = settingsFrom(file, base, this.defaults);
    this.guessedDays = file !== parsed.data && days !== retentionOf(settings).traceDays;
    this.keepSecurity(settings, rejected, problems); // Sicher-Runde: the security section changes only through update()
    this.overlay(settings, this.cache);
    settled(settings, this.pc);
    this.unusable = false;
    this.rejected = rejected;
    this.problems = problems;
    this.setNotice(parsed.whole);
    if (dropped.length) this.deps.log?.info('settings no longer known, left out of settings.json', { keys: dropped });
    // Whole and current: written only when the text differs – never over a file whose sections only fail together.
    if (!problems.some((problem) => problem.section === 'settings')) this.write(settings, false);
    this.kept.keep(settings, this.guessedDays);
    return settings;
  }

  /**
   * Sicher-Runde 19.11.2026 (FX1 H4: in every mode): an edit of settings.json that changes the `security` section is not applied –
   * the section in force stays, the file is written back with it and the edit is kept as settings.rejected.json, with a
   * quiet notice. The person changes it in Settings › Security (update()); a linked PC's copy comes through update() too.
   */
  private keepSecurity(settings: Settings, rejected: Plain, problems: FileProblem[]): void {
    const before = this.cache ? { security: this.cache.security } : this.kept.read(); // REVIEW-2 9: the first read too
    if (!before) return;
    if (sameSettings(before.security, settings.security) && !Object.hasOwn(rejected, 'security')) return;
    this.doc?.keepRejected('copy');
    if (before.security === undefined) delete settings.security; else settings.security = structuredClone(before.security);
    delete rejected.security;
    problems.push({ section: 'security', detail: 'the security settings change only in Settings › Security; the edit is kept in settings.rejected.json' });
  }

  /** Writes `settings` (sections not applied stay as written); `strict` throws when it fails, else it is logged. */
  private write(settings: Settings, strict: boolean, rejected = this.rejected, whole = false): void {
    const doc = this.doc!;
    this.writeSchema();
    const why = Object.fromEntries([...this.problems].reverse().map((problem) => [problem.section, problem.detail]));
    const text = settingsText(settings, this.pc, rejected, why);
    const read = doc.safeCheck();
    if (!whole && read.kind === 'ok' && read.text === canonical(text)) { this.seen = readKey(read); this.guessedDays = false; return; } // it already says this; `whole` also finds out whether it can be saved
    const refusal = this.refusal(text, read);
    if (refusal) { // the file stays as it is: an explicit save says why, an automatic write waits
      this.deps.log?.warn('settings.json not written', { reason: refusal });
      if (strict) throw new WorkforceError('unavailable', `The settings could not be saved: ${refusal}`);
      return;
    }
    try {
      doc.write(text, undefined, whole || (!!this.cache && !!this.wholeWhile?.())); // it may ask get(), which has an answer only then
    } catch (error) {
      this.deps.log?.warn('settings.json not written', { error: String(error) });
      if (strict) throw new WorkforceError('unavailable', 'The settings could not be saved: settings.json in the Autark folder cannot be written.');
      return;
    }
    this.seen = `text:${canonical(text)}`;
    this.unusable = this.guessedDays = false;
  }

  /** Why `text` must not be written now (undefined: it may): it would pass the size limit, or the file holds text that cannot be used and its copy aside failed. */
  private refusal(text: string, read: TextRead): string | undefined {
    if (Buffer.byteLength(text) > SETTINGS_FILE_MAX_BYTES) return 'settings.json would be larger than 1 MiB with its comments and formatting. Remove some of its content and save again.';
    if (!this.unusable || read.kind === 'missing' || this.doc!.keepRejected('copy')) return undefined;
    const real = (() => { try { return statFile(this.doc!.file)?.isFile(); } catch { return true; } })(); // a link or folder holds nothing to keep
    return real ? 'settings.json holds text Autark cannot read and a copy to settings.rejected.json failed, so it stays as it is. Fix it there or free settings.rejected.json and save again.' : undefined;
  }

  /** settings.schema.json beside the file, written when missing or out of date (once per start; a failure is logged). */
  private writeSchema(): void {
    if (this.schemaDone) return;
    this.schemaDone = true;
    const file = path.join(path.dirname(this.doc!.file), SETTINGS_SCHEMA_FILE);
    const text = schemaText(this.pc);
    try {
      const read = readText(file, { maxBytes: SETTINGS_FILE_MAX_BYTES });
      if (read.kind === 'ok' && read.text === canonical(text)) return;
      writeAtomic(file, text, this.deps.root);
    } catch (error) {
      this.deps.log?.warn('settings.schema.json not written', { error: String(error) });
    }
  }

  /** The notice for the problems now (and `whole`: the file cannot be used at all); logged only when it changes. */
  private setNotice(whole: string | undefined): void {
    this.whole = whole;
    const file = whole || this.problems.length ? noticeText(this.problems, whole) : undefined;
    const text = [file, this.sharedNote].filter(Boolean).join(' ') || undefined;
    if (text === this.noticeText) return;
    this.noticeText = text;
    if (file) this.deps.log?.warn('settings.json not fully applied', { detail: text });
  }
}
