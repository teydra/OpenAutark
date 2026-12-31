// A chat's area: the first part of the chat column, under the chat header row – the chat's own tabs (websites with
// the logins made in them, its notes, media, video, files, the screen …) in one workspace surface (workspace/
// WorkspacePane.tsx on chatSpace(id)), shared by everyone in the chat. Part of the chat, not of the frame: the chat's
// colour, rounded tabs, one line to the messages (chat-area.css), while the person's own pane at the frame's right keeps
// its Chrome look. Two layouts (Stanislaus, 30.12.2026: over half the messages it helped neither): beside the messages, or,
// where the column is too narrow for both and on the phone, in their place; there leaving the chat closes it and the
// header has Back. The header's Chat tabs cell opens and closes it (ChatHeader.tsx), per chat.
// Owns: that section. Never: tab logic (workspace/pages.ts) or whether it is open (lib/shell-state.ts).

import { useLayoutEffect } from 'preact/hooks';
import type { ConversationSummary } from '../../shared/model/chat.ts';
import { chatSpace } from '../../shared/api/workspace-browser.ts';
import { leaveArea } from '../lib/shell-state.ts';
import { WorkspacePane } from '../workspace/WorkspacePane.tsx';

export function ChatArea(props: { chat: ConversationSummary }) {
  const { id } = props.chat;
  // useEffect starts only after the next paint: whoever left the chat before it found the area over the messages again.
  useLayoutEffect(() => () => leaveArea(id), [id]);
  return (
    <section class="chat-area" aria-label="Chat tabs">
      <WorkspacePane key={id} space={chatSpace(id)} />
    </section>
  );
}
