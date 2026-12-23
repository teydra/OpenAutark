// Chat details (inside the chat side panel; its name and X sit in the chat header row): a search over this
// chat's messages, the members (a press leads to the agent), the notes row (opens the chat's notes in the side pane) and,
// with an agent here, Context (the same panel then shows what its model was last sent, ChatContext.tsx).
// What can be done with the chat itself – pin, mute, rename, image, put under, archive, leave, delete – is folded under
// Advanced at the end (details/Advanced.tsx); anything else the person tells an agent.
// 04.12.2026 (a task opens as the normal chat): a task's room shows the task's facts first (tasks/TaskFacts.tsx – its
// time, "Only me", who started it and when); the chat's own sections follow unchanged.
// Owns: the panel content. Never: chat-wide actions (chat-actions.ts).

import { useState } from 'preact/hooks';
import type { ConversationSummary } from '../../shared/model/chat.ts';
import { ChatFace, chatTitle } from '../lib/chat-face.tsx';
import { can } from '../lib/session.ts';
import { setChatPanel, showsGroupInfo } from '../lib/shell-state.ts';
import { Icon } from '../lib/ui.tsx';
import { TaskFacts } from '../tasks/TaskFacts.tsx';
import { profilePartner } from '../team/profile-model.ts';
import { contextAgents } from './ChatContext.tsx';
import { Advanced } from './details/Advanced.tsx';
import { Members, visibleMemberRows } from './details/Members.tsx';
import { MessageSearch } from './details/MessageSearch.tsx';
import { Notes } from './details/Notes.tsx';

export function ChatDetails(props: { chat: ConversationSummary }) {
  const { chat } = props;
  const [query, setQuery] = useState('');
  const partner = profilePartner(chat);
  const group = showsGroupInfo(chat) && !partner; // a 1:1 shows search, who it is with and notes – the agent's own texts are on its page
  const rows = visibleMemberRows(chat);
  const count = rows.members.length + rows.humans.length;
  const countLabel = count === 1 ? '1 member' : `${count} members`;
  return (
    <div class="chat-details">
      {chat.task && <TaskFacts roomId={chat.id} />}
      {group && <header class="group-info-header">
        <ChatFace chat={chat} size={64} />
        <h2>{chatTitle(chat)}</h2>
        <p>Group · {countLabel}</p>
      </header>}
      <label class="details-search">
        <Icon name="magnifying-glass" size={16} />
        <input type="search" placeholder="Search messages" aria-label="Search this chat's messages" value={query}
          onInput={(event) => setQuery((event.currentTarget as HTMLInputElement).value)}
          onKeyDown={(event) => { if (event.key === 'Escape' && query) { event.stopPropagation(); setQuery(''); } }} />
      </label>
      <MessageSearch conversationId={chat.id} query={query} />
      {!query.trim() && (
        <>
          <Members chat={chat} rows={rows} addInAdvanced={group} heading={group ? 'Members' : partner ? 'Chat with' : countLabel} />
          <Notes chat={chat} />
          {can('agents.context') && contextAgents(chat).length > 0 && <button type="button" class="profile-row" onClick={() => setChatPanel(chat.id, 'context')}>
            <span>Context</span><Icon name="caret-right" size={14} class="profile-end" />
          </button>}
          <Advanced key={chat.id} chat={chat} addInAdvanced={group} />
        </>
      )}
    </div>
  );
}
