// The company template beside the standing text it produces for this agent. Unlike an individual
// profile field, this affects the whole team. A blur never applies an unfinished draft.
// Owns: the draft, explicit save/reset and preview. Never: renders template syntax itself.
import { useState } from 'preact/hooks';
import type { PromptView } from '../../shared/api/methods-texts.ts';
import { rpc } from '../lib/rpc.ts';
import { toastError } from '../lib/toasts.ts';

export function Instructions({ view, editable, reload }: {
  view: PromptView; editable: boolean; reload: () => Promise<unknown>;
}) {
  const block = view.instructions;
  const [draft, setDraft] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [reset, setReset] = useState(false);
  const save = async (value: string | null) => {
    setBusy(true);
    try {
      await rpc.call('texts.setCompany', { id: 'instructions', text: value });
      await reload();
      setDraft(undefined);
      setReset(false);
    } catch (error) { toastError(error, 'Could not save the instructions'); }
    finally { setBusy(false); }
  };
  const write = editable && block?.levels.includes('company');
  return (
    <div class="profile-text">
      {block && <>
        <h3>Instructions template · whole company</h3>
        <p class="profile-why">Change a heading, move a placeholder or replace it with your own words. Use each of {'{{identity}}, {{me}}, {{how}}, {{company-page}}'} once at most. Each brings in the current text without its heading.</p>
        <textarea class="input inline" aria-label="Instructions template" readOnly={!write || busy} rows={11} maxLength={65536}
          value={draft ?? block.text} onInput={(event) => { setDraft(event.currentTarget.value); setReset(false); }} />
        {!(draft ?? block.text).trim() && <p class="profile-preview">An empty template removes all standing instructions for every agent. Use Restore default to bring them back.</p>}
        {block.problem && <p role="alert" class="profile-preview">{block.problem}</p>}
        <p class="profile-why">File: prompts/instructions.md. For example, add {'{{file:my-notes.md}}'} to include prompts/includes/my-notes.md as plain text. This changes neither tools nor permissions.</p>
        {write && <div class="instruction-actions">
          {draft !== undefined && draft !== block.text ? <>
            <button type="button" class="text-button" disabled={busy} onClick={() => void save(draft)}>Save for all agents</button>
            <button type="button" class="text-button" disabled={busy} onClick={() => setDraft(undefined)}>Discard</button>
          </> : block.level === 'company' && <>
            <button type="button" class="text-button" disabled={busy} onClick={() => reset ? void save(null) : setReset(true)}>
              {reset ? 'Delete template for all agents' : 'Restore default'}
            </button>
            {reset && <button type="button" class="text-button" disabled={busy} onClick={() => setReset(false)}>Cancel</button>}
          </>}
        </div>}
      </>}
      <details>
        <summary>What this agent reads · saved instructions</summary>
        <textarea class="input inline" aria-label="Saved instructions" rows={14} readOnly value={view.parts.map((part) => part.text).join('\n\n')} />
        <button type="button" class="text-button" onClick={() => void reload()}>Refresh preview</button>
      </details>
    </div>
  );
}
