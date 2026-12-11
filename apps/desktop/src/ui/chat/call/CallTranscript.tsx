// A call as one item in the chat log (its row's meta.call, runtime/calls/call-log.ts – the same on every device).
// 1.4.7679 (owner 07.12.2026, "Betrachte das Design von Dot … lass dich inspirieren"; Felix's mock 2): calm, like Dot – a
// card with the phone, "Call ended" left and "20:52 · 0:48" right (call-card-model.ts itemHead; green while it rings or
// runs), the call's summary in up to six lines (what came out, 11.12.2026; "Summarizing…" for a minute after the end, itemSummary) and "Transcript". No
// transcript in the chat (3.1.91: a call's lines are the call's, message-rows.ts folds them here): a tap opens its own
// sheet, "Call with Emil · Today 20:55 · 48s", with the whole transcript – the rows of its lines in full where this device
// has them, else the words the call row keeps (callEntries) – and the call's details (who was in, the voice, stops,
// verdicts). A running call's tap brings its call screen back instead. The item's accessible name is callTitle.
// Owns: the item and the sheet. Never: loads or copies a second log; renders a message itself (MessageItem).

import { useState } from 'preact/hooks';
import { callRecord, callState } from '../../../shared/model/call.ts';
import type { Message } from '../../../shared/model/chat.ts';
import { Dialog } from '../../lib/dialog.tsx';
import { Icon } from '../../lib/ui.tsx';
import { time } from '../../lib/format.ts';
import { chatTitle } from '../../lib/chat-naming.ts';
import { agentMap, conversationMap, knownAgentMap } from '../../lib/store.ts';
import { openMeeting } from '../../meeting/open-meeting.ts';
import { inCallOpen } from '../../calls/call-live-store.ts';
import { useNow } from '../../calls/InCall.tsx';
import { MessageItem } from '../MessageItem.tsx';
import { callEntries } from '../message-rows.ts';
import { callTitle, itemHead, itemSummary, sheetTitle, summaryLines } from './call-card-model.ts';
import { callLinkLost } from './call-link.ts';

const nameOf = (agentId: string) => knownAgentMap.value.get(agentId)?.name;

/**
 * `messages`: the call's row first, then the rows folded into it.
 */
export function CallTranscript(props: { messages: Message[] }) {
  const row = props.messages[0];
  const call = row ? callRecord(row) : undefined;
  const [open, setOpen] = useState(false);
  const now = useNow();
  if (!row || !call) return null;
  const state = callState(call, now);
  const lost = callLinkLost.value; // link down: a ringing or running call's state is unknown (Connection lost), the row writes no end
  const live = (state === 'ringing' || state === 'running') && !lost;
  const chat = conversationMap.value.get(row.conversationId);
  const summary = itemSummary(call, now);
  const head = itemHead(call, now, lost);
  const running = state === 'running' && !lost;
  const tap = () => {
    if (!running) setOpen(true);
    else if (chat?.settings.room) openMeeting(chat.id);
    else inCallOpen.value = call.id;
  };
  return (
    <section class="call-transcript" data-message-id={row.id} data-state={state}>
      <button type="button" class={`call-item${live ? ' live' : ''}`} onClick={tap}
        aria-label={callTitle(call, now, call.ring ? agentMap.value.get(call.ring.by)?.name : undefined, lost)}>
        <span class="call-item-head">
          <Icon name="phone" size={15} />
          <span class="call-item-state" data-state={state}>{head.state}</span>
          <span class="call-item-when tabular">{head.when}</span>
        </span>
        {summary && <span class={`call-item-summary${call.summary?.text ? '' : ' muted'}`}>{summary}</span>}
        <span class="call-item-link">{running ? 'Back to call' : 'Transcript'}</span>
      </button>
      {open && <Dialog open={open} onClose={() => setOpen(false)} class="call-transcript-sheet" width={520}
        title={sheetTitle(call, nameOf, chat ? chatTitle(chat) : undefined, now)}>
        <CallSheetBody messages={props.messages} />
      </Dialog>}
    </section>
  );
}

/** The sheet: the call's details, then every line said in it, both sides. */
function CallSheetBody(props: { messages: Message[] }) {
  const call = props.messages[0] ? callRecord(props.messages[0]) : undefined;
  if (!call) return null;
  const entries = callEntries(props.messages);
  const details = summaryLines(call.summary); // who was in, listened, the voice and cost, stops, verdicts
  return (
    <div class="call-sheet-transcript">
      {call.summary?.text && <p class="call-sheet-summary">{call.summary.text}</p>}
      {details.length > 0 && <ul class="call-summary">{details.map((line) => <li key={line}>{line}</li>)}</ul>}
      {!entries.length && <p class="muted">Nothing said.</p>}
      {entries.map(({ line, message }, index) => (message
        ? <MessageItem key={message.id} message={message} />
        : <p key={line.messageId ?? index} class="call-line" data-from={line.from.startsWith('agent:') ? 'agent' : 'person'}>
          <strong>{line.name}</strong> <time class="muted tabular">{time(line.at)}</time><br />{line.text}
        </p>))}
    </div>
  );
}
