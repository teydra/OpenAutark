// A company agent the company moved to a member's PC keeps its view of the company's meetings. The company's
// PC computes the whole answer from its own record of the agent; the member's PC only carries it to that agent.
// That PC is the member's: a private meeting the member is not invited to stays out, also when the agent is in it.
// Owns: that one read, asked and served on the existing company link. Never: dials, reads the member's own
// meetings, passes a question on to a third PC, or keeps an answer.

import type { RoomCandidate } from '../../../shared/model/room-topics.ts';
import type { RuntimeServices } from '../../contracts.ts';
import type { LinkKind } from '../../devices/mesh-methods.ts';
import { DevicesRepo } from '../../devices/repo.ts';
import { agentFromEmployer } from '../../devices/sync/employee.ts';
import { homeElsewhere, linkOf } from '../../devices/sync/home.ts';
import { PeopleRepo } from '../../people/repo.ts';
import { meetingHere } from './roster.ts';

const METHOD = 'calls.agentPresence';
/** The company's PC may first ask other PCs, up to 3 s each and side by side (confirmAt). */
const ANSWER_MS = 6_000;
const MAX_ROOMS = 200, MAX_PEOPLE = 2_000, MAX_CHARS = 200;

export interface Room { conversationId: string; callId: string; people: Omit<RoomCandidate, 'role'>[] }
type Read = (s: RuntimeServices, agentId: string, signal?: AbortSignal) => Promise<Room[]>;

/** The company's PC to ask, while the agent runs here and that PC is linked and in reach. */
function employerPc(s: RuntimeServices, agentId: string): string | undefined {
  const agent = s.org.get(agentId);
  if (!agent || agent.archivedAt !== undefined || agent.status === 'paused' || homeElsewhere(s, agentId)) return;
  const pc = agentFromEmployer(s.db, agentId);
  return pc && linkOf(new DevicesRepo(s.db).get(pc))?.kind === 'employer' && s.devices.online(pc) ? pc : undefined;
}

/** The member whose PC asks, while this company's own agent lives on exactly that PC. */
function memberOf(s: RuntimeServices, agentId: string, from: string): string | undefined {
  const link = linkOf(new DevicesRepo(s.db).get(from));
  return link?.kind === 'employee' && s.devices.online(from) && new PeopleRepo(s.db).get(link.personId)?.status === 'active'
    && s.org.get(agentId)?.deviceId === from && agentFromEmployer(s.db, agentId) === undefined ? link.personId : undefined;
}

/** A meeting open to the company, or a private one this member is invited to. */
function openTo(s: RuntimeServices, personId: string, conversationId: string): boolean {
  const meeting = meetingHere(s, conversationId);
  return meeting !== undefined && (meeting.access === 'company' || meeting.person(personId));
}

export function registerSeatPresence(s: RuntimeServices, read: Read): void {
  const mesh = s.devices as unknown as { register?: (method: string, handler: (params: unknown, from: string, signal?: AbortSignal) => Promise<unknown>, kinds: readonly LinkKind[]) => void };
  mesh?.register?.(METHOD, async (params, from, signal) => {
    const agentId = (params as { agentId?: unknown } | null)?.agentId;
    if (typeof agentId !== 'string' || !agentId || agentId.length > MAX_CHARS || !memberOf(s, agentId, from)) return [];
    const rooms = await read(s, agentId, signal);
    const member = memberOf(s, agentId, from); // again: moved or removed during the read
    return member ? rooms.filter((room) => openTo(s, member, room.conversationId)) : [];
  }, ['employee']);
}

const text = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= MAX_CHARS;

/** Only the fields of the answer, or nothing at all when one is not what it should be. */
function checked(reply: unknown): Room[] {
  if (!Array.isArray(reply) || reply.length > MAX_ROOMS) return [];
  let count = 0;
  const out: Room[] = [];
  for (const room of reply as (Partial<Room> | null)[]) {
    if (!text(room?.conversationId) || !text(room.callId) || !Array.isArray(room.people)) return [];
    if ((count += room.people.length) > MAX_PEOPLE) return [];
    const people: Room['people'] = [];
    for (const who of room.people as (Partial<Room['people'][number]> | null)[]) {
      if (!text(who?.id) || (who.kind !== 'person' && who.kind !== 'agent') || typeof who.name !== 'string') return [];
      people.push({ id: who.id, kind: who.kind, name: who.name.slice(0, MAX_CHARS) });
    }
    out.push({ conversationId: room.conversationId, callId: room.callId, people });
  }
  return out;
}

/** What the company says this agent of theirs may see now. `stop` ends with this device's stay in the company. */
export async function employerPresence(s: RuntimeServices, agentId: string, stop: AbortSignal): Promise<Room[]> {
  const pc = employerPc(s, agentId);
  if (!pc || stop.aborted) return [];
  try {
    const reply = await s.devices.call(pc, METHOD, { agentId }, AbortSignal.any([stop, AbortSignal.timeout(ANSWER_MS)]), ANSWER_MS);
    return !stop.aborted && employerPc(s, agentId) === pc ? checked(reply) : [];
  } catch { return []; } // offline, timed out or too old to answer
}
