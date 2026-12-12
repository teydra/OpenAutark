// Owns: opening and rendering the latest main-lane request. Never: prefetches on the profile or persists request bodies.
// The latest main-lane request, fetched only when the owner opens it.
import { createPortal } from 'preact/compat';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { ContextRead, ContextResult } from '../../shared/api/methods-context.ts';
import { RpcError, rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { Spinner } from '../lib/ui.tsx';
import { contextLanguage, contextWords } from './context-words.ts';

const engines = { anthropic: 'Anthropic API', openai: 'OpenAI API', compatible: 'OpenAI-compatible / Ollama', acp: 'ACP', claude: 'Claude Code', codex: 'Codex', fake: 'Test' };
type Words = typeof contextWords.en;

export function ContextLink({ agentId }: { agentId: string }) {
  const [open, setOpen] = useState(false);
  if (!can('agents.contextInspect')) return null;
  return <>
    <button class="text-button agent-context-link" type="button" onClick={() => setOpen(true)}>{contextWords[contextLanguage()].link}</button>
    {open && <ContextViewer agentId={agentId} onClose={() => setOpen(false)} />}
  </>;
}

export function ContextViewer({ agentId, onClose }: { agentId: string; onClose: () => void }) {
  const lang = contextLanguage();
  const words = contextWords[lang];
  const dialog = useRef<HTMLDialogElement>(null);
  const [summary, setSummary] = useState<ContextResult | null>(null);
  const [reload, setReload] = useState(0);
  const [query, setQuery] = useState('');
  const [matches, setMatches] = useState<number[] | undefined>(undefined);
  const [status, setStatus] = useState('');
  const [problem, setProblem] = useState('');
  const [copying, setCopying] = useState(false);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    const element = dialog.current;
    element?.showModal();
    return () => { live.current = false; element?.close(); };
  }, []);
  useEffect(() => {
    let active = true;
    setSummary(null); setStatus(''); setProblem('');
    rpc.call('agents.contextInspect', { id: agentId }).then((result) => { if (active) setSummary(result); })
      .catch(() => { if (active) setProblem(words.failed); });
    return () => { active = false; };
  }, [agentId, reload, words.failed]);

  const record = summary?.record;
  const revision = summary?.revision;
  const message = (error: unknown) => error instanceof RpcError && error.code === 'conflict' ? words.changed : words.failed;
  useEffect(() => {
    setMatches(undefined);
    if (!query.trim() || !revision || !record?.tokensPerBlock) return;
    let active = true;
    const timer = setTimeout(() => {
      rpc.call('agents.contextInspect', { id: agentId, revision, part: 'search', query }).then((result) => {
        if (active) setMatches(result.matches ?? []);
      }).catch((error: unknown) => { if (active) setProblem(message(error)); });
    }, 140);
    return () => { active = false; clearTimeout(timer); };
  }, [agentId, revision, record, query, words.failed, words.changed]);

  const copy = async () => {
    setCopying(true); setStatus('');
    try {
      const read = async () => {
        let offset: number | undefined = 0;
        const chunks: string[] = [];
        while (offset !== undefined) {
          const page: ContextResult = await rpc.call('agents.contextInspect', { id: agentId, revision, part: 'body', offset });
          if (!live.current) throw new Error('Viewer closed');
          chunks.push(page.chunk ?? '');
          offset = page.nextOffset;
        }
        return chunks.join('');
      };
      // ClipboardItem holds the user gesture on browsers that require one, while the data loads.
      if (navigator.clipboard.write && typeof ClipboardItem !== 'undefined') {
        await navigator.clipboard.write([new ClipboardItem({
          'text/plain': read().then((text) => new Blob([text], { type: 'text/plain' })).catch((error: unknown) => {
            if (live.current) setProblem(message(error));
            throw error;
          }),
        })]);
      } else {
        const text = await read();
        if (live.current) await navigator.clipboard.writeText(text);
      }
      if (live.current) setStatus(words.copied);
    } catch (error) { if (live.current) setStatus(error instanceof RpcError ? message(error) : words.copyFailed); }
    finally { if (live.current) setCopying(false); }
  };

  return createPortal(<dialog ref={dialog} class="context-viewer" aria-label={words.title} onCancel={(event) => { event.preventDefault(); onClose(); }}>
    <header class="context-viewer-toolbar">
      <button type="button" class="context-back" aria-label={words.close} onClick={onClose}>←</button>
      <div class="context-viewer-title">
        <h1>{record ? `${words.labels[record.label]} · ${engines[record.engine]}` : words.title}</h1>
        {record && <small><time dateTime={new Date(record.at).toISOString()}>{new Date(record.at).toLocaleString(lang)}</time> · {words.run} {record.runId}</small>}
      </div>
      {record?.tokensPerBlock && <>
        <input type="search" aria-label={words.search} placeholder={words.search} maxLength={200} value={query} onInput={(event) => setQuery(event.currentTarget.value)} />
        <button type="button" onClick={() => void copy()} disabled={copying}>{words.copy}</button>
      </>}
    </header>
    <div class="context-viewer-scroll">
      <p class="context-notice">{words.protected} {record?.masked && words.masked}</p>
      {status && <p role="status">{status}</p>}
      {problem && <p role="alert">{problem} <button type="button" onClick={() => setReload((n) => n + 1)}>{words.reload}</button></p>}
      {!summary && !problem && <Spinner />}
      {summary && !record && <p>{words.empty}</p>}
      {record?.reason && <p>{words.reasons[record.reason]}</p>}
      {record && revision !== undefined && record.tokensPerBlock && <section class="context-json" aria-label="JSON">
        <div class="context-brace">{'{'}</div>
        {matches?.length === 0 && <p class="context-notice">{words.noMatches}</p>}
        {record.tokensPerBlock.map((block, index) => (matches === undefined || matches.includes(index)) &&
          <ContextBlock key={`${revision}:${index}`} block={block} params={{ id: agentId, revision, part: 'block', block: index }}
            words={words} lang={lang} query={query} onError={(error) => setProblem(message(error))} />)}
        <div class="context-brace">{'}'}</div>
      </section>}
    </div>
  </dialog>, document.body);
}

function ContextBlock(props: { block: { key: string; chars: number; tokens: number }; params: ContextRead; words: Words; lang: string; query: string; onError: (error: unknown) => void }) {
  const [open, setOpen] = useState(false);
  const [pages, setPages] = useState([0]);
  const [loaded, setLoaded] = useState<ContextResult | undefined>(undefined);
  const offset = pages.at(-1)!;
  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoaded(undefined);
    rpc.call('agents.contextInspect', { ...props.params, offset }).then((part) => {
      if (active) setLoaded(part);
    }).catch((error: unknown) => { if (active) props.onError(error); });
    return () => { active = false; };
  }, [open, offset]);
  let value = loaded?.chunk;
  if (value !== undefined && offset === 0 && loaded?.nextOffset === undefined) {
    try { value = JSON.stringify(JSON.parse(value), null, 2); } catch { /* leave as received */ }
  }
  const query = props.query.trim();
  const start = query ? value?.toLowerCase().indexOf(query.toLowerCase()) ?? -1 : -1;
  return <details onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary><code>{JSON.stringify(props.block.key)}:</code>
      <span>{props.block.tokens.toLocaleString(props.lang)} {props.words.estimate}</span>
    </summary>
    {open && <>
      {value === undefined ? <Spinner /> : <pre>{start < 0 ? value : <>{value.slice(0, start)}<mark>{value.slice(start, start + query.length)}</mark>{value.slice(start + query.length)}</>}</pre>}
      {(pages.length > 1 || loaded?.nextOffset !== undefined) && <div class="context-pages">
        <button type="button" disabled={pages.length < 2} onClick={() => setPages((p) => p.slice(0, -1))}>{props.words.previous}</button>
        <button type="button" disabled={loaded?.nextOffset === undefined} onClick={() => { const next = loaded?.nextOffset; if (next !== undefined) setPages((p) => [...p, next]); }}>{props.words.next}</button>
      </div>}
    </>}
  </details>;
}
