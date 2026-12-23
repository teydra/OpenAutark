// The line about a turn that no longer starts by itself because the app kept stopping in the middle of it (runtime/agents/
// held-turns.ts, 3.1.37): a quiet status line with all its words and one button that takes the work up again. The runtime takes
// the line away once the work goes on, on every device.
// Owns: that row. Never: folds into a burst (message-rows.ts groupRows), decides what is held.

import { useState } from 'preact/hooks';
import type { Message } from '../../shared/model/chat.ts';
import { time } from '../lib/format.ts';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { toastError } from '../lib/toasts.ts';
import { statusText } from './status-text.ts';

export function HeldLine(props: { message: Message }) {
  const { message } = props;
  const [busy, setBusy] = useState(false);
  const again = async () => {
    setBusy(true);
    try { await rpc.call('messages.retry', { messageId: message.id }); } catch (error) { toastError(error, 'Could not take it up again'); } finally { setBusy(false); }
  };
  return (
    <div class="status-group held-line" data-message-id={message.id} role="status">
      <div class="status-line nested whole"><span>{statusText(message)}</span><time class="tabular">{time(message.createdAt)}</time></div>
      {can('messages.retry') && <button type="button" class="button secondary small" disabled={busy} onClick={() => void again()}>Take it up again</button>}
    </div>
  );
}
