// Whether an agent that runs on another PC had a line in a model call (CEO 25.12.2026, 26.1.15: "once it is in an AI call,
// show the two ticks"). Only the PC that runs the agent knows it (chat/had-line.ts there), and lines have other numbers
// there, so the question names lines by their ids (peer method chat.had) and the answer is kept here in this PC's own numbers.
// Asked after the ticks were read (rpc/handlers/receipts.ts): they show at once what is known here, and a mark that rose
// lets the windows read them again. It rises only up to the line before the first one the agent has not had, so a tick is
// never bold too early; the lines between that no window asked about are in the question for that (withGap). A PC that is
// offline or too old for the question leaves the ticks as they are, and so does one that refuses it: it is answered to the
// PCs of a CEO only (sync/service.ts), so on an employee's own PC an agent that runs elsewhere stays at two thin ticks.
// Owns: that question and its answer. Never: a question that travels on – a PC answers only for the agents it runs.

import { WorkforceError } from '../../../shared/errors.ts';
import { hadLine, markHad } from '../../chat/had-line.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { ceoReads } from './co-ceo.ts';
import { homeElsewhere, isOwnPc, pcPerson } from './home.ts';
import { lineReceipts, MAX_LINES, type LineReceipt } from './receipts.ts';

export const HAD_METHOD = 'chat.had';
const ASK_MS = 5_000;

type Receipts = Record<string, LineReceipt>;
/** Per line the agents of the answering PC that had it. */
type Had = Record<string, string[]>;

/** Per store the questions under way ('<pc> <chat>') and, when the ticks were read again meanwhile, what to ask next. */
const underWay = new WeakMap<object, Map<string, Receipts | undefined>>();

/** The PC that runs the member, when it is an agent of another PC. */
function pcOf(s: RuntimeServices, memberId: string): string | undefined {
  try { return s.org.get(memberId) ? homeElsewhere(s, memberId) : undefined; } catch { return undefined; } // a person, or an agent not known here
}

/** Asks the PCs that run the chat's other agents about the lines of `receipts` those agents are not known to have had. Returns at once. */
export function askHad(s: RuntimeServices, chatId: string, receipts: Receipts): void {
  const pcs = new Set<string>();
  const homes = new Map<string, string | undefined>();
  for (const held of Object.values(receipts)) for (const member of held.members) {
    if (held.seen.includes(member)) continue;
    if (!homes.has(member)) homes.set(member, pcOf(s, member));
    const pc = homes.get(member);
    if (pc && s.devices.online(pc)) pcs.add(pc);
  }
  for (const pc of pcs) void ask(s, pc, chatId, receipts);
}

async function ask(s: RuntimeServices, pc: string, chatId: string, receipts: Receipts): Promise<void> {
  const { db, bus } = s;
  let mine = underWay.get(db);
  if (!mine) {
    mine = new Map();
    underWay.set(db, mine);
    // Ids move only with a number (numbers/index.ts), and the event does not say whether any did. So every question under
    // way counts as old: its answer may name other lines now, and new readings must not queue behind it.
    bus.on('numbers.changed', () => underWay.set(db, new Map()));
  }
  const key = `${pc} ${chatId}`;
  if (mine.has(key)) { mine.set(key, receipts); return; } // one question at a time; the newest reading is asked after it
  mine.set(key, undefined);
  try {
    for (let read: Receipts | undefined = receipts; read; read = mine.get(key), mine.set(key, undefined)) {
      const next = withGap(s, pc, chatId, read);
      const open = Object.entries(next).filter(([, held]) => held.members.some((member) => !held.seen.includes(member) && pcOf(s, member) === pc)).map(([id]) => id);
      if (!open.length) continue;
      const answer = (await s.devices.call(pc, HAD_METHOD, { chat: chatId, ids: open }, undefined, ASK_MS)) as { had?: Had } | null;
      if (mine !== underWay.get(db)) { bus.emit('sync.seen', {}); return; } // may name old ids, like any queued reading: the windows read their ticks again and ask anew
      if (answer?.had) take(s, pc, chatId, next, answer.had);
    }
  } catch { /* offline or older: the next reading of the ticks asks again */ } finally { mine.delete(key); }
}

/** The lines read, by their place in this PC's chat. */
function inOrder(s: RuntimeServices, chatId: string, receipts: Receipts): Array<{ id: string; held: LineReceipt; seq: number }> {
  return Object.entries(receipts)
    .map(([id, held]) => ({ id, held, seq: s.db.get<{ seq: number }>('SELECT seq FROM messages WHERE id = ? AND conversation_id = ?', [id, chatId])?.seq ?? 0 }))
    .filter((line) => line.seq > 0)
    .sort((a, b) => a.seq - b.seq);
}

/**
 * The lines read and, before the newest of them, every line of a person that an agent of `pc` is not known to have had: a
 * window reads the ticks of the lines it shows, but a mark covers all lines before it, and one written on this PC while the
 * two were apart can stand before a line the agent has long had. The newest MAX_LINES of them; what is older counts as had.
 */
function withGap(s: RuntimeServices, pc: string, chatId: string, receipts: Receipts): Receipts {
  const lines = inOrder(s, chatId, receipts);
  const agents = [...new Set(lines.flatMap((line) => line.held.members))].filter((member) => pcOf(s, member) === pc);
  if (!agents.length) return receipts;
  const from = Math.min(...agents.map((agentId) => hadLine(s.db, chatId, agentId)));
  const ids = s.db.all<{ id: string }>(`SELECT id FROM messages WHERE conversation_id = ? AND author_kind = 'human' AND state = 'final' AND seq > ? AND seq <= ?
    ORDER BY seq DESC LIMIT ?`, [chatId, from, lines[lines.length - 1]!.seq, MAX_LINES]).map((row) => row.id);
  const gap = ids.filter((id) => !receipts[id]);
  return gap.length ? Object.fromEntries(Object.entries({ ...receipts, ...lineReceipts(s, chatId, gap) }).filter(([id]) => ids.includes(id))) : receipts;
}

/** Keeps what `pc` said of its own agents. */
function take(s: RuntimeServices, pc: string, chatId: string, receipts: Receipts, had: Had): void {
  const lines = inOrder(s, chatId, receipts);
  for (const agentId of new Set(lines.flatMap((line) => line.held.members))) {
    if (pcOf(s, agentId) !== pc) continue;
    let upTo = 0;
    for (const { id, held, seq } of lines) {
      if (held.seen.includes(agentId)) continue;
      if (!Array.isArray(had[id]) || !had[id].includes(agentId)) break; // also a line that has not reached that PC yet
      upTo = seq;
    }
    if (upTo) markHad(s, chatId, agentId, upTo);
  }
}

/** The answer for `from`, a PC of the same CEO or of one who reads the chat: per line the agents of this PC that had it. */
export function serveHad(s: RuntimeServices, params: unknown, from: string): { had: Had } {
  const { chat, ids } = (params ?? {}) as { chat?: unknown; ids?: unknown };
  if (typeof chat !== 'string' || !Array.isArray(ids) || ids.length > MAX_LINES || !ids.every((id): id is string => typeof id === 'string')) throw new WorkforceError('bad_request', 'Which lines of which chat?');
  const person = pcPerson(s.db, from);
  if (!isOwnPc(s.db, from) && !(person && ceoReads(s, person, chat))) throw new WorkforceError('forbidden', 'Only a PC of someone who reads this chat may ask that.');
  const had: Had = {};
  for (const [id, held] of Object.entries(lineReceipts(s, chat, ids))) had[id] = held.seen.filter((agentId) => pcOf(s, agentId) === undefined);
  return { had };
}
