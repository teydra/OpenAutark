// The chat's details panel beside the messages (a bottom sheet on the phone). It is content below the chat header row:
// on the desktop its name and X sit in that row above it (ChatHeader.tsx), so its body starts right under the row; the
// phone's sheet keeps its own top line and lies over a scrim (a tap there closes it like the X). Open or not is
// remembered per chat. The chat's tabs are its area above the messages (ChatArea.tsx), not here. Rebuild tasks P6
// (30.11.2026): no thread shows here any more (message threads are gone). 04.12.2026: a task's room names it "Task details".
// Owns: the panel frame. Never: the details' contents.

import type { ConversationSummary } from '../../shared/model/chat.ts';
import { IconButton } from '../lib/ui.tsx';
import type { ChatPanel } from '../lib/shell-state.ts';
import { isMobile } from '../lib/store.ts';
import { ChatDetails } from './ChatDetails.tsx';
import { panelTitle } from './ChatHeader.tsx';

export function ChatSidePanel(props: { chat: ConversationSummary; panel: ChatPanel; onClose: () => void }) {
  const { chat } = props;
  const sheet = isMobile.value;
  const title = panelTitle(chat); // one panel today (ChatPanel 'details')
  return (
    <>
      {sheet && <div class="chat-panel-scrim" aria-hidden="true" onClick={props.onClose} />}
      <aside class={`chat-panel${sheet ? ' sheet' : ''}`} aria-label={title}>
        {sheet && (
          <div class="chat-panel-top">
            <h3 class="chat-panel-title">{title}</h3>
            <IconButton icon="x" label="Close" size="small" class="chat-panel-close" onClick={props.onClose} />
          </div>
        )}
        <div class="chat-panel-body">
          <ChatDetails chat={chat} />
        </div>
      </aside>
    </>
  );
}
