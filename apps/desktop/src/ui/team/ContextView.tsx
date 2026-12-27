// An agent's context as its model has it (CEO 15.12. to 23.12.2026: "wirklich den kompletten Kontext … genauso wie es in der CLI
// ist"): the one redacted snapshot (agents.context) as one running text, whole, every part under the name it has in the request
// (context-text.ts wholeText). Over it lies an overlay that reads only what stands in that text (context-text.ts overlay): a
// slight tint per kind, and one folded row for a tool, a call, its result and thinking that a click opens – "Expand all" opens
// every one, so the messages stay readable. What the overlay does not know stands there as plain text: nothing can be missing.
// A tool's row is its name, whole, and under it how its description starts; the models' table stands as a card each, and in
// the skills' list each name is bold (CEO 25.12.2026, reading it on the phone).
// Beside it a rail that finds a part (ContextRail.tsx), above it the same text as a file, or the pure JSON (context-file.ts).
// Shown in the chat's side panel (chat/ChatContext.tsx; a sheet on the phone) and on the agent's Activity page, never in a
// pop-up. A long context stays light because what is off screen or folded is not laid out (activity.css content-visibility,
// with the height its text will take).
// Owns: drawing the text and its folds. Never: fetches anything but agents.context, reads a local file, orders or leaves out a part.

import { useMemo, useRef, useState } from 'preact/hooks';
import type { ContextPart } from '../../shared/api/methods.ts';
import { contextFile, contextJson, contextTokens, liveSections, overlay, wholeText, type ContextArea, type ContextBlock, type LiveRange, type ModelTable } from '../../shared/text/context-text.ts';
import { fullDate } from '../lib/format.ts';
import { toastError } from '../lib/toasts.ts';
import { Button, Spinner } from '../lib/ui.tsx';
import { ContextRail } from './ContextRail.tsx';
import { copyContextFile, type ContextFileType } from './context-file.ts';
import { blockKeys, foldRows, railKind, rowsOf, skillNames, textParts, textRows } from './context-pieces.ts';
import { useModelRequest } from './use-model-request.ts';

const count = (value: number): string => value.toLocaleString('en');

/** A models table as a card per model, each cell under its column's name: on a phone its "|" rows can't be read. */
function Models({ table, inside }: { table: ModelTable; inside?: string }) {
  return (
    <ul class="ctx-models" data-in={inside}>
      {table.rows.map(([name, ...cells], i) => (
        <li key={i}><strong>{name}</strong>{cells.map((cell, column) => <span key={column}><small>{table.columns[column + 1]}</small> {cell}</span>)}</li>
      ))}
    </ul>
  );
}

/** A part's text as textParts cuts it. `cuts`: the parts the rail jumps to; `data-in` tells it which of them a piece stands in. */
function Text({ text, cuts }: { text: string; cuts?: LiveRange[] }) {
  const parts = useMemo(() => textParts(text, cuts), [text, cuts]);
  return (
    <div class="ctx-text">
      {parts.map((part, i) => (part.table
        ? <Models key={i} table={part.table} inside={part.inside} />
        : (
          <div key={i} class="ctx-piece" data-section={part.section} data-in={part.inside} style={part.rows}>
            {part.inside === 'skills' ? skillNames(part.text).map((bit, nth) => (nth % 2 ? <strong key={nth}>{bit}</strong> : bit)) : part.text}
          </div>
        )))}
    </div>
  );
}

/** Expand all's state: every fold open or closed, and how often it was pressed – a press outranks what was opened by hand before it. */
interface Folding { all: boolean; round: number }

/** `area`: the first part of an area, `stop`: a marked one – where the rail jumps to; `cuts`: the parts of the live block in it. */
interface Marked { block: ContextBlock; area?: ContextArea; stop?: number; cuts?: LiveRange[]; folding: Folding }

/**
 * A tool, a call, a result or thinking: one row with its name and line; opened, its head line and whole text. Open is worked out in the
 * render, so Expand all opens every one in the same render as its label (20.12.2026: an effect that copied it into the state
 * opened them a frame later) and keeps the nodes the rail marks (a remount left it on stale ones).
 */
function Fold({ block, area, stop, cuts, folding }: Marked) {
  const [hand, setHand] = useState<{ round: number; open: boolean } | null>(null);
  const open = hand?.round === folding.round ? hand.open : folding.all;
  const rows = useMemo(() => rowsOf((columns) => (open ? textRows(block.head, columns) + textRows(block.body, columns) : foldRows(block.kind, block.line!, columns))), [open, block]);
  return (
    <details class={`ctx-block ctx-fold ${block.kind}`} data-area={area} data-stop={stop} data-holds={cuts?.map((cut) => cut.name).join(' ')} open={open} style={rows}
      onToggle={(event) => {
        // The toggle the open attribute itself caused changes nothing; only a click keeps its own state.
        const now = (event.currentTarget as HTMLDetailsElement).open;
        if (now !== open) setHand({ round: folding.round, open: now });
      }}>
      <summary class={`ctx-title${block.failed ? ' failed' : ''}`}>
        {open ? <span>{block.head}</span> : <><span class="ctx-name">{block.name}</span><span class="ctx-line">{block.line}</span></>}
      </summary>
      {open && block.body && <Text text={block.body} cuts={cuts} />}
    </details>
  );
}

/** One piece as it stands in the text. */
function Block(marked: Marked) {
  const { block, area, stop, cuts, folding } = marked;
  const { kind, head, body, line } = block;
  const folded = line !== undefined;
  const rows = useMemo(() => rowsOf((columns) => (folded ? 0 : (head ? textRows(head, columns) : 0) + (body ? textRows(body, columns) : 0))), [folded, head, body]);
  if (folded) return <Fold {...marked} />;
  return (
    <div class={`ctx-block ${kind}`} data-area={area} data-stop={stop} style={rows}>
      {head && <div class={`ctx-title${block.failed ? ' failed' : ''}`}>{block.name && <strong class="ctx-mine">{block.name}</strong>}{head}</div>}
      {body && <Text text={body} cuts={cuts} />}
    </div>
  );
}

function Context({ part }: { part: ContextPart }) {
  const root = useRef<HTMLElement>(null);
  const [busy, setBusy] = useState<ContextFileType | null>(null);
  const [folding, setFolding] = useState<Folding>({ all: false, round: 0 });
  const text = useMemo(() => wholeText(part.text), [part.text]);
  const shown = useMemo(() => overlay(text), [text]);
  const folds = useMemo(() => shown.some((block) => block.line !== undefined), [shown]);
  const stops = useMemo(() => shown.filter(railKind), [shown]);
  const sections = useMemo(() => liveSections(shown), [shown]);
  const tools = useMemo(() => shown.reduce((sum, block) => sum + (block.tools ?? 0), 0), [shown]);
  const areas = useMemo(() => [...new Set(shown.flatMap((block) => block.area ?? []))], [shown]);
  const head = `${part.modelName || part.model} · ${part.engine} · ${fullDate(part.at)}`;
  const size = `about ${count(contextTokens(part.text))} tokens`;
  const copy = async (type: ContextFileType) => {
    setBusy(type);
    try {
      const file = type === 'json' ? contextJson(part.text) : contextFile(`${head}\n${size}, secrets masked`, text);
      if (file === undefined) throw new Error('This request was too long to keep whole, so there is no JSON of it. Copy as file has the end of it.');
      await copyContextFile(file, part.at, type);
    } catch (error) { toastError(error, 'Could not copy the file'); } finally { setBusy(null); }
  };
  // The rail moves with every scroll; the blocks are drawn once per snapshot (and once for Expand all).
  const cuts = useMemo(() => {
    const byBlock = new Map<number, LiveRange[]>();
    for (const section of sections) for (const range of [section, ...(section.more ?? [])]) {
      const group = byBlock.get(range.block) ?? [];
      group.push(range);
      byBlock.set(range.block, group);
    }
    return byBlock;
  }, [sections]);
  const body = useMemo(() => {
    const keys = blockKeys(shown);
    let stop = 0;
    return shown.map((block, i) => (
      <Block key={keys[i]} block={block} area={block.area === shown[i - 1]?.area ? undefined : block.area} stop={railKind(block) ? stop++ : undefined} cuts={cuts.get(i)} folding={folding} />
    ));
  }, [shown, cuts, folding]);
  return (
    <section class="activity-context" ref={root}>
      <header class="ctx-head">
        <div><strong>{head}</strong><small>{size} · secrets masked{part.cut && ' · shortened, it is too long to keep whole'}</small></div>
        {folds && (
          <Button aria-pressed={folding.all} onClick={() => setFolding({ all: !folding.all, round: folding.round + 1 })}>
            {folding.all ? 'Collapse all' : 'Expand all'}
          </Button>
        )}
        <Button icon="copy" busy={busy === 'txt'} disabled={busy !== null} onClick={() => void copy('txt')}>Copy as file</Button>
        <Button icon="copy" busy={busy === 'json'} disabled={busy !== null} onClick={() => void copy('json')}>Copy as JSON</Button>
      </header>
      <div class="ctx-grid">
        <div class="ctx-blocks">{body}</div>
        <ContextRail root={root} areas={areas} sections={sections} tools={tools} stops={stops} />
      </div>
    </section>
  );
}

export function ContextView({ agentId }: { agentId: string }) {
  const view = useModelRequest(agentId);
  if (!view) return <div class="run-loading"><Spinner size={16} /></div>;
  if (!view.part) return <p class="profile-preview">{view.error ?? 'Nothing sent yet. The context shows here once this agent works.'}</p>;
  return <>{view.error && <p class="profile-preview" role="status">This is the text from before. {view.error}</p>}<Context part={view.part} /></>;
}
