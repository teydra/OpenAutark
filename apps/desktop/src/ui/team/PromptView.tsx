// An agent's whole system prompt (#/team/<agentId>/prompt, "Open" in its page's System prompt section; owner 02.12.2026:
// "da ist der volle Systemprompt … und man kann das pro Agent speziell einstellen"). Top to bottom: what the agent reads,
// part by part (collapsed cards, the first open); the texts that can be changed for this agent – each with its level
// (Autark standard / Company / Only this agent), its own copy saved here and "back" to the company's text; the
// placeholders and what they stand for. A text the agent may not copy shows read-only with a link to the page that changes it.
// Owns: the page. Never: decides which copy stands (the runtime – agents.prompt) or edits a company text here.

import { useState } from 'preact/hooks';
import type { PromptView as Prompt, TextBlock } from '../../shared/api/methods-texts.ts';
import { Header, backCell } from '../lib/header.tsx';
import { useContextMenu } from '../lib/context-menu.tsx';
import { keptPage } from '../lib/kept-page.ts';
import { rpc } from '../lib/rpc.ts';
import { go } from '../lib/router.ts';
import { can } from '../lib/session.ts';
import { EmptyState, Icon, Spinner } from '../lib/ui.tsx';
import { phoneFeedbackCells } from '../feedback/cell.tsx';
import { act, useAsync } from '../settings/controls.tsx';
import { TextEditor } from '../settings/ai-text-edit.tsx';
import { levelBadge, settingsPageOf, standardSource } from '../settings/ai-texts.ts';
import { useAgent } from './AgentView.tsx';
import { TitleMenu } from './TitleMenu.tsx';
import { agentMenu } from './menus.ts';

function PartCard(props: { title: string; text: string; open: boolean }) {
  const [open, setOpen] = useState(props.open);
  return (
    <div class="prompt-card">
      <button type="button" class="prompt-card-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name={open ? 'caret-down' : 'caret-right'} size={12} />
        <span>{props.title}</span>
      </button>
      {open && <pre class="prompt-pre">{props.text}</pre>}
    </div>
  );
}

function BlockCard(props: { agentId: string; name: string; block: TextBlock; onSaved: () => Promise<void> }) {
  const { block, name } = props;
  const mayCopy = block.levels.includes('agent') && can('agents.setText');
  const save = async (text: string | null) => {
    const saved = await act(() => rpc.call('agents.setText', { agentId: props.agentId, id: block.id, text }), 'Could not save the text');
    if (saved) await props.onSaved();
    return Boolean(saved);
  };
  const badge = block.id === 'human' ? 'From you' : levelBadge(block.level, name);
  const page = settingsPageOf(block.id);
  return (
    <div class="prompt-card prompt-block">
      <div class="prompt-block-head">
        <span class="prompt-block-title">{block.title}</span>
        <span class={`prompt-badge ${block.level}`}>{badge}</span>
      </div>
      {block.level === 'standard' && block.from && <small class="prompt-source">{standardSource(block)}</small>}
      <TextEditor id={block.id} text={block.text} editable={mayCopy} rows={block.id === 'how' ? 14 : 6} label={block.title}
        saveLabel={`Save for ${name}`}
        backLabel={block.level === 'agent' && block.id !== 'system' && block.id !== 'human' ? "Back to the company's text" : undefined}
        onSave={save} />
      {!block.levels.includes('agent') && (
        <small class="prompt-source">
          Changed for the whole team in <button type="button" class="text-button" onClick={() => go.settings(page)}>{page === 'security' ? 'Settings › Security' : 'Settings › AI'}</button>
        </small>
      )}
    </div>
  );
}

function Body(props: { agentId: string; name: string }) {
  const prompt = useAsync<Prompt>(() => rpc.call('agents.prompt', { agentId: props.agentId }), [props.agentId]);
  const view = prompt.data;
  if (!view) return prompt.error ? <EmptyState>{prompt.error}</EmptyState> : <Spinner />;
  const reload = async () => { await prompt.reload(); };
  const values = Object.entries(view.values).filter(([, value]) => value);
  return (
    <>
      <section class="agent-section" aria-label="What it reads">
        <h3 class="agent-section-title">{`What ${props.name} reads`}</h3>
        {view.parts.map((part, index) => <PartCard key={part.name} title={part.title} text={part.text} open={index === 0} />)}
      </section>
      <section class="agent-section" aria-label="Texts you can change">
        <h3 class="agent-section-title">{`Texts you can change for ${props.name}`}</h3>
        {view.blocks.map((block) => <BlockCard key={block.id} agentId={props.agentId} name={props.name} block={block} onSaved={reload} />)}
      </section>
      {values.length > 0 && (
        <section class="agent-section" aria-label="Placeholders">
          <h3 class="agent-section-title">Placeholders</h3>
          <dl class="prompt-values">
            {values.map(([key, value]) => <div key={key}><dt>{`{{${key}}}`}</dt><dd>{value}</dd></div>)}
          </dl>
        </section>
      )}
    </>
  );
}

export function PromptView(props: { agentId: string }) {
  const { agentId } = props;
  const { agent, missing } = useAgent(agentId);
  const menu = useContextMenu(() => (agent ? agentMenu(agent) : []));
  const back = backCell(() => go.agent(agentId));
  if (!agent) {
    return (
      <div class="agent-view">
        <Header zone="main" class="agent-header" lead={back} title="" cells={phoneFeedbackCells()} />
        <div class="agent-scroll"><div class="agent-column">{missing ? <EmptyState>This agent no longer exists.</EmptyState> : <Spinner />}</div></div>
      </div>
    );
  }
  return (
    <div class="agent-view">
      <Header zone="main" class="agent-header" lead={back} title={<TitleMenu name={`System prompt – ${agent.name}`} sections={() => agentMenu(agent)} />} cells={phoneFeedbackCells()} />
      <div class="agent-scroll" {...keptPage}>
        <div class="agent-column" {...menu}>
          <button type="button" class="text-button prompt-back" onClick={() => go.agent(agentId)}>{`← Back to ${agent.name}`}</button>
          <Body agentId={agentId} name={agent.name} />
        </div>
      </div>
    </div>
  );
}
