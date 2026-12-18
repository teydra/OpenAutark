// An agent's context as its model has it (CEO 15.12., 17.12. + 18.12.2026): the one redacted snapshot (agents.context, synced to
// linked PCs, read by phones from the owner PC) as three areas with room between them – the tools, the system prompt, the chat
// with the tool calls and the agent's work between its messages –, a rail beside them to jump along (ContextRail.tsx), and the
// whole of it as one file (context-file.ts). Shown in the chat's side panel (chat/ChatContext.tsx; a sheet on the phone) and on
// the agent's Activity page, never in a pop-up. Long contexts stay light: a fold draws its inside once it opens, a long text
// shows its start until asked, and what is off screen is not laid out (activity.css content-visibility).
// Owns: drawing the blocks. Never: fetches anything but agents.context, reads a local file or guesses what is not recorded.

import type { ComponentChildren } from 'preact';
import { useMemo, useRef, useState } from 'preact/hooks';
import type { ContextPart } from '../../shared/api/methods.ts';
import { AREA_TITLES, contextBlocks, contextFile, contextTokens, type ContextArea, type ContextBlock } from '../../shared/text/context-text.ts';
import { fullDate } from '../lib/format.ts';
import { Icon, type IconName } from '../lib/icons.tsx';
import { toastError } from '../lib/toasts.ts';
import { Button, Spinner } from '../lib/ui.tsx';
import { ContextRail } from './ContextRail.tsx';
import { copyContextFile } from './context-file.ts';
import { blockKeys, textPieces } from './context-pieces.ts';
import { useModelRequest } from './use-model-request.ts';

const AREAS: ContextArea[] = ['tools', 'system', 'chat'];
const SHOWN = 3000; // characters of a long text before "Show all"
const count = (value: number): string => value.toLocaleString('en');

/** A text as the model has it; a long one shows its start first. */
function Text({ text }: { text: string }) {
  const [all, setAll] = useState(false);
  const long = text.length > SHOWN * 1.3;
  const pieces = useMemo(() => textPieces(long && !all ? text.slice(0, SHOWN) : text), [text, all]);
  return (
    <>
      <div class={`ctx-text${long && !all ? ' cut' : ''}`}>{pieces.map((piece, i) => <div key={i} class="ctx-piece">{piece}</div>)}</div>
      {long && <button type="button" class="ctx-more" onClick={() => setAll(!all)}>{all ? 'Show less' : `Show all ${count(text.length)} characters`}</button>}
    </>
  );
}

/** One row that opens; its inside exists only while it is open. */
function Fold(props: { class: string; icon: IconName; title: string; line?: string; failed?: boolean; children: () => ComponentChildren }) {
  const [open, setOpen] = useState(false);
  return (
    <details class={`ctx-fold ${props.class}`} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>
        <Icon name={props.icon} size={14} />
        <span class="ctx-name">{props.title}</span>
        <span class="ctx-line">{props.line}</span>
        {props.failed && <span class="ctx-failed">Failed</span>}
      </summary>
      {open && <div class="ctx-inside">{props.children()}</div>}
    </details>
  );
}

const firstLine = (text: string): string => text.slice(0, 300).trim().replace(/\s+/g, ' ').slice(0, 160);

function ToolInside({ block }: { block: Extract<ContextBlock, { kind: 'tool' }> }) {
  return (
    <>
      {block.text && <Text text={block.text} />}
      {block.args.length > 0 && <>
        <h5>Arguments</h5>
        <ul class="ctx-args">
          {block.args.map((arg) => (
            <li key={arg.name}><code>{arg.name}</code> <small>{[arg.type, arg.required && 'required'].filter(Boolean).join(' · ')}</small>{arg.description && <p>{arg.description}</p>}</li>
          ))}
        </ul>
      </>}
    </>
  );
}

function Block({ block, stop }: { block: ContextBlock; stop?: number }) {
  switch (block.kind) {
    case 'note': return <p class="ctx-note">{block.text}</p>;
    case 'system': return <div class="ctx-system"><Text text={block.text} /></div>;
    case 'tool': return <Fold class="ctx-tool" icon="wrench" title={block.title} line={firstLine(block.text)}>{() => <ToolInside block={block} />}</Fold>;
    case 'work': return <Fold class="ctx-work" icon={block.title === 'Plan' ? 'list-checks' : 'brain'} title={block.title} line={firstLine(block.text)}>{() => <Text text={block.text} />}</Fold>;
    case 'call': return (
      <Fold class="ctx-call" icon="wrench" title={block.title} line={firstLine(block.text)} failed={block.ok === false}>
        {() => <>
          {block.text && <><h5>Arguments</h5><Text text={block.text} /></>}
          <h5>{block.ok === false ? 'Failed' : 'Result'}</h5>
          {block.result ? <Text text={block.result} /> : <p class="ctx-note">{block.result === undefined ? 'No result recorded.' : 'Empty.'}</p>}
        </>}
      </Fold>
    );
    default: return <div class={`ctx-message ${block.kind}`} data-stop={stop}><h5>{block.title}</h5><Text text={block.text} /></div>;
  }
}

function areaLine(area: ContextArea, blocks: ContextBlock[]): string {
  const tools = area === 'tools' ? blocks.filter((block) => block.kind === 'tool').length : 0;
  return [tools > 0 && count(tools), `about ${count(contextTokens(blocks))} tokens`].filter(Boolean).join(' · ');
}

function Context({ part }: { part: ContextPart }) {
  const root = useRef<HTMLElement>(null);
  const [busy, setBusy] = useState(false);
  const blocks = useMemo(() => contextBlocks(part.text), [part.text]);
  const messages = useMemo(() => blocks.filter((block) => block.kind === 'user' || block.kind === 'agent'), [blocks]);
  const areas = useMemo(() => AREAS.map((area) => ({ area, blocks: blocks.filter((block) => block.area === area) })).filter((entry) => entry.blocks.length), [blocks]);
  const head = `${part.modelName || part.model} · ${part.engine} · ${fullDate(part.at)}`;
  const size = `about ${count(contextTokens(blocks))} tokens`;
  const copy = async () => {
    setBusy(true);
    try { await copyContextFile(contextFile(`${head}\n${size}, secrets masked`, blocks), part.at); } catch (error) { toastError(error, 'Could not copy the file'); } finally { setBusy(false); }
  };
  // The rail moves with every scroll; the blocks are drawn once per snapshot.
  const body = useMemo(() => {
    let stop = 0;
    return areas.map((entry) => { const keys = blockKeys(entry.blocks); return (
      <section key={entry.area} class="ctx-area" data-area={entry.area}>
        <h4>{AREA_TITLES[entry.area]} <small>{areaLine(entry.area, entry.blocks)}</small></h4>
        {entry.blocks.map((block, i) => <Block key={keys[i]} block={block} stop={block.kind === 'user' || block.kind === 'agent' ? stop++ : undefined} />)}
      </section>
    ); });
  }, [areas]);
  return (
    <section class="activity-context" ref={root}>
      <header class="ctx-head">
        <div><strong>{head}</strong><small>{size} · secrets masked{part.cut && ' · shortened, it is too long to keep whole'}</small></div>
        <Button icon="copy" busy={busy} onClick={() => void copy()}>Copy as file</Button>
      </header>
      <div class="ctx-grid">
        <div class="ctx-blocks">{body}</div>
        <ContextRail root={root} areas={areas.map((entry) => entry.area)} messages={messages} />
      </div>
    </section>
  );
}

export function ContextView({ agentId }: { agentId: string }) {
  const view = useModelRequest(agentId);
  if (!view) return <div class="run-loading"><Spinner size={16} /></div>;
  if (!view.part) return <p class="profile-preview">{view.error ?? 'Nothing sent yet. The context shows here once this agent works.'}</p>;
  return <Context part={view.part} />;
}
