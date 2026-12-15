// An agent's Activity page (#/team/<agentId>/activity): what it does now and what it did, newest first – the latest turn
// is the first thing on the page, no scrolling to the end of a chat – and the context it is sent, to read and copy.
// Two areas in the page, no pop-up: "Steps" (each turn: a line with its time, trigger, chat and model, then its journaled steps
// as the compact step lines of run-steps.tsx, newest first, and how it ended) and "Context" (the raw parts agents.context reads –
// the last prompt exactly as it went out and the engine's own session file – with Copy for all of it and "Show in side pane").
// Live: the newest turns come over `runs:<agentId>` (counted, run-items.tsx holdRunsTopic); "Show earlier" reads the page before.
// Owns: this page, its paging and live merge. Never: renders a step itself (run-steps.tsx), decides what the runtime journals.

import { Fragment } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { Run, RunItem } from '../../shared/model/runs.ts';
import type { ContextPart } from '../../shared/api/methods.ts';
import '../../shared/api/methods-log.ts'; // agents.log (module augmentation)
import { RUN_STATUS_LABELS, durationText, tokenLine, triggerLabel } from '../../shared/text/run-notes.ts';
import { Button, EmptyState, Icon, Spinner } from '../lib/ui.tsx';
import { Header, backCell } from '../lib/header.tsx';
import { rpc, errorText } from '../lib/rpc.ts';
import { back, go } from '../lib/router.ts';
import { can } from '../lib/session.ts';
import { conversationMap, isMobile } from '../lib/store.ts';
import { ownRun } from '../lib/working.ts';
import { chatTitle } from '../lib/chat-naming.ts';
import { modelShortName, modelSource } from '../lib/model-name.ts';
import { dayMonth, fullDate, time } from '../lib/format.ts';
import { toastError } from '../lib/toasts.ts';
import { keptPage } from '../lib/kept-page.ts';
import { phoneFeedbackCells } from '../feedback/cell.tsx';
import { doingText } from '../chat/live-text.ts';
import { hasPane, openPanel } from '../workspace/pages.ts';
import { SplitColumns } from '../splits/SplitRows.tsx';
import { mergeItem, shownEntry } from './step-view.ts';
import { holdRunsTopic } from './run-items.tsx';
import { StepEntry, entryKey } from './run-steps.tsx';
import { runEntries } from './model.ts';
import { useAgent } from './AgentView.tsx';
import { type Log, contextText, dayKey, fromPage, isLive, newestFirst, withRun } from './activity-model.ts';

/** "Today", "Yesterday", else "30 Oct". */
function dayLine(ms: number): string {
  if (dayKey(ms) === dayKey(Date.now())) return 'Today';
  return dayKey(ms) === dayKey(Date.now() - 86_400_000) ? 'Yesterday' : dayMonth(ms);
}

/** The agent's log: its latest page, live runs and steps merged in, older pages on request. */
function useAgentLog(agentId: string) {
  const [log, setLog] = useState<Log | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [earlier, setEarlier] = useState(false);

  useEffect(() => {
    let alive = true;
    setLog(null);
    const load = () => rpc.call('agents.log', { id: agentId })
      .then((page) => { if (alive) { setLog(fromPage(page)); setError(null); } })
      .catch((err) => { if (alive) setError(errorText(err)); });
    const release = holdRunsTopic(agentId); // before the read: no run event falls between the two
    void load();
    const offRun = rpc.on('run.upserted', (run) => {
      if (run.agentId !== agentId || run.splitId) return; // a split's run shows under its parent's Split line
      setLog((current) => (current ? withRun(current, run) : current));
    });
    const offItem = rpc.on('run.item', (item) => {
      setLog((current) => {
        if (!current || !current.runs.some((run) => run.id === item.runId)) return current;
        const items = new Map(current.items);
        items.set(item.runId, mergeItem(items.get(item.runId) ?? [], item));
        return { ...current, items };
      });
    });
    const offOpen = rpc.onOpen(() => { void load(); });
    return () => { alive = false; offRun(); offItem(); offOpen(); release(); };
  }, [agentId]);

  const showEarlier = async () => {
    if (!log?.before) return;
    setEarlier(true);
    try {
      const page = await rpc.call('agents.log', { id: agentId, before: log.before });
      setLog((current) => (current ? fromPage(page, current) : current));
    } catch (err) {
      toastError(err, 'Could not load earlier activity');
    } finally {
      setEarlier(false);
    }
  };
  return { log, error, earlier, showEarlier };
}

/** One turn: its opening line, its steps (newest first) and how it ended. */
function Turn(props: { run: Run; items: readonly RunItem[] }) {
  const { run } = props;
  const [stopping, setStopping] = useState(false);
  const live = isLive(run);
  const chat = run.conversationId ? conversationMap.value.get(run.conversationId) : undefined;
  const entries = newestFirst(runEntries(props.items.slice()).filter(shownEntry));
  const stop = async () => {
    setStopping(true);
    try { await rpc.call('runs.cancel', { runId: run.id }); } catch (err) { toastError(err, 'Could not stop the run'); } finally { setStopping(false); }
  };
  const start = [triggerLabel(run), chat && chatTitle(chat), modelShortName(run.model), modelSource(run.model)].filter(Boolean).join(' · ');
  const cost = run.costUsd ? `$${run.costUsd.toFixed(run.costUsd < 1 ? 3 : 2)}` : '';
  const end = [RUN_STATUS_LABELS[run.status], durationText(run.startedAt, run.endedAt), tokenLine(run), cost].filter(Boolean).join(' · ');
  return (
    <li class={`log-turn status-${run.status}`} data-run-id={run.id}>
      <div class="log-system">
        <time class="log-time tabular" title={run.startedAt ? fullDate(run.startedAt) : undefined}>{run.startedAt ? time(run.startedAt) : ''}</time>
        <span class="log-mark" aria-hidden="true">{live ? <Spinner size={12} label={RUN_STATUS_LABELS[run.status]} /> : <span class={`log-dot ${run.status}`} />}</span>
        <span class="log-system-text" title={start}>{start}{!live && end && <span class="muted"> — {end}</span>}</span>
        {live && <Button variant="ghost" busy={stopping} onClick={() => void stop()}>Stop</Button>}
      </div>
      {run.route?.reason && <p class="log-route muted">{run.route.reason}</p>}
      {run.error && <p class="run-error log-error">{run.error}</p>}
      {entries.length > 0 && <ul class="run-items log-steps">{entries.map((entry) => <StepEntry key={entryKey(entry)} entry={entry} live={live} />)}</ul>}
    </li>
  );
}

function Steps({ agentId }: { agentId: string }) {
  const { log, error, earlier, showEarlier } = useAgentLog(agentId);
  if (error) return <p class="run-error">{error}</p>;
  if (!log) return <div class="run-loading"><Spinner size={16} /></div>;
  if (!log.runs.length) return <EmptyState>Nothing yet. Everything this agent does shows up here by itself.</EmptyState>;
  const runs = newestFirst(log.runs);
  return (
    <SplitColumns.Provider value={true}>
      <ol class="log-list">
        {runs.map((run, index) => (
          <Fragment key={run.id}>
            {run.startedAt !== undefined && dayKey(run.startedAt) !== dayKey(runs[index - 1]?.startedAt) && <li class="log-day">{dayLine(run.startedAt)}</li>}
            <Turn run={run} items={log.items.get(run.id) ?? []} />
          </Fragment>
        ))}
      </ol>
      {log.before !== undefined && <Button variant="ghost" class="log-earlier" busy={earlier} onClick={() => void showEarlier()}>Show earlier</Button>}
    </SplitColumns.Provider>
  );
}

/** The context the runtime sends the model, as it lies on this PC: read again at every open and on Refresh. */
function Context({ agentId }: { agentId: string }) {
  const [parts, setParts] = useState<ContextPart[]>();
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const load = () => {
    setBusy(true);
    return rpc.call('agents.context', { id: agentId })
      .then((result) => setParts(result.parts), (error) => toastError(error, 'Could not read the context'))
      .finally(() => setBusy(false));
  };
  useEffect(() => { setParts(undefined); void load(); }, [agentId]);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  if (!parts) return <div class="run-loading"><Spinner size={16} /></div>;
  const copy = () => { void navigator.clipboard.writeText(contextText(parts)).then(() => setCopied(true), (error) => toastError(error, 'Could not copy')); };
  return (
    <div class="activity-context">
      <p class="muted">What the model got on this agent's last turn: the system prompt and input as the runtime built them, then the engine's own session record (its real request history).</p>
      <div class="activity-actions">
        <Button onClick={copy} disabled={!parts.length}><Icon name={copied ? 'check' : 'copy'} size={16} /> {copied ? 'Copied' : 'Copy all'}</Button>
        <Button variant="ghost" busy={busy} onClick={() => void load()}>Refresh</Button>
      </div>
      {!parts.length && <p class="profile-preview">Nothing recorded on this PC yet.</p>}
      {parts.map((part) => (
        <section key={part.title} class="profile-text">
          <h3>
            <span>{part.title}{part.cut && ' (end only)'}</span>
            {hasPane() && <button type="button" class="text-button" onClick={() => openPanel({ kind: 'file', path: part.file })}>Show in side pane</button>}
            <button type="button" class="text-button" onClick={() => { void navigator.clipboard.writeText(part.text); }}>Copy</button>
          </h3>
          <small class="profile-file">{part.file}</small>
          <pre class="profile-raw">{part.text}</pre>
        </section>
      ))}
    </div>
  );
}

/** One line on top: what the agent does right now, or that it is free. */
function Now({ agentId }: { agentId: string }) {
  const run = ownRun(agentId);
  return (
    <p class="activity-now">
      {run ? <><Spinner size={12} label="Working" /> <span>{doingText(run)}</span> <time class="muted tabular">since {time(run.startedAt)}</time></>
        : <span class="muted">Not working right now.</span>}
    </p>
  );
}

export function AgentActivity(props: { agentId: string }) {
  const { agent, missing } = useAgent(props.agentId);
  const showContext = can('agents.context');
  const [tab, setTab] = useState<'steps' | 'context'>('steps');
  const lead = isMobile.value ? backCell(back) : backCell(() => go.agent(props.agentId));
  return (
    <div class="agent-view agent-activity">
      <Header zone="main" class="agent-header" lead={lead} title={agent ? `${agent.name} · Activity` : ''} cells={phoneFeedbackCells()} />
      <div class="agent-scroll" {...keptPage}>
        <div class="agent-column">
          {!agent ? (missing ? <EmptyState>This agent no longer exists.</EmptyState> : <Spinner />) : <>
            <Now agentId={agent.id} />
            {showContext && <div class="activity-tabs" role="tablist">
              <button type="button" role="tab" aria-selected={tab === 'steps'} class="activity-tab" onClick={() => setTab('steps')}>Steps</button>
              <button type="button" role="tab" aria-selected={tab === 'context'} class="activity-tab" onClick={() => setTab('context')}>Context</button>
            </div>}
            {tab === 'context' && showContext ? <Context agentId={agent.id} /> : <Steps agentId={agent.id} />}
          </>}
        </div>
      </div>
    </div>
  );
}
