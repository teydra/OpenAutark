// The one tappable "Waits for you: allow a step" line (09.12.2026, task 24.1.16): the Tasks row and the task header use this
// same element, so both answer a click, Enter and Space alike. It is a span with role="button", not a <button>, because the
// Tasks row's line sits inside the row's own button (a button in a button is not valid HTML).
// Owns: that element and its keys. Never: the words (the caller's) or which card it opens (asks.ts).

import { Icon } from '../lib/ui.tsx';
import { openAsk } from './asks.ts';

export function AskLine(props: { taskId: string; text: string; class: string }) {
  const open = (event: Event) => { event.stopPropagation(); event.preventDefault(); openAsk(props.taskId); };
  return (
    <span role="button" tabIndex={0} class={props.class} onClick={open} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') open(event); }}>
      {props.text}<Icon name="caret-right" size={11} />
    </span>
  );
}
