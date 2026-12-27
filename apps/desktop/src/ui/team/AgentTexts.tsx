// The folded "System prompt" of an agent's page (rebuild order 12.12.): closed, its first sentences; open,
// every text that acts on the agent (its own SYSTEM.md, Autark's "How I work", the company page and copies written
// before), each edited in place where it may be. The raw context lives on the Activity page (AgentActivity.tsx).
// Owns: this fold. Never: decides which texts may be changed (the runtime does).

import { useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import type { PromptView, TextBlock } from '../../shared/api/methods-texts.ts';
import type { Agent } from '../../shared/model/org.ts';
import { MAX_SYSTEM_MD } from '../../shared/model/agent-core.ts';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { useLoad } from '../lib/use-load.ts';
import { toastError } from '../lib/toasts.ts';
import { Icon, Spinner } from '../lib/ui.tsx';
import { Instructions } from './Instructions.tsx';
import { Inline } from './Inline.tsx';
import { preview } from './profile-model.ts';

function Fold(props: { title: string; closed?: ComponentChildren; children: () => ComponentChildren }) {
  const [open, setOpen] = useState(false);
  return (
    <section class="profile-fold profile-divider" aria-label={props.title}>
      <button type="button" class="profile-row" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>{props.title}</span>
        <Icon name={open ? 'caret-up' : 'caret-down'} size={14} class="profile-end" />
      </button>
      {open ? props.children() : props.closed}
    </section>
  );
}

/** Read SYSTEM.md on open, on edits and on reconnects; an answer a newer read passed is ignored. */
function useInstructions(agentId: string) {
  const [read, setRead] = useState<{ id: string; text: string }>();
  useLoad(() => {
    if (!can('agents.instructions')) return;
    let latest = 0;
    let alive = true;
    const load = () => {
      const current = ++latest;
      void rpc.call('agents.instructions', { id: agentId }).then(({ text }) => { if (alive && latest === current) setRead({ id: agentId, text }); }, () => undefined);
    };
    load();
    const off = rpc.on('agentCore.changed', (event) => { if (event.agentId === agentId) load(); });
    return () => { alive = false; off(); };
  }, [agentId]);
  return { text: read?.id === agentId ? read.text : undefined, set: (text: string) => setRead({ id: agentId, text }) };
}

export function SystemPrompt(props: { agent: Agent; editable: boolean }) {
  const { agent, editable } = props;
  const instructions = useInstructions(agent.id);
  if (instructions.text === undefined) return null;
  const saveInstructions = async (text: string) => {
    try { await rpc.call('agents.update', { id: agent.id, patch: { instructions: text } }); instructions.set(text); } catch (error) { toastError(error, 'Could not save'); }
  };
  return (
    <Fold title="System prompt" closed={<p class="profile-preview">{preview(instructions.text)}</p>}>
      {() => can('agents.prompt')
        ? <Texts key={agent.id} agentId={agent.id} editable={editable} />
        : <Inline label="Instructions" rows={12} maxLength={MAX_SYSTEM_MD} readOnly={!editable} value={instructions.text!} save={saveInstructions} />}
    </Fold>
  );
}

/** Every text that acts on the agent, in prompt order: who it is, how it works, the company page, own copies from before. */
function Texts({ agentId, editable }: { agentId: string; editable: boolean }) {
  const [view, setView] = useState<PromptView>();
  const load = () => rpc.call('agents.prompt', { agentId }).then(setView, (error) => toastError(error, 'Could not read the prompt'));
  useLoad(() => { void load(); }, [agentId]);
  if (!view) return <Spinner />;
  // Autark's own text is only read here; a company-wide text (company-how) is written for the whole company.
  const scope = (block: TextBlock) => block.levels.includes('agent') ? 'agent' : block.levels.includes('company') ? 'company' : undefined;
  const mayEdit = (block: TextBlock) => editable && (scope(block) === 'agent' ? can('agents.setText') : scope(block) === 'company' && can('texts.setCompany'));
  const save = async (block: TextBlock, text: string | null) => {
    try {
      if (scope(block) === 'company') await rpc.call('texts.setCompany', { id: block.id, text });
      else await rpc.call('agents.setText', { agentId, id: block.id, text });
      await load();
    } catch (error) { toastError(error, 'Could not save the text'); }
  };
  return (
    <>
      <Instructions agentId={agentId} view={view} editAgent={editable && can('agents.setText')} editCompany={editable && can('texts.setCompany')} reload={load} />
      {view.blocks.map((block) => (
        <div key={block.id} class="profile-text">
          <h3>
            <span>{block.title}{scope(block) === 'company' && ' · whole company'}</span>
            {mayEdit(block) && block.level === scope(block) && block.standard !== '' && <button type="button" class="text-button" onClick={() => { void save(block, null); }}>Reset</button>}
          </h3>
          <Inline label={block.title} rows={block.id === 'system' || block.id === 'how' ? 12 : 4} readOnly={!mayEdit(block)}
            value={block.text} save={(text) => save(block, text)} />
        </div>
      ))}
    </>
  );
}

