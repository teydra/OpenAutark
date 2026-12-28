// One 56 px chat-list row: avatar (B-050 K9: the other member of a two-member room – an agent square, a
// person round –, else the group's image or initials; working ring), the chat's name as the caller sees it
// (K2, lib/chat-face.tsx chatTitle), last message (sender only in groups; row-preview.ts – both the preview and its time are
// read from the chat's own line list, rowLine there), time, pin and the
// unread badge in a slot every row reserves (two digits wide), so a badge arriving or growing never re-cuts
// the preview; unread is colour only (badge, time), never weight – red while an unread message is important
// (K4, importantUnread). A row without a second line yet – an empty default 1:1, made with its agent (Nachtrag
// Runde 4) – shows the name and avatar only and keeps that line's height, so a first line or a draft never
// moves the name. While the list is searched (`mark`) the searched
// words in the name and the second line are marked (colour only), and a second line whose match lies
// past its visible start begins shortly before it.
// A muted chat's row is quieter in colour (no bell icon). Row → chat; no right-click menu (owner 17.12.2026 –
// what can be done with a chat: its details › Advanced). The other member's avatar → their page (an agent's insight, a person's page, a plugin's settings); B-078 any other
// avatar → the chat with its details panel. A row with sub-chats has a caret in the row's left inset (it takes no room,
// nothing moves) that shows or hides them; a sub-chat's row is indented (`child`) with a smaller avatar.
// Who works and what comes from the chat's running runs (lib/working.ts runsIn), as in the header.
// Owns: the row markup. Never: list ordering (ChatList does).

import type { ConversationSummary } from '../../shared/model/chat.ts';
import { Icon } from '../lib/ui.tsx';
import { ChatFace, chatPartner, chatTitle, partnerPage } from '../lib/chat-face.tsx';
import { conversationMap, knownAgentMap, loadMessages, messages } from '../lib/store.ts';
import { readsLocal, storeRead } from '../lib/local-store.ts';
import { memberPageTitle, openMemberPage } from '../lib/member-page.ts';
import { pluginLabel } from '../lib/plugin-author.ts';
import { navigate, route } from '../lib/router.ts';
import { setChatPanel } from '../lib/shell-state.ts';
import { listTime } from '../lib/format.ts';
import { Marked } from '../lib/mark.tsx';
import { markRanges } from '../lib/mark-ranges.ts';
import { liveStatus } from './live-text.ts';
import { rowLine, rowPreview } from './row-preview.ts';
import { FinishedSign } from './FinishedSign.tsx';
import { runsIn } from '../lib/working.ts';

/** The row's second line as shown: a draft first, else the last message (row-preview.ts); the list's search matches it too.
 *  While agents work on a message without text yet, the chat header's live line (live-text.ts) – one source for who works. */
export function previewText(chat: ConversationSummary): string {
  const nameOf = (id: string) => knownAgentMap.value.get(id)?.name ?? pluginLabel(id);
  const partner = chatPartner(chat);
  return rowPreview(chat, nameOf, () => liveStatus(partner?.kind === 'agent' ? partner.memberId : undefined, runsIn(chat.id), nameOf));
}

/** A searched preview whose first match starts past this many characters (the row shows about 30) begins LEAD characters before it. */
const SHOWN = 20;
const LEAD = 10;

/** While the list is searched: a preview whose first match lies past its visible start begins shortly before it ("…the launch date"). */
function matchWindow(text: string, query: string): string {
  const first = markRanges(text, query)[0];
  if (!first || first[0] <= SHOWN) return text;
  const space = text.indexOf(' ', first[0] - LEAD);
  return `…${text.slice(space !== -1 && space < first[0] ? space + 1 : first[0] - LEAD)}`;
}

/** At a cold start an older chat's preview is here before its messages. Keep the list in place while
 * LocalPage brings that chat to the front of the read. Never wait for a PC or navigate over another tap. */
async function openRow(chat: ConversationSummary, button: HTMLButtonElement): Promise<void> {
  const { id, chatRef } = chat;
  if (readsLocal() && !storeRead.peek() && !messages.get(id)?.peek().length) {
    const from = route.peek();
    const pending = new AbortController();
    const cancel = () => { pending.abort(); button.removeAttribute('aria-busy'); };
    button.setAttribute('aria-busy', 'true');
    for (const event of ['pointerdown', 'keydown', 'click', 'visibilitychange']) {
      document.addEventListener(event, cancel, { capture: true, signal: pending.signal });
    }
    await loadMessages(id).catch(() => undefined); // on failure ChatView still opens and handles the read
    if (pending.signal.aborted) return;
    cancel();
    const now = conversationMap.peek().get(id);
    if (!button.isConnected || route.peek() !== from || !now || now.chatRef !== chatRef) return;
  }
  navigate({ view: 'chat', id });
}

/** B-078: a row with sub-chats – whether they show and the caret's toggle. */
export interface RowTree { open: boolean; count: number; onToggle: () => void }

/** B-078: the group's (or any non-partner) avatar opens the chat with its details panel. */
function openDetails(chatId: string): void {
  setChatPanel(chatId, 'details');
  navigate({ view: 'chat', id: chatId });
}

export function ChatRow(props: { chat: ConversationSummary; active: boolean; muted?: boolean; mark?: string; tree?: RowTree; child?: boolean }) {
  const { chat, active } = props;
  const preview = previewText(chat);
  const title = chatTitle(chat);
  const silenced = chat.settings.notifications === 'off'; // B-078 D17: only the chat's own level – no hidden global switch dims the list
  // Both avatars lie above the row's click overlay: the other member's opens their page, every other avatar –
  // groups, custom images – the chat with its details panel (B-078).
  const page = chat.settings.image ? undefined : partnerPage(chatPartner(chat));
  const avatar = page
    ? { to: 'to-agent', title: memberPageTitle(page), open: () => openMemberPage(page) }
    : { to: 'to-details', title: 'Chat details', open: () => openDetails(chat.id) };
  const important = (chat.importantUnread ?? 0) > 0;
  return (
    <div class={`chat-row${active ? ' active' : ''}${props.muted ? ' muted-row' : ''}${silenced ? ' silenced' : ''}${props.child ? ' child' : ''}`} aria-current={active ? 'page' : undefined}>
      {props.tree && (
        <button type="button" class="chat-tree-caret" aria-expanded={props.tree.open}
          aria-label={`${props.tree.open ? 'Hide' : 'Show'} ${props.tree.count} sub-chat${props.tree.count === 1 ? '' : 's'}`}
          onClick={(event) => { event.stopPropagation(); props.tree!.onToggle(); }}>
          <Icon name={props.tree.open ? 'caret-down' : 'caret-right'} size={10} />
        </button>
      )}
      <span class={`chat-row-avatar ${avatar.to}`} title={avatar.title} onClick={(event) => { event.stopPropagation(); avatar.open(); }}>
        <ChatFace chat={chat} size={props.child ? 28 : 36} />
      </span>
      <button type="button" class="chat-row-open" onClick={(event) => void openRow(chat, event.currentTarget)}>
        <span class="chat-row-line">
          <span class="row-title">{props.mark ? <Marked text={title} query={props.mark} /> : title}</span>
          <span class="row-time tabular">{listTime((rowLine(chat) ?? chat.last)?.createdAt ?? chat.lastMessageAt)}</span>
        </span>
        <span class="chat-row-line">
          <span class={`row-preview${chat.draft ? ' draft' : ''}`}>{!preview ? <>&nbsp;</> : props.mark ? <Marked text={matchWindow(preview, props.mark)} query={props.mark} /> : preview}</span>
          {chat.pinned && <Icon name="push-pin" size={12} class="row-pin" title="Pinned" />}
          {!props.muted && (
            <span class="unread-slot">
              {chat.unread > 0 && (chat.finished ? <FinishedSign size={18} label={`Finished, ${chat.unread} unread`} /> : <span class={`unread-badge tabular${important ? ' important' : ''}`} aria-label={`${chat.unread} unread${important ? ', important' : ''}`}>{chat.unread > 99 ? '99+' : chat.unread}</span>)}
            </span>
          )}
        </span>
      </button>
    </div>
  );
}
