// A calendar whose sign-in expired (status 'reconnect': Google's invalid_grant – a client in "Testing" ends its sign-ins
// after 7 days –, a refresh token gone from the vault, Microsoft's 401 after a fresh token) asks the person once: one
// to-do "Connect … again" with one button. The button opens the provider's consent in the browser; once it is done the
// source syncs again and the mirror and the AI's writes go on by themselves. The to-do ends by itself as soon as the
// calendar works again – whichever way it was connected (this button, Settings › Calendar) – or is removed; a consent
// that ended without a connection brings one new to-do, never a stream of them (and a to-do closed by hand comes back after a day at the earliest).
// Owns: that to-do and its mark (kv 'calendar-reconnect': source id → to-do id). Never: the consent itself
// (oauth-account.ts), a token, a sync.

import { HUMAN_ID, SYSTEM_ID } from '../../../shared/ids.ts';
import { UNFINISHED } from '../../../shared/model/tasks.ts';
import type { CalendarSourceKind } from '../../../shared/model/calendar.ts';
import { KvRepo } from '../../store/kv.ts';
import type { SourcesDeps } from './index.ts';
import type { SourceRecord } from './repo.ts';

export const RECONNECT_ORIGIN = { source: 'system', label: 'Calendar sign-in' } as const;
const NS = 'calendar-reconnect';
/** When a to-do was last made for a source (source id → time): a to-do the person closed by hand is not made again within ASK_AGAIN_MS. */
const ASKED_NS = 'calendar-reconnect-asked';
const ASK_AGAIN_MS = 24 * 3_600_000;
const NAMES: Partial<Record<CalendarSourceKind, string>> = { google: 'Google Calendar', microsoft: 'Outlook calendar' };

export interface ReconnectDeps {
  s: SourcesDeps;
  /** The person's sources as they are now. */
  sources(): SourceRecord[];
  /** Opens the consent of this kind in the browser; undefined where one click cannot do it (CalDAV: a password). */
  connect(kind: CalendarSourceKind): (() => Promise<unknown>) | undefined;
  /** A consent of this kind is open in the browser now. */
  waiting(kind: CalendarSourceKind): boolean;
}

export class ReconnectNotice {
  private readonly d: ReconnectDeps;
  private readonly kv: KvRepo;
  private off?: () => void;

  constructor(d: ReconnectDeps) { this.d = d; this.kv = new KvRepo(d.s.db); }

  /** Follows the button: an answered to-do of a calendar still expired opens its consent. */
  start(): void {
    this.off = this.d.s.bus.on('task.upserted', (view) => {
      if (view.status !== 'done' || view.origin?.label !== RECONNECT_ORIGIN.label) return;
      const record = this.d.sources().find((source) => this.kv.get<string>(NS, source.id) === view.id);
      if (record?.status !== 'reconnect') return;
      void this.d.connect(record.kind)?.().catch((error: unknown) => this.d.s.log?.info('calendar reconnect did not open', { kind: record.kind, error: String(error).slice(0, 120) }));
    });
  }

  stop(): void { this.off?.(); this.off = undefined; }

  /** After every change of the sources: one open to-do per expired calendar, none for a calendar that works or is gone. */
  reconcile(): void {
    const tasks = this.d.s.tasks;
    if (!tasks) return;
    const sources = this.d.sources();
    const now = this.d.s.clock.now();
    for (const { key, value } of this.kv.list<string>(NS)) {
      const record = sources.find((source) => source.id === key);
      const todo = tasks.get(value);
      const open = todo && UNFINISHED.includes(todo.status);
      if (record?.status === 'reconnect' && open) continue;
      if (open) tasks.finish(value, { status: record ? 'done' : 'dropped', summary: record ? 'Connected again.' : 'The calendar was removed.' }, SYSTEM_ID);
      this.kv.delete(NS, key);
      if (!record || record.status !== 'reconnect') this.kv.delete(ASKED_NS, key); // connected again or removed: a later expiry asks at once
    }
    for (const record of sources) {
      if (record.status !== 'reconnect' || this.kv.has(NS, record.id) || this.d.waiting(record.kind)) continue;
      const asked = this.kv.get<number>(ASKED_NS, record.id);
      if (asked !== undefined && now - asked < ASK_AGAIN_MS) continue; // closed by hand: not again on every change
      const id = this.ask(record);
      if (id) { this.kv.set(NS, record.id, id, now); this.kv.set(ASKED_NS, record.id, now, now); }
    }
  }

  private ask(record: SourceRecord): string | undefined {
    const oneClick = Boolean(this.d.connect(record.kind));
    const why = `The sign-in of ${record.label} has expired, so Autark can neither read it nor write the appointments you or your AI make into it.`;
    const how = oneClick ? 'Connect again opens the sign-in in your browser; after it everything syncs again by itself.' : 'Settings › Calendar: remove it and add it again with its current password.';
    try {
      return this.d.s.tasks!.create({
        title: `Connect ${NAMES[record.kind] ?? record.label} again`, notes: `${why}\n\n${how}`, assigneeKind: 'human', assigneeId: HUMAN_ID, createdBy: SYSTEM_ID, origin: { ...RECONNECT_ORIGIN },
        ...(oneClick ? { widget: { type: 'confirm', instructions: how, confirmLabel: 'Connect again' } } : {}),
      }, { clientId: `${NS}:${record.id}:${this.d.s.clock.now()}`, ...(oneClick ? { runtimeWidget: true } : {}) }).id;
    } catch (error) {
      this.d.s.log?.warn('calendar reconnect to-do not made', { kind: record.kind, error: String(error).slice(0, 120) });
      return undefined;
    }
  }
}
