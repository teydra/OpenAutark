// Our own sign for "finished, nothing to do" (shared/text/chat-marks.ts): a green disc with a white check, drawn by us so it
// looks the same on every device. Big when a message is only the sign, smaller before its words, small in the chat list.
// Owns: the sign's look (styles/chat.css .finished-sign). Never: when a message or a chat has it.

export function FinishedSign(props: { size: number; label?: string; fresh?: boolean }) {
  const label = props.label ?? 'Finished';
  return (
    <span class={`finished-sign${props.fresh ? ' fresh' : ''}`} style={{ '--sign': `${props.size}px` }} role="img" aria-label={label} title={label}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.6 12.7l3.6 3.6 7.3-8.1" pathLength={1} /></svg>
    </span>
  );
}
