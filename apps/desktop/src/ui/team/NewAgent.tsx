// The "New agent" row of Settings › Team and its short form: a name, a role, then the new hire's 1:1 opens.
// Owns: this form. Never: invents a second default 1:1 (chat/direct.ts).
import { useState } from 'preact/hooks';
import { openDirect } from '../chat/direct.ts';
import { Panel, PanelActions } from '../lib/panel.tsx';
import { go } from '../lib/router.ts';
import { rpc } from '../lib/rpc.ts';
import { allAgents, upsertById } from '../lib/store.ts';
import { Icon } from '../lib/ui.tsx';
import { hireAllowed } from '../shell/gates.ts';

/** A row like "Add a person" beside it. */
export function NewAgentRow() {
  const [open, setOpen] = useState(false);
  if (!hireAllowed()) return null;
  return (
    <>
      <button type="button" class="team-row team-add" onClick={() => setOpen(true)}>
        <span class="team-add-icon" aria-hidden="true"><Icon name="user-plus" size={18} /></span>
        <span class="team-row-text">
          <span class="team-row-name"><span class="row-title">New agent</span></span>
          <span class="row-preview">Give it a name and a role</span>
        </span>
      </button>
      {open && <NewAgentForm close={() => setOpen(false)} />}
    </>
  );
}

function NewAgentForm({ close }: { close: () => void }) {
  const [name, setName] = useState('');
  const [role, setRole] = useState('');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const ready = !!name.trim();
  const create = async () => {
    if (!ready || busy) return;
    setBusy(true);
    setProblem('');
    try {
      const agent = await rpc.call('agents.create', { name: name.trim(), role: role.trim() });
      upsertById(allAgents, agent);
      close(); // the hire succeeded even if the chat cannot open; never offer to hire twice
      if (!await openDirect(agent.id)) go.agent(agent.id);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'Could not create the agent');
      setBusy(false);
    }
  };
  return (
    <Panel open onClose={close} title="New agent">
      <form class="create-form" id="create-form" onSubmit={(event) => { event.preventDefault(); void create(); }}>
        <label class="field-label" for="create-name">Name</label>
        <input id="create-name" class="input" autoFocus maxLength={80} value={name} onInput={(event) => setName(event.currentTarget.value)} />
        <label class="field-label" for="create-role">Role (optional)</label>
        <input id="create-role" class="input" maxLength={80} value={role} onInput={(event) => setRole(event.currentTarget.value)} />
        <PanelActions message={problem}>
          <button type="button" class="button secondary" onClick={close}>Cancel</button>
          <button type="submit" form="create-form" class="button primary" disabled={!ready || busy}>Create agent</button>
        </PanelActions>
      </form>
    </Panel>
  );
}
