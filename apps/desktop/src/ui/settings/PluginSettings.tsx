// The form for what a plugin asks the person for ("settings" in its plugin.json). It stands in two places: under the plugin's row
// in Settings › Plugins, and with `instead` where its dashboard would be, for as long as something it cannot do without is missing.
// One Save sends what changed. What is typed stays through an error, a lost connection and a change somebody else makes; a typed
// key is forgotten as soon as it is saved, and a saved one never comes back to the window. Without a connection nothing can be
// sent: lib/rpc.ts would keep the call and send it later, when the person may think differently.
// Owns: this form and when it is open. Never: its rules and sentences (plugin-settings-draft.ts), or decides which values are right
// (runtime/plugins). The author's labels are plain text here, never markup.

import type { ComponentChildren } from 'preact';
import { useEffect, useId, useRef, useState } from 'preact/hooks';
import type { PluginField, PluginSettings as Settings, PluginValue } from '../../shared/api/methods-plugin-settings.ts';
import type { PluginInfo } from '../../shared/api/methods-plugins.ts';
import { keyKept } from '../../shared/model/plugin-access.ts';
import { errorText, rpc } from '../lib/rpc.ts';
import { blockedNote } from '../lib/session.ts';
import { Button, Spinner } from '../lib/ui.tsx';
import { useLoad } from '../lib/use-load.ts';
import { down } from '../shell/connection-line.ts';
import { ActionButton, Group, Note, Select, Toggle, useSubmit } from './controls.tsx';
import { thePc } from './place.ts';
import { changeOf, changesOf, choiceKey, draftKey, isMissing, labelOf, missingLine, shown, stays, type Draft, type Drafts } from './plugin-settings-draft.ts';

const textOf = (event: Event): string => (event.currentTarget as HTMLInputElement).value;

/** Whether the form under a plugin's row is open: by itself while something is missing, and it then stays; else as the person left it. */
export function useSettingsOpen(missing: boolean): [open: boolean, toggle: () => void] {
  const [open, setOpen] = useState(missing);
  useEffect(() => { if (missing) setOpen(true); }, [missing]);
  return [open, () => setOpen(!open)];
}

/** The fields as the runtime has them now: read when shown, after every reconnect and whenever a plugin changed. */
function useFields(id: string) {
  const [fields, setFields] = useState<PluginField[] | undefined>(undefined);
  const [error, setError] = useState('');
  const newest = useRef(0); // only the newest read counts, so a slow one never puts back what a save has changed
  const reading = useRef(false);
  const read = (): void => {
    const turn = newest.current += 1;
    reading.current = true;
    const end = (show: () => void) => { if (turn === newest.current) { reading.current = false; show(); } };
    rpc.call('plugins.settings', { id }).then(
      (answer) => end(() => { setFields(answer.fields); setError(''); }),
      (cause: unknown) => end(() => setError(errorText(cause))), // what is shown stays
    );
  };
  useLoad(() => {
    const off = rpc.on('plugins.updated', read);
    read();
    return () => { off(); newest.current += 1; };
  }, [id]);
  const take = (answer: Settings): void => {
    const again = reading.current; // it may have been asked before the save: ask once more
    newest.current += 1;
    reading.current = false;
    setFields(answer.fields);
    if (again) read();
  };
  return { fields, error, read, take };
}

export function PluginSettings(props: { plugin: Pick<PluginInfo, 'id' | 'title' | 'code'>; instead?: boolean }) {
  const { id, title } = props.plugin;
  const { fields, error, read, take } = useFields(id);
  const [drafts, setDrafts] = useState<Drafts>({});
  const [tried, setTried] = useState(false); // Save was pressed: from now on a wrong field says so
  const [did, setDid] = useState(''); // what the last save did, in words
  const form = useSubmit();
  const blocked = blockedNote('plugins.set');
  const offline = down.value;
  const { values, wrong } = changesOf(fields ?? [], drafts);
  const nothing = !wrong && !Object.keys(values).length;

  const edit = (field: PluginField, draft: Draft | undefined) => {
    setDid('');
    setDrafts((now) => {
      const { [draftKey(field)]: _, ...rest } = now;
      return draft === undefined ? rest : { ...rest, [draftKey(field)]: draft };
    });
  };
  const send = (next: Record<string, PluginValue | null>, words: string, done: () => void) => form.submit(async () => {
    setDid('');
    const answer = await rpc.call('plugins.set', { id, values: next });
    take(answer);
    done();
    setDid(stays(answer.kept) || words);
  });
  const save = () => {
    if (blocked || offline || nothing) return;
    if (wrong) { setTried(true); return; }
    void send(values, 'Saved', () => { setDrafts({}); setTried(false); }); // the fields are locked meanwhile: no draft is newer than what was sent
  };
  /** A key's own buttons save that key alone, at once. Its field then says "Saved" by itself. */
  const setKey = (field: PluginField, value: string | null) => void send({ [field.name]: value }, value === null ? 'Removed' : '', () => edit(field, undefined));

  if (!fields) {
    const waiting = offline ? <Note>Not connected to {thePc}. The settings show here once this device is connected again.</Note> : error
      ? <><Note tone="error">{error}</Note> <ActionButton label="Try again" onClick={read} /></>
      : <Note><Spinner inline /></Note>;
    return <Place title={title} instead={props.instead}>{waiting}</Place>;
  }
  if (!fields.length) return null;
  const missing = missingLine(title, fields, props.instead === true);
  return (
    <Place title={title} instead={props.instead} why={missing}>
      <form class="w-form" noValidate aria-label={`Settings of ${title}`} onSubmit={(event) => { event.preventDefault(); save(); }}>
        {fields.map((field) => (
          <Field key={draftKey(field)} field={field} draft={drafts[draftKey(field)]} tried={tried} busy={form.busy} blocked={blocked !== undefined} offline={offline} program={props.plugin.code !== undefined}
            onEdit={(draft) => edit(field, draft)} onKey={(value) => setKey(field, value)} />
        ))}
        {form.error && <span class="w-form-problem" role="alert">{form.error}</span>}
        {blocked ? <Note>{blocked}</Note> : (
          <div class="w-actions">
            <Button type="submit" variant="primary" class="small" busy={form.busy} disabled={nothing || offline}>Save</Button>
            {offline && <Note>Not connected to {thePc}. What you typed stays; you can save it once the connection is back.</Note>}
            {!offline && did && <span role="status"><Note tone="ok">{did}</Note></span>}
          </div>
        )}
      </form>
    </Place>
  );
}

/** Where it stands: a block under the row, or a page of its own in place of the dashboard. */
function Place(props: { title: string; instead?: boolean; why?: string; children: ComponentChildren }) {
  if (!props.instead) return <div class="set-form">{props.why && <p class="set-group-hint">{props.why}</p>}{props.children}</div>;
  return (
    <div class="settings-body">
      <div class="settings-content">
        <Group title={props.title} hint={props.why}><div class="set-form">{props.children}</div></Group>
      </div>
    </div>
  );
}

interface FieldProps {
  field: PluginField;
  draft: Draft | undefined;
  tried: boolean;
  busy: boolean;
  /** This device may look and not change. */
  blocked: boolean;
  /** No connection: typing goes on, a button that sends does not. */
  offline: boolean;
  /** The plugin has a program, which is handed its keys. */
  program: boolean;
  onEdit: (draft: Draft | undefined) => void;
}

/** What stands beside a label: that it can be left out, or that the plugin waits for it. */
function Mark(props: { field: PluginField; draft: Draft | undefined }) {
  if (props.field.optional) return <span class="w-required"> (optional)</span>;
  const filled = changeOf(props.field, props.draft).value !== undefined;
  return isMissing(props.field) && !filled ? <> <span class="state-chip needs_login">Missing</span></> : null;
}

function Field(props: FieldProps & { onKey: (value: string | null) => void }) {
  const { field, draft, busy, blocked } = props;
  const id = useId();
  if (field.type === 'key') return <KeyField {...props} />;
  const label = labelOf(field);
  if (field.type === 'boolean') {
    return (
      <label class="w-form-toggle">
        <Toggle label={label} checked={shown(field, draft) === true} disabled={busy || blocked} onChange={props.onEdit} />
        <span>{label}{field.optional && <Mark field={field} draft={draft} />}</span>
      </label>
    );
  }
  if (field.type === 'choice') {
    const options = (field.choices ?? []).map((choice) => ({ value: choiceKey(choice), label: String(choice) }));
    return (
      <div class="w-form-field">
        <span class="field-label">{label}<Mark field={field} draft={draft} /></span>
        <Select label={label} value={String(shown(field, draft))} disabled={busy || blocked} onChange={props.onEdit}
          options={field.optional ? [{ value: '', label: 'Not set' }, ...options] : options} />
      </div>
    );
  }
  const problem = props.tried ? changeOf(field, draft).problem : undefined;
  const inputMode = field.type === 'integer' ? 'numeric' : field.type === 'number' ? 'decimal' : undefined;
  return (
    <div class={`w-form-field${problem ? ' has-problem' : ''}`}>
      <label class="field-label" for={id}>{label}<Mark field={field} draft={draft} /></label>
      <input id={id} class="input" type="text" inputMode={inputMode} autocomplete="off" value={String(shown(field, draft))} disabled={blocked} readOnly={busy}
        aria-invalid={problem ? true : undefined} aria-describedby={problem ? `${id}-problem` : undefined} onInput={(event) => props.onEdit(textOf(event))} />
      {problem && <span id={`${id}-problem`} class="w-form-problem" role="alert">{problem}</span>}
    </div>
  );
}

/** A key: a password field, or only that one is saved, with Replace and Remove. */
function KeyField(props: FieldProps & { onKey: (value: string | null) => void }) {
  const { field, draft, busy, blocked, offline } = props;
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const place = useRef<HTMLDivElement>(null);
  const byKeyboard = useRef(false); // what was last done here was done with the keyboard
  const [step, setStep] = useState<'replace' | 'remove' | undefined>(undefined);
  useEffect(() => setStep(undefined), [field.set]); // removed, or saved from here or another device
  useEffect(() => { if (step === 'replace') input.current?.focus(); }, [step]);
  const typed = draft !== undefined;
  const wasTyped = useRef(typed);
  useEffect(() => { // a replaced key was saved: its draft is gone, and so is the field
    if (wasTyped.current && !typed && field.set) setStep(undefined);
    wasTyped.current = typed;
  }, [typed]);
  const label = labelOf(field);
  const typing = !field.set || step === 'replace';
  useEffect(() => { // the pressed button is gone, and the keyboard's place with it: on to what stands there now
    if (!byKeyboard.current || document.activeElement !== document.body) return;
    byKeyboard.current = false;
    (typing ? input.current : place.current?.querySelector('button'))?.focus();
  }, [step, field.set]);
  const pressed = (event: MouseEvent, run: () => void) => { byKeyboard.current = event.detail === 0; run(); }; // a mouse or finger counts its clicks
  const button = (text: string, onClick: () => void, danger = false, sends = false) => (
    <button type="button" class={`button ghost small${danger ? ' danger' : ''}`} aria-label={`${text}: ${label}`} disabled={busy || (sends && offline)} onClick={(event) => pressed(event, onClick)}>{text}</button>
  );
  const cancel = () => { props.onEdit(undefined); setStep(undefined); };
  const name = <label class="field-label" for={typing ? id : undefined}>{label}<Mark field={field} draft={draft} /></label>;
  return (
    <div ref={place} class="w-form-field">
      {field.set && !blocked && step !== 'remove' ? (
        <div class="secret-field-head">
          {name}
          <span>
            {step === 'replace' ? button('Cancel', cancel) : <>{button('Replace', () => setStep('replace'))}{button('Remove', () => setStep('remove'), true)}</>}
          </span>
        </div>
      ) : name}
      {field.set && !step && <Note tone="ok">Saved</Note>}
      {step === 'remove' && (
        <div class="w-actions">
          <Note>{field.optional ? 'Remove this key?' : 'Remove this key? The plugin then waits until it has another one.'}</Note>
          {button('Cancel', cancel)}
          {button('Remove key', () => props.onKey(null), true, true)}
        </div>
      )}
      {typing && !blocked && field.from?.map((entry) => (
        <div key={entry.id} class="w-actions">
          <Note>Saved in Settings › Secrets for this plugin: {entry.label}</Note>
          <Button variant="secondary" class="small" aria-label={`Use it: ${entry.label}`} disabled={busy || offline} onClick={(event) => pressed(event, () => props.onKey(`secret://${entry.id}`))}>Use it</Button>
        </div>
      ))}
      {typing && (
        <input ref={input} id={id} class="input" type="password" autocomplete="off" autocapitalize="none" spellcheck={false} aria-describedby={`${id}-kept`}
          value={String(shown(field, draft))} disabled={blocked} readOnly={busy} onInput={(event) => props.onEdit(textOf(event))}
          onKeyDown={(event) => { if (event.key === 'Enter') byKeyboard.current = true; }} />
      )}
      <span id={`${id}-kept`} class="w-form-note">{keyKept(props.program)}</span>
    </div>
  );
}
