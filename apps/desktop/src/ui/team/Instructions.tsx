// Open on this agent only. Never carry a draft or a deletion confirmation across scopes.
// Owns: the draft, explicit save/reset and preview. Never: renders template syntax itself.
import { useState } from 'preact/hooks';
import type { PromptView } from '../../shared/api/methods-texts.ts';
import { rpc } from '../lib/rpc.ts';
import { toastError } from '../lib/toasts.ts';

export function Instructions({ agentId, view, editAgent, editCompany, reload }: {
  agentId: string; view: PromptView; editAgent: boolean; editCompany: boolean; reload: () => Promise<unknown>;
}) {
  const [scope, setScope] = useState<'agent' | 'company'>(view.agentInstructions ? 'agent' : 'company');
  const personal = scope === 'agent';
  const block = personal ? view.agentInstructions : view.instructions;
  const [draft, setDraft] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [reset, setReset] = useState(false);
  const save = async (value: string | null) => {
    setBusy(true);
    try {
      if (personal) await rpc.call('agents.setText', { agentId, id: 'instructions', text: value });
      else await rpc.call('texts.setCompany', { id: 'instructions', text: value });
      await reload();
      setDraft(undefined);
      setReset(false);
    } catch (error) { toastError(error, 'Could not save the instructions'); }
    finally { setBusy(false); }
  };
  const write = (personal ? editAgent : editCompany) && block?.levels.includes(scope);
  const dirty = draft !== undefined && draft !== block?.text;
  return (
    <div class="profile-text">
      {block && <>
        <h3>Instructions template</h3>
        {view.agentInstructions && <div class="instruction-actions">
          <label><input type="radio" name={'instruction-scope-' + agentId} checked={personal} disabled={busy || dirty}
            onChange={() => { setScope('agent'); setDraft(undefined); setReset(false); }} /> This agent only</label>
          <label><input type="radio" name={'instruction-scope-' + agentId} checked={!personal} disabled={busy || dirty}
            onChange={() => { setScope('company'); setDraft(undefined); setReset(false); }} /> Company default</label>
        </div>}
        <p class="profile-why">{personal
          ? block.level === 'agent' ? 'This agent has a separate template.' : 'This agent follows the ' + (block.level === 'company' ? 'company' : 'Autark') + ' default. Saving creates a separate template.'
          : 'Changes apply to agents without a working template of their own.' + (view.agentInstructions?.level === 'agent' && !view.agentInstructions.problem ? ' This agent has its own, so its preview won’t change.' : '')}</p>
        <p class="profile-why">Change a heading, move a placeholder or replace it with your own words. Use each of {'{{identity}}, {{me}}, {{how}}, {{company-page}}'} once at most. Each brings in the current text without its heading.</p>
        <textarea class="input inline" aria-label="Instructions template" readOnly={!write || busy} rows={11} maxLength={65536}
          value={draft ?? block.text} onInput={(event) => { setDraft(event.currentTarget.value); setReset(false); }} />
        {!(draft ?? block.text).trim() && <p class="profile-preview">An empty template removes all standing instructions for {personal ? 'this agent' : 'agents using the company default'}.</p>}
        {block.problem && <p role="alert" class="profile-preview">{block.problem}</p>}
        <p class="profile-why">File: {personal && 'agents/' + agentId + '/'}prompts/instructions.md. Add {'{{file:my-notes.md}}'} to include prompts/includes/my-notes.md from the company as plain text. This changes neither tools nor permissions.</p>
        {write && <div class="instruction-actions">
          {dirty ? <>
            <button type="button" class="text-button" disabled={busy} onClick={() => void save(draft)}>{personal ? 'Save for this agent only' : 'Save company default'}</button>
            <button type="button" class="text-button" disabled={busy} onClick={() => setDraft(undefined)}>Discard</button>
          </> : block.level === scope && <>
            <button type="button" class="text-button" disabled={busy} onClick={() => reset ? void save(null) : setReset(true)}>
              {personal ? (reset ? 'Delete this agent’s template' : 'Use inherited template') : (reset ? 'Delete company template' : 'Restore Autark default')}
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
