// The chat header's live line ("Mira: cutting intro, Ava: running a command"; in a narrow sub line one
// agent's line or the names, "Mira, Ava"; on a phone "Mira is working" – live-text.ts), in the header's
// reserved sub line beside the call line (ChatHeader.tsx).
// 21.10. 17:09: the chat had no Stop button – superseded 16.11.2026 (feedback F20/F21, owner): one agent's own
// Stop (chat/StopRun.tsx) sits at its job in the work view at the end of the messages (WorkView.tsx); this header line has
// none: the one Stop for all of them stands above the composer (29.12.2026, ChatStop.tsx). A message (marked Important) still redirects running work.
// 20.11.2026: the line is a button for everyone who sees it – a click opens (or closes) the jobs of the work view
// (their steps, "Watch live", task); the bar is the one place for who works. "Stop all agent work" stays in the
// command palette (the search cell on a phone), the tray and its shortcut (shell/work-stop.ts).
// Owns: the line's markup. Never: stops an agent itself (its Stop is in the work view).

export function LiveLine(props: { text: string; short: string; names: string; open: boolean; onToggle: () => void }) {
  // data-short / data-names: a narrow and a phone's sub line show the shorter forms (chat.css, live-text.ts);
  // the full line stays the text and the title
  return (
    <button type="button" class="chat-live tabular" aria-live="polite" aria-expanded={props.open}
      title={props.text} data-short={props.short} data-names={props.names} onClick={props.onToggle}>
      <span class="chat-live-text">{props.text}</span>
    </button>
  );
}
