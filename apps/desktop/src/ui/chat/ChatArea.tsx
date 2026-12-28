// A chat's area: the first part of the chat column, right under the chat header row – the chat's own tabs (websites with
// the logins made in them, its notes, media, video, files, the screen …) in one workspace surface (workspace/
// WorkspacePane.tsx on chatSpace(id)), shared by everyone in the chat. Part of the chat, not of the frame: the chat's
// colour, rounded tabs, one line to the messages (chat-area.css), while the person's own pane at the frame's right keeps
// its Chrome look. Open it has one fixed height (the header cells and the composer never move; the message list keeps
// its newest line in view); the header's Chat tabs cell opens and closes it (ChatHeader.tsx), per chat.
// Owns: that section. Never: tab logic (workspace/pages.ts) or whether it is open (lib/shell-state.ts).

import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { ConversationSummary } from '../../shared/model/chat.ts';
import { chatSpace } from '../../shared/api/workspace-browser.ts';
import { Spinner } from '../lib/ui.tsx';
import { useLate } from '../pwa/away.ts';
import { onPhoneLink } from '../pwa/phone-link.ts';
import { WorkspacePane } from '../workspace/WorkspacePane.tsx';

/** A phone reads a stored file in two steps: its facts, then its contents. Leave the chat its space
 * through both steps, rather than opening an empty panel above it. Only on opening the area: never
 * fold a visible area back up on a tab change. A progress control or an explanation counts too. */
function firstFile(area: HTMLElement, waiting: (value: boolean) => void) {
  if (!area.closest('.mobile-shell') || !area.querySelector('.pane-media > .pane-stage')) return undefined;
  const show = () => {
    observer.disconnect();
    waiting(false);
    area.removeEventListener('load', check, true);
    area.removeEventListener('error', check, true);
    delete area.dataset.openingFile;
  };
  const check = () => {
    // A second tap can replace the selected tab while the first picture is still opening.
    const stage = area.querySelector('.pane-media > .pane-stage');
    if (!stage) { show(); return; }
    const child = stage.firstElementChild;
    // A loader for the facts disappears before the bytes arrive. Keep our one sign across both.
    if (!child || child.matches('.spinner') || (child.matches('.b-media-note') && !child.textContent)) return;
    if (child instanceof HTMLImageElement && !child.complete) {
      child.loading = 'eager'; // a not yet visible picture must not wait for the area to open
      return;
    }
    show();
  };
  const observer = new MutationObserver(check);
  waiting(true);
  area.dataset.openingFile = '';
  area.addEventListener('load', check, true);
  area.addEventListener('error', check, true);
  observer.observe(area, { childList: true, subtree: true, characterData: true });
  check();
  return show;
}

export function ChatArea(props: { chat: ConversationSummary }) {
  const area = useRef<HTMLElement>(null);
  const [opening, setOpening] = useState(false);
  const late = useLate(opening);
  useLayoutEffect(() => area.current && onPhoneLink() ? firstFile(area.current, setOpening) : undefined, [props.chat.id]);
  return (
    <section ref={area} class="chat-area" aria-label="Chat tabs">
      <WorkspacePane key={props.chat.id} space={chatSpace(props.chat.id)} />
      {late && <Spinner label="Loading file" />}
    </section>
  );
}
