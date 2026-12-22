// Forms and questions in the window's one fixed area (lib/panel.tsx): Dialog and DialogActions are its Panel and foot,
// confirm() asks before a step that destroys something, askText() for one line of text (Rename), choose() for one of
// a few options. `careful` marks a step that cannot be undone: Cancel takes the focus, the yes has no primary colour;
// `note` is a second line.
// Owns: the confirm/askText/choose queue. Never: business logic.

import { signal } from '@preact/signals';
import { useLayoutEffect, useState } from 'preact/hooks';
import { addBackLayer } from './back-layers.ts';
import { Panel as Dialog } from './panel.tsx';

export { Panel as Dialog, PanelActions as DialogActions } from './panel.tsx';
interface ConfirmRequest {
  title: string;
  body?: string;
  confirmLabel: string;
  danger?: boolean;
  /** task_52zcqqxn: a step that cannot be undone – Cancel has the focus, the yes has no primary colour, narrow: stacked. */
  careful?: boolean;
  /** A second line under the body (e.g. the account a step uses). */
  note?: string;
  /** askText: the field's label and starting value (no text field without it). */
  field?: { label: string; value: string; secret?: boolean; optional?: boolean };
  /** choose: the options (radio buttons) and the one picked at the start. */
  choices?: Array<{ value: string; label: string; hint?: string }>;
  choice?: string;
  resolve: (answer: string | null) => void;
}

const pending = signal<ConfirmRequest | null>(null);

function ask(request: Omit<ConfirmRequest, 'resolve'>): Promise<string | null> {
  return new Promise((resolve) => {
    pending.value?.resolve(null);
    pending.value = { ...request, resolve };
  });
}

// the phone's Back cancels an open confirm first (ui/pwa/back.ts)
addBackLayer({ open: () => pending.peek() !== null, close: () => { pending.peek()?.resolve(null); pending.value = null; } });

/** Asks once; resolves true when confirmed. */
export async function confirm(options: { title: string; body?: string; note?: string; confirmLabel?: string; danger?: boolean; careful?: boolean }): Promise<boolean> {
  return (await ask({ confirmLabel: 'Confirm', ...options })) !== null;
}

/** Asks for one line of text (Rename); resolves the trimmed text, or null when cancelled or left empty. `secret`: typed hidden (a key). `optional`: a short reason that may stay empty ('' then, null only when cancelled). */
export async function askText(options: { title: string; label: string; value?: string; confirmLabel?: string; body?: string; secret?: boolean; optional?: boolean }): Promise<string | null> {
  const field = { label: options.label, value: options.value ?? '', ...(options.secret ? { secret: true } : {}), ...(options.optional ? { optional: true } : {}) };
  const text = await ask({ title: options.title, ...(options.body ? { body: options.body } : {}), confirmLabel: options.confirmLabel ?? 'Save', field });
  return options.optional ? text?.trim() ?? null : text?.trim() || null;
}

/** Asks to pick one of a few options (radio buttons, `value` the one picked first); resolves the picked value, or null when cancelled. `danger`: the yes destroys something. */
export async function choose(options: { title: string; body?: string; choices: Array<{ value: string; label: string; hint?: string }>; value: string; confirmLabel?: string; danger?: boolean }): Promise<string | null> {
  return ask({ title: options.title, ...(options.body ? { body: options.body } : {}), confirmLabel: options.confirmLabel ?? 'Confirm', choices: options.choices, choice: options.value, ...(options.danger ? { danger: true } : {}) });
}

/** Mounted once by the shell. */
export function ConfirmHost() {
  const request = pending.value;
  const [text, setText] = useState('');
  const [picked, setPicked] = useState('');
  useLayoutEffect(() => { setText(request?.field?.value ?? ''); setPicked(request?.choice ?? ''); }, [request]);
  const done = (answer: string | null) => { request?.resolve(answer); pending.value = null; };
  return (
    <Dialog open={!!request} onClose={() => done(null)} title={request?.title}>
      <form key={request?.title} onSubmit={(event) => { event.preventDefault(); done(request?.choices ? picked : text); }}>
        {request?.body && <p class="dialog-text">{request.body}</p>}
        {request?.note && <p class="dialog-text">{request.note}</p>}
        {request?.choices && (
          <div class="dialog-choices" role="radiogroup" aria-label={request.title}>
            {request.choices.map((choice) => (
              <label key={choice.value} class={`dialog-choice${picked === choice.value ? ' on' : ''}`}>
                <input type="radio" name="dialog-choice" value={choice.value} checked={picked === choice.value} onChange={() => setPicked(choice.value)} />
                <span class="dialog-choice-text"><span>{choice.label}</span>{choice.hint && <small>{choice.hint}</small>}</span>
              </label>
            ))}
          </div>
        )}
        {request?.field && (
          <input class="input dialog-field" value={text} aria-label={request.field.label} autoFocus
            {...(request.field.secret ? { type: 'password', autocomplete: 'off', placeholder: request.field.label, maxLength: 4096 } : request.field.optional ? { placeholder: request.field.label, maxLength: 500 } : { maxLength: 120 })}
            onInput={(event) => setText((event.currentTarget as HTMLInputElement).value)} />
        )}
        <div class={`dialog-actions${request?.careful ? ' careful' : ''}`}>
          <button type="button" class="button secondary" onClick={() => done(null)} {...(request?.careful ? { autoFocus: true } : {})}>Cancel</button>
          <button type="submit" class={`button ${request?.careful ? 'secondary' : request?.danger ? 'danger-fill' : 'primary'}`} disabled={!!request?.field && !request.field.optional && !text.trim()}>{request?.confirmLabel}</button>
        </div>
      </form>
    </Dialog>
  );
}
