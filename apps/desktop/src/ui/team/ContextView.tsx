// An agent's context as its model has it (CEO 15.12., 17.12. + 18.12.2026): the one redacted snapshot (agents.context, synced to
// linked PCs, read by phones from the owner PC) as one running text in the order the model reads it – system prompt, tools, then
// the messages with each call and its result –, every part under the name it has in the request and only a slight tint per kind;
// no folds, cards or headings. Beside it a rail that finds a part (ContextRail.tsx), above it the whole of it as one file,
// as this text or as the pure JSON (context-file.ts). Shown in the chat's side panel (chat/ChatContext.tsx; a sheet on the phone) and on the agent's Activity
// page, never in a pop-up. Every part is there whole, nothing has to be opened; a long context stays light because what is off
// screen is not laid out (activity.css content-visibility, with the height its text will take).
// Owns: drawing the blocks. Never: fetches anything but agents.context, reads a local file, orders the parts or guesses what is not recorded.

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

/** One part under its name, as it stands in the text. `area`: the first part of an area, `stop`: a message – where the rail jumps to. */
function Block({ block, area, stop }: { block: ContextBlock; area?: ContextArea; stop?: number }) {
  const { kind, text } = block;
  const pieces = useMemo(() => textPieces(text).map((piece) => ({ piece, rows: textRows(piece) })), [text]);
  const rows = pieces.reduce((sum, entry) => sum + entry.rows, 0) + (kind === 'note' ? 0 : 1);
  return (
    <div class={`ctx-block ${kind}`} data-area={area} data-stop={stop} style={{ '--rows': rows }}>
      {kind !== 'note' && <div class={`ctx-title${block.ok === false ? ' failed' : ''}`}>{block.title}</div>}
      <div class="ctx-text">{pieces.map((entry, i) => <div key={i} class="ctx-piece" style={{ '--rows': entry.rows }}>{entry.piece}</div>)}</div>
    </div>
  );
}

function Context({ part }: { part: ContextPart }) {
  const root = useRef<HTMLElement>(null);
  const [busy, setBusy] = useState<ContextFileType | null>(null);
  const blocks = useMemo(() => contextBlocks(part.text), [part.text]);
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
  // The rail moves with every scroll; the blocks are drawn once per snapshot.
  const body = useMemo(() => {
    const keys = blockKeys(blocks);
    let stop = 0;
    return blocks.map((block, i) => (
      <Block key={keys[i]} block={block} area={block.area === blocks[i - 1]?.area ? undefined : block.area} stop={isMessage(block) ? stop++ : undefined} />
    ));
  }, [blocks]);
  return (
    <section class="activity-context" ref={root}>
      <header class="ctx-head">
        <div><strong>{head}</strong><small>{size} · secrets masked{part.cut && ' · shortened, it is too long to keep whole'}</small></div>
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
