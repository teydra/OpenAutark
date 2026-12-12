// A linked PC answers for its person's calendar (B-078 D20, mesh method 'calendar.ask', like files.path asks a PC):
// ops 'busy' (busy and fixed spans), 'list' (the entries) and 'add' (one appointment), always for that PC's own
// 'human'. The person's zone, working hours and buffer come with every answer. Who asks decides what comes back:
// one of my own PCs ('ceo' link) or the company PC of this employee's PC ('employer' link – the CEO sees the
// employees' calendars) gets the entries, a to-do block by its to-do's title ("Only me" too); an employee's PC asking the
// company ('employee' link) gets busy spans only. An 'add' goes through this PC's own calendar rules (never over an
// appointment or a block the person set) and names the asking PC in its notes; it is never retried. Asking an
// offline PC answers "<name> is offline" at once.
// Owns: the peer method and the client call. Never: passes a request on to a third PC, sends a source's address
// or a connected calendar's notes, or logs titles.

import { WorkforceError } from '../../shared/errors.ts';
import { HUMAN_ID, SYSTEM_ID } from '../../shared/ids.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import type { RuntimeServices } from '../contracts.ts';
import '../contracts/calendar.ts';
import { DevicesRepo } from '../devices/repo.ts';
import { linkOf } from '../devices/sync/home.ts';
import { agentAvailability, googleReader } from './agent-google.ts';
import type { AgentTurn } from './consent.ts';
import { localAvailability, type MemberServices } from './members.ts';
import type { Span } from './rules.ts';

export const ASK_METHOD = 'calendar.ask';
const DAY = 24 * 60 * 60_000;
const MAX_WINDOW = 31 * DAY;
const MAX_ENTRIES = 300;

export type AskOp = 'busy' | 'list' | 'add';
export interface AskParams { op: AskOp; from?: number; to?: number; title?: string; startAt?: number; endAt?: number; agent?: AgentTurn }
/** One entry as a linked PC sends it (titles already masked there). */
export interface PeerEntry { title: string; startAt: number; endAt: number; allDay?: true; kind: 'event' | 'to-do' }
export interface AskAnswer {
  tz: string;
  hours?: { start: string; end: string };
  bufferMin: number;
  busy: Span[];
  fixed: Span[];
  entries?: PeerEntry[];
  /** op 'add': the appointment made there. */
  event?: { id: string; startAt: number; endAt: number };
  stale?: { since?: number };
  /** Asked for an agent: where live Google busy times are from, and what could not be read. */
  origins?: string[];
  notes?: string[];
}

type Obj = Record<string, unknown>;
const plain = (value: unknown): value is Obj => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const time = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const lines = (value: unknown): string[] | undefined => (Array.isArray(value) && value.length ? value.filter((line): line is string => typeof line === 'string').slice(0, 10).map((line) => excerpt(line, 300)) : undefined);
const spans = (value: unknown): Span[] => (Array.isArray(value) ? value.filter((span): span is Span => plain(span) && time(span.startAt) && time(span.endAt) && span.endAt > span.startAt).slice(0, 2000) : []);

export type AskServices = MemberServices & Pick<RuntimeServices, 'tasks'>;

/** The agent turn a peer asks for. It asks this PC's person for their Google consent, so their agent ids mean nothing here. */
function peerTurn(value: Obj): AgentTurn {
  const text = (field: unknown) => (typeof field === 'string' ? excerpt(field, 60) : '');
  const account = plain(value.account) ? value.account : undefined;
  const [provider, auth, plan] = [text(account?.provider), text(account?.auth), text(account?.plan)];
  return {
    agentId: SYSTEM_ID, agentName: text(value.agentName) || 'An agent', taskKey: text(value.taskKey),
    ...(provider && auth ? { account: { provider, auth, ...(plan ? { plan } : {}) } as AgentTurn['account'] } : {}),
  };
}

/** 'calendar.ask' from linked PC `from` (see the header). */
export async function serveAsk(s: AskServices, params: unknown, from: string): Promise<AskAnswer> {
  const record = new DevicesRepo(s.db).get(from);
  const link = linkOf(record);
  if (!link || !record) throw new WorkforceError('forbidden', 'Calendar requests come only from linked PCs.');
  const p = plain(params) ? params : {};
  if (plain(p.agent)) throw new WorkforceError('unavailable', 'Agent calendar requests to linked PCs are disabled.');
  const calendar = s.calendar;
  if (!calendar) throw new WorkforceError('unavailable', 'The calendar is not available on this PC yet.');
  if (p.op === 'add') {
    if (typeof p.title !== 'string' || !p.title.trim() || !time(p.startAt) || !time(p.endAt) || p.endAt <= p.startAt || p.endAt - p.startAt > 14 * DAY) {
      throw new WorkforceError('bad_request', 'An appointment needs a title, startAt and endAt (at most 14 days).');
    }
    const text = `${excerpt(p.title.trim().split(/\r?\n/)[0], 120)}\nBooked from ${record.name}`;
    const { event } = await calendar.add({ text, startAt: p.startAt, endAt: p.endAt, kind: 'event' }, `device:${from}`);
    return { ...facts(s, event.startAt, event.endAt), event: { id: event.id, startAt: event.startAt, endAt: event.endAt } };
  }
  if (p.op !== 'busy' && p.op !== 'list') throw new WorkforceError('bad_request', 'Unknown calendar request.');
  if (!time(p.from) || !time(p.to) || p.to <= p.from || p.to - p.from > MAX_WINDOW) throw new WorkforceError('bad_request', 'Give from and to (at most 31 days).');
  const stale = await s.calendarSources?.freshen([HUMAN_ID]); // the asking PC plans with this answer
  // 'list' is that person's own page. An agent's ask gets no synced Google row (agent-view.ts) and the live times instead.
  const local = plain(p.agent) ? await agentAvailability(s, HUMAN_ID, p.from, p.to, false, googleReader(s, peerTurn(p.agent), p.from, p.to)) : localAvailability(s, HUMAN_ID, p.from, p.to, false, p.op === 'list');
  const answer = { ...facts(s, p.from, p.to, local), ...(stale ? { stale } : {}), ...(local.origins ? { origins: local.origins } : {}), ...(local.notes ? { notes: local.notes } : {}) };
  if (p.op === 'busy' || link.kind === 'employee') return answer; // an employee's PC sees the company's free/busy only
  const entries: PeerEntry[] = (local.rows ?? []).slice(0, MAX_ENTRIES).map((row) => {
    let title = row.title ?? '';
    if (row.kind === 'todo') {
      let task;
      try { task = row.taskId ? s.tasks.get(row.taskId) : undefined; } catch { task = undefined; }
      title = task ? task.title : 'Busy';
    }
    return { title: excerpt(title || 'Busy', 120), startAt: row.startAt, endAt: row.endAt, kind: row.kind === 'todo' ? 'to-do' : 'event', ...(row.allDay ? { allDay: true as const } : {}) };
  });
  return { ...answer, entries };
}

/** The facts every answer carries (zone, hours, buffer, busy, fixed). */
function facts(s: AskServices, from: number, to: number, local = localAvailability(s, HUMAN_ID, from, to)): AskAnswer {
  return { tz: local.tz, ...(local.hours ? { hours: local.hours } : {}), bufferMin: local.bufferMin, busy: local.busy, fixed: local.fixed };
}

/** Asks linked PC `deviceId` (named `who.name` / `who.pc` in the answers); offline: a clear 'unavailable'. */
export async function askPeer(s: Pick<RuntimeServices, 'devices'>, deviceId: string, params: AskParams, who: { name: string; pc: string }, signal?: AbortSignal): Promise<AskAnswer> {
  if (params.agent) throw new WorkforceError('unavailable', 'Agent calendar requests to linked PCs are disabled.');
  let online = false;
  try { online = s.devices.online(deviceId); } catch { online = false; }
  if (!online) throw new WorkforceError('unavailable', `${who.name} is offline (${who.pc}).`, { details: { deviceId, reachable: false } });
  const reply = await s.devices.call(deviceId, ASK_METHOD, params, signal);
  if (!plain(reply)) throw new WorkforceError('unavailable', `${who.pc} sent no calendar reply.`);
  if (plain(reply.stale)) {
    const since = time(reply.stale.since) ? ` Last successful sync: ${new Date(reply.stale.since).toISOString()}.` : '';
    throw new WorkforceError('unavailable', `${who.pc}'s connected calendar could not be refreshed; appointments may be missing.${since}`);
  }
  const hours = plain(reply.hours) && typeof reply.hours.start === 'string' && typeof reply.hours.end === 'string' ? { start: reply.hours.start, end: reply.hours.end } : undefined;
  const entries = Array.isArray(reply.entries)
    ? reply.entries.filter((entry): entry is PeerEntry => plain(entry) && typeof entry.title === 'string' && time(entry.startAt) && time(entry.endAt)).slice(0, MAX_ENTRIES)
      .map((entry) => ({ title: excerpt(entry.title, 120), startAt: entry.startAt, endAt: entry.endAt, kind: entry.kind === 'to-do' ? 'to-do' as const : 'event' as const, ...(entry.allDay === true ? { allDay: true as const } : {}) }))
    : undefined;
  const event = plain(reply.event) && typeof reply.event.id === 'string' && time(reply.event.startAt) && time(reply.event.endAt)
    ? { id: reply.event.id, startAt: reply.event.startAt, endAt: reply.event.endAt } : undefined;
  return {
    tz: typeof reply.tz === 'string' && reply.tz ? reply.tz : 'UTC', ...(hours ? { hours } : {}),
    bufferMin: typeof reply.bufferMin === 'number' && reply.bufferMin >= 0 && reply.bufferMin <= 120 ? reply.bufferMin : 0,
    busy: spans(reply.busy), fixed: spans(reply.fixed), ...(entries ? { entries } : {}), ...(event ? { event } : {}),
    ...(lines(reply.origins) ? { origins: lines(reply.origins) } : {}), ...(lines(reply.notes) ? { notes: lines(reply.notes) } : {}),
  };
}

/** Opens 'calendar.ask' to every link kind on the mesh's extension point (a fake without one: nothing). */
export function registerCalendarAsk(s: AskServices, kinds: readonly string[]): void {
  const mesh = s.devices as unknown as { register?: (method: string, handler: (params: unknown, from: string) => Promise<unknown>, kinds?: readonly string[]) => void } | undefined;
  if (typeof mesh?.register !== 'function') return;
  mesh.register(ASK_METHOD, (params, from) => serveAsk(s, params, from), kinds);
}
