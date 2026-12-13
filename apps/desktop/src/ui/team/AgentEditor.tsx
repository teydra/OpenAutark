// Agent editor, opened by "Edit" on the agent page: avatar (AvatarPicker.tsx), name, role, voice (VoiceRow.tsx) and instructions.
// The instructions are the agent's SYSTEM.md (the runtime writes the file). Save sends one agents.update with
// only the changed fields (editor-model.ts); the runtime validates again. Everything else (whom it reports to,
// space, team, mode, PC) is set by the manager or by asking the AI; the voice has its own row (VoiceRow.tsx).
// Owns: the editor form. Never: changes the model or schedules (own sections).

import type { ComponentChildren } from 'preact';
import { useId, useState } from 'preact/hooks';
import type { ParamsOf } from '../../shared/api/methods.ts';
import { MAX_SYSTEM_MD } from '../../shared/model/agent-core.ts';
import type { Agent } from '../../shared/model/org.ts';
import { Button } from '../lib/ui.tsx';
import { allAgents, upsertById } from '../lib/store.ts';
import { rpc } from '../lib/rpc.ts';
import { toastError } from '../lib/toasts.ts';
import { profileWords } from './profile-words.ts';
import { AvatarPicker } from './AvatarPicker.tsx';
import { VoiceRow } from './VoiceRow.tsx';
import { draftOf, editorPatch, hasChanges } from './editor-model.ts';
import type { EditorDraft } from './editor-model.ts';

function Field(props: { id: string; label: string; hint?: string; children: ComponentChildren }) {
  return (
    <div class="agent-field">
      <label class="field-label" for={props.id}>{props.label}</label>
      {props.children}
      {props.hint && <small class="agent-field-hint">{props.hint}</small>}
    </div>
  );
}

const text = (event: Event) => (event.currentTarget as HTMLInputElement | HTMLTextAreaElement).value;

/**
 * `instructions`: its SYSTEM.md as the page read it when the editor opened – the text the draft starts from and is
 * compared with (what the page reads later is no edit of this draft, so an untouched field never saves over it);
 * `onDone` gets the instructions it saved (undefined: none changed).
 */
export function AgentEditor(props: { agent: Agent; instructions: string; onDone: (saved?: string) => void }) {
  const { agent } = props;
  const words = profileWords();
  const [started] = useState(props.instructions);
  const [draft, setDraft] = useState<EditorDraft>(() => draftOf(agent, started));
  const [busy, setBusy] = useState(false);
  const ids = useId();
  const set = <K extends keyof EditorDraft>(key: K, value: EditorDraft[K]) => setDraft((current) => ({ ...current, [key]: value }));
  const patch = editorPatch(agent, started, draft);
  const valid = draft.name.trim().length > 0;

  const save = async () => {
    if (!valid || busy) return;
    if (!hasChanges(patch)) { props.onDone(); return; }
    setBusy(true);
    try {
      upsertById(allAgents, await rpc.call('agents.update', { id: agent.id, patch: patch as ParamsOf<'agents.update'>['patch'] }));
      props.onDone(patch.instructions);
    } catch (error) {
      toastError(error, 'Could not save');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form class="agent-editor" aria-label={`${words.edit} ${agent.name}`} onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <AvatarPicker agentId={agent.id} name={draft.name} value={draft.avatar} onChange={(avatar) => set('avatar', avatar)} />
      <div class="agent-editor-grid">
        <Field id={`${ids}-name`} label={words.name}>
          <input id={`${ids}-name`} class="input" type="text" value={draft.name} maxLength={80} required onInput={(event) => set('name', text(event))} />
        </Field>
        <Field id={`${ids}-role`} label={words.role}>
          <input id={`${ids}-role`} class="input" type="text" value={draft.role} maxLength={80} onInput={(event) => set('role', text(event))} />
        </Field>
      </div>
      <VoiceRow id={ids} value={draft.voice} onChange={(name) => set('voice', name)} />
      <Field id={`${ids}-instructions`} label={words.instructions} hint={words.instructionsHint}>
        <textarea id={`${ids}-instructions`} class="input agent-instructions-input" rows={8} value={draft.instructions} maxLength={MAX_SYSTEM_MD}
          onInput={(event) => set('instructions', text(event))} />
      </Field>
      <div class="agent-editor-actions">
        <Button variant="ghost" onClick={() => props.onDone()}>{words.cancel}</Button>
        <Button variant="primary" type="submit" busy={busy} disabled={!valid || !hasChanges(patch)}>{words.save}</Button>
      </div>
    </form>
  );
}
