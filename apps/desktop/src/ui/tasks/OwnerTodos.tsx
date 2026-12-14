// Owns: an opt-in list inside today's Tasks page, scoped to one admitted desktop load.
// Never: read or populate the shared task map, persist rows or send on a replacement port.

import type { ComponentChildren } from 'preact';
import { signal } from '@preact/signals';
import { useLayoutEffect, useMemo } from 'preact/hooks';
import type { OwnerTodo } from '../../shared/api/methods-owner-todos.ts';
import { Icon } from '../lib/icons.tsx';
import { rpc, RpcError } from '../lib/rpc.ts';
import { ownerTodoSession } from '../lib/session.ts';

interface List {
  rows: OwnerTodo[];
  loading?: boolean;
  pending?: OwnerTodo;
  retry?: OwnerTodo;
  error?: string;
}

function validRow(row: OwnerTodo): boolean {
  return !!row && typeof row.title === 'string' && !!row.title.trim() && typeof row.id === 'string' && !!row.id
    && typeof row.clientId === 'string' && !!row.clientId && Number.isSafeInteger(row.rev) && row.rev >= 0
    && (row.occurrence === null || (Number.isSafeInteger(row.occurrence) && row.occurrence >= 0))
    && Object.keys(row).every(key => ['id', 'title', 'rev', 'occurrence', 'clientId'].includes(key));
}

function personalList(current: () => boolean) {
  const view = signal<List | null>(null);
  let live = true;
  const active = (list: List | null) => live && current() && view.peek() === list;

  async function load(before: List | null) {
    if (!active(before) || before?.pending || before?.loading) return;
    const loading: List = { rows: [], loading: true };
    view.value = loading;
    if (!active(loading)) return;
    const rows = await rpc.call('todos.personal').catch(() => null);
    if (!active(loading)) return;
    view.value = Array.isArray(rows) && rows.every(validRow) && new Set(rows.map(row => row.id)).size === rows.length
      ? { rows } : { rows: [], error: 'Could not load your to-dos.' };
  }

  async function tick(list: List, row: OwnerTodo) {
    if (!active(list) || list.pending || !list.rows.includes(row)) return;
    const pending = { rows: list.rows, pending: row };
    view.value = pending;
    if (!active(pending)) return;
    const { id, rev, occurrence, clientId } = row;
    // A lost reply on an otherwise live port leaves the same command available for manual retry.
    const retry = () => { if (active(pending)) view.value = { rows: list.rows, retry: row }; };
    const timeout = setTimeout(retry, 8_000);
    try {
      const result = await rpc.call('todos.tick', { id, rev, occurrence, clientId });
      if (!active(pending)) return;
      if (result?.confirmed === true && result.id === id && result.rev === rev
        && result.occurrence === occurrence && result.clientId === clientId) {
        view.value = { rows: list.rows.filter(item => item !== row) };
      } else retry();
    } catch (error) {
      if (!active(pending)) return;
      if (error instanceof RpcError && error.code !== 'unavailable') {
        view.value = { rows: [], error: error.code === 'conflict' ? 'Your to-dos changed. Refresh the list.' : 'This list is unavailable.' };
      } else retry();
    } finally { clearTimeout(timeout); }
  }

  return { view, load, tick, close: () => { view.value = null; }, dispose: () => { live = false; } };
}

export function OwnerTodos({ available, children }: { available: boolean; children: ComponentChildren }) {
  const current = available && ownerTodoSession.value;
  const model = useMemo(() => current && personalList(current), [current]);
  useLayoutEffect(() => model ? model.dispose : undefined, [model]);
  if (!model || !current || !current()) return <>{children}</>;
  const list = model.view.value;
  if (!list) return <>
    <button type="button" class="tasks-fold" onClick={() => void model.load(null)}>My to-dos</button>
    {children}
  </>;
  return <>
    <div class="todo-meta">
      <button type="button" class="tasks-fold" onClick={model.close}>All tasks</button>
      <button type="button" class="tasks-fold" disabled={!!list.pending || list.loading} onClick={() => void model.load(list)}>Refresh</button>
    </div>
    <h3 class="tasks-sec">My to-dos</h3>
    <ul class="todo-rows" aria-label="My to-dos" aria-live="polite">
      {list.rows.map(row => <li class="todo-row" key={row.clientId}>
        <button type="button" class="todo-check" aria-label={`Mark ${row.title} done`} disabled={!!list.pending || !!list.retry}
          onClick={() => void model.tick(list, row)}><Icon name="check" size={12} /></button>
        <span class="todo-title">{row.title}</span>
        {list.pending === row && <span class="todo-meta">Saving…</span>}
        {list.retry === row && <button type="button" class="tasks-fold" onClick={() => void model.tick(list, row)}>Retry</button>}
      </li>)}
      {!list.rows.length && <li class="tasks-empty">{list.error ?? (list.loading ? 'Loading…' : 'No standalone to-dos to tick right now.')}</li>}
    </ul>
  </>;
}
