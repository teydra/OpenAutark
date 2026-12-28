// delta(): the chat lines an agent has not seen yet, read straight from the message store. Up to 60 new lines within
// CHAT_DAYS before the newest (older ones are named with their range; chat.read finds them), each under its label
// (render.ts lineLabel); the agent's own messages, its streaming draft and a colleague's silent live row are skipped.
// A person's unseen line is never among the ones left out (19.12.2026, 2.1.34: the cursor passes every line here and the
// person's ticks then say "read"; a resumed session gets no second chance at it): the ones that window leaves out – before
// it, or synced in late with an old time – come too, at most DELTA_LIMIT, from the agent's joining on (owedLines), and the
// size budget goes to people's lines first.
// 25.12.2026: a part that stays in a chat and came with its agent from another PC can have read a line there that stands here
// after one it has not (splits/stay-move.ts): `came` names it, and it is passed, not shown. It takes no room in the window
// either: as many read ones as that holds would push out the unread one before them, and the cursor passes both.
// What its live voice said in a call always shows ("(my live voice said: …)", the newest MAX_VOICE_LINES). The new
// lines carry image inputs (at most 8); an image seen earlier is never attached again. The recordings of people's voice
// messages among the shown lines go along too (voice-input.ts), for the turn to attach when its model hears audio. A chat's history for a turn
// without a session is context/fresh-start.ts.
// Owns: windowing, the total size budget and lastSeq (never past a colleague's still-streaming message – a background
// run's silent row aside – or one whose attachment text is still being extracted).
// Never: advances any cursor itself.

import type { RuntimeServices } from '../contracts.ts';
import type { Agent } from '../../shared/model/org.ts';
import type { Message } from '../../shared/model/chat.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { quoteHeaders } from './projection.ts';
import { setupBrief } from '../onboarding/brief.ts';
import { displayZone } from './time.ts';
import { humanLabel, liveVoiceLine, renderMessages, type RenderContext } from './render.ts';
import type { AttachmentTexts } from './attachments.ts';
import { isHumanActor } from '../../shared/model/people.ts';
import { toMessage } from '../../shared/model/from-row.ts';
import type { Row } from '../db/database.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { videosOf, type ChatVideo } from './video-input.ts';
import { leftOutWords, voiceRecordings, type VoiceRecording } from './voice-input.ts';


export const DELTA_LIMIT = 60;
/** How far back chat lines reach, counted from the newest one. */
export const CHAT_DAYS = 2;
const DAY_MS = 24 * 60 * 60 * 1000;
/** D15: at most this many of the agent's own live-voice lines in one delta (the newest). */
export const MAX_VOICE_LINES = 12;
const TOTAL_CHARS = 48_000;

export interface DeltaResult {
  text: string;
  /** Private live context for the Manager, never part of the chat input the demo engine echoes. */
  setupBrief?: string;
  images: Array<{ path: string; mime: string }>;
  lastSeq: number;
  /**
   * The messages whose words really are in `text` (not cut for space) – also an edited line whose notice shows it whole:
   * a fresh start leaves exactly these out of its turns.
   */
  shown?: string[];
  /** The recordings of the shown voice messages (owner 20.12.2026: a model that hears gets them as audio). */
  voice?: VoiceRecording[];
  /** Videos on people's shown lines for a small automatic preview (video-input.ts). */
  videos?: ChatVideo[];
}

export function renderContext(services: RuntimeServices, agentId: string): RenderContext {
  let zone: string | undefined;
  try { zone = services.settings.get().profile.timezone; } catch { zone = undefined; }
  return { services, agentId, humanName: humanLabel(services), zone: displayZone(zone), now: services.clock.now() };
}

/** Keeps people's lines (`persons`: their indexes), then the others, each newest first within the character budget and the newest of each always; says how many were left out. */
function budget(lines: string[], max: number, persons: ReadonlySet<number>): string[] {
  let used = 0;
  const kept = new Set<number>();
  for (const people of [true, false]) {
    let any = false;
    for (let index = lines.length - 1; index >= 0; index--) {
      if (persons.has(index) !== people) continue;
      const size = lines[index].length + 1;
      if (used + size > max && any) break; // a line that does not fit takes no space from the others
      used += size;
      kept.add(index);
      any = true;
    }
  }
  const left = lines.length - kept.size;
  return [...(left ? [`(${left} line${left === 1 ? '' : 's'} left out for space; chat.read has them)`] : []), ...lines.filter((_, index) => kept.has(index))];
}

/** People's unseen lines written since the agent joined that `fresh` (the window) leaves out, oldest first, the newest DELTA_LIMIT. */
function owedLines(services: RuntimeServices, agentId: string, conversationId: string, sinceSeq: number, fresh: readonly Message[], came: readonly string[] = []): Message[] {
  const beforeSeq = fresh.at(-1)?.seq ?? 0; // the newest unseen line is always in the window
  if (beforeSeq - sinceSeq <= fresh.length) return []; // the window holds every line since the cursor
  const joinedAt = services.chats.members(conversationId).find((member) => member.memberId === agentId)?.joinedAt;
  if (joinedAt === undefined) return [];
  const inWindow = new Set(fresh.map((message) => message.id));
  return services.db.all<Row>(
    `SELECT * FROM messages WHERE conversation_id = ? AND seq > ? AND seq < ? AND author_kind = 'human' AND kind IN ('text', 'answer')
       AND state <> 'streaming' AND created_at >= ? AND id NOT IN (SELECT value FROM json_each(?)) ORDER BY seq DESC LIMIT ${DELTA_LIMIT * 2}`,
    [conversationId, sinceSeq, beforeSeq, joinedAt, JSON.stringify(came)],
  ).map(toMessage).filter((message) => !inWindow.has(message.id)).slice(0, DELTA_LIMIT).reverse();
}

/** The newest unseen lines within the window and the reach, without those in `came`. */
function windowOf(services: Pick<RuntimeServices, 'chats' | 'db'>, conversationId: string, sinceSeq: number, until?: number, came: readonly string[] = []): { newest: Message[]; unseen: Message[]; fresh: Message[] } {
  const newest = !came.length ? services.chats.messages(conversationId, { limit: DELTA_LIMIT, ...(until === undefined ? {} : { beforeSeq: until + 1 }) }) : services.db.all<Row>(
    `SELECT * FROM messages WHERE conversation_id = ? AND seq <= ? AND id NOT IN (SELECT value FROM json_each(?)) ORDER BY seq DESC LIMIT ${DELTA_LIMIT}`,
    [conversationId, until ?? Number.MAX_SAFE_INTEGER, JSON.stringify(came)],
  ).map(toMessage).reverse();
  const unseen = newest.filter((message) => message.seq > sinceSeq);
  // The reach: lines older than CHAT_DAYS before the newest unseen one stay out (named below, read by date when they matter).
  const reach = (unseen.at(-1)?.createdAt ?? 0) - CHAT_DAYS * DAY_MS;
  return { newest, unseen, fresh: unseen.filter((message) => message.createdAt >= reach) };
}

/** Older unseen human lines the delta still owes; for wake decisions, not the plugin's unseen window. */
export function owedHumanLines(services: RuntimeServices, agentId: string, conversationId: string, sinceSeq: number, until?: number): Message[] {
  return owedLines(services, agentId, conversationId, sinceSeq, windowOf(services, conversationId, sinceSeq, until).fresh);
}

export interface DeltaInput {
  agent: Agent;
  conversationId: string;
  sinceSeq: number;
  /** 25.12.2026: the last line it may show; those after it are for the part of the agent that stays in this chat (agents/held-chat.ts). */
  until?: number;
  /** Ids of lines after `sinceSeq` that the part whose turn it is has read all the same (splits/stays.ts `came`). */
  came?: readonly string[];
  /**
   * 2.1.84 (owner 21.12.2026): the turn's model hears audio (models/hears.ts hearsInTurn) – a recording that goes along
   * as audio shows only its first and last words around "[recording N, m:ss, audio attached]" (render.ts heardBody).
   */
  hears?: boolean;
}

export function buildDelta(services: RuntimeServices, texts: AttachmentTexts, input: DeltaInput): DeltaResult {
  const { agent, conversationId, sinceSeq, came = [] } = input;
  const base = renderContext(services, agent.id);
  const { newest, unseen, fresh } = windowOf(services, conversationId, sinceSeq, input.until, came);
  const owed = owedLines(services, agent.id, conversationId, sinceSeq, fresh, came);
  // The lines of `came` after `from` and up to `last`: how many, and the last of them.
  const passed = (from: number, last: number) => (came.length ? services.db.get<{ n: number; last: number | null }>(
    'SELECT count(*) AS n, max(seq) AS last FROM messages WHERE conversation_id = ? AND seq > ? AND seq <= ? AND id IN (SELECT value FROM json_each(?))',
    [conversationId, from, last, JSON.stringify(came)]) : undefined) ?? { n: 0, last: null };
  let lastSeq = Math.max(sinceSeq, passed(sinceSeq, input.until ?? Number.MAX_SAFE_INTEGER).last ?? 0);
  for (const message of fresh) lastSeq = Math.max(lastSeq, message.seq);
  // A colleague's message that is still streaming is shown as it stands, but the cursor stops
  // before it: otherwise its final text would never reach this agent (its seq is already read).
  // A silent one (a background run's live row) holds no text: posted, its answer takes a new seq at the end.
  const streaming = fresh.find((message) => message.state === 'streaming' && message.authorId !== agent.id && !message.silent);
  if (streaming) lastSeq = Math.min(lastSeq, streaming.seq - 1);

  // More unseen lines than the window: say so instead of silently dropping them.
  let skippedNote: string | undefined;
  if (fresh.length) {
    const first = unseen.length < newest.length ? unseen[0] : services.chats.messages(conversationId, { afterSeq: sinceSeq, limit: 1 })[0];
    const older = owed.filter((message) => message.seq < fresh[0].seq).length;
    if (first && fresh[0].seq - first.seq - passed(first.seq - 1, fresh[0].seq).n > older) {
      skippedNote = `(Older unseen messages #${first.seq}–#${fresh[0].seq - 1} are not shown${older ? `, except ${older} from people` : ''} – more than the newest ${DELTA_LIMIT} or older than ${CHAT_DAYS} days before the newest; if they matter, I read them with chat.read.)`;
    }
  }

  const own = (message: Message) => message.authorId === agent.id;
  // The agent's own message that is still streaming is this run's draft, and a silent live row only says that someone
  // works in the background – neither is context.
  const settled = fresh.filter((message) => !(message.state === 'streaming' && (own(message) || message.silent)));
  // D15: the own lines the agent's live voice said in a call (the newest few) – what the person was told.
  const voiced = new Set(settled.filter((message) => own(message) && liveVoiceLine(message)).slice(-MAX_VOICE_LINES));
  // The app, not the model, wrote this one reply. The Manager needs the actual question to understand a short
  // answer such as "yes". Only the unseen greeting brings the private setup brief; it is never a person's message.
  const isGreeting = (m: Message) => own(m) && m.meta?.setupGreeting === true;
  let greeting = unseen.findLast(isGreeting); // the person may not reply for days
  if (!greeting && owed.length) {
    const start = owed.findLast((m) => m.authorId === HUMAN_ID && m.meta?.via === 'start');
    if (start) greeting = services.chats.messages(conversationId, { afterSeq: start.seq, limit: 1 }).find(isGreeting);
  }
  const visible = [...owed, ...settled.filter((message) => !own(message) || voiced.has(message))];
  const question = greeting?.seq;
  const answered = question !== undefined && visible.some((m) => m.seq > question && m.authorId === HUMAN_ID && m.meta?.via !== 'start');
  const brief = answered ? quoteHeaders(setupBrief(services)) : '';
  if (brief && greeting) visible.push(greeting);
  visible.sort((a, b) => a.seq - b.seq);
  // the recordings that would go along as audio, numbered: a model that hears reads them by their number, not their long plain text
  const found = voiceRecordings(visible);
  const recordings = input.hears ? found.map((recording, index) => ({ ...recording, n: index + 1 })) : found;
  const ctx = input.hears && found.length ? { ...base, heard: new Map(found.map((recording, index) => [recording.fileId, index + 1])) } : base;
  const freshLines = renderMessages(ctx, visible, { texts, images: true, fresh: true }); // the person's new lines arrive whole
  // Same for a message whose attached file text is still being extracted: the next delta
  // shows it again with the text (a native session would otherwise never receive it).
  if (freshLines.pendingSeq !== undefined) lastSeq = Math.min(lastSeq, freshLines.pendingSeq - 1);
  // a person's new line may answer an open question of mine here without being a reply to it (openAsksNote)
  const asks = visible.some((message) => isHumanActor(message.authorId)) ? openAsksNote(services, agent.id, conversationId) : '';

  const kept = budget(freshLines.lines, TOTAL_CHARS, freshLines.persons);
  const inText = new Set(kept);
  const shown = freshLines.ids.flatMap((id, i) => !inText.has(freshLines.lines[i]) ? [] : freshLines.edits.has(i) ? [id, freshLines.edits.get(i)!] : [id]);
  const said = new Set(visible.filter((message) => shown.includes(message.id)).map((message) => message.seq));
  // 2.1.84: each heard one carries the words its line leaves out, for wherever its sound does not go (voice-input.ts)
  const bySeq = new Map(visible.map((message) => [message.seq, message]));
  const videos = videosOf(ctx, visible, said);
  const voice = recordings.filter((recording) => said.has(recording.seq)).map((recording) => {
    const message = recording.n === undefined ? undefined : bySeq.get(recording.seq);
    const words = message ? leftOutWords(ctx, message, texts).get(recording.fileId) : undefined;
    return words ? { ...recording, words } : recording;
  });
  return {
    ...(brief ? { setupBrief: brief } : {}),
    text: [...(skippedNote ? [skippedNote] : []), ...kept, ...(asks ? [asks] : [])].join('\n'), images: freshLines.images, lastSeq, shown,
    ...(videos.length ? { videos } : {}),
    ...(voice.length ? { voice } : {}),
  };
}

/** The chat's new lines as delta() has them in its window, none after `until` and none of `came` (what a plugin is told before a turn: plugins/turn-lines.ts). */
export const unseenLines = (services: Pick<RuntimeServices, 'chats' | 'db'>, conversationId: string, sinceSeq: number, until?: number, came?: readonly string[]): Message[] => windowOf(services, conversationId, sinceSeq, until, came).unseen;

/** Attachments of the new lines delta() would render: the window and people's lines it leaves out (for AttachmentTexts.prepare, and whether the turn needs vision). */
export function unseenAttachments(services: RuntimeServices, input: { agentId: string; conversationId: string; sinceSeq: number; until?: number; came?: readonly string[] }): Message['attachments'] {
  const { fresh } = windowOf(services, input.conversationId, input.sinceSeq, input.until, input.came);
  return [...owedLines(services, input.agentId, input.conversationId, input.sinceSeq, fresh, input.came), ...fresh.filter((message) => message.authorId !== input.agentId)]
    .flatMap((message) => message.attachments);
}

// My open asks in this chat under a person's new line: a typed line closes an ask in code only as a direct reply, so the turn names them and I decide.
/** At most this many asks are named, the newest. */
const MAX_ASKS = 3;

/** One line per open ask of `agentId` anchored in this chat (its ask block or its line in the task's room); '' when none. */
export function openAsksNote(services: Pick<RuntimeServices, 'db'>, agentId: string, conversationId: string): string {
  let rows: Array<{ id: string; title: string }>;
  try {
    rows = services.db.all<{ id: string; title: string }>(
      `SELECT t.id, t.title FROM tasks t JOIN messages m ON m.id = t.message_id
        WHERE m.conversation_id = ? AND t.created_by = ? AND t.assignee_kind = 'human' AND t.status IN ('open', 'waiting')
          AND t.widget IS NOT NULL AND COALESCE(json_extract(t.widget, '$.type'), '') NOT IN ('timer', 'app')
        ORDER BY t.created_at DESC LIMIT ${MAX_ASKS}`,
      [conversationId, agentId],
    );
  } catch {
    return '';
  }
  return rows.map((row) => `(An open question of mine in this chat: "${excerpt(row.title, 120)}" (${row.id}) – if the line above answers it, I close it with tasks.save and that answer.)`).join('\n');
}
