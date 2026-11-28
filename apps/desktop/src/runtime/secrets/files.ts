// The route files of the secrets catalog (owner 29.10.2026 – a catalog like a skill: a few routes, one file per route
// listing several entries; file-format.ts): <data>/secrets/<route>.md. Round Schlank 27.11.2026 (owner: one source of
// truth per thing): they are the one store of what describes an entry – name, description, tags, source and route; the
// table keeps the value (vault, service.ts). The owner of the data folder entry 'secrets' (runtime/root/watcher.ts) with
// one TextDoc per route (runtime/root/text-doc.ts: atomic writes the watcher knows as the app's own, rejected copies,
// quiet notices). Everything here runs at once (no queue):
//   - held in memory as read: start reads every route file; the vault reads an entry's description here (get) and writes
//     it here (set, delete), and the route files it touches are written again at once;
//   - an edit on disk (an editor, a script, an AI) is read as it is: a known value in it becomes its handle (redacted), a
//     section in another route's file moves the entry there, a named section without a usable id gets one (entry-id.ts),
//     an entry with a stored value that the file leaves out is written back (deleting is done in Settings or with
//     secrets.delete), one without a value goes; the vault's observers hear each entry with a value that changed (the
//     device sync). A name, description or tag over its limit is cut and the person's text kept as <route>.rejected.md
//     ('invalid'); the file is then written in its normal form, so a value never stays on disk;
//   - a section whose id has no stored value is a "value missing" entry (missing(): storing its value in Settings or with
//     secrets.save makes it the vault's entry); a file too large, not text or unreadable is left alone with a quiet notice
//     until the app has its entries in memory again, then kept aside as the rejected copy and written anew;
//   - without a data folder (tests, fakes) the descriptions live only in memory.
// Every change is told as 'secrets.changed'.
// Owns: these rules, the folder and the descriptions in memory. Never: writes a value, decides who may use a secret,
// treats file text as a permission, or polls.

import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import type { Bus } from '../bus.ts';
import type { Clock, Logger } from '../contracts.ts';
import type { SecretFileEntry, SecretFileNotice, SecretFileProblem } from '../../shared/model/security.ts';
import { ROOT_SECRETS } from '../root/layout.ts';
import { TextDoc, canonical } from '../root/text-doc.ts';
import type { RootWatcher } from '../root/watcher.ts';
import { FILE_LIMITS, fileName, idOfFile, normalMeta, parseRouteFile, renderRouteFile, routeOfFile, type SecretFacts, type SecretMeta } from './file-format.ts';
import { newEntryId } from './entry-id.ts';

/** An id a handle can carry (secret://<id>). */
const USABLE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_FILES = 1000;

export const FILE_NOTICES: Record<SecretFileProblem, string> = {
  invalid: 'Its file had a name, description or tag over the limit; the app cut it and kept the text as a rejected copy.',
  'too-large': 'Its file is too large to read; the app keeps it as it is.',
  'not-text': 'Its file is not plain text; the app keeps it as it is.',
  unreadable: 'Its file could not be read.',
};

/** What the vault gives the files: its entries with a stored value, its redactor, and who hears an edit on disk. */
export interface SecretFilesLink {
  facts(): SecretFacts[];
  redact(text: string): string;
  changed(id: string): void;
}

export interface SecretFilesDeps {
  /** Absent: the descriptions live only in memory (tests, fakes). */
  dataDir?: string;
  clock: Clock;
  log?: Logger;
  bus?: Pick<Bus, 'emit'>;
  /** The data folder watcher (absent: no live pick-up of edits on disk). */
  root?: Pick<RootWatcher, 'register' | 'wrote' | 'flush'>;
}

const same = (a: SecretMeta | undefined, b: SecretMeta) => JSON.stringify(a) === JSON.stringify(b);

export class SecretFiles {
  private readonly deps: SecretFilesDeps;
  private readonly meta = new Map<string, SecretMeta>();
  private readonly docs = new Map<string, TextDoc<SecretFileProblem>>();
  private link: SecretFilesLink = { facts: () => [], redact: (text) => text, changed: () => undefined };
  private off: Array<() => void> = [];
  private emitting?: ReturnType<typeof setTimeout>;

  constructor(deps: SecretFilesDeps) {
    this.deps = deps;
  }

  /** The vault this store describes (service.ts calls it once). */
  attach(link: SecretFilesLink): void {
    this.link = link;
  }

  get folder(): string | undefined {
    return this.deps.dataDir ? path.join(this.deps.dataDir, ROOT_SECRETS) : undefined;
  }

  /** What describes `id` (a single secret, a group or a "value missing" entry). */
  get(id: string): SecretMeta | undefined {
    return this.meta.get(id);
  }

  /**
   * Start-up: the folder, the watcher, every route file read; then `table` – descriptions the table still holds (before
   * round Schlank) for entries no file lists – written into the files. Returns the ids of `table` now kept in a file.
   */
  start(table: ReadonlyMap<string, SecretMeta> = new Map()): string[] {
    const folder = this.folder;
    if (folder) {
      mkdirSync(folder, { recursive: true, mode: 0o700 });
      if (!this.off.length && this.deps.root) this.off.push(this.deps.root.register(ROOT_SECRETS, (event) => this.onDisk(event.parts)));
      for (const route of this.fileRoutes()) this.read(route, false);
    }
    const kept: string[] = [];
    const added = new Map<string, string[]>();
    for (const [id, meta] of table) {
      if (this.meta.has(id)) { kept.push(id); continue; } // a file lists it already: the table's copy is the older one
      const next = normalMeta(meta).meta;
      this.meta.set(id, next);
      added.set(next.route, [...(added.get(next.route) ?? []), id]);
    }
    for (const [route, ids] of added) if (this.write(route)) kept.push(...ids);
    this.deps.log?.info('secret files read', { entries: this.meta.size, moved: kept.length });
    return kept;
  }

  stop(): void {
    for (const off of this.off.splice(0)) off();
  }

  /** Hands the watcher's pending events over now (tests). */
  flush(): void {
    this.deps.root?.flush(ROOT_SECRETS);
  }

  /** The vault saved what describes `id`: its route file (and the one it left) is written again. */
  set(id: string, meta: SecretMeta): void {
    const next = normalMeta(meta).meta;
    const prev = this.meta.get(id);
    this.meta.set(id, next);
    this.write(next.route);
    if (prev && prev.route !== next.route) this.write(prev.route);
    this.emit();
  }

  /** The vault removed `id` (or it became a field of a group): it leaves its route file. */
  delete(id: string): void {
    const prev = this.meta.get(id);
    if (!prev) return;
    this.meta.delete(id);
    this.write(prev.route);
    this.emit();
  }

  /** The stored value of `id` changed (its kind or fields): its route file shows it. */
  refresh(id: string): void {
    const route = this.meta.get(id)?.route;
    if (route) this.write(route);
    this.emit();
  }

  /** The entries without a stored value ("value missing"), as their files say. */
  missing(): SecretFileEntry[] {
    const known = this.known();
    const out: SecretFileEntry[] = [];
    for (const [id, meta] of this.meta) {
      if (known.units.has(id) || known.fields.has(id)) continue;
      out.push({ id, name: meta.name, ...(meta.purpose ? { purpose: meta.purpose } : {}), kind: (meta.kind ?? 'api_key') as SecretFileEntry['kind'], route: meta.route, ...(meta.tags.length ? { tags: meta.tags } : {}) });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  notices(): SecretFileNotice[] {
    const out: SecretFileNotice[] = [];
    for (const [route, doc] of this.docs) if (doc.notice) out.push({ id: route, problem: doc.notice.problem, text: FILE_NOTICES[doc.notice.problem], at: doc.notice.at });
    return out;
  }

  /** One route file into memory (see the header); `tell`: the vault's observers hear what changed (not at start). */
  private read(route: string, tell: boolean): void {
    const doc = this.doc(route);
    const file = doc.safeCheck();
    const known = this.known();
    const changed: string[] = [];
    if (file.kind === 'problem') {
      doc.setNotice(file.problem);
      if (this.entriesOf(route).length && doc.keepRejected('move')) this.write(route);
      return;
    }
    const seen = new Set<string>();
    const touched = new Set([route]);
    let cut = false;
    if (file.kind === 'ok') {
      const parsed = parseRouteFile(file.text).entries;
      this.giveIds(parsed, known.units);
      const redact = (text: string) => this.link.redact(text);
      for (const section of parsed) {
        const id = section.id;
        if (!id || !USABLE_ID.test(id) || known.fields.has(id) || seen.has(id)) continue;
        const prev = this.meta.get(id);
        if (!section.name && !prev && !known.units.has(id)) continue;
        seen.add(id);
        const next = normalMeta({
          name: redact(section.name) || prev?.name || id, purpose: redact(section.purpose), route, tags: section.tags.map(redact),
          ...(section.source ? { source: redact(section.source) } : {}), ...(known.units.has(id) ? {} : { kind: section.kind ?? prev?.kind ?? 'api_key' }),
        });
        cut ||= next.cut;
        if (prev && prev.route !== route) touched.add(prev.route);
        if (!same(prev, next.meta)) { this.meta.set(id, next.meta); changed.push(id); }
      }
    }
    // What this route listed and the file leaves out: an entry with a stored value is written back, one without goes.
    for (const [id, meta] of [...this.meta]) if (meta.route === route && !seen.has(id) && !known.units.has(id)) { this.meta.delete(id); changed.push(id); }
    if (cut && file.kind === 'ok') {
      try { doc.writeRejected(this.link.redact(file.text)); } catch (error) { this.deps.log?.debug('rejected secret file not kept', { route, error: String(error) }); }
    }
    doc.setNotice(cut ? 'invalid' : undefined);
    for (const name of touched) this.write(name);
    if (tell) for (const id of changed) if (known.units.has(id)) this.link.changed(id);
    if (changed.length) this.emit();
  }

  /** A named section without a usable id gets a new one (from its name), unique against the vault and every entry. */
  private giveIds(parsed: Array<{ id?: string; name: string }>, units: ReadonlySet<string>): void {
    if (!parsed.some((entry) => entry.name && (!entry.id || !USABLE_ID.test(entry.id)))) return;
    const taken = [...units, ...this.meta.keys(), ...parsed.map((entry) => entry.id ?? '')].filter(Boolean).map((id) => ({ id }));
    for (const entry of parsed) {
      if (!entry.name || (entry.id && USABLE_ID.test(entry.id))) continue;
      entry.id = newEntryId(taken, [], entry.name);
      taken.push({ id: entry.id });
    }
  }

  /** A watcher event below <data>/secrets: one route file, or (unknown or the folder itself) every one. */
  private onDisk(parts: readonly string[] | undefined): void {
    const route = parts?.length === 1 ? routeOfFile(parts[0]) : undefined;
    const routes = route ? [route] : [...new Set([...this.fileRoutes(), ...[...this.meta.values()].map((meta) => meta.route)])];
    for (const name of routes) {
      try { this.read(name, true); } catch (error) { this.deps.log?.warn('secret file not read', { route: name, error: String(error) }); }
    }
  }

  /** Writes a route's file from memory unless it already says that (no entries: the file goes); false when it failed. */
  private write(route: string): boolean {
    const folder = this.folder;
    if (!folder) return true;
    const file = path.join(folder, fileName(route));
    const facts = new Map(this.link.facts().map((entry) => [entry.id, entry]));
    const entries = this.entriesOf(route).map(([id, meta]) => ({ id, meta, ...(facts.has(id) ? { facts: facts.get(id) } : {}) }));
    try {
      if (!entries.length) {
        if (existsSync(file)) { rmSync(file, { force: true }); this.deps.root?.wrote(file, null); }
        this.docs.get(route)?.forget();
        return true;
      }
      const doc = this.doc(route);
      const text = renderRouteFile(route, entries);
      const now = doc.safeCheck();
      if (now.kind === 'ok' && now.text === canonical(text)) { doc.adopt(now.sig); return true; }
      if (now.kind === 'problem') doc.keepRejected('move');
      doc.write(text);
      return true;
    } catch (error) {
      this.deps.log?.warn('secret file not written', { route, error: String(error) });
      return false;
    }
  }

  /** 'secrets.changed', once for the changes of one moment (a password import stores hundreds at once). */
  private emit(): void {
    if (this.emitting || !this.deps.bus) return;
    this.emitting = setTimeout(() => {
      this.emitting = undefined;
      try { this.deps.bus?.emit('secrets.changed', {}); } catch { /* listeners only */ }
    }, 0);
    (this.emitting as { unref?: () => void }).unref?.();
  }

  private doc(route: string): TextDoc<SecretFileProblem> {
    let doc = this.docs.get(route);
    if (!doc) {
      doc = new TextDoc<SecretFileProblem>({
        file: path.join(this.folder!, fileName(route)), limits: FILE_LIMITS, clock: this.deps.clock, writes: this.deps.root,
        onNotice: (notice) => { if (notice) this.deps.log?.warn('secret file notice', { route, problem: notice.problem }); },
      });
      this.docs.set(route, doc);
    }
    return doc;
  }

  private entriesOf(route: string): Array<[string, SecretMeta]> {
    return [...this.meta].filter(([, meta]) => meta.route === route);
  }

  /** The ids with a stored value (single secrets and groups) and the ids of grouped fields. */
  private known(): { units: Set<string>; fields: Set<string> } {
    const facts = this.link.facts();
    return { units: new Set(facts.map((entry) => entry.id)), fields: new Set(facts.flatMap((entry) => entry.fieldIds)) };
  }

  /** The route files in the folder (rejected copies and other files left out), at most MAX_FILES. */
  private fileRoutes(): string[] {
    try {
      return readdirSync(this.folder!, { withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => idOfFile(entry.name))
        .filter((key): key is string => key !== undefined && routeOfFile(fileName(key)) !== undefined).sort().slice(0, MAX_FILES);
    } catch { return []; }
  }
}
