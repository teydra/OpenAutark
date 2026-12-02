// The ticks of an own message (receipts.ts says which): a clock while it is on its way – also while no device answered yet
// (Einfach-Runde 29.11.2026: it goes by itself, so it is no warning) –, one tick sent, two delivered, two bold ones when the
// agent had the line in a model call (main 38d4100a), with the devices that hold it in the title. Drawn inline so
// the theme colors them. The words name no main device: every device of a company is equal (Einfach-Runde 29.11.2026).
// Owns: the ticks' markup and words. Never: deciding the receipt (receipts.ts).

import type { Receipt } from './receipts.ts';

const WORDS: Record<Receipt | 'sending' | 'transcribing' | 'waiting', string> = {
  transcribing: 'Transcribing…',
  sending: 'Sending…',
  waiting: 'Sending – goes by itself as soon as a device answers',
  sent: 'Sent – stored on the connected device',
  delivered: 'Delivered – it is on the device of everyone it is for',
  seen: 'Seen – the agent had it in its model call',
};

export function ReceiptMark(props: { state: Receipt | 'sending' | 'transcribing' | 'waiting'; on?: readonly string[] }) {
  const { state } = props;
  const title = props.on?.length ? `${WORDS[state]} · on ${props.on.join(', ')}` : WORDS[state]; // identity-sync P6: the devices whose vector holds it
  if (state === 'sending' || state === 'transcribing' || state === 'waiting') {
    return (
      <span class="receipt pending" title={title} role="img" aria-label={title}>
        <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><circle cx="8" cy="8" r="6" /><path d="M8 4.5V8l2.5 1.5" /></svg>
      </span>
    );
  }
  const two = state !== 'sent';
  return (
    <span class={`receipt ${state}`} title={title} role="img" aria-label={title}>
      <svg viewBox="0 0 20 16" width={two ? 17 : 13} height="13" aria-hidden="true">
        <path d="M1.5 8.5l3.5 3.5 7-8" />
        {two && <path d="M8 11.5l.5.5 7-8" />}
      </svg>
    </span>
  );
}
