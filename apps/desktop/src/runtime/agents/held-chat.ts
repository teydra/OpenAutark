// 25.12.2026: a chat of the agent in which one of its parts stays (splits/stays.ts) – a held chat. What somebody writes there is
// that part's to answer. The main part sees such a chat up to the line at which the stay began, and a wake about lines there
// starts no turn of it: it rings for the part. Both sides hang on the same line (`from`), so nobody gets a line twice.
// Words of a live call reach the part's running turn by themselves (calls/live/bridge.ts); the lines of the chat they stand in are
// read then too, or the part and, after its stay, the main part would get them a second time.
// Owns: how far a main turn and the part's own see a held chat, and the bell. Never: starts a part (splits/runner.ts does,
// once it has something to do) or takes away a wake that says more than "there is a line" – that one still runs the main part.
// Two say more and are the part's all the same, with their words as a note: the reminder of a group, and the words of a call.

import type { RuntimeServices, Wake } from '../contracts.ts';
import type { CallDeltaLine } from '../../shared/model/call-live.ts';
import type { Message } from '../../shared/model/chat.ts';
import { oneLine } from '../../shared/text/step-label.ts';
import { chatWakeKey } from '../chat/delivery-route.ts';
import { GROUP_NOTE, NUDGE_MS, nudgeKey } from '../chat/group-wake.ts';
import { DELTA_LIMIT } from '../context/delta.ts';
import { commOnlyHere } from '../devices/comm-only.ts';
import { homeElsewhere } from '../devices/sync/home.ts';
import { readAlong } from '../splits/stay-end.ts';
import { due, noteStay, ring, stayIn, stays, type Stay } from '../splits/stays.ts';
import { linesOnly } from './dispatch-groups.ts';
import { isArriving } from './move.ts';
import type { OfferedLines, TurnControl } from './turn-types.ts';

/** The last line of this chat a turn of the main part may see, be told or mark as read; undefined: all of them, nobody stays there. */
export const mainSees = (services: Pick<RuntimeServices, 'db'>, agentId: string, conversationId: string): number | undefined =>
  stayIn(services.db, agentId, conversationId)?.from;

/** `seq`, but in a held chat no further than the main part sees it. */
export const mainUpTo = (services: Pick<RuntimeServices, 'db'>, agentId: string, conversationId: string, seq: number): number =>
  Math.min(seq, mainSees(services, agentId, conversationId) ?? seq);

/**
 * A turn of the main part that ended well had this chat up to `seq`. Its read mark goes no further than it sees a held chat,
 * and then on to where the part has read: a part that was done first could not move it past a line this turn still owed.
 */
export function markSeen(services: Pick<RuntimeServices, 'db' | 'chats'>, agentId: string, conversationId: string, seq: number): void {
  const stay = stayIn(services.db, agentId, conversationId);
  services.chats.markRead(conversationId, agentId, stay ? Math.min(seq, stay.from) : seq);
  if (stay) readAlong(services, stay);
}

export interface FoldWindow { after?: number; until?: number; came?: readonly string[] }

/**
 * Which lines of this chat a running turn may be told: the part that stays there all it has not read (the agent's read mark
 * says nothing about that; `came`: read, though they stand after its bookmark), the main part none from after the stay began –
 * also when a fold from before it is tried again.
 */
export function foldWindow(services: Pick<RuntimeServices, 'db'>, run: { agentId: string; split?: { splitId: string } }, conversationId: string): FoldWindow {
  const stay = stayIn(services.db, run.agentId, conversationId);
  if (!stay) return {};
  return run.split?.splitId === stay.splitId ? { after: stay.seen, came: stay.came } : { until: stay.from };
}

/** A line of a call as a relay brings it (calls/live/delta-render.ts): the words in quotes at its end. */
const SPOKEN = /^ {2}.*: "([^"]*)"$/gm;
/** What a relay says instead of lines it had no room for. */
const LEFT_OUT = /^ {2}…\d+ earlier line/m;
/** Words as a relay writes them, however long. */
const asRelayed = (words: string): string => oneLine(words, Infinity).replaceAll('"', "'");

/**
 * The lines of the chat that the part's running turn `run` has once it has `text`, a relay of the call there. The chat is walked
 * from the last line the turn has, up to the first that is not surely in the text whole: a typed one, one of another call, one
 * cut or left out. So a doubt brings a line once more and never takes one away. Undefined: none.
 */
export function relayedLines(services: Pick<RuntimeServices, 'chats'>, stay: Stay, run: { conversationId?: string; control: TurnControl }, text: string): OfferedLines | undefined {
  const { conversationId, agentId } = stay;
  const { control } = run;
  const has = run.conversationId === conversationId ? Math.max(control.lastSeq, control.steeredSeq) : control.others?.get(conversationId)?.seq ?? 0;
  const after = Math.max(stay.seen, has);
  if (LEFT_OUT.test(text)) return undefined;
  const said = ` ${[...text.matchAll(SPOKEN)].map((line) => line[1]).join(' ')} `;
  const rows = services.chats.messages(conversationId, { afterSeq: after, limit: DELTA_LIMIT });
  const callId = rows.findLast((row) => row.meta.call)?.meta.call?.id;
  let upTo = after;
  let from = 0;
  for (const row of rows) {
    if (row.authorId === agentId) continue;
    if (row.kind === 'status' && !row.meta.status?.details?.edited && !row.meta.status?.details?.deleted) continue; // as a typed line's fold passes it
    if (row.kind === 'status' || row.state === 'streaming' || !row.meta.call || row.meta.call.id !== callId) break;
    const words = asRelayed(row.body);
    const at = words ? said.indexOf(` ${words} `, from) : -1;
    if (at < 0) break;
    from = at + words.length + 1;
    upTo = row.seq;
  }
  return upTo > after ? { conversationId, after, upTo } : undefined;
}

/**
 * Those of these lines of the call in a held chat that the part will not find among the chat's lines it has not read. The call goes on
 * when a line could not be written there, and words only spoken (tools/builtin/call-say.ts) never are: then the call alone has them.
 * `since`, `before`: only lines of the chat written after, before that moment. Not asked for: what the agent posted there itself,
 * and what the call says of itself. A line written in other words than it was heard counts as missing: it comes twice, never not at all.
 */
export function unwritten<T extends CallDeltaLine & { agentId?: string }>(services: Pick<RuntimeServices, 'db'>, stay: Stay, lines: readonly T[], when: { since?: number; before?: number }): T[] {
  const rows = services.db.all<{ body: string }>(`SELECT body FROM messages WHERE conversation_id = ? AND seq > ? AND created_at > ? AND created_at < ?
    AND kind = 'text' AND state = 'final' ORDER BY seq`, [stay.conversationId, stay.seen, when.since ?? 0, when.before ?? Number.MAX_SAFE_INTEGER]);
  const chat = ` ${rows.map((row) => oneLine(row.body, Infinity)).join(' ')} `;
  let from = 0;
  return lines.filter((line) => {
    if (line.who === 'system' || (line.who === 'agent' && line.agentId === stay.agentId)) return false;
    const words = oneLine(line.text, Infinity);
    const at = chat.indexOf(` ${words} `, from);
    if (at >= 0) from = at + words.length + 1;
    return at < 0;
  });
}

/**
 * The bell: every due wake about lines in a held chat is the part's. The part then has its lines to read (`rung`), and a wake
 * that says nothing else is gone, both in one step: a crash between them would lose the line. Asked at each pump, also while
 * the main part works, for the part does not wait for it. `now`: the time by which the dispatcher then claims what is left.
 */
export function ringHeld(services: RuntimeServices, agentId: string, now = services.clock.now()): void {
  const held = stays(services.db, agentId);
  if (!held.length || !worksHere(services, agentId)) return;
  const rang = services.db.tx(() => services.wakes.list(agentId)
    .filter((wake) => wake.claimedAt === undefined && wake.dueAt <= now)
    .map((wake) => ringFor(services, wake, placeOf(held, wake), now)).some(Boolean));
  if (rang) services.splits?.pump();
}

/** The newest line of a person among those a turn that has read up to `after`, and `came`, gets of this chat (its delta's window). */
export const newestAsk = (services: Pick<RuntimeServices, 'chats'>, conversationId: string, after: number, { until, came }: FoldWindow = {}): Message | undefined =>
  services.chats.messages(conversationId, { limit: DELTA_LIMIT, ...(until === undefined ? {} : { beforeSeq: until + 1 }) })
    .filter((message) => message.seq > after && message.authorKind === 'human' && message.kind !== 'status' && !came?.includes(message.id)).at(-1);

/** Where its turns do not run, its parts' do not either: the wakes wait as they are, for the un-pause or for its own PC. */
export function worksHere(services: RuntimeServices, agentId: string): boolean {
  const agent = services.org.get(agentId);
  return agent !== undefined && agent.archivedAt === undefined && agent.status !== 'paused'
    && !homeElsewhere(services, agentId) && !isArriving(services, agentId) && !commOnlyHere(services.db);
}

/** The held chat a wake is about; news of a task often names the task alone: the one the part stays with, or the quest whose room it is. */
const placeOf = (held: Stay[], wake: Wake): Stay | undefined => held.find((stay) =>
  wake.conversationId ? stay.conversationId === wake.conversationId : wake.taskId !== undefined && [stay.taskId, stay.conversationId].includes(wake.taskId));

/** How many calls of a chat are asked for the wake they wrote; the newest ones. */
const CALLS = 20;

/**
 * The words of a call in this chat that a wake carries: what its voice hands over, the verdict at its end, a ring nobody took.
 * Whoever speaks there speaks to the part. Known by the key it was written under – the call's (calls/live/bridge.ts, calls/call-end.ts)
 * or the chat's (calls/ring.ts, calls/realtime/session.ts) – never by its words. Undefined: another wake, or one about lines only.
 */
function callWords(services: RuntimeServices, wake: Wake, chat: string): { key: string; words: string } | undefined {
  if (wake.reason !== 'message' || !wake.note || linesOnly(wake)) return undefined;
  const calls = services.db.all<{ id: string }>(`SELECT json_extract(meta, '$.call.id') AS id FROM messages
    WHERE conversation_id = ? AND json_extract(meta, '$.call.id') IS NOT NULL GROUP BY 1 ORDER BY max(seq) DESC LIMIT ?`, [chat, CALLS]);
  for (const key of [chatWakeKey(chat), ...calls.map(({ id }) => `call:${id}`)]) {
    const words = services.wakes.noteKey?.(wake.agentId, key);
    if (words !== undefined && wake.note.includes(words)) return { key, words };
  }
  return undefined;
}

/** One wake, inside the transaction; true when the part may have something to do now. */
function ringFor(services: RuntimeServices, wake: Wake, place: Stay | undefined, now: number): boolean {
  if (!place) return false;
  const { agentId, conversationId: chat } = place;
  // Nobody answered a line that names no one (chat/group-wake.ts): the one reminder of it.
  const reminder = wake.reason === 'review' ? services.wakes.noteKey?.(agentId, nudgeKey(chat)) : undefined;
  const reminds = reminder !== undefined && Boolean(wake.note?.includes(reminder));
  // A task taken up again comes without its lines' own wakes: the pause had cancelled them (tasks/owners.ts).
  if (!reminds && !linesOnly(wake) && wake.reason !== 'message' && wake.reason !== 'task') return false;
  const call = callWords(services, wake, chat);
  // A turn of the main part had begun with these words and was cut, as by a restart: they stay its own, and the part hears nothing of them.
  const begun = call !== undefined && wake.attempts > 0;
  if (begun && call.key !== chatWakeKey(chat)) return false;
  const stay = ring(services, agentId, chat);
  if (!stay) return false;
  if (reminds) {
    services.wakes.done([wake.id]);
    // The part has that line before it right now. Once its turn is over the reminder asks again, unless it was answered.
    if (!stay.rests) { services.wakes.wake({ agentId, reason: 'review', conversationId: chat, note: reminder, coalesceKey: nudgeKey(chat), dueAt: now + NUDGE_MS }); return false; }
    tellOnce(services, stay, reminder);
    return true;
  }
  if (call && !begun) {
    noteStay(services, stay.splitId, call.words); // not tellOnce: the same words said again count again
    services.wakes.done([wake.id]);
    // The wake of the chat may have been about older lines too.
    if (owes(services, stay)) services.wakes.wake({ agentId, reason: 'message', conversationId: chat, coalesceKey: chatWakeKey(chat) });
    return true;
  }
  if (stay.rests && wake.note?.includes(GROUP_NOTE) && due(services.db, stay)) tellOnce(services, stay, GROUP_NOTE);
  if (linesOnly(wake) && !owes(services, stay)) services.wakes.done([wake.id]);
  return true;
}

function tellOnce(services: RuntimeServices, stay: Stay, text: string): void {
  if (!stay.notes.some((note) => note.text === text)) noteStay(services, stay.splitId, text);
}

/** Lines from before the stay that the main part has not read yet, as while the turn that began the stay still runs: this wake is about them too. */
function owes(services: RuntimeServices, stay: Stay): boolean {
  const member = services.chats.members(stay.conversationId).find((item) => item.memberId === stay.agentId && !item.leftAt);
  return member !== undefined && due(services.db, { ...stay, seen: member.readSeq, rung: stay.from });
}
