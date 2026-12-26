// How long a chat's messages stay (settings.keep), in the three places a person meets it: the choice in the chat's details, the line
// at the very top of a chat with a time, and the orange bar that offers it to a chat from before which holds many old messages.
// Owns: these places and their words. Never: works out what is old (chats.oldLines) or saves (chat-actions.ts setKeep).

import { useEffect } from 'preact/hooks';
import { useSignal } from '@preact/signals';
import { KEEP_TIMES, type ConversationSummary } from '../../shared/model/chat.ts';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { conversationMap } from '../lib/store.ts';
import { Select } from '../settings/controls.tsx';
import { KEEP_LABEL, setKeep } from './chat-actions.ts';
import { isTaskRoom } from './threads.ts';

export function KeepChoice(props: { chat: ConversationSummary }) {
  const { chat } = props;
  return <Select label="Keep messages" value={chat.settings.keep ?? 'always'} options={KEEP_TIMES.map((value) => ({ value, label: KEEP_LABEL[value] }))} onChange={(keep) => void setKeep(chat, keep)} />;
}

/** Whoever scrolls up to the first line reads why there is nothing before it. */
export function KeepNote(props: { conversationId: string }) {
  const chat = conversationMap.value.get(props.conversationId);
  const keep = chat?.settings.keep;
  if (!chat || !keep || keep === 'always') return null;
  if (!can('chats.update')) return <div class="keep-note">Messages here stay for {KEEP_LABEL[keep].toLowerCase()}. Older ones are removed.</div>;
  return (
    <div class="keep-note">
      <span>Keep messages</span><KeepChoice chat={chat} />
      <span>Older ones are removed.{keep === 'month' && ' This is the standard.'}</span>
    </div>
  );
}

/** Either button sets the chat's time, and with one set the bar never comes back. */
export function OldLinesBar(props: { chat: ConversationSummary }) {
  const { chat } = props;
  const old = useSignal(0);
  const ask = !chat.settings.keep && chat.archivedAt === undefined && !isTaskRoom(chat) && can('chats.update') && rpc.status.value === 'open';
  useEffect(() => {
    if (!ask) return;
    let alive = true;
    rpc.call('chats.oldLines', { id: chat.id, keep: 'month' }).then(({ count, offer }) => { if (alive) old.value = offer ? count : 0; }, () => undefined); // no answer: no offer
    return () => { alive = false; };
  }, [ask]);
  if (!ask || !old.value) return null;
  return (
    <div class="keep-bar" role="status">
      <span class="keep-bar-text">{old.value.toLocaleString('en')} messages here are older than a month. Remove old ones automatically?</span>
      <span class="keep-bar-actions">
        <button type="button" class="button secondary small" onClick={() => void setKeep(chat, 'month')}>Remove</button>
        <button type="button" class="button ghost small" onClick={() => void setKeep(chat, 'always')}>Keep all</button>
      </span>
    </div>
  );
}
