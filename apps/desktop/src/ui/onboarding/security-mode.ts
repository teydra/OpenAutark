// The company's security mode changed after the first run (owner 19.11.2026: "später umstellbar"), from Settings ›
// Security once the person confirmed it twice. One app line goes to the Manager's first chat as the person's message,
// so the Manager knows the mode changed (what is open and what the app asks first stands in the security part of every
// agent's instructions, runtime/context/prompt-stable.ts – no agent rewrites anything for it); then settings.json
// `security` is written (settings/security-model.ts switchMode; who uses this PC stays out, securityChange). The line goes first: when it fails, the setting stays
// as it was and the person tries again; one clientId per direction until a try went through, so a double click or a
// retry after a failed settings write posts the line once.
// Owns: those lines and that settings write. Never: edits SYSTEM.md, writes a line anywhere else, or decides the switches.

import { newId } from '../../shared/ids.ts';
import { securityChange, type SecurityMode } from '../../shared/model/security-settings.ts';
import { securityOf } from '../../shared/model/system.ts';
import { managerAgent, managerFirstChat } from '../../shared/text/manager-chat.ts';
import { rpc } from '../lib/rpc.ts';
import { checkChatTarget, resolveChat } from '../lib/chat-target.ts';
import { localAuthor } from '../lib/draft-author.ts';
import { can, session, sessionConfirmed } from '../lib/session.ts';
import { agents, conversations, settings, updateSettings, upsertChat } from '../lib/store.ts';
import { switchMode } from '../settings/security-model.ts';

/** The lines the Manager receives, in the person's voice like the start text. */
export const TRUST_MODE_LINE = 'Automatic message from the app, not typed by me: I switched this company to Trust AI mode. The security part of your instructions now says what that means for the team.';
export const SECURE_MODE_LINE = 'Automatic message from the app, not typed by me: I switched this company to Secure mode. The security part of your instructions now says what is open and what the app asks me first.';
const LINES: Readonly<Record<SecurityMode, string>> = { trust: TRUST_MODE_LINE, secure: SECURE_MODE_LINE };

/** The retry belongs to this Manager and this chat, even if a different one becomes first. */
interface Attempt { manager: string; scope: string; chatRef: string; clientId: string }
const attempts: Partial<Record<SecurityMode, Attempt>> = {};
const pending: Partial<Record<SecurityMode, Promise<void>>> = {};
const changed = () => new Error('Waiting for the Manager’s chat to reconnect.');

/** The mode from now on: its line to the Manager (its first chat, else its default 1:1), then the setting. */
export function setSecurityMode(to: SecurityMode): Promise<void> {
  // A second tap can arrive while even the first chats.direct is still on its way.
  return pending[to] ??= changeMode(to).finally(() => { delete pending[to]; });
}

async function changeMode(to: SecurityMode): Promise<void> {
  const current = securityOf(settings.value ?? undefined);
  if (current.mode === to) { delete attempts[to]; return; }
  const manager = managerAgent(agents.value);
  const scope = localAuthor();
  let attempt = attempts[to];
  if (attempt && (!manager || manager.id !== attempt.manager || attempt.scope !== scope || !can('messages.send'))) throw changed();
  if (manager && can('messages.send')) {
    const link = session.peek();
    if (!scope || !sessionConfirmed() || !link?.chatRefs) throw changed();
    if (!attempt) {
      let chat = managerFirstChat(conversations.value, manager.id);
      if (!chat) {
        const direct = chat = await rpc.call('chats.direct', { memberId: manager.id });
        if (link !== session.peek() || !sessionConfirmed() || !direct.chatRef) throw changed();
        // The reply can precede its upsert event. Never overwrite a conflicting summary.
        const existing = conversations.peek().find((row) => row.id === direct.id);
        if (!existing && !conversations.peek().some((row) => row.chatRef === direct.chatRef)) upsertChat(direct);
      }
      if (!chat.chatRef || resolveChat(chat.chatRef)?.conversationId !== chat.id) throw changed();
      attempt = attempts[to] = { manager: manager.id, scope, chatRef: chat.chatRef, clientId: newId('msg') };
    }
    const target = resolveChat(attempt.chatRef);
    if (!target || managerAgent(agents.peek())?.id !== manager.id) throw changed();
    checkChatTarget(target);
    await rpc.call('messages.send', { ...target, body: LINES[to], mentions: [manager.id], clientId: attempt.clientId });
    if (link !== session.peek() || !sessionConfirmed()) throw changed();
  }
  await updateSettings({ security: securityChange(switchMode(current, to)) });
  if (attempts[to] === attempt) delete attempts[to];
}
