// The sections of settings.json last applied, kept in the database, so that the first read after a start knows them.
// The security section: an edit made while the app was closed is put back (service.ts keepSecurity). The AI and lifecycle
// sections only stand in for a section the file cannot apply: on a restart the task limit must not fall to 0, nor "keep
// everything" to the default days. The days kept here also tell a choice from an older version's default (service.ts load).
// Owns: these records (kv 'settings.security' and 'settings.lifecycle'). Never: decides what is applied (service.ts).

import type { Clock, Logger } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import type { Settings } from '../../shared/model/system.ts';
import { KvRepo } from '../store/kv.ts';
import { sameSettings } from './read.ts';

const NS = 'settings.security';
/** The lifecycle section has a record of its own: an older version writes the other one anew with only the two sections it knows. */
const LIFECYCLE_NS = 'settings.lifecycle';
const KEY = 'applied';
const SECTIONS = ['security', 'ai', 'lifecycle'] as const;
/** A lifecycle section that is missing was not kept yet (only older versions ran here); undefined: a section held the defaults. */
export type Applied = Partial<Pick<Settings, typeof SECTIONS[number]>>;

export class LastApplied {
  private readonly d: { db?: Db; clock: Clock; log?: Logger };

  constructor(deps: { db?: Db; clock: Clock; log?: Logger }) { this.d = deps; }

  /** Undefined: no record – the first start of this version or a new company. */
  read(): Applied | undefined {
    if (!this.d.db) return undefined;
    try {
      const kv = new KvRepo(this.d.db);
      const kept = kv.get<Applied>(NS, KEY);
      const own = kv.get<Applied>(LIFECYCLE_NS, KEY);
      if (!kept) return undefined;
      return { security: kept.security ?? undefined, ai: kept.ai ?? undefined, ...(own ? { lifecycle: own.lifecycle ?? undefined } : {}) } as Applied;
    } catch { return undefined; }
  }

  /** `settings` with the sections last applied, when there is a record. */
  into(settings: Settings): Settings {
    const kept = this.read();
    if (!kept) return settings;
    for (const key of SECTIONS) {
      if (!Object.hasOwn(kept, key)) continue;
      if (kept[key] === undefined) delete settings[key]; else settings[key] = structuredClone(kept[key]) as never;
    }
    return settings;
  }

  /**
   * Keeps the sections now in force (written only when one changed). `guessed`: the days for old work are only read as an
   * older version's default and settings.json does not say the new ones yet; recorded, the next start would take them for settled.
   */
  keep(settings: Settings, guessed = false): void {
    const { db, clock } = this.d;
    if (!db) return;
    const kept = this.read();
    if (kept && SECTIONS.every((key) => (guessed && key === 'lifecycle') || (Object.hasOwn(kept, key) && sameSettings(kept[key], settings[key])))) return;
    try {
      const kv = new KvRepo(db);
      db.tx(() => {
        kv.set(NS, KEY, { security: settings.security ?? null, ai: settings.ai ?? null }, clock.now());
        if (!guessed) kv.set(LIFECYCLE_NS, KEY, { lifecycle: settings.lifecycle ?? null }, clock.now());
      });
    } catch (error) { this.failed(error); }
  }

  /**
   * Keeps the lifecycle section of a change before settings.json says it: an app that ends in between must not leave a
   * choice that reads like an older version's default later. Returns the way back, for a file that could not be saved.
   */
  ahead(settings: Settings): () => void {
    const { db, clock } = this.d;
    if (!db) return () => {};
    try {
      const kv = new KvRepo(db);
      const before = kv.get<Applied>(LIFECYCLE_NS, KEY);
      if (before && sameSettings(before.lifecycle ?? undefined, settings.lifecycle)) return () => {};
      kv.set(LIFECYCLE_NS, KEY, { lifecycle: settings.lifecycle ?? null }, clock.now());
      return () => {
        try { if (before) kv.set(LIFECYCLE_NS, KEY, before, clock.now()); else kv.delete(LIFECYCLE_NS, KEY); } catch (error) { this.failed(error); }
      };
    } catch (error) { this.failed(error); return () => {}; }
  }

  private failed(error: unknown): void { this.d.log?.warn('settings last applied not kept', { error: String(error) }); }
}
