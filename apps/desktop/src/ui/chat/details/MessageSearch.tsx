// Chat details › message hits for the panel's search text, this chat only (find-in-chat.ts).
// Clicking a hit scrolls the chat to that message and flashes it.
// Owns: the hit list. Never: searches other chats or loads whole histories.

import { listTime } from '../../lib/format.ts';
import { useFindInChat } from './find-in-chat.ts';
import { focusMessage } from '../../lib/shell-state.ts';
import { agentName } from '../../lib/store.ts';
import { Spinner } from '../../lib/ui.tsx';

export function MessageSearch(props: { conversationId: string; query: string; onOpen?: () => void }) {
  const text = props.query.trim();
  const { hits, error, current } = useFindInChat(text, 2, props.conversationId);
  if (text.length < 2) return null;
  return (
    <section class="details-section" aria-label="Messages">
      <h3 class="details-heading">Messages</h3>
      {error && <p class="details-note">{error}</p>}
      {!error && hits === null && <Spinner size={14} />}
      {hits !== null && !hits.length && <p class="details-note">No messages found.</p>}
      {hits !== null && hits.length > 0 && (
        <ul class="details-hits">
          {hits.map(({ message, snippet }) => (
            <li key={message.id}>
              <button type="button" class="details-hit" onClick={() => { if (!current()) return; focusMessage.value = { conversationId: props.conversationId, messageId: message.id }; props.onOpen?.(); }}>
                <span class="details-hit-head">
                  <span>{message.authorKind === 'human' ? 'You' : agentName(message.authorId)}</span>
                  <time class="tabular">{listTime(message.createdAt)}</time>
                </span>
                <span class="details-hit-text">{snippet || message.body.slice(0, 140)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
