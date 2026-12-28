// What keeps this company awake (system.restReadiness)? 23.12.2026, owner: "eine Firma, die gerade wirklich komplett
// stillsteht, dass die einfach keine Arbeitsspeicher braucht … außer die wird eben selbstständig gebraucht". A company that
// stands still ends itself and its wake helper starts it again – so everything only a running company notices or answers
// must be in this list. One word per kind; a check that fails counts as busy ('unknown'), never as still.
// Not in it, because the next start makes up for it: the runtime's own periodic jobs (usage, catalog, cleaning, the text
// feed), reminders and cron times (they are the next due time, wakes/next-due.ts), the settings and skill folders.
// 24.12.2026: the reminder of a task that fell silent is none of these. It has no time anywhere and only the pass of a
// running company gives it, so it is open work ('work', tasks/ownership.ts quietAhead).
// Owns: these facts and their words. Never: decides whether the company rests (shared/model/company-rest.ts with
// main/company-rest.ts), ends or starts anything, writes anything.

import type { RuntimeServices } from '../contracts.ts';
import '../contracts/apps.ts'; // services.apps
import '../contracts/cloud.ts'; // services.cloud
import type { RestFacts } from '../../shared/model/company-rest.ts';
import type { RemoteState } from '../../shared/model/remote.ts';
import { daySettingsOf } from '../../shared/model/day-settings.ts';
import { phoneSettings, routeConfig } from '../calls/phone-wiring.ts';
import { relaysMeeting } from '../calls/relay/relay-wiring.ts';
import { callLogOf, recordingsOf, ringsOf } from '../calls/wiring.ts';
import { dayZone } from '../day/clock.ts';
import { nightOf } from '../day/keep-awake.ts';
import { waitsForDevice } from '../devices/back-wake.ts';
import { isSetUp } from '../devices/connect.ts';
import { foldersOf } from '../devices/folders/service.ts';
import { receivingFiles } from '../devices/receive-file.ts';
import { DevicesRepo } from '../devices/repo.ts';
import { firesHere, homeElsewhere, links, ownRow } from '../devices/sync/home.ts';
import { laneBusy } from '../devices/sync/lane.ts';
import { filePulse, fileTransferBusy } from '../devices/sync/lane-activity.ts';
import { HAS_NS, POSITION_NS, running, type Has } from '../devices/sync/pull.ts';
import { currentWakeFile } from '../devices/wake-keeper.ts';
import { parseWakeFile, wakeable } from '../devices/wake-sign.ts';
import { SERVICE_ACCOUNT_IDS } from '../feedback/receive.ts';
import { readReceiver } from '../feedback/receiver.ts';
import { GRANT_MS } from '../security/approvals.ts';
import { KvRepo } from '../store/kv.ts';
import type { LeaseInfo } from '../system/supervisor.ts';
import { backgroundAgents } from '../tools/builtin/background.ts';
import type { Core } from './services.ts';
import { TYPING_MS } from './restart-readiness.ts';

export interface RestSources {
  s: RuntimeServices;
  core: {
    dispatcher: Pick<Core['dispatcher'], 'activity'>;
    supervisor: { leases(): ReadonlyArray<Pick<LeaseInfo, 'owner' | 'turn'>> };
    workState: Pick<Core['workState'], 'now'>;
  };
  /** A phone, a page or another program is connected to this runtime – main and its window say for themselves (rpc/server.ts used). */
  used(): boolean;
  /** An agent's own browser is open. */
  browserOpen(): boolean;
  remote: { state(): Pick<RemoteState, 'incoming' | 'outgoing' | 'enter' | 'adding'>; invites(): ReadonlyArray<{ status: string }> };
  /** The peer listener is held open for a device being linked. */
  peerHeld(): boolean;
  /** When a person last typed. */
  typedAt(): number;
}

export interface RestReadiness extends RestFacts {
  /** "Keep this PC awake" is on: whoever ends the company for a rest must see to that hold. */
  awake: boolean;
}

/** A page linked by code cannot start this company (it is served by it): one opened within this time keeps it awake. */
export const BROWSER_USED_MS = 30 * 24 * 60 * 60_000;

/** Lines of the change list a PC writes by itself all the time: nobody misses them until the next start. */
const NOISE = "('readings', 'accounts', 'logins')";

/**
 * Programs that stand by or only read something for a moment: they hold no work. An engine's kept server (codex, acp)
 * counts only while a turn uses it. Every other program is somebody's work.
 */
const STANDING = new Set(['detect', 'fresh-path', 'claude-status', 'claude-usage', 'claude-help', 'claude-purge', 'acp-help', 'cli-prune', 'computer']);
const KEPT = new Set(['codex', 'acp']);
export function worksFor(lease: Pick<LeaseInfo, 'owner' | 'turn'>): boolean {
  const kind = lease.owner.split(':')[0]!;
  return !STANDING.has(kind) && !(KEPT.has(kind) && lease.turn !== true);
}

type Check = readonly [word: string, busy: (from: RestSources, now: number) => boolean];

/** Everything besides open work and the next due time. The words go into the log of a company that stays awake. */
export const CHECKS: readonly Check[] = [
  // Work and programs
  ['work', ({ s, core }) => core.dispatcher.activity().length > 0 || backgroundAgents(s.db).length > 0],
  ['process', ({ core }) => core.supervisor.leases().some(worksFor)],
  ['browser', (from) => from.browserOpen()],
  // Who looks or talks
  ['client', (from) => from.used()],
  ['phone', ({ s }) => s.devices.list().some((device) => device.kind === 'phone' && device.status === 'online')],
  ['page', ({ s }, now) => new DevicesRepo(s.db).list({ kinds: ['browser'] }).some((page) => !page.revokedAt && page.status !== 'revoked' && now - (page.lastSeenAt ?? page.pairedAt ?? now) < BROWSER_USED_MS)],
  ['typing', (from, now) => now - from.typedAt() < TYPING_MS],
  ['call', ({ s }) => (callLogOf(s)?.running().length ?? 0) > 0 || ringsOf(s)?.ringing() !== undefined || (ringsOf(s)?.live().length ?? 0) > 0 || recordingsOf(s)?.busy === true || relaysMeeting(s)],
  ['phone-answering', ({ s }) => phoneSettings(s).answer === true || !('missing' in routeConfig(s))],
  // What tells this company something from outside, only while it runs
  ['watch', ({ s }) => s.db.all<{ owner: string }>(`SELECT DISTINCT assignee_id AS owner FROM tasks WHERE status IN ('open', 'waiting') AND assignee_kind = 'agent'
    AND assignee_id IS NOT NULL AND json_valid(ledger) AND json_extract(ledger, '$.watch') IS NOT NULL`).some(({ owner }) => firesHere(s, owner))],
  ['mail', ({ s }) => (s.apps?.list() ?? []).some((app) => app.transport === 'mail')],
  ['folder', ({ s }) => { const sync = foldersOf(s); return [...sync.store.folders()].some(([id, members]) => [...members.keys()].some((member) => sync.runs(id, member))); }],
  ['feedback', ({ s }) => s.settings.get().feedback.receive !== false && readReceiver(s) !== undefined && s.secrets.list().some(({ id }) => (SERVICE_ACCOUNT_IDS as readonly string[]).includes(id))],
  // Only the PC that asked takes the answer (security/answer-relay.ts), for a day: older ones end below, or at the next start (service.ts reconcile)
  ['approval', ({ s }, now) => s.security.requests().some(({ at }) => now - at <= GRANT_MS)],
  // What still has to leave this PC
  ['delivery', ({ s }) => s.db.get('SELECT 1 AS ok FROM pending_deliveries LIMIT 1') !== undefined],
  ['notice', ({ s }) => s.notifications?.waiting === true],
  ['cloud', ({ s }, now) => s.cloud?.jobs.needsStop(now) ?? false],
  ['back-wake', ({ s }) => waitsForDevice(s)],
  ['handover', ({ s }, now) => s.db.all<{ agent: string }>('SELECT DISTINCT agent_id AS agent FROM wakes WHERE claimed_at IS NOT NULL OR due_at <= ?', [now]).some(({ agent }) => homeElsewhere(s, agent) !== undefined)],
  ['file', ({ s }) => receivingFiles(s) || fileTransferBusy(s) || laneBusy(s)],
  ['sync', ({ s }) => behind(s)],
  // Who could not start it again
  // Another CEO's PC or phone is none of the wake file's either (wake-keeper.ts ownRow)
  ['people', ({ s }) => links(s.db).some(({ record, link }) => link.kind !== 'ceo' || !ownRow(s.db, record.id))
    || phones(s).some((phone) => phone.personId || !ownRow(s.db, phone.id))],
  ['old-pc', ({ s }) => links(s.db).some(({ record, link }) => link.kind === 'ceo' && record.caps?.restWakes !== true)],
  ['no-helper', ({ s }) => currentWakeFile(s) === undefined],
  ['unreachable', ({ s }) => unreachable(s)],
  // Under way
  ['setup', ({ s }) => !isSetUp(s)],
  ['linking', (from) => { const state = from.remote.state(); return state.incoming.length > 0 || !!state.outgoing || !!state.enter || !!state.adding || from.peerHeld() || from.remote.invites().some(({ status }) => status === 'open'); }],
];

/** With no peers the helper only starts what is open or due. Otherwise every peer of mine needs a pin the helper
 * actually accepts: a missing key, a bad fingerprint or the pin limit can leave just one of them out. */
function unreachable(s: RuntimeServices): boolean {
  const file = currentWakeFile(s);
  if (!file) return false; // no-helper
  const pcs = links(s.db).filter(({ link }) => link.kind === 'ceo').map(({ record }) => record);
  const peers = [...pcs, ...phones(s).filter((phone) => !phone.personId)];
  if (!peers.length) return false;
  const helper = parseWakeFile(JSON.stringify(file));
  return peers.some((peer) => (!helper || !wakeable(helper)
    || !helper.pins.some((pin) => pin.fp === peer.fingerprint && pin.pub === peer.publicKey))
    && ownRow(s.db, peer.id)); // other people's devices already count under 'people'
}

/** The phones paired with this company. */
const phones = (s: RuntimeServices) => new DevicesRepo(s.db).list({ kinds: ['phone'] }).filter((phone) => !phone.revokedAt && phone.status !== 'revoked');

/**
 * An own PC has not taken every change from here. It would show an old chat until this company starts again, and it cannot
 * know that there is more – so its next contact is waited for, also when that PC is off.
 */
function behind(s: RuntimeServices): boolean {
  const own = links(s.db).filter(({ link }) => link.kind === 'ceo');
  if (!own.length) return false;
  const latest = newestLine(s);
  const kv = new KvRepo(s.db);
  const sync = running.get(s);
  return own.some(({ record }) => {
    if (record.n === undefined) return true;
    const has = kv.get<Has>(HAS_NS, String(record.n));
    if ((has?.after ?? 0) < latest) return true;
    // A held key is durable, not applied. While linked, let both sides finish the scan and replay.
    if (!s.devices.online(record.id)) return false;
    const pos = kv.get<{ scan?: unknown; partial?: boolean }>(POSITION_NS, record.id);
    return !!(has?.holding || pos?.scan || pos?.partial || sync?.scanning(record.id));
  });
}

const newestLine = (s: RuntimeServices): number => Number(s.db.get<{ seq: number | null }>(`SELECT MAX(seq) AS seq FROM feed WHERE kind NOT IN ${NOISE}`)?.seq ?? 0);

/** What a person or an agent does leaves a trace here: the still time starts again when this text changes. */
function pulse(s: RuntimeServices, typedAt: number): string {
  const one = (sql: string) => Object.values(s.db.get<Record<string, unknown>>(sql) ?? {}).join('.');
  return [
    newestLine(s), // written only while the company syncs with another device – so the tables themselves too
    one('SELECT MAX(rowid) AS id, MAX(ended_at) AS ended FROM runs'),
    one('SELECT MAX(rowid) AS id, MAX(edited_at) AS edited FROM messages'),
    one('SELECT COUNT(*) AS n, MAX(updated_at) AS at FROM tasks'),
    one('SELECT COUNT(*) AS n, MAX(updated_at) AS at FROM drafts'),
    filePulse(s),
    Number.isFinite(typedAt) ? typedAt : '',
  ].join('|');
}

/** "Keep this PC awake" also holds a PC on battery through a night that has work: the wake helper cannot do that part. */
function nightWork(s: RuntimeServices, next: number | null, now: number): boolean {
  const { day, preferences } = s.settings.get();
  if (!preferences.keepPcAwake || next === null) return false;
  const { workEnd, planAt } = daySettingsOf({ day });
  const night = nightOf(now, dayZone(s), workEnd, planAt);
  return night !== undefined && next < night.to;
}

/** `still`: main's last look found nothing either, neither here nor among its own reasons – so this company is on its way to a rest. */
export function restReadiness(from: RestSources, still = false): RestReadiness {
  const { s } = from;
  const now = s.clock.now();
  const busy = new Set<string>();
  const ask = <T>(read: () => T, otherwise: T): T => {
    try { return read(); } catch (error) { busy.add('unknown'); s.log.warn('rest: a fact could not be read', { error: String(error) }); return otherwise; }
  };
  const word = ask(() => from.core.workState.now(), undefined);
  if (!word) busy.add('unknown');
  else if (word.open) busy.add('work');
  const next = word?.next ?? null;
  for (const [name, check] of CHECKS) if (ask(() => check(from, now), false)) busy.add(name);
  if (ask(() => nightWork(s, next, now), false)) busy.add('night');
  // A request older than that day ends now, as the next start would end it: its other PCs still hear so ('sync' waits for them),
  // and none of them goes on offering an answer that nobody here takes any more
  if (still && !busy.size && ask(() => s.security.requests().length > 0 && (s.security.reconcile?.() ?? 0) > 0, false)) busy.add('approval');
  const mark = ask(() => pulse(s, from.typedAt()), '');
  return { busy: [...busy], next, mark, awake: ask(() => s.settings.get().preferences.keepPcAwake === true, true) };
}
