// The chat's side panel beside the messages (a bottom sheet on the phone): its details, or its agent's context
// (ChatContext.tsx). It is content below the chat header row: on the desktop its name and X sit in that row above it
// (ChatHeader.tsx), so its body starts right under the row; the phone's sheet keeps its own top line and lies over a scrim
// (a tap there closes it like the X). Which panel is open is remembered per chat. The chat's tabs are its area above the
// messages (ChatArea.tsx), not here. 04.12.2026: a task's room names its details "Task details".
// Owns: the panel frame. Never: the panels' contents.

import type { ConversationSummary } from '../../shared/model/chat.ts';
import type { ChatPanel } from '../lib/shell-state.ts';
import { IconButton } from '../lib/ui.tsx';
import { isMobile } from '../lib/store.ts';
import { ChatContext } from './ChatContext.tsx';
import { ChatDetails } from './ChatDetails.tsx';
import { panelTitle } from './ChatHeader.tsx';

export function ChatSidePanel(props: { chat: ConversationSummary; panel: ChatPanel; onClose: () => void }) {
  const { chat, panel } = props;
  const sheet = isMobile.value;
  const title = panelTitle(chat, panel);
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
          {panel === 'context' ? <ChatContext chat={chat} /> : <ChatDetails chat={chat} />}
        </div>
      </aside>
    </>
  );
}
