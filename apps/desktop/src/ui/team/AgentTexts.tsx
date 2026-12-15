// The two folded parts of an agent's page (rebuild order 12.12.; CEO 15.12.): "System prompt" – closed, its first sentences; open,
// every text that acts on the agent (the team's standard, the company's lines, its own SYSTEM.md, language, HUMAN.md and the
// Trust AI agreements), each edited in place where it may be – and "Context" – the raw context, exactly as it goes to the model, read when opened.
// Owns: these two folds. Never: decides which texts may be changed (the runtime does).

import { useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import type { ContextPart } from '../../shared/api/methods.ts';
import type { PromptView, TextBlock } from '../../shared/api/methods-texts.ts';
import type { Agent } from '../../shared/model/org.ts';
import { MAX_SYSTEM_MD } from '../../shared/model/agent-core.ts';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { useLoad } from '../lib/use-load.ts';
import { toastError } from '../lib/toasts.ts';
import { Icon, Spinner } from '../lib/ui.tsx';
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
        ? <Texts agentId={agent.id} editable={editable} />
        : <Inline label="Instructions" rows={12} maxLength={MAX_SYSTEM_MD} readOnly={!editable} value={instructions.text!} save={saveInstructions} />}
    </Fold>
  );
}

/** Every text that acts on the agent, in prompt order: the team's standard, the company's own lines, the agent's own texts. */
function Texts({ agentId, editable }: { agentId: string; editable: boolean }) {
  const [view, setView] = useState<PromptView>();
  const load = () => rpc.call('agents.prompt', { agentId }).then(setView, (error) => toastError(error, 'Could not read the prompt'));
  useLoad(() => { void load(); }, [agentId]);
  if (!view) return <Spinner />;
  // An agent's own copy where the text has one; a company-wide text (company-how) is written for the whole company.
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

export function RawContext({ agentId }: { agentId: string }) {
  if (!can('agents.context')) return null;
  return <Fold title="Context">{() => <ContextParts agentId={agentId} />}</Fold>;
}

function ContextParts({ agentId }: { agentId: string }) {
  const [parts, setParts] = useState<ContextPart[]>();
  useLoad(() => {
    void rpc.call('agents.context', { id: agentId }).then((result) => setParts(result.parts), (error) => toastError(error, 'Could not read the context'));
  }, [agentId]);
  if (!parts) return <Spinner />;
  if (!parts.length) return <p class="profile-preview">Nothing recorded on this PC yet.</p>;
  return (
    <>
      {parts.map((part) => (
        <div key={part.title} class="profile-text">
          <h3>
            <span>{part.title}{part.cut && ' (end only)'}</span>
            <button type="button" class="text-button" onClick={() => { void navigator.clipboard.writeText(part.text); }}>Copy</button>
          </h3>
          <small class="profile-file">{part.file}</small>
          <pre class="profile-raw">{part.text}</pre>
        </div>
      ))}
    </>
  );
}
