// Inline editing, the one way of the agent and person pages: the value stands in its field; leaving the field (or Enter
// on one line) saves what changed, Escape takes it back. No edit button, no form, no dialog.
// Owns: the draft while typing. Never: saves by itself an unchanged or emptied required value.

import { useRef, useState } from 'preact/hooks';

export function Inline(props: {
  value: string; label: string; save: (value: string) => unknown;
  class?: string; placeholder?: string; rows?: number; maxLength?: number; required?: boolean; readOnly?: boolean;
}) {
  const [draft, setDraft] = useState<string>();
  // Set by typing, cleared by Escape before its blur – the state alone is a render too late there.
  const typed = useRef(false);
  const done = async (raw: string) => {
    if (typed.current) {
      typed.current = false;
      const text = props.rows ? raw : raw.trim();
      if (text !== props.value && !(props.required && !text.trim())) await props.save(text);
    }
    if (!typed.current) setDraft(undefined);
  };
  const field = {
    class: `input inline ${props.class ?? ''}`, value: draft ?? props.value, 'aria-label': props.label, title: props.label,
    placeholder: props.placeholder ?? props.label, maxLength: props.maxLength, readOnly: props.readOnly,
    onInput: (event: Event) => { typed.current = true; setDraft((event.currentTarget as HTMLInputElement).value); },
    onBlur: (event: Event) => { void done((event.currentTarget as HTMLInputElement).value); },
    onKeyDown: (event: KeyboardEvent) => {
      const element = event.currentTarget as HTMLInputElement;
      if (event.key === 'Escape') { event.stopPropagation(); typed.current = false; setDraft(undefined); element.value = props.value; element.blur(); }
      else if (event.key === 'Enter' && !props.rows) element.blur();
    },
  };
  return props.rows ? <textarea {...field} rows={props.rows} /> : <input {...field} type="text" />;
}
