// A voice message's words below its recording (wish 18.12.2026, like WhatsApp): one short line stands as it is, more fold to
// their first words on one line; a click unfolds them in place and nothing above moves.
// Owns: that fold. Never: which file was spoken or what folds (message-rows.ts), the player (Attachments.tsx) or the words' own look (the children).

import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { Icon } from '../lib/ui.tsx';
import { spokenFolds } from './message-rows.ts';

export function VoiceWords(props: { text: string; children: ComponentChildren }) {
  const [open, setOpen] = useState(false);
  if (!spokenFolds(props.text)) return <>{props.children}</>;
  return (
    <div class="spoken-words">
      <button type="button" class="spoken-words-fold" aria-expanded={open} title={open ? 'Hide the transcript' : 'Show the transcript'} onClick={() => setOpen(!open)}>
        <Icon name={open ? 'caret-down' : 'caret-right'} size={11} />
        <span>{open ? 'Transcript' : props.text.trim()}</span>
      </button>
      {open && props.children}
    </div>
  );
}
