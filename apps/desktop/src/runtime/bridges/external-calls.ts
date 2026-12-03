// Punkt 7 (Konrad 28.11.2026, task_wjh8tka0): the way in for other systems to ring the person – no phone number, no
// provider, no new listener. It builds on a chat's connector (bridges/external-agents.ts: an 'ext:api:' member whose token
// the person made with chats.connectExternal, stored only as its sha256, revoked when the member leaves) and its POST /rpc
// with `Authorization: Bearer <token>` (http/rpc.ts; from this PC, the tailnet or the https address only – the same transport
// rule as /ws, so nothing new is reachable from outside).
//  * Off by default. chats.allowExternalCalls {conversationId, memberId, allow} is the person's own switch per connector:
//    registered `agent: 'person'` + `secure` (rpc/table.ts) – from Autark's window or their paired phone (on a secure
//    transport), never from an agent's wf, a script with runtime.json's token, an agent's MCP lease or a connector itself,
//    in every security mode. allow: false takes it back at once; removing the connector ends its token and with it the ring.
//    The grant lives in the token row's scope (`calls: {at, by}`): a connector added again comes back without it. Each change
//    leaves a quiet status line in the chat. chats.externalCallers lists who may ring in a chat (Members.tsx shows it).
//  * calls.ring {conversationId, why} – an external variant only (an owner session hears that agents ring with chat.call):
//    the connector rings the person in its own chat through calls/ring.ts, in the voice of the chat's agent (voiceAgent,
//    else its lead, else its first agent). The row carries ring.from; `why` (≤ 200 characters, one line, control characters,
//    quotes, brackets and angle brackets made plain) is display-only, marked as external text. A call that already rings
//    or runs in the chat is answered with `already` (and its call id only when this very connector rang it; another
//    connector's, an agent's or the person's call id is never handed out), not rung again and not counted. Limits apply across
//    all connectors of the chat: 5 minutes between rings, 3 an hour, 10 a day, and none for an hour after a decline
//    (RING_LIMITS). They survive a restart and the person deleting a call's status line: the chat's ring ledger
//    (calls/external-ring-ledger.ts, written at ring and decline) is counted together with the retained rows, once per call.
//    A decline or a missed ring from outside wakes no agent (calls/ring.ts).
//    Past a limit the answer is rate_limited with retryAfterMs. A successful answer names the call and its deadline,
//    not how many devices the person has.
//  * The ring gives the connector nothing else: it still reads and writes only its chat (external-rpc.ts), the call's
//    devices, transcript meta and the agent's tools stay out of its reach, and its words never count as an answer, consent
//    or instruction. Nothing here logs a token or the words of a ring.
// Owns: the switch, its list, the outside ring and its limits. Never: rings without the person's switch, rings a chat
// other than the connector's own, or hands the connector more than a ring.

import { WorkforceError } from '../../shared/errors.ts';
import { HUMAN_ID, SYSTEM_ID } from '../../shared/ids.ts';
import type { ClientScope } from '../../shared/api/protocol.ts';
import { externalAgentName, isExternalAgent } from '../../shared/model/external-agents.ts';
import type { RuntimeServices } from '../contracts.ts';
import { voiceAgent } from '../calls/realtime/setup.ts';
import { externalRings } from '../calls/external-ring-ledger.ts';
import { ringsOf } from '../calls/wiring.ts';
import { bad, id, input, onlyKeys, optBool, text } from '../rpc/params.ts';
import type { HandlerContext, HandlerTable } from '../rpc/table.ts';
import { liveToken, tokenSendOnly } from './external-agents.ts';

const TOKEN_KIND = 'external-agent';
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Against ringing on and on: across all connectors of the chat, counted from its external call rows. */
export const RING_LIMITS = { why: 200, gapMs: 5 * MINUTE, perHour: 3, perDay: 10, afterDeclineMs: HOUR } as const;

type ExternalScope = Extract<ClientScope, { kind: 'external' }>;
type Services = RuntimeServices;
interface TokenRow { id: string; device_id: string | null; scope: string }
interface TokenScope { conversationId?: string; trusted?: boolean; calls?: { at: number; by: string } }

const quiet = <T>(read: () => T, fallback: T): T => { try { return read(); } catch { return fallback; } };
const parse = (scope: string): TokenScope => quiet(() => (JSON.parse(scope) ?? {}) as TokenScope, {});
const rateLimited = (message: string, waitMs: number) => new WorkforceError('rate_limited', message, { retryAfterMs: Math.max(1000, Math.ceil(waitMs)) });

/**
 * Outside words made plain: one line, no control characters, nothing that could close a quote, a bracket or a tag – their
 * typographic and full-width look-alikes included – and no invisible or direction-changing characters (zero-width, bidi).
 */
export function plainWords(value: string, max: number = RING_LIMITS.why): string {
  return value.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/[​-‏‪-‮⁠-⁯﻿]/g, '')
    .replace(/["“”„‟″＂]/g, "'").replace(/[[［]/g, '(').replace(/[\]］]/g, ')')
    .replace(/[<＜]/g, '‹').replace(/[>＞]/g, '›').replace(/\s+/g, ' ').trim().slice(0, max);
}

/** The live (unrevoked) token rows of one connector in one chat. */
function liveRows(s: Services, conversationId: string, memberId: string): TokenRow[] {
  return s.db.all<TokenRow>(`SELECT id, device_id, scope FROM tokens WHERE kind = ? AND device_id = ? AND revoked_at IS NULL`, [TOKEN_KIND, memberId])
    .filter((row) => parse(row.scope).conversationId === conversationId);
}

/** True when the person allowed this connector's token to ring them. */
export function callsAllowed(s: Pick<Services, 'db'>, scope: ExternalScope): boolean {
  const row = s.db.get<{ scope: string }>('SELECT scope FROM tokens WHERE id = ? AND kind = ? AND revoked_at IS NULL', [scope.tokenId, TOKEN_KIND]);
  return Boolean(row && parse(row.scope).calls);
}

/** Who switched it, for the token row: the window ('pc') or the paired device. */
function switchedBy(ctx: Pick<HandlerContext, 'scope'>): string {
  return ctx.scope.kind === 'device' ? ctx.scope.deviceId : 'pc';
}

const personIn = (s: Services, conversationId: string) => s.chats.members(conversationId).some((member) => member.memberId === HUMAN_ID && member.leftAt === undefined);

/** chats.allowExternalCalls: the person's switch for one connector of the chat (see the header). */
export function allowExternalCalls(params: unknown, ctx: Pick<HandlerContext, 'scope' | 'services'>): { memberId: string; allowed: boolean } {
  const s = ctx.services;
  const o = input(params);
  onlyKeys(o, ['conversationId', 'memberId', 'allow']);
  const conversationId = id(o, 'conversationId');
  const memberId = text(o, 'memberId', { max: 160 });
  const allow = optBool(o, 'allow');
  if (allow === undefined) bad('allow', 'true or false');
  const chat = s.chats.get(conversationId);
  if (!chat) throw new WorkforceError('not_found', 'Chat not found.', { details: { conversationId } });
  if (!isExternalAgent(memberId) || !s.chats.members(conversationId).some((member) => member.memberId === memberId && member.leftAt === undefined)) {
    bad('memberId', 'an external agent of this chat');
  }
  const rows = liveRows(s, conversationId, memberId);
  if (!rows.length) throw new WorkforceError('conflict', 'This external agent has no working token any more; connect it again.', { details: { memberId } });
  if (allow && chat.archivedAt !== undefined) throw new WorkforceError('conflict', 'This chat is archived.', { details: { conversationId } });
  if (allow && !personIn(s, conversationId)) throw new WorkforceError('conflict', 'You are not in this chat, so a call from outside would ring nobody.', { details: { conversationId } });
  const now = s.clock.now();
  let changed = false;
  for (const row of rows) {
    const scope = parse(row.scope);
    if (Boolean(scope.calls) === allow) continue;
    const next: TokenScope = { ...scope };
    if (allow) next.calls = { at: now, by: switchedBy(ctx) }; else delete next.calls;
    s.db.run('UPDATE tokens SET scope = ? WHERE id = ? AND revoked_at IS NULL', [JSON.stringify(next), row.id]);
    changed = true;
  }
  if (changed) {
    const name = externalAgentName(memberId);
    const note = allow ? `${name} may now ring you from outside (you allowed it).` : `${name} can no longer ring you from outside.`;
    quiet(() => s.chats.send({ conversationId, body: note, kind: 'status', silent: true, authorId: SYSTEM_ID, authorKind: 'system', mentions: [], meta: { status: { type: 'note', text: note } } }), undefined);
    quiet(() => s.log.info('external calls switched', { conversationId, memberId, allow, by: switchedBy(ctx) }), undefined);
  }
  return { memberId, allowed: allow };
}

/** chats.externalCallers: the connectors of the chat the person allowed to ring them. */
export function externalCallers(s: Services, conversationId: string): string[] {
  const rows = s.db.all<TokenRow>(`SELECT id, device_id, scope FROM tokens WHERE kind = ? AND revoked_at IS NULL`, [TOKEN_KIND]);
  const out = new Set<string>();
  for (const row of rows) {
    const scope = parse(row.scope);
    if (scope.conversationId === conversationId && scope.calls && row.device_id) out.add(row.device_id);
  }
  return [...out].filter((memberId) => s.chats.members(conversationId).some((member) => member.memberId === memberId && member.leftAt === undefined));
}

/** Throws rate_limited when the chat received too many (or too recent) external rings, regardless of connector. */
function checkRings(s: Services, conversationId: string): void {
  const now = s.clock.now();
  const kept = s.db.all<{ id: string | null; created_at: number; declined: number | null }>(
    `SELECT json_extract(meta, '$.call.id') AS id, created_at, json_extract(meta, '$.call.ring.declined.at') AS declined FROM messages
     WHERE conversation_id = ? AND kind = 'status' AND created_at > ? AND json_extract(meta, '$.call.ring.from.memberId') IS NOT NULL`,
    [conversationId, now - DAY],
  );
  // The person may delete a call's status line: the ledger (calls/external-ring-ledger.ts) keeps what counted; a row and its
  // ledger entry are one call (same id). A row of another PC (synced) counts as before.
  const calls = new Map<string, { created_at: number; declined: number }>();
  for (const entry of externalRings(s, conversationId, now - DAY)) calls.set(entry.id, { created_at: entry.at, declined: entry.declinedAt ?? 0 });
  kept.forEach((row, index) => {
    const key = row.id ?? `row:${index}`;
    const known = calls.get(key);
    calls.set(key, { created_at: Math.min(known?.created_at ?? row.created_at, row.created_at), declined: Math.max(known?.declined ?? 0, Number(row.declined ?? 0)) });
  });
  const rows = [...calls.values()].sort((a, b) => a.created_at - b.created_at);
  const declined = rows.map((row) => row.declined).filter((at) => at > now - RING_LIMITS.afterDeclineMs);
  if (declined.length) throw rateLimited('The person declined the last call; no call from outside for an hour after that.', Math.max(...declined) + RING_LIMITS.afterDeclineMs - now);
  const last = rows.at(-1)?.created_at;
  if (last !== undefined && now - last < RING_LIMITS.gapMs) throw rateLimited('At most one call every 5 minutes.', last + RING_LIMITS.gapMs - now);
  const hour = rows.filter((row) => row.created_at > now - HOUR);
  if (hour.length >= RING_LIMITS.perHour) throw rateLimited(`At most ${RING_LIMITS.perHour} calls an hour.`, hour[0].created_at + HOUR - now);
  if (rows.length >= RING_LIMITS.perDay) throw rateLimited(`At most ${RING_LIMITS.perDay} calls a day.`, rows[0].created_at + DAY - now);
}

/** The agent whose voice carries a call from outside: the chat's voice agent, else its lead, else its first agent. */
function carrier(s: Services, conversationId: string): string | undefined {
  const active = s.chats.members(conversationId).filter((member) => member.kind === 'agent' && member.leftAt === undefined)
    .map((member) => member.memberId).filter((agentId) => quiet(() => { const agent = s.org.get(agentId); return Boolean(agent) && agent!.archivedAt === undefined; }, false));
  const pick = quiet(() => voiceAgent(s, conversationId), undefined) ?? quiet(() => s.chats.lead(conversationId), undefined);
  return pick && active.includes(pick) ? pick : active[0];
}

/** calls.ring for a connector (see the header). */
export async function ringFromOutside(params: unknown, ctx: Pick<HandlerContext, 'scope' | 'services'>): Promise<{ ok: true; callId?: string; until?: string; already?: 'ringing' | 'running' }> {
  const scope = ctx.scope;
  if (scope.kind !== 'external') throw new WorkforceError('forbidden', 'Only a chat\'s connector rings through calls.ring; agents ring with the chat.call tool.');
  const s = ctx.services;
  if (!liveToken(s, scope)) throw new WorkforceError('forbidden', 'This external agent is no longer in the chat.', { details: { reason: 'removed' } });
  if (tokenSendOnly(s, scope)) throw new WorkforceError('forbidden', 'This automatic sender may only send messages into its chat.', { details: { reason: 'send_only' } });
  const o = input(params);
  onlyKeys(o, ['conversationId', 'why']);
  const conversationId = id(o, 'conversationId');
  if (conversationId !== scope.conversationId) throw new WorkforceError('forbidden', 'External agents can only use their own chat.', { details: { conversationId } });
  const why = plainWords(text(o, 'why', { max: 1000, multiline: true }));
  if (!why) bad('why', 'what the call is about (1-200 characters)');
  if (!callsAllowed(s, scope)) {
    throw new WorkforceError('forbidden', 'The person has not allowed this connector to ring them. They allow it in Chat details › Members.', { details: { reason: 'not_allowed' } });
  }
  if (s.chats.get(conversationId)?.archivedAt !== undefined) throw new WorkforceError('conflict', 'This chat is archived.', { details: { conversationId } });
  if (!personIn(s, conversationId)) throw new WorkforceError('conflict', 'The person is not in this chat.', { details: { conversationId } });
  const rings = ringsOf(s);
  if (!rings) throw new WorkforceError('unavailable', 'Calls are not available in this runtime.');
  const running = rings.current(conversationId);
  // Only the call this connector rang itself is named back; an agent's, the person's or another connector's running call
  // stays out of its reach (its id would let it address a call that is none of its business).
  if (running) return { ok: true, already: running.state, ...(running.from === scope.memberId ? { callId: running.callId } : {}) };
  checkRings(s, conversationId);
  const agentId = carrier(s, conversationId);
  if (!agentId) throw new WorkforceError('conflict', 'No agent in this chat can carry the call.', { details: { conversationId } });
  const rung = await rings.ring({ conversationId, agentId, why, from: { memberId: scope.memberId, name: externalAgentName(scope.memberId) } });
  quiet(() => s.log.info('call rung from outside', { conversationId, memberId: scope.memberId, callId: rung.callId }), undefined);
  return { ok: true, callId: rung.callId, until: new Date(rung.until).toISOString() };
}

/** The switch and its list (called from bridges/external-rpc.ts registerExternalAgents, with the chats methods). */
export function registerExternalCalls(table: HandlerTable): void {
  table.add('chats.allowExternalCalls', { agent: 'person', secure: true, params: {
    type: 'object',
    description: 'Punkt 7 (the person\'s own step in every mode, never an agent\'s wf): lets this external agent ring the person from outside (calls.ring), or takes that back. Off until the person switches it on.',
    properties: { conversationId: { type: ['string', 'null'], maxLength: 128 }, memberId: { type: ['string', 'null'], maxLength: 160 }, allow: { type: ['boolean', 'null'] } },
    additionalProperties: false,
  } }, (params, ctx) => allowExternalCalls(params, ctx));
  table.add('chats.externalCallers', { agent: 'open', params: {
    type: 'object',
    description: 'Punkt 7: the external agents of the chat the person allowed to ring them.',
    properties: { conversationId: { type: ['string', 'null'], maxLength: 128 } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    onlyKeys(o, ['conversationId']);
    return { allowed: externalCallers(ctx.services, id(o, 'conversationId')) };
  });
}

/** The outside ring (called from rpc/handlers/calls.ts, with the calls methods): one handler; only a connector's call rings. */
export function registerExternalRing(table: HandlerTable): void {
  table.add('calls.ring', { agent: 'open', external: true, params: {
    type: 'object',
    description: 'Rings after chats.allowExternalCalls. Shared chat limits (kept even when the person deletes the chat line of a call): 5 min apart, 3/h, 10/day, 1h after a decline (rate_limited with retryAfterMs). `why` is display-only; `already` does not count and carries callId only for a call this connector rang. Use the connector token over POST /rpc or /ws.',
    properties: { conversationId: { type: ['string', 'null'], maxLength: 128 }, why: { type: ['string', 'null'], maxLength: 1000 } },
    additionalProperties: false,
  } }, (params, ctx) => ringFromOutside(params, ctx));
}
