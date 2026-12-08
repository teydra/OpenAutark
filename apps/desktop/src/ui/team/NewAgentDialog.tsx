// Team › Add › Agent: a role, optional name, and (in the local desktop app) optional home folder.
// Owns: the hire dialog. Never: reads project files or hires any other way than agents.create.

import { useEffect, useRef, useState } from 'preact/hooks';
import { Button, Dialog } from '../lib/ui.tsx';
import { allAgents, upsertById } from '../lib/store.ts';
import { rpc } from '../lib/rpc.ts';
import { go } from '../lib/router.ts';
import { toastError } from '../lib/toasts.ts';
import { bridge } from '../lib/platform.ts';
import { isOwner } from '../lib/session.ts';
import type { AgentFolderChoice } from '../../shared/api/desktop.ts';

export function NewAgentDialog(props: { open: boolean; onClose: () => void }) {
  const [name, setName] = useState('');
  const [role, setRole] = useState('');
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const [folder, setFolder] = useState<AgentFolderChoice>();
  const pickFolder = isOwner() ? bridge?.files.pickFolder : undefined;
  const roleField = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!props.open) return;
    setName(''); setRole(''); setFolder(undefined);
    requestAnimationFrame(() => roleField.current?.focus({ preventScroll: true }));
  }, [props.open]);

  const chooseFolder = async () => {
    if (!pickFolder || picking || busy) return;
    setPicking(true);
    try {
      const choice = await pickFolder('agent-home');
      if (!choice) return;
      setName((current) => !current.trim() || current === folder?.name ? choice.name : current);
      setRole((current) => !current.trim() || current === folder?.role ? choice.role : current);
      setFolder(choice);
    } catch (error) {
      toastError(error, 'Could not choose a home folder');
    } finally {
      setPicking(false);
    }
  };
  const removeFolder = () => {
    if (name === folder?.name) setName('');
    if (role === folder?.role) setRole('');
    setFolder(undefined);
  };
  const close = () => { if (!picking && !busy) props.onClose(); };
  const canCreate = !busy && !picking && role.trim().length > 0;
  const create = async () => {
    if (!canCreate) return;
    setBusy(true);
    try {
      const agent = await rpc.call('agents.create', {
        role: role.trim(), ...(name.trim() ? { name: name.trim() } : {}), ...(folder ? { home: folder.home } : {}),
      });
      upsertById(allAgents, agent);
      props.onClose();
      go.agent(agent.id);
    } catch (err) {
      toastError(err, 'Agent could not be created');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={props.open} onClose={close} title="New agent" width={440} class="new-agent">
      <label class="field-label" for="new-agent-role">Role</label>
      <input ref={roleField} id="new-agent-role" class="input" type="text" value={role} maxLength={80} required
        onInput={(event) => setRole((event.currentTarget as HTMLInputElement).value)} />
      <label class="field-label" for="new-agent-name">Name</label>
      <input id="new-agent-name" class="input" type="text" value={name} maxLength={80} placeholder="Optional"
        onInput={(event) => setName((event.currentTarget as HTMLInputElement).value)}
        onKeyDown={(event) => { if (event.key === 'Enter') void create(); }} />
      {pickFolder && <div>
        {folder && <>
          <label class="field-label" for="new-agent-home">Home folder</label>
          <input id="new-agent-home" class="input" type="text" readOnly value={folder.home} title={folder.home} />
        </>}
        <Button variant="secondary" disabled={picking || busy} onClick={() => void chooseFolder()}>{folder ? 'Change folder…' : 'Home folder…'}</Button>
        {folder && <Button variant="ghost" disabled={picking || busy} onClick={removeFolder}>Remove folder</Button>}
      </div>}
      <div class="dialog-actions">
        <Button variant="secondary" disabled={picking || busy} onClick={close}>Cancel</Button>
        <Button variant="primary" busy={busy} disabled={!canCreate} onClick={() => void create()}>Create</Button>
      </div>
    </Dialog>
  );
}
