// An agent's context as its model has it (CEO 15.12., 17.12. + 18.12.2026): the one redacted snapshot (agents.context, synced to
// linked PCs, read by phones from the owner PC) as one running text in the order the model reads it – system prompt, tools, then
// the messages with each call and its result –, every part under the name it has in the request and only a slight tint per kind;
// no cards or headings. Nothing is left out (CEO 20.12.2026: "jeden Kontext drin … keine ausgelassen"): the prompt and the
// messages stand whole; a tool, a call, its result and thinking stand as one folded row each – their name and what they do
// or hold – that a click opens, and "Expand all" opens every one, so the messages stay readable. Beside it a rail that finds
// a part (ContextRail.tsx), above it the whole of it as one file, as this text or as the pure JSON (context-file.ts). Shown in
// the chat's side panel (chat/ChatContext.tsx; a sheet on the phone) and on the agent's Activity page, never in a pop-up. A
// long context stays light because what is off screen or folded is not laid out (activity.css content-visibility, with the
// height its text will take).
// Owns: drawing the blocks and their folds. Never: fetches anything but agents.context, reads a local file, orders the parts or guesses what is not recorded.

import { useMemo, useRef, useState } from 'preact/hooks';
import type { ContextPart } from '../../shared/api/methods.ts';
import { contextBlocks, contextFile, contextJson, contextTokens, type ContextArea, type ContextBlock } from '../../shared/text/context-text.ts';
import { fullDate } from '../lib/format.ts';
import { toastError } from '../lib/toasts.ts';
import { Button, Spinner } from '../lib/ui.tsx';
import { ContextRail } from './ContextRail.tsx';
import { copyContextFile, type ContextFileType } from './context-file.ts';
import { blockKeys, textPieces, textRows } from './context-pieces.ts';
import { useModelRequest } from './use-model-request.ts';

const count = (value: number): string => value.toLocaleString('en');
const isMessage = (block: ContextBlock): boolean => block.kind === 'user' || block.kind === 'agent';

/** A part's text in pieces the browser lays out one by one. */
function Text({ text }: { text: string }) {
  const pieces = useMemo(() => textPieces(text).map((piece) => ({ piece, rows: textRows(piece) })), [text]);
  return <div class="ctx-text">{pieces.map((entry, i) => <div key={i} class="ctx-piece" style={{ '--rows': entry.rows }}>{entry.piece}</div>)}</div>;
}

/**
 * A tool, a call, a result or thinking: one row with its name and line; opened, its whole text. `all`: Expand all's state –
 * Block keys a Fold by it, so a change starts every one afresh open or closed in the same render as the button's label
 * (20.12.2026: an effect that copied `all` into the state opened them a frame later, after the label had changed).
 */
function Fold({ block, area, all }: { block: ContextBlock; area?: ContextArea; all: boolean }) {
  const [open, setOpen] = useState(all);
  const rows = useMemo(() => (open ? textRows(block.text) + 1 : 1), [open, block.text]);
  return (
    <details class={`ctx-block ctx-fold ${block.kind}`} data-area={area} open={open} style={{ '--rows': rows }}
      onToggle={(event) => setOpen((event.currentTarget as HTMLDetailsElement).open)}>
      <summary class={`ctx-title${block.ok === false ? ' failed' : ''}`}><span class="ctx-name">{block.title}</span><span class="ctx-line">{block.line}</span></summary>
      {open && <Text text={block.text} />}
    </details>
  );
}

/** One part under its name, as it stands in the text. `area`: the first part of an area, `stop`: a message – where the rail jumps to. */
function Block({ block, area, stop, all }: { block: ContextBlock; area?: ContextArea; stop?: number; all: boolean }) {
  const { kind, text } = block;
  const rows = useMemo(() => textRows(text) + (kind === 'note' ? 0 : 1), [text, kind]);
  if (block.line !== undefined) return <Fold key={all ? 'all' : 'each'} block={block} area={area} all={all} />;
  return (
    <div class={`ctx-block ${kind}`} data-area={area} data-stop={stop} style={{ '--rows': rows }}>
      {kind !== 'note' && <div class={`ctx-title${block.ok === false ? ' failed' : ''}`}>{block.title}</div>}
      <Text text={text} />
    </div>
  );
}

function Context({ part }: { part: ContextPart }) {
  const root = useRef<HTMLElement>(null);
  const [busy, setBusy] = useState<ContextFileType | null>(null);
  const [all, setAll] = useState(false);
  const blocks = useMemo(() => contextBlocks(part.text), [part.text]);
  const folds = useMemo(() => blocks.some((block) => block.line !== undefined), [blocks]);
  const messages = useMemo(() => blocks.filter(isMessage), [blocks]);
  const areas = useMemo(() => [...new Set(blocks.map((block) => block.area))], [blocks]);
  const head = `${part.modelName || part.model} · ${part.engine} · ${fullDate(part.at)}`;
  const size = `about ${count(contextTokens(blocks))} tokens`;
  const copy = async (type: ContextFileType) => {
    setBusy(type);
    try {
      const text = type === 'json' ? contextJson(part.text) : contextFile(`${head}\n${size}, secrets masked`, blocks);
      if (text === undefined) throw new Error('This request was too long to keep whole, so there is no JSON of it. Copy as file has the end of it.');
      await copyContextFile(text, part.at, type);
    } catch (error) { toastError(error, 'Could not copy the file'); } finally { setBusy(null); }
  };
  // The rail moves with every scroll; the blocks are drawn once per snapshot (and once for Expand all).
  const body = useMemo(() => {
    const keys = blockKeys(blocks);
    let stop = 0;
    return blocks.map((block, i) => (
      <Block key={keys[i]} block={block} area={block.area === blocks[i - 1]?.area ? undefined : block.area} stop={isMessage(block) ? stop++ : undefined} all={all} />
    ));
  }, [blocks, all]);
  return (
    <section class="activity-context" ref={root}>
      <header class="ctx-head">
        <div><strong>{head}</strong><small>{size} · secrets masked{part.cut && ' · shortened, it is too long to keep whole'}</small></div>
        {folds && <Button aria-pressed={all} onClick={() => setAll(!all)}>{all ? 'Collapse all' : 'Expand all'}</Button>}
        <Button icon="copy" busy={busy === 'txt'} disabled={busy !== null} onClick={() => void copy('txt')}>Copy as file</Button>
        <Button icon="copy" busy={busy === 'json'} disabled={busy !== null} onClick={() => void copy('json')}>Copy as JSON</Button>
      </header>
      <div class="ctx-grid">
        <div class="ctx-blocks">{body}</div>
        <ContextRail root={root} areas={areas} messages={messages} />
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
