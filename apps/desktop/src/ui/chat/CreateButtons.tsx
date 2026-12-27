// The top of Chats on desktop and phone, and the New agent row in Settings › Team.
// Owns: the two short forms. Never: invents a second default 1:1 (direct.ts), or creates a meeting.
import { useLayoutEffect, useState } from 'preact/hooks';
import { chatRecipients, Invitees } from '../lib/Invitees.tsx';
import { Panel, PanelActions } from '../lib/panel.tsx';
import { go } from '../lib/router.ts';
import { rpc } from '../lib/rpc.ts';
import { allAgents, upsertById, upsertChat } from '../lib/store.ts';
import { Icon } from '../lib/ui.tsx';
import { creationAllowed } from '../shell/gates.ts';
import { openDirect } from './direct.ts';

type Kind = 'chat' | 'agent';

export function CreateButtons() {
  const [open, setOpen] = useState<Kind | null>(null);
  const chat = creationAllowed('chat');
  const agent = creationAllowed('agent');
  if (!chat && !agent) return null;
  return (
    <div class="create-buttons">
      {chat && <button type="button" class="button secondary" onClick={() => setOpen('chat')}><Icon name="plus" size={16} />New chat</button>}
      {agent && <button type="button" class="button secondary" onClick={() => setOpen('agent')}><Icon name="user-plus" size={16} />New agent</button>}
      {open && (open === 'chat' ? chat : agent) && <CreateForm key={open} kind={open} close={() => setOpen(null)} />}
    </div>
  );
}

/** The same form in Settings › Team, as a row like "Add a person" beside it. */
export function NewAgentRow() {
  const [open, setOpen] = useState(false);
  if (!creationAllowed('agent')) return null;
  return (
    <>
      <button type="button" class="team-row team-add" onClick={() => setOpen(true)}>
        <span class="team-add-icon" aria-hidden="true"><Icon name="user-plus" size={18} /></span>
        <span class="team-row-text">
          <span class="team-row-name"><span class="row-title">New agent</span></span>
          <span class="row-preview">Give it a name and a role</span>
        </span>
      </button>
      {open && <CreateForm kind="agent" close={() => setOpen(false)} />}
    </>
  );
}

function CreateForm({ kind, close }: { kind: Kind; close: () => void }) {
  const hire = kind === 'agent';
  const [name, setName] = useState('');
  const [role, setRole] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const stale = !hire && !chatRecipients(picked);
  const ready = hire ? !!name.trim() : picked.length > 0 && !stale;
  useLayoutEffect(() => {
    if (!stale || busy) return;
    setPicked([]);
    setProblem('Someone is no longer available. Choose again.');
  }, [stale, busy]);
  const toggle = (id: string) => {
    setProblem('');
    setPicked((ids) => ids.includes(id) ? ids.filter((one) => one !== id) : [...ids, id]);
  };
  const create = async () => {
    if (!ready || busy) return;
    // The directory may have changed since the last render.
    const recipients = chatRecipients(picked);
    if (!recipients) return;
    setBusy(true);
    setProblem('');
    try {
      if (hire) {
        const agent = await rpc.call('agents.create', { name: name.trim(), role: role.trim() });
        upsertById(allAgents, agent);
        close(); // the hire succeeded even if the chat cannot open; never offer to hire twice
        if (!await openDirect(agent.id)) go.agent(agent.id);
      } else {
        const chat = await rpc.call('chats.create', { title: name.trim(), ...recipients });
        const summary = await rpc.call('chats.get', { id: chat.id }).catch(() => null);
        if (summary) upsertChat(summary);
        close();
        go.chat(chat.id);
      }
    } catch (error) {
      setProblem(error instanceof Error ? error.message : hire ? 'Could not create the agent' : 'Could not create the chat');
      setBusy(false);
    }
  };
  return (
    <Panel open onClose={close} title={hire ? 'New agent' : 'New chat'}>
      <form class="create-form" id="create-form" onSubmit={(event) => { event.preventDefault(); void create(); }}>
        <label class="field-label" for="create-name">{hire ? 'Name' : 'Chat name (optional)'}</label>
        <input id="create-name" class="input" autoFocus maxLength={hire ? 80 : 120} value={name} onInput={(event) => setName(event.currentTarget.value)} />
        {hire ? <>
          <label class="field-label" for="create-role">Role (optional)</label>
          <input id="create-role" class="input" maxLength={80} value={role} onInput={(event) => setRole(event.currentTarget.value)} />
        </> : <Invitees chat picked={picked} onToggle={toggle} />}
        <PanelActions message={problem}>
          <button type="button" class="button secondary" onClick={close}>Cancel</button>
          <button type="submit" form="create-form" class="button primary" disabled={!ready || busy}>{hire ? 'Create agent' : 'Start chat'}</button>
        </PanelActions>
      </form>
    </Panel>
  );
}
