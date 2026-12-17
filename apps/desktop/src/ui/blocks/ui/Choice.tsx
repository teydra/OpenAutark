// `choice` ask widget: options as calm buttons. Single choice answers on click; multi choice
// toggles and sends; "Other" adds one free-text field when the agent allowed it.
// 11.12.2026 (task 24.1.16, a tester's older-person run saw five choices on a permission ask): options marked `more`
// stand behind one "More" button at the end of the row (its words: the block's moreLabel, else "More"); it opens them in
// a second row under the first, with the shell's own control for there (props.more – "Switch to Trust AI").
// Answer: {choice} or {choices}; an Other text is also its last entry and other – as typed, never read as an option's value.
// Owns: choice interaction. Never: more than LIMITS.choiceOptions options (parse.ts caps it).

import { useState } from 'preact/hooks';
import { Button, Icon } from '../../lib/ui.tsx';
import { Inline } from '../markdown.tsx';
import type { AskWidgetProps } from './ask-types.ts';
import { useDraft } from './use-draft.ts';
import { items, s } from './util.ts';

export function Choice(props: AskWidgetProps) {
  const { block } = props;
  const all = items(block.options);
  const options = all.filter((option) => option.more !== true);
  const later = all.filter((option) => option.more === true);
  const multi = block.multi === true;
  const [picked, setPicked] = useDraft<string[]>(`${props.draftKey}.picked`, []);
  const [other, setOther] = useState('');
  const [moreOpen, setMoreOpen] = useState(false);

  const toggle = (value: string) => setPicked(picked.includes(value) ? picked.filter(v => v !== value) : [...picked, value]);
  const sendOther = () => {
    const text = other.trim();
    if (!text) return;
    void props.submit(multi ? { choices: [...picked, text], other: text } : { choice: text, other: text });
  };
  const button = (option: (typeof all)[number], i: number) => {
    const value = s(option.value) || s(option.label);
    const selected = picked.includes(value);
    return (
      <button
        key={i}
        type="button"
        class={`w-option${selected ? ' is-selected' : ''}`}
        role={multi ? 'checkbox' : 'radio'}
        aria-checked={selected}
        disabled={props.busy}
        title={s(option.hint) || undefined}
        onClick={() => (multi ? toggle(value) : void props.submit({ choice: value }))}
      >
        {multi && <span class="w-check" aria-hidden="true">{selected && <Icon name="check" size={12} />}</span>}
        <Inline text={s(option.label)} />
      </button>
    );
  };

  return (
    <div class="w-choice">
      {block.question !== undefined && <div class="w-question"><Inline text={s(block.question)} /></div>}
      <div class="w-options">
        <div class="w-group" role={multi ? 'group' : 'radiogroup'}>{options.map(button)}</div>
        {later.length > 0 && (
          <button type="button" class="w-option w-more" aria-expanded={moreOpen} aria-controls={`${props.draftKey}.more`} onClick={() => setMoreOpen(!moreOpen)}>
            {s(block.moreLabel) || 'More'}<Icon name={moreOpen ? 'caret-up' : 'caret-down'} size={12} />
          </button>
        )}
      </div>
      {moreOpen && later.length > 0 && (
        <div class="w-options w-more-options" id={`${props.draftKey}.more`}>
          <div class="w-group" role={multi ? 'group' : 'radiogroup'} aria-label={s(block.moreLabel) || 'More'}>{later.map(button)}</div>
          {props.more}
        </div>
      )}
      {block.allowOther === true && (
        <form class="w-other" onSubmit={(event) => { event.preventDefault(); sendOther(); }}>
          <input class="input" value={other} placeholder="Other" aria-label="Other" onInput={(event) => setOther((event.target as HTMLInputElement).value)} />
          {!multi && <Button type="submit" variant="secondary" disabled={!other.trim() || props.busy}>Send</Button>}
        </form>
      )}
      {multi && (
        <div class="w-actions">
          <Button variant="primary" busy={props.busy} disabled={picked.length === 0 && !other.trim()}
            onClick={() => (other.trim() ? sendOther() : void props.submit({ choices: picked }))}>
            Send
          </Button>
        </div>
      )}
    </div>
  );
}
