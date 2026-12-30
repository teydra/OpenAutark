// The bubble's Auto call: picks the chat a spoken request ("Call Paula", or just talking) goes to among the person's
// callable chats. A name matching exactly one is the pick; otherwise one router decision (purpose 'route') picks.
// The words already spoken go into the picked chat as a quiet line (no wake); a room is only entered, so it gets none.
// No pick → undefined: the phone asks back when the words were said to Call, and calls the chat its head shows otherwise.
// Owns: the candidates, the pick and that one line. Never: starts the call (the phone's page does, in the picked chat).

import { WorkforceError } from '../../shared/errors.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import type { ConversationSummary } from '../../shared/model/chat.ts';
import { isMeeting } from '../../shared/model/meeting.ts';
import { displayTitle } from '../../shared/text/chat-names.ts';
import { memberName, type NameDeps } from '../chat/titles.ts';
import type { RuntimeServices } from '../contracts.ts';

type S = Pick<RuntimeServices, 'chats' | 'decisions'> & NameDeps & Partial<Pick<RuntimeServices, 'log'>>;

/** `people`: somebody else than the person and their agents is in it. */
export interface CallTarget { id: string; chatRef?: string; name: string; label: string; room?: boolean; people?: true }
export interface AutoPick { conversationId: string; chatRef?: string; name: string; why: string }

const PICK_TIMEOUT_MS = 8_000;
const QUESTION = 'Which chat should this voice call go to?';
const INSTRUCTIONS = 'The person tapped Call and spoke the words below. Pick the chat they want to talk in: an agent they name, a group they name or describe (e.g. "the programmers"), or a meeting room they want to join. Without a name, pick the chat whose agents the matter belongs to. Answer none when nothing fits.';
/** The router's way to say that a meeting was asked for which is not there: without a pick the phone calls its current chat, and that must not happen then. */
const NO_ROOM = 'An order about entering a meeting or room that cannot be followed now: not to enter it, to enter it later, or none in this list has that name';

/** The chats a call can go to, as the caller sees them: not archived or a task's chat, with an agent in – or a meeting room, which people join without one (Stanislaus, 22.12.2026: "welchen Company-Raum ich joinen will"); a running call says "meeting". */
export function callTargets(s: S, chats: readonly ConversationSummary[], running: ReadonlySet<string>): CallTarget[] {
  const nameOf = (id: string) => { try { return memberName(s, id); } catch { return undefined; } };
  const out: CallTarget[] = [];
  for (const chat of chats) {
    if (chat.archivedAt !== undefined || chat.task || chat.settings?.system) continue;
    const active = chat.members.filter((member) => member.leftAt === undefined);
    const agents = active.filter((member) => member.kind === 'agent');
    const room = isMeeting(chat.settings ?? {});
    if (!agents.length && !room) continue;
    // As on the Meetings page, even a two-member meeting is named by its title.
    const name = (room && chat.title?.trim()) || chat.displayTitle || displayTitle(chat, active, HUMAN_ID, nameOf) || chat.title || chat.id;
    const kind = running.has(chat.id) ? 'meeting running now' : room ? 'meeting room' : agents.length === 1 && active.length <= 2 ? '1:1' : 'group';
    const who = active.filter((member) => member.memberId !== HUMAN_ID).map((member) => nameOf(member.memberId) ?? member.memberId).join(', ');
    out.push({ id: chat.id, ...(chat.chatRef !== undefined ? { chatRef: chat.chatRef } : {}), name, label: `${out.length + 1}. ${name} (${kind}${who ? `: ${who}` : ''})`, ...(room ? { room } : {}), ...(active.some((member) => member.kind !== 'agent' && member.memberId !== HUMAN_ID) ? { people: true as const } : {}) });
  }
  return out;
}

/** Words that go to a room rather than to somebody. */
const ROOM_WORDS = / (?:join|meetings?|room|raum|besprechung|beitreten) /;
const JOINS = /^ (?:please )?join /;
const plainly = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const says = (said: string, target: CallTarget) => plainly(target.name).length > 1 && said.includes(` ${plainly(target.name)} `);

/** The one target whose name the words say as a whole word ("call Paula"), or undefined when none or several do. A room is often
 *  named after a matter ("Release"), so "call Paula, how far is the release?" is still Paula's (review of PR 938, 22.12.2026). */
export function namedTarget(words: string, targets: readonly CallTarget[]): CallTarget | undefined {
  const said = ` ${plainly(words)} `;
  const hits = targets.filter((target) => says(said, target));
  // More words around a room's name can mean another one, later or not at all ("join Company Room tomorrow"): the router reads those.
  const rooms = hits.filter((target) => target.room && /^ (?:(?:join|the|meeting|room) )*$/.test(said.replace(` ${plainly(target.name)} `, ' ')));
  if (rooms.length) return rooms.length === 1 ? rooms[0] : undefined;
  if (hits.length === 1 && !hits[0].room && !said.includes(' join ')) return hits[0];
  const chats = hits.filter((target) => !target.room);
  return chats.length === 1 && !ROOM_WORDS.test(said) ? chats[0] : undefined;
}

/** The chat the words pick (a sure name first, else the router's decision), with the words posted there (not in a room: "join the daily" is no message to the people in it) as said on `readOn` (a devices row); undefined: no pick, or `here` fired meanwhile (this device was removed from the company). */
export async function autoCall(s: S, words: string, chats: readonly ConversationSummary[], running: ReadonlySet<string>, readOn?: string, here?: AbortSignal): Promise<AutoPick | undefined> {
  const targets = callTargets(s, chats, running), said = ` ${plainly(words)} `;
  // stands when no router answers: a room was named
  let pick = namedTarget(words, targets), lost = !pick && (ROOM_WORDS.test(said) || targets.some((target) => target.room && says(said, target)));
  let why = pick ? `"${pick.name}" was said.` : '';
  if (!pick && targets.length) {
    let ready = false;
    try { ready = s.decisions.available(); } catch { ready = false; }
    if (ready) {
      try {
        const result = await s.decisions.decide({
          purpose: 'route', type: 'choice', explain: true, timeoutMs: PICK_TIMEOUT_MS, question: QUESTION, instructions: INSTRUCTIONS,
          options: [...targets.map((target) => target.label), NO_ROOM], context: `The person said: "${words}"`,
        });
        pick = targets.find((target) => target.label === result.choice?.trim());
        const twin = pick?.room && targets.some((target) => target !== pick && target.room && plainly(target.name) === plainly(pick!.name));
        lost = result.choice?.trim() === NO_ROOM || !!twin || (JOINS.test(said) && !(pick && (pick.room || running.has(pick.id))));
        why = result.reason?.trim() || '';
      } catch (error) {
        s.log?.warn('auto call pick failed', { error: String(error) });
      }
    }
  }
  if (here?.aborted) return undefined;
  if (lost) throw new WorkforceError('conflict', 'Choose the meeting to join.');
  if (!pick) return undefined;
  if (!pick.room) s.chats.send({ conversationId: pick.id, ...(pick.chatRef ? { chatRef: pick.chatRef } : {}), body: words, authorId: HUMAN_ID, authorKind: 'human', silent: true, meta: { via: 'phone', heard: true }, ...(readOn ? { readOn } : {}) });
  return { conversationId: pick.id, ...(pick.chatRef !== undefined ? { chatRef: pick.chatRef } : {}), name: pick.name, why };
}
