// Tasks given on this device that the PC does not have yet: a quiet row each above the to-dos, so a line given without a
// connection is still seen after the app was closed and opened again. The row goes when the PC has taken the task.
// Owns: these rows' markup and words. Never: the queue, sending or its order (line-outbox.ts, line-engine.ts).

import { rpc } from '../lib/rpc.ts';
import { Icon } from '../lib/ui.tsx';
import { waitingLines } from './page-state.ts';

export function WaitingRows() {
  if (!waitingLines.value.length) return null;
  const says = rpc.status.value === 'open' ? 'Sending…' : 'Waiting for a connection, then it goes out by itself';
  return (
    <ul class="todo-rows" aria-label="Not sent yet">
      {waitingLines.value.map(({ id, text, attachments }, at) => {
        const files = attachments.map((file) => file.name || 'File').join(', ');
        return (
          <li key={id} class="todo-row waiting">
            <span class="todo-wait"><Icon name="clock" size={16} /></span>
            <div class="todo-open">
              <span class="todo-title">{text.trim() || files}</span>
              <span class="todo-meta">
                {text.trim() && files && <span class="todo-only"><Icon name="paperclip" size={12} />{files}</span>}
                {/* read out once, not for every row */}
                <span role={at ? undefined : 'status'}>{says}</span>
              </span>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
