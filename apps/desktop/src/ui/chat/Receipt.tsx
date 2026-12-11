// The ticks of an own message (receipts.ts says which): a clock while it is on its way – also while no device answered yet
// (Einfach-Runde 29.11.2026: it goes by itself, so it is no warning) –, one tick sent, two delivered, two bold ones when the
// agent had the line in a model call (main 38d4100a). Drawn inline so the theme colors them. The words name no device:
// every device of a company is equal (Einfach-Runde 29.11.2026), and one tick / two ticks say what a person needs (3.1.185).
// Owns: the ticks' markup and words. Never: deciding the receipt (receipts.ts).

import type { Receipt } from './receipts.ts';

const WORDS: Record<Receipt | 'sending' | 'transcribing' | 'waiting', string> = {
  transcribing: 'Transcribing…',
  sending: 'Sending…',
  waiting: 'Sending – it goes by itself',
  sent: 'Sent',
  delivered: 'Delivered – it is on the PC where the AI works',
  seen: 'Seen – the AI had it in its model call',
};

export function ReceiptMark(props: { state: Receipt | 'sending' | 'transcribing' | 'waiting' }) {
  const { state } = props;
  const title = WORDS[state];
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
