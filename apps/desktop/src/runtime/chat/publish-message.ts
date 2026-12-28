// A run's answer reaching the chat (B-047 D4), split from chat/service.ts (B-050, to make room there): posted at the
// end of the chat as a plain message carrying its runId (13.11.2026: a run is no row in the history – who works shows in
// the chat's work view, chat/live.ts). `state` 'failed' or 'stopped' marks a run that ended so (its error in meta.error).
// A quiet answer stays quiet unless it @mentions the person (the owner or a person of the organisation, a bridged
// contact) – a colleague it mentions is still reached (chat/delivery.ts). B-050 K4: an answer the agent marked
// [[important]] (agents/publishing.ts) carries priority 'important' – delivery's brake still applies to it. A quiet answer
// leaves the chat's place in the list alone (nextSeq quiet, as ChatService.send).
// Owns: that write and its announcement. Never: decides the answer's visibility or level (agents/turn-finish.ts does) or
// who is woken or notified (chat/delivery.ts).

import { newId } from '../../shared/ids.ts';
import { WorkforceError } from '../../shared/errors.ts';
import type { Message, MessageMeta } from '../../shared/model/chat.ts';
import type { EngineFile } from '../engines/types.ts';
import { maskAppLinksInText, maskLinksInText } from '../../shared/secrets/secret-names.ts';
import { queueDelivery } from './delivery-recovery.ts';
import { publish, type ChatCore } from './lifecycle.ts';
import { isPersonMention } from './mentions.ts';
import { completeWrittenPaths } from './written-paths.ts';

/** What a run's answer carries (ChatService.postAgentMessage). */
export interface AnswerFinal { body: string; meta?: MessageMeta; files?: EngineFile[]; silent?: boolean; priority?: Message['priority']; state?: 'final' | 'failed' | 'stopped' }

/**
 * 03.12.2026 (Redaktionsgrenze Chat): what an agent writes into a chat hides the credential of a sign-in link
 * (shared/secrets/secret-names.ts maskLinksInText: secret query/fragment values, a password in the address, the token of a
 * "/magic-link/…" path); every other address stays byte for byte. Only an agent's own text – a person's, an external contact's and a
 * system line are never changed here – and never a call's address (that is an argument, not a line). Never throws.
 */
export function agentBody(body: string): string {
  try {
    if (!body.includes('://')) return body;
    // An ```app fence is the app's own code and runs as written (a map's own key in its script address – secrets/text-capture.ts leaves it too),
    // except for an explicit sign-in credential in it (maskAppLinksInText: a sign-in route's token, a token/password parameter, a password in the address),
    // and only a genuinely closed fence: an opening line without its closing line is text, so the rest of the message stays masked.
    const lines = body.split('\n');
    const closes = (line: string, marker: string) => {
      const closing = line.trim();
      return closing.length >= marker.length && /^(`+|~+)$/.test(closing) && closing[0] === marker[0];
    };
    const out: string[] = [];
    let text: string[] = [];
    let code: string[] = [];
    let marker = '';
    const flush = () => { if (text.length) out.push(maskLinksInText(text.join('\n'))); text = []; };
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (marker) {
        if (closes(line, marker)) { if (code.length) out.push(maskAppLinksInText(code.join('\n'))); out.push(line); code = []; marker = ''; } // the app's code: only an explicit sign-in credential is hidden
        else code.push(line);
        continue;
      }
      const open = /^[ \t]*(`{3,}|~{3,})[ \t]*app\b[^\n`]*$/.exec(line);
      if (open && lines.slice(i + 1).some((later) => closes(later, open[1]))) { flush(); marker = open[1]; out.push(line); continue; }
      text.push(line);
    }
    flush();
    return out.join('\n'); // every line break of the original stays where it was
  } catch { return body; }
}

/** B-047 D4: a quiet agent message stays quiet unless it @mentions a person (the owner, a person of the organisation, a bridged contact). */
export function quietUnlessPerson(silent: boolean | undefined, mentions: readonly string[]): boolean {
  return Boolean(silent) && !mentions.some(isPersonMention);
}

/**
 * Gap b2 G3 (owner, 1_1_3 #213/#214: "ich will nur das haben, was du wirklich mir sagen willst … alle User wollen nur das
 * haben, was Agenten ihnen sagen sollen"): an agent's normal line that @mentions colleagues and no person is meant for
 * them – it stays in the chat's history and reaches whom it names (chat/delivery.ts: a quiet line reaches its mentions),
 * but gives the person no unread mark or notification. `push` stays push.
 * Review 861: only in a group chat (a 1:1 with the person is their answer, never hidden) and only when the line has no address
 * to the person – it does not reply to one of their lines. The line is stored quiet in history, not removed.
 */
export function forColleaguesOnly(mentions: readonly string[], priority: string | undefined, where: { group?: boolean; repliesToPerson?: boolean } = {}): boolean {
  const { group = true, repliesToPerson = false } = where;
  return group && !repliesToPerson && priority !== 'important' && mentions.length > 0 && !mentions.some(isPersonMention);
}

/** A group chat: more than two active members (the person and one agent make a 1:1). */
export function isGroupChat(members: readonly { leftAt?: number | null }[]): boolean {
  return members.filter((member) => !member.leftAt).length > 2;
}

/** Posts a run's answer at the end of the chat; only an active member may. `mentions`: who its body @mentions. */
export function postAgentMessage(core: ChatCore, conversationId: string, agentId: string, runId: string, final: AnswerFinal, mentions: string[]): Message {
  const members = core.convs.members(conversationId);
  if (!members.some(m => m.memberId === agentId && !m.leftAt)) {
    throw new WorkforceError('forbidden', 'Only members can post in this chat.', { details: { conversationId } });
  }
  const now = core.s.clock.now();
  const state = final.state ?? 'final';
  const message: Message = {
    id: newId('msg', now), conversationId, seq: 0, authorId: agentId, authorKind: 'agent', kind: 'text', body: agentBody(completeWrittenPaths(core.s.db, runId, final.body)), // 11.12.2026 (task 23.1.106): a file the run wrote is a chip
    attachments: [], mentions, priority: final.priority ?? 'normal', runId, state, silent: quietUnlessPerson(final.silent || forColleaguesOnly(mentions, final.priority, { group: isGroupChat(members) }), mentions), meta: final.meta ?? {}, createdAt: now,
  };
  const deliver = state === 'final' && Boolean(message.body.trim());
  core.s.db.tx(() => {
    message.seq = core.convs.nextSeq(conversationId, now, { quiet: message.silent }); // a line that draws no one moves no row
    core.msgs.insert(message);
    if (deliver) queueDelivery(core.s.db, message.id);
    core.convs.advanceReadIfCaughtUp(conversationId, agentId, message.seq);
  });
  publish(core, message, 'message.created', { deliver, files: final.files });
  return message;
}
