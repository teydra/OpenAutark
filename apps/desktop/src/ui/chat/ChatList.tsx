// Sidebar chat list: its header data (chatListHeader – "Chats" with the in-place search and, while a linked device's
// chats come in, the loading sign, drawn by the frame's side header row), "Decisions for you" while the person has to-dos (opens the Tasks page), one flat list (pinned first, then
// recent activity – list-order.ts) of chats active in the last 7 days (pinned, unread, at work or with open tasks
// always – recent.ts), then collapsed, muted sections "Older than 7 days", "Team activity" (the rooms agents share – a feature's room too, which opens its task –, and folded below them the chats of two agents: team-activity.ts) and "Archived" (archive.ts listSection). App-owned system chats and all other task rooms are never rows.
// Sub-chats and the person's 1:1s with sub-agents sit under their parent (nestChats, one level); a parent starts closed and
// its caret opens it (remembered per window); a sub-chat shows under a closed parent while unread, open or opened in the
// last RECENT_MS, and stays until the caret is used, so opening chats moves no row.
// Search filters names and second lines locally, finds message text via chats.search (search-snippet.ts; a hit in a task's
// thread opens the task) and agents under "People" (people-search.ts) with "Message" opening their 1:1 (direct.ts).
// Owns: list ordering, search and rendering the sections. Never: creates chats itself, draws header markup (lib/header.tsx
// does) or defines which chat goes where (shared/text/chat-sections.ts, archive.ts).

import { useEffect, useLayoutEffect, useState } from 'preact/hooks';
import { signal } from '@preact/signals';
import type { ConversationSummary, Message } from '../../shared/model/chat.ts';
import { AgentAvatar, Icon, Spinner } from '../lib/ui.tsx';
import type { HeaderProps } from '../lib/header.tsx';
import { Marked } from '../lib/mark.tsx';
import { DESTINATIONS } from '../lib/vocab.ts';
import { activeConversationId, agentMap, agentName, agents, conversationMap, conversations, forYouCount, loadingSign, shownConversationId } from '../lib/store.ts';
import { personLabel } from '../lib/chat-naming.ts';
import { draftText } from './composer/draft.ts';
import { chatTitle } from '../lib/chat-face.tsx';
import { go, navigate, route } from '../lib/router.ts';
import { teamFolds } from '../shell/navigation.ts';
import { directReachable, openDirect } from './direct.ts';
import { findAgents, teamLine } from './people-search.ts';
import { RECENT_DAYS, splitRecent } from './recent.ts';
import { runsIn } from '../lib/working.ts';
import { focusMessage } from '../lib/shell-state.ts';
import { listTime } from '../lib/format.ts';
import { listSection, type ListSection } from './archive.ts';
import { useFindInChat } from './details/find-in-chat.ts';
import { CreateButtons } from './CreateButtons.tsx';
import { ChatRow, previewText } from './ChatRow.tsx';
import { nestChats, orderChats, type ChatNode } from './list-order.ts';
import { hitSnippet } from './search-snippet.ts';
import { teamActivity } from './team-activity.ts';
import { isTaskRoom } from './threads.ts';

const order = (list: ConversationSummary[]): ConversationSummary[] => orderChats(list, chatTitle);

/** Who wrote a hit, as the chat shows it. */
function hitAuthor(message: Message): string {
  if (message.authorKind === 'human') return 'You';
  if (message.authorKind === 'system') return '';
  return message.authorId.startsWith('ext:') ? personLabel(message.authorId) : agentName(message.authorId);
}

/** The search of the list, shared by its header (field in the title's place) and the rows. */
const search = signal({ open: false, query: '' });

/** The Chats side header: "Chats" and the magnifier, whose field takes the title's place; while a linked device's chats come in it says so, with a sign. */
export function chatListHeader(): HeaderProps {
  const state = search.value;
  return {
    title: loadingSign.value ? 'Loading chats…' : DESTINATIONS.chats,
    cells: loadingSign.value ? [{ id: 'loading', slot: <span title="Loading chats"><Spinner size={16} label="Loading chats" /></span> }] : undefined,
    search: {
      label: 'Search chats and people', placeholder: 'Name, role or chat', open: state.open, query: state.query,
      onQuery: (query) => { search.value = { ...search.peek(), query }; },
      onOpenChange: (open) => { search.value = { ...search.peek(), open }; },
    },
  };
}

/** What this window remembers of the list; storage may be blocked. */
function remembered<T>(key: string): Record<string, T> {
  try { return JSON.parse(localStorage.getItem(key) ?? '{}') as Record<string, T>; } catch { return {}; }
}
function remember(key: string, text: string): void {
  try { localStorage.setItem(key, text); } catch { /* storage may be blocked */ }
}

/** B-078: caret choices per parent (true: open, false: closed); absent: closed. */
const TREE_KEY = 'wf.chatTreeOpen';
const treeChoice = signal(remembered<boolean>(TREE_KEY));

/** Sub-chats the person opened lately (id → when), per window: they show under a closed parent for RECENT_MS. */
const RECENT_KEY = 'wf.chatTreeRecent';
const RECENT_MS = 3 * 24 * 60 * 60 * 1000;
const recent = remembered<number>(RECENT_KEY);

function saveRecent(): void {
  const now = Date.now();
  for (const [id, at] of Object.entries(recent)) if (now - at >= RECENT_MS) delete recent[id];
  remember(RECENT_KEY, JSON.stringify(recent));
}

/** The open sub-chat counts as lately used (written at most once an hour per chat). */
function noteOpened(id: string): void {
  const now = Date.now();
  if (now - (recent[id] ?? 0) < 60 * 60 * 1000) return;
  recent[id] = now;
  saveRecent();
}

const lately = (id: string): boolean => Date.now() - (recent[id] ?? 0) < RECENT_MS;

/** Sub-chats once shown under a closed parent (unread, open, lately used): they stay until its caret is used, so moving
 * between chats never takes a row away under the pointer. */
const keptChildren = new Set<string>();

function setTree(id: string, open: boolean, children: readonly { id: string }[] = []): void {
  for (const child of children) {
    keptChildren.delete(child.id);
    if (!open) delete recent[child.id]; // closing the caret is the person's word: these fold away now
  }
  saveRecent();
  treeChoice.value = { ...treeChoice.peek(), [id]: open };
  remember(TREE_KEY, JSON.stringify(treeChoice.peek()));
}

/** Rows of one section: each top chat, then its sub-chats while they show (see the header). */
function Rows(props: { nodes: ChatNode<ConversationSummary>[]; activeId: string | null; muted?: boolean; mark?: string }) {
  const { activeId, muted, mark } = props;
  return (
    <>
      {props.nodes.map(({ chat, children }) => {
        // only the caret opens or closes a parent: opening a chat never adds or removes rows (a click moves no neighbour)
        const open = children.length > 0 && (Boolean(mark) || treeChoice.value[chat.id] === true);
        if (activeId && children.some((child) => child.id === activeId)) noteOpened(activeId);
        const shown = open ? children : children.filter((child) => child.unread > 0 || child.id === activeId || keptChildren.has(child.id) || lately(child.id));
        if (!open) for (const child of shown) keptChildren.add(child.id);
        const tree = children.length ? { open, count: children.length, onToggle: () => setTree(chat.id, !open, children) } : undefined;
        return [
          <ChatRow key={chat.id} chat={chat} active={chat.id === activeId} muted={muted} mark={mark} tree={tree} />,
          ...shown.map((child) => <ChatRow key={child.id} chat={child} active={child.id === activeId} muted={muted} mark={mark} child />),
        ];
      })}
    </>
  );
}

/** Only Older and Archived persist their state or reveal the current chat automatically.
 * Team activity (including its pairs) opens by hand or for search, never just because a task came into view.
 * Leave it open between its own rows; fold it away on entering a personal chat, including via a notice. */
function Folded(props: { label: string; storageKey?: string; fold?: keyof typeof teamFolds; class: string; chats: ConversationSummary[]; pairs?: ConversationSummary[]; activeId: string | null; reveal: boolean; mark?: string }) {
  const { chats, pairs = [], activeId } = props;
  const { storageKey } = props;
  const [stored, setStored] = useState(() => { try { return storageKey ? localStorage.getItem(storageKey) === '1' : false; } catch { return false; } });
  const open = props.fold ? teamFolds[props.fold].value : stored;
  const expanded = open || props.reveal || (!!storageKey && chats.some((chat) => chat.id === activeId));
  const count = chats.length + pairs.length;
  if (!count) return null;
  const toggle = () => {
    if (props.fold) {
      teamFolds[props.fold].value = !open;
      if (props.fold === 'team' && open) teamFolds.direct.value = false;
    } else if (storageKey) {
      setStored(!open);
      remember(storageKey, open ? '0' : '1');
    }
  };
  return (
    <div class={props.class}>
      <button type="button" class="section-toggle" aria-expanded={expanded} onClick={toggle}>
        <Icon name={expanded ? 'caret-down' : 'caret-right'} size={12} /> {props.label}
        <span class="nav-count tabular">{count}</span>
      </button>
      {expanded && (
        <>
          <Rows nodes={nestChats(chats, agentMap.value)} activeId={activeId} muted mark={props.mark} />
          {pairs.length > 0 && <Folded label="Direct messages" fold="direct" class="agent-pairs" chats={pairs} activeId={activeId} reveal={props.reveal} mark={props.mark} />}
        </>
      )}
    </div>
  );
}

/** CEO 17.12.2026 (#196): the decisions waiting for the person, one click from the sidebar – their to-dos on the Tasks page. */
function Decisions() {
  const count = forYouCount.value;
  if (!count) return null;
  return (
    <button type="button" class="section-toggle decisions-row" onClick={() => navigate({ view: 'tasks' })}>
      <Icon name="list-checks" size={12} /> Decisions for you<span class="nav-count tabular">{count}</span>
    </button>
  );
}

export function ChatList() {
  const query = search.value.query;
  useEffect(() => () => { search.value = { open: false, query: '' }; }, []); // a list shown again starts without a search
  const activeId = activeConversationId.value;
  useLayoutEffect(() => {
    if (activeId && search.peek().query) search.value = { open: false, query: '' };
  }, [activeId, route.value]); // a search must not hold Team activity open on re-entering the same chat
  const q = query.trim().toLowerCase();

  // A changed chat list can change whose words this viewer sees. Do not query again
  // for every preview, timestamp or reorder; only a change in which chats qualify.
  const scope = q.length >= 3 ? conversations.value.filter((chat) => listSection(chat)).map((chat) => chat.id).sort().join('\n') : '';
  const { hits: found, current } = useFindInChat(q, 3, undefined, scope);
  // Task rooms may legitimately have no local summary. A newer summary wins over a hit.
  const hits = found?.filter(({ message }) => {
    const chat = conversationMap.value.get(message.conversationId);
    return !chat || listSection(chat) !== undefined;
  });

  // the draft as its field holds it (composer/draft.ts – the one place a draft lives); the open chat's own field shows it
  const all = conversations.value.map((chat) => ({ ...chat, draft: (chat.id !== activeId && draftText(chat.id)) || undefined }));
  // what the row shows: its name and its second line – a draft too ("Draft: …"), not only the last message
  const matches = (chat: ConversationSummary) => !q || chatTitle(chat).toLowerCase().includes(q) || previewText(chat).toLowerCase().includes(q);
  const section = (name: ListSection) => order(all.filter((chat) => listSection(chat) === name && !isTaskRoom(chat) && matches(chat)));
  const team = teamActivity(order(all.filter(matches)));
  // Entwurf 2a: only what is being worked with stays on top; the rest waits in "Older" (recent.ts)
  const { recent: main, older } = splitRecent(section('main'), Date.now(), agentMap.value, (chatId) => runsIn(chatId).length > 0);
  const people = findAgents(agents.value, q);

  return (
    <div class="chat-list">
      <CreateButtons />
      {!q && <Decisions />}
      <div class="chat-rows" role="list">
        <Rows nodes={nestChats(main, agentMap.value)} activeId={activeId} mark={q} />
      </div>
      {people.length > 0 && (
        <div class="search-hits people-hits">
          <div class="menu-title">People</div>
          {people.map((agent) => {
            const team = teamLine(agent, agentName);
            return (
              <div class="people-hit" key={agent.id}>
                <button type="button" class="people-hit-open" onClick={() => go.agent(agent.id)}>
                  <AgentAvatar agentId={agent.id} size={32} />
                  <span class="people-hit-text">
                    <span class="row-title"><Marked text={agent.name} query={q} /></span>
                    {agent.role && <span class="row-preview"><Marked text={agent.role} query={q} /></span>}
                    {team && <span class="people-hit-team">{team}</span>}
                  </span>
                </button>
                {directReachable() && <button type="button" class="button secondary people-hit-message" onClick={() => void openDirect(agent.id)}>Message</button>}
              </div>
            );
          })}
        </div>
      )}
      {hits && hits.length > 0 && (
        <div class="search-hits">
          <div class="menu-title">Messages</div>
          {hits.map((hit) => {
            const author = hitAuthor(hit.message);
            const known = conversationMap.value.get(hit.message.conversationId);
            const where = known && !isTaskRoom(known) ? chatTitle(known) : hit.conversationTitle; // the name the row shows (B-050 K2); a task's thread: its task's
            return (
              <button type="button" class="search-hit" key={hit.message.id}
                onClick={() => {
                  const id = hit.message.conversationId;
                  const now = conversationMap.peek().get(id);
                  if (!current() || query !== search.peek().query || (now ? !listSection(now) : known)) return;
                  focusMessage.value = { conversationId: id, messageId: hit.message.id };
                  if (activeConversationId.peek() !== id) navigate({ view: 'chat', id }); // within this chat, just focus the hit
                }}>
                <span class="search-hit-head">
                  <span class="search-hit-where">{author ? `${author} · ${where}` : where}</span>
                  <time class="tabular">{listTime(hit.message.createdAt)}</time>
                </span>
                <span class="search-hit-text"><Marked text={hitSnippet(hit.message.body, q, hit.snippet)} query={q} /></span>
              </button>
            );
          })}
        </div>
      )}
      <Folded label={`Older than ${RECENT_DAYS} days`} storageKey="wf.olderChatsOpen" class="team-activity older-chats" chats={older} activeId={activeId} reveal={!!q} mark={q} />
      <Folded label="Team activity" fold="team" class="team-activity" chats={team.rooms} pairs={team.pairs} activeId={shownConversationId.value} reveal={!!q} mark={q} />
      {/* Same look as Team activity (its spacing comes from .team-activity). */}
      <Folded label="Archived" storageKey="wf.archivedOpen" class="team-activity archived-chats" chats={section('archived')} activeId={activeId} reveal={!!q} mark={q} />
    </div>
  );
}
