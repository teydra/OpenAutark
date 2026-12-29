// Settings building blocks: groups, functional rows (label left, control right; `menu` is the row's right-click
// menu, lib/context-menu.tsx), switch, select, segmented choice, a form's one submit path (useSubmit, FormFoot), a row action that keeps its box while it runs and
// a small async-data hook (useAsync – loaded again after every reconnect, lib/use-load.ts, so a settings view never stays
// stale). A hint that arrives later reserves its line (`reserve`), so nothing moves.
// Owns: the visual grammar of the settings page (also reused by the agent view). Never: talks RPC itself.

import type { ComponentChildren } from 'preact';
import { useCallback, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { useContextMenu } from '../lib/context-menu.tsx';
import { DialogActions } from '../lib/dialog.tsx';
import { useBackStep, type MenuSection } from '../lib/popover.tsx';
import { errorText } from '../lib/rpc.ts';
import { Select as ListSelect } from '../lib/select.tsx';
import { pushToast, toastError } from '../lib/toasts.ts';
import { Button } from '../lib/ui.tsx';
import { can } from '../lib/session.ts';
import { useLoad, type LiveList } from '../lib/use-load.ts';

/** Clears an optional settings field: the runtime merge treats `null` as "remove key". */
export const CLEAR = null as unknown as undefined;

/** `hintLast`: the hint stands under the rows, where what one looks for has to come first. */
export function Group(props: { title?: string; id?: string; children: ComponentChildren; actions?: ComponentChildren; hint?: ComponentChildren; hintLast?: boolean }) {
  const hint = props.hint && <p class="set-group-hint">{props.hint}</p>;
  return (
    <section class="set-group" id={props.id}>
      {(props.title || props.actions) && (
        <header class="set-group-head">
          {props.title && <h3>{props.title}</h3>}
          {props.actions && <div class="set-group-actions">{props.actions}</div>}
        </header>
      )}
      {!props.hintLast && hint}
      <div class="set-rows">{props.children}</div>
      {props.hintLast && hint}
    </section>
  );
}

const NO_MENU = (): MenuSection[] => [];

/** A question a row asks in its own place before a step that destroys something: `yes` names the step, `run` does it. `calm`: it destroys nothing, so neither the question nor the yes is red. `more`: a choice that belongs to it, under its words. `wait`: while it holds, the yes cannot be pressed – Cancel can. */
export interface Ask { title: string; body?: ComponentChildren; more?: ComponentChildren; yes: string; calm?: boolean; wait?: () => boolean; run: () => Promise<unknown> }

/**
 * A row's own state, the one way a settings row asks and reports – no dialog, no toast: while it asks, the hint line holds
 * the question and the control area Cancel and the yes; a failed step leaves its error in the hint line until the next one.
 * `run` keeps the row busy and returns the result, or undefined when it failed; its `done` text ("Syncing …") shows there too.
 * A question asked from inside a step stays when the step ends: the step found something to answer first.
 */
export interface Inline {
  ask: (question: Ask) => void;
  run: <T>(step: () => Promise<T>, done?: string) => Promise<T | undefined>;
  asking: Ask | null; error: string | null; done: string | null; busy: boolean;
  cancel: () => void;
  /** Sets the done text from inside a step, when it depends on the result. */
  say: (text: string) => void;
}

export function useInline(): Inline {
  const [asking, setAsking] = useState<Ask | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const questions = useRef(0);
  const run = useCallback(async <T,>(step: () => Promise<T>, said?: string) => {
    const before = questions.current;
    setBusy(true); setError(null); setDone(null);
    try { const result = await step(); if (said) setDone(said); return result; }
    catch (cause) { setError(errorText(cause)); return undefined; }
    finally { setBusy(false); if (questions.current === before) setAsking(null); }
  }, []);
  return { ask: (question) => { questions.current += 1; setError(null); setDone(null); setAsking(question); }, run, asking, error, done, busy, cancel: () => setAsking(null), say: setDone };
}

function inlineHint(inline: Inline): ComponentChildren {
  if (inline.asking) {
    const { title, body, more, calm } = inline.asking;
    return <><span class={calm ? undefined : 'set-asking'} role="alert">{title}{body ? <> {body}</> : null}</span>{more}</>;
  }
  if (inline.error) return <Note tone="error">{inline.error}</Note>;
  return inline.done ? <Note tone="ok">{inline.done}</Note> : undefined;
}

function InlineControl(props: { inline: Inline }) {
  const { inline } = props;
  const question = inline.asking!;
  return (
    <>
      <ActionButton label="Cancel" variant="ghost" disabled={inline.busy} onClick={inline.cancel} />
      <ActionButton label={question.yes} variant={question.calm ? 'primary' : undefined} class={question.calm ? undefined : 'danger-fill'} busy={inline.busy} disabled={question.wait?.() ?? false} onClick={() => void inline.run(question.run)} />
    </>
  );
}

/**
 * `reserve`: the hint line is always there (one line, clipped, the full text as tooltip; `2`: two lines).
 * `disabled`: the control is off for now (the label turns quiet). `menu`: the right-click menu, built when it opens.
 * `inline`: the row's question or error (useInline) takes the hint line and, while it asks, the control area.
 * `onOpen`: the whole row is one button that opens something (a file: `title` names it).
 */
export function Row(props: {
  label: ComponentChildren; hint?: ComponentChildren; children?: ComponentChildren; stack?: boolean; reserve?: boolean | 2; disabled?: boolean;
  class?: string; menu?: () => MenuSection[]; inline?: Inline; onOpen?: () => void; title?: string;
}) {
  const own = props.inline && inlineHint(props.inline);
  const hint = own ?? (props.hint === false ? undefined : props.hint);
  const asking = Boolean(props.inline?.asking);
  const children = asking ? <InlineControl inline={props.inline!} /> : props.children;
  const menu = useContextMenu(props.menu ?? NO_MENU);
  const opens = props.onOpen && !asking;
  const cls = `set-row${props.stack ? ' stack' : ''}${props.reserve ? ' reserve' : ''}${props.disabled ? ' disabled' : ''}${opens ? ' file-open-row' : ''}${props.class ? ` ${props.class}` : ''}`;
  const inner = (
    <>
      <div class="set-row-text">
        <div class="set-row-label">{props.label}</div>
        {props.reserve
          ? <div class={`set-row-hint reserved${props.reserve === 2 ? ' two' : ''}`} title={typeof hint === 'string' ? hint : undefined}>{hint ?? ''}</div>
          : hint && <div class="set-row-hint">{hint}</div>}
      </div>
      {children !== undefined && <div class="set-row-control">{children}</div>}
    </>
  );
  const context = props.menu ? menu : {};
  return opens
    ? <button type="button" class={cls} title={props.title} {...context} onClick={props.onOpen}>{inner}</button>
    : <div class={cls} {...context}>{inner}</div>;
}

/**
 * A settings form in its own place – the group it belongs to, no panel or pop-up: it opens where its button is, its
 * DialogActions (lib/panel.tsx) render in place as its foot, Escape closes it. Takes Dialog's props, so a form moves by its tag.
 */
export function InlineForm(props: { open: boolean; onClose: () => void; title?: string; class?: string; width?: number; children: ComponentChildren }) {
  if (!props.open) return null;
  return (
    <div class={`set-form${props.class ? ` ${props.class}` : ''}`} role="group" aria-label={props.title}
      onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); props.onClose(); } }}>
      {props.title && <h4 class="set-form-title">{props.title}</h4>}
      {props.children}
    </div>
  );
}

/**
 * A form's one submit path: `busy` while its step runs – a second submit meanwhile does nothing –, the step's failure
 * (what it threw) as `error` until the next submit or `clear`. What a form empties after it went through, or always (a
 * password), its step empties itself.
 */
export interface Submit { busy: boolean; error: string; submit: (step: () => Promise<unknown>) => Promise<void>; clear: () => void }

export function useSubmit(): Submit {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const running = useRef(false);
  const submit = useCallback(async (step: () => Promise<unknown>) => {
    if (running.current) return;
    running.current = true; setBusy(true); setError('');
    try { await step(); } catch (cause) { setError(errorText(cause)); } finally { running.current = false; setBusy(false); }
  }, []);
  return { busy, error, submit, clear: () => setError('') };
}

/** The foot of a useSubmit form: its error, else `note` (`warn`: in the error tone), beside `children`, Cancel and the submit button. */
export function FormFoot(props: { form: Submit; label: string; onSubmit: () => void; onCancel: () => void; note?: string; warn?: boolean; disabled?: boolean; children?: ComponentChildren }) {
  return (
    <DialogActions message={props.form.error || props.note} tone={props.form.error || props.warn ? 'error' : 'muted'}>
      {props.children}
      <Button variant="secondary" onClick={props.onCancel}>Cancel</Button>
      <Button variant="primary" busy={props.form.busy} disabled={props.disabled} onClick={props.onSubmit}>{props.label}</Button>
    </DialogActions>
  );
}

/** A small row action with a fixed box (lib/ui.tsx Button `busy`: the spinner sits over the label, the width stays). `name`: what a screen reader says, where many rows have the same label. */
export function ActionButton(props: { label: string; name?: string; onClick: () => void; busy?: boolean; disabled?: boolean; variant?: 'primary' | 'secondary' | 'ghost'; class?: string }) {
  return (
    <Button variant={props.variant ?? 'secondary'} class={`small${props.class ? ` ${props.class}` : ''}`} aria-label={props.name} busy={props.busy} disabled={props.disabled} onClick={props.onClick}>
      {props.label}
    </Button>
  );
}

/** A line for a terminal, shown whole, with its copy button. */
export function Command(props: { text: string; copyLabel?: string }) {
  const copy = () => navigator.clipboard.writeText(props.text).then(() => pushToast({ title: 'Copied' }), (cause: unknown) => toastError(cause, 'Could not copy'));
  return (
    <div class="copy-command">
      <code>{props.text}</code>
      <ActionButton label={props.copyLabel ?? 'Copy'} variant="ghost" onClick={() => void copy()} />
    </div>
  );
}

export function Toggle(props:{ checked: boolean; onChange: (value: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      class={`switch${props.checked ? ' on' : ''}`}
      aria-checked={props.checked}
      aria-label={props.label}
      disabled={props.disabled}
      onClick={() => props.onChange(!props.checked)}
    >
      <span class="switch-knob" />
    </button>
  );
}

/** `hint`: one quiet line under the option in the open list (the button shows the label only). */
export interface Option<T extends string> { value: T; label: string; hint?: string; disabled?: boolean }

/** Settings select: the shared popover listbox (lib/select.tsx) in the settings look. */
export function Select<T extends string>(props: { value: T; options: Array<Option<T>>; onChange: (value: T) => void; label: string; disabled?: boolean; native?: boolean }) {
  return <ListSelect class="set-select" {...props} />;
}

/** A text field that commits on blur or Enter (the value stays where it is until then). Inside a popover Escape first puts
 *  the saved value back where something else is typed; the next one is the popover's own. */
export function TextField(props: {
  value: string; onCommit: (value: string) => void; label: string; placeholder?: string;
  type?: 'text' | 'url' | 'time' | 'email'; maxLength?: number; wide?: boolean; disabled?: boolean;
}) {
  const [draft, setDraft] = useState(props.value);
  useLayoutEffect(() => setDraft(props.value), [props.value]); // before paint: a later effect would wipe what is typed as the field appears
  const input = useRef<HTMLInputElement>(null);
  const commit = () => { const typed = input.current?.value ?? draft; if (typed !== props.value) props.onCommit(typed); };
  useBackStep(() => {
    if (!input.current || document.activeElement !== input.current || input.current.value === props.value) return false;
    input.current.value = props.value; // at once, not with the next render: a blur right after it finds nothing to save
    setDraft(props.value);
    return true;
  }, true);
  return (
    <input ref={input} class={`set-input${props.wide ? ' wide' : ''}`} type={props.type ?? 'text'} aria-label={props.label} placeholder={props.placeholder}
      maxLength={props.maxLength} disabled={props.disabled} value={draft}
      onInput={(event) => setDraft((event.currentTarget as HTMLInputElement).value)}
      onBlur={commit}
      onKeyDown={(event) => { if (event.key === 'Enter') (event.currentTarget as HTMLInputElement).blur(); }} />
  );
}

/** 21.11.2026 (owner: "Pixel-Einstellungen … hoch und runter und selber Eingabe, aber mit klaren Grenzen"): a whole number
 *  in px between `min` and `max` – − and + step by 1, the field takes a typed value on Enter or blur (↑/↓ step there too);
 *  `onCommit` returns what was taken (clamped), which the field then shows. */
export function PxField(props: { value: number; min: number; max: number; label: string; unit?: string; onCommit: (value: number) => number }) {
  const { unit = 'px' } = props; // '%' for a plan's reserve (29.12.2026)
  const [draft, setDraft] = useState(String(props.value));
  useLayoutEffect(() => setDraft(String(props.value)), [props.value]);
  const commit = (raw: unknown) => setDraft(String(props.onCommit(Number(String(raw).replace(',', '.')))));
  return (
    <div class="set-px" role="group" aria-label={props.label}>
      <button type="button" class="set-px-step" aria-label={`${props.label} smaller`} disabled={props.value <= props.min} onClick={() => commit(props.value - 1)}>−</button>
      <input class="set-input set-px-input tabular" type="number" inputMode="numeric" min={props.min} max={props.max} step={1} aria-label={props.label}
        title={`${props.min}–${props.max} ${unit}`} value={draft}
        onInput={(event) => setDraft((event.currentTarget as HTMLInputElement).value)}
        onBlur={() => commit(draft)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') (event.currentTarget as HTMLInputElement).blur();
          else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') { event.preventDefault(); commit(props.value + (event.key === 'ArrowUp' ? 1 : -1)); }
        }} />
      <span class="set-px-unit">{unit}</span>
      <button type="button" class="set-px-step" aria-label={`${props.label} larger`} disabled={props.value >= props.max} onClick={() => commit(props.value + 1)}>+</button>
    </div>
  );
}

/**
 * `mark`: a ✓ slot before each label (Security's mode row). A click on the chosen option changes nothing, unless `again`:
 * then it counts as the choice too (who uses this PC: the answer when another company of the PC says otherwise).
 */
export function Segmented<T extends string>(props: { value: T; options: ReadonlyArray<Option<T>>; disabled?: boolean; onChange: (value: T) => void; label: string; mark?: boolean; again?: boolean }) {
  return (
    <div class="segmented" role="radiogroup" aria-label={props.label} aria-disabled={props.disabled}>
      {props.options.map((option) => (
        <button key={option.value} type="button" role="radio" disabled={props.disabled} aria-checked={option.value === props.value}
          class={option.value === props.value ? 'selected' : ''} onClick={() => { if (props.again || option.value !== props.value) props.onChange(option.value); }}>
          {props.mark && <span class="sec-mode-mark" aria-hidden="true">{option.value === props.value && '✓'}</span>}
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** Small state line: "Unavailable", errors, loading – never fake values. */
export function Note(props: { children: ComponentChildren; tone?: 'muted' | 'error' | 'ok' }) {
  return <span class={`set-note ${props.tone ?? 'muted'}`}>{props.children}</span>;
}

export interface AsyncState<T> {
  data: T | undefined;
  error: string | null;
  loading: boolean;
  reload: () => Promise<void>;
  set: (value: T) => void;
}

/** A page's view of a shared live list (lib/use-load.ts liveList) in useAsync's shape: held while shown; [] where this session may not read it. */
export function useLive<T>(list: LiveList<T>): Omit<AsyncState<T[]>, 'set'> {
  const items = list.use();
  const allowed = can(list.method);
  const data = !allowed ? [] : list.loaded.value ? items : undefined;
  return { data, error: data ? null : list.error.value, loading: data === undefined && !list.error.value, reload: async () => list.reload() };
}

/** Loads data when shown, when `deps` change, after every reconnect (lib/use-load.ts) and on reload. Keeps the old value while reloading. */
export function useAsync<T>(load: () => Promise<T>, deps: unknown[] = []): AsyncState<T> {
  const [data, setData] = useState<T | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const alive = useRef(true);
  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const value = await load();
      if (alive.current) { setData(value); setError(null); }
    } catch (err) {
      if (alive.current) setError(errorText(err));
    } finally {
      if (alive.current) setLoading(false);
    }
  }, deps);
  useLoad(() => {
    alive.current = true;
    void reload();
    return () => { alive.current = false; };
  }, [reload]);
  return { data, error, loading, reload, set: setData };
}

/** Runs an action and shows an error toast on failure. Returns the result or undefined. */
export async function act<T>(run: () => Promise<T>, failTitle = 'Action failed'): Promise<T | undefined> {
  try {
    return await run();
  } catch (error) {
    toastError(new Error(errorText(error)), failTitle);
    return undefined;
  }
}

/** Busy flag around an async action (disables buttons while running); a failure is a toast titled `failTitle`. */
export function useBusy(): [boolean, <T>(run: () => Promise<T>, failTitle?: string) => Promise<T | undefined>] {
  const [busy, setBusy] = useState(false);
  const run = useCallback(async <T,>(fn: () => Promise<T>, failTitle?: string) => {
    setBusy(true);
    try { return await act(fn, failTitle); } finally { setBusy(false); }
  }, []);
  return [busy, run];
}
