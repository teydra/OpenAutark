// Existing per-agent text overrides; the runtime determines which blocks may be changed.
// Owns: Profile text override and reset controls. Never: decides which writes the runtime authorizes.
import { useEffect, useRef, useState } from 'preact/hooks';
import type { PromptView as Prompt, TextBlock } from '../../shared/api/methods-texts.ts';
import { rpc } from '../lib/rpc.ts';
import { go } from '../lib/router.ts';
import { can } from '../lib/session.ts';
import { EmptyState, Icon, Spinner } from '../lib/ui.tsx';
import { act, useAsync } from '../settings/controls.tsx';
import { TextEditor } from '../settings/ai-text-edit.tsx';
import { levelBadge, settingsPageOf, standardSource } from '../settings/ai-texts.ts';
import { profileWords } from './profile-words.ts';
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


export function ProfileTextBlocks(props: { agentId: string; name: string; focus?: boolean }) {
  const [open, setOpen] = useState(!!props.focus);
  useEffect(() => { if (props.focus) setOpen(true); }, [props.focus, props.agentId]);
  return <div class="profile-divider">
    <button class="profile-row" type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
      <span>{profileWords().textOverrides}</span>
      <Icon name={open ? 'caret-up' : 'caret-down'} size={14} class="profile-end" />
    </button>
    {open && <TextBlocks {...props} />}
  </div>;
}

function TextBlocks(props: { agentId: string; name: string; focus?: boolean }) {
  const prompt = useAsync<Prompt>(() => rpc.call('agents.prompt', { agentId: props.agentId }), [props.agentId]);
  const heading = useRef<HTMLHeadingElement>(null);
  const loaded = !!prompt.data;
  useEffect(() => {
    if (!props.focus || !loaded || !heading.current) return;
    heading.current.focus({ preventScroll: true });
    heading.current.scrollIntoView({ block: 'start' });
  }, [props.focus, props.agentId, loaded]);
  if (!prompt.data) return prompt.error ? <EmptyState>{prompt.error}</EmptyState> : <Spinner />;
  return <section class="agent-section" aria-label="Texts you can change">
    <h3 class="agent-section-title" ref={heading} tabIndex={-1}>{`Texts you can change for ${props.name}`}</h3>
    {prompt.data.blocks.map((block) => <BlockCard key={block.id} agentId={props.agentId} name={props.name} block={block} onSaved={prompt.reload} />)}
  </section>;
}
