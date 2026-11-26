// The ticks of an own message (receipts.ts says which): a clock while it is on its way, one tick sent, two delivered,
// or a line no PC has yet, described in words. Drawn inline so the theme colors them.
// Owns: the ticks' markup and words. Never: deciding the receipt (receipts.ts).

import type { Receipt } from './receipts.ts';

const WORDS: Record<Receipt | 'sending' | 'transcribing' | 'waiting', string> = {
  transcribing: 'Transcribing…',
  sending: 'Sending…',
  waiting: 'Not on a PC yet',
  sent: 'Sent – stored on the PC',
  delivered: 'Delivered – it reached the agent\'s PC',
};

export function ReceiptMark(props: { state: Receipt | 'sending' | 'transcribing' | 'waiting' }) {
  const { state } = props;
  const title = WORDS[state];
  if (state === 'sending' || state === 'transcribing') {
    return (
      <span class="receipt pending" title={title} role="img" aria-label={title}>
        <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><circle cx="8" cy="8" r="6" /><path d="M8 4.5V8l2.5 1.5" /></svg>
      </span>
    );
  }
  if (state === 'waiting') return null; // the waiting line says it in words (PendingMessages.tsx)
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
