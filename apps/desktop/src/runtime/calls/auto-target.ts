// The bubble's Auto call (CEO 15.12.2026, chat #83): the person says whom – "Call Paula", "the programmers", "into the
// standup", any language – or just starts talking, and the call goes where it belongs. The candidates are the person's
// callable chats: an agent's 1:1, a group, a chat with a running call (a meeting). A name that matches exactly one of them
// is the pick at once; otherwise one decision of the task router's hub (purpose 'route', explain) picks among them. The
// words already spoken go into the picked chat as the person's quiet line (no wake: the call there goes on with them).
// No pick (no model, unsure, no answer, nothing callable) → undefined: the phone calls the chat its head shows.
// Owns: the candidates, the pick and that one line. Never: starts the call (the phone's page does, in the picked chat).

import { HUMAN_ID } from '../../shared/ids.ts';
import type { ConversationSummary } from '../../shared/model/chat.ts';
import { displayTitle } from '../../shared/text/chat-names.ts';
import { memberName, type NameDeps } from '../chat/titles.ts';
import type { RuntimeServices } from '../contracts.ts';

type S = Pick<RuntimeServices, 'chats' | 'decisions'> & NameDeps & Partial<Pick<RuntimeServices, 'log'>>;

export interface CallTarget { id: string; name: string; label: string }
export interface AutoPick { conversationId: string; name: string; why: string }

const PICK_TIMEOUT_MS = 8_000;
const QUESTION = 'Which chat should this voice call go to?';
const INSTRUCTIONS = 'The person tapped Call and spoke the words below. Pick the chat they want to talk in: an agent they name, a group they name or describe (e.g. "the programmers"), or a meeting that is running. Without a name, pick the chat whose agents the matter belongs to. Answer none when nothing fits.';

/** The chats a call can go to, as the caller sees them: not archived or a task's room, with an agent in; a running call says "meeting". */
export function callTargets(s: S, chats: readonly ConversationSummary[], running: ReadonlySet<string>): CallTarget[] {
  const nameOf = (id: string) => { try { return memberName(s, id); } catch { return undefined; } };
  const out: CallTarget[] = [];
  for (const chat of chats) {
    if (chat.archivedAt !== undefined || chat.task || chat.settings?.system) continue;
    const active = chat.members.filter((member) => member.leftAt === undefined);
    const agents = active.filter((member) => member.kind === 'agent');
    if (!agents.length) continue;
    const name = chat.displayTitle || displayTitle(chat, active, HUMAN_ID, nameOf) || chat.title || chat.id;
    const kind = running.has(chat.id) ? 'meeting running now' : agents.length === 1 && active.length <= 2 ? '1:1' : 'group';
    const who = active.filter((member) => member.memberId !== HUMAN_ID).map((member) => nameOf(member.memberId) ?? member.memberId).join(', ');
    out.push({ id: chat.id, name, label: `${out.length + 1}. ${name} (${kind}: ${who})` });
  }
  return out;
}

/** The one target whose name the words say as a whole word ("call Paula"), or undefined when none or several do. */
export function namedTarget(words: string, targets: readonly CallTarget[]): CallTarget | undefined {
  const said = ` ${words.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ')} `;
  const hits = targets.filter((target) => {
    const name = target.name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    return name.length > 1 && said.includes(` ${name} `);
  });
  return hits.length === 1 ? hits[0] : undefined;
}

/** The chat the words pick (a sure name first, else the router's decision), with the words posted there; undefined: no pick. */
export async function autoCall(s: S, words: string, chats: readonly ConversationSummary[], running: ReadonlySet<string>): Promise<AutoPick | undefined> {
  const targets = callTargets(s, chats, running);
  let pick = namedTarget(words, targets);
  let why = pick ? `"${pick.name}" was said.` : '';
  if (!pick && targets.length) {
    let ready = false;
    try { ready = s.decisions.available(); } catch { ready = false; }
    if (ready) {
      try {
        const result = await s.decisions.decide({
          purpose: 'route', type: 'choice', explain: true, timeoutMs: PICK_TIMEOUT_MS, question: QUESTION, instructions: INSTRUCTIONS,
          options: targets.map((target) => target.label), context: `The person said: "${words}"`,
        });
        pick = targets.find((target) => target.label === result.choice?.trim());
        why = result.reason?.trim() || '';
      } catch (error) {
        s.log?.warn('auto call pick failed', { error: String(error) });
      }
    }
  }
  if (!pick) return undefined;
  s.chats.send({ conversationId: pick.id, body: words, authorId: HUMAN_ID, authorKind: 'human', silent: true, meta: { via: 'phone' } });
  return { conversationId: pick.id, name: pick.name, why };
}
