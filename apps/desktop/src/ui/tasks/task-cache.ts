// One task for task bubbles and task details, read from the window's one task map (lib/task-map.ts – Einfach-Runde 2,
// point 14, 30.11.2026: this file used to keep a second copy of every task it showed, patched by its own event handler and
// reloaded on its own). useTask() asks for a task the map does not hold yet (tasks.get, one request per task at a time)
// and again after a reconnect while it shows; fetchTask() does it once; putTask() puts an RPC answer into the map at once
// (its event follows anyway).
// Owns: those three doors. Never: keeps a task itself, polls, or listens to task events (lib/store-events.ts does).

import { useState } from 'preact/hooks';
import type { TaskView } from '../../shared/model/tasks.ts';
import { RpcError, rpc } from '../lib/rpc.ts';
import { putTask as putIntoMap, taskViews } from '../lib/task-map.ts';
import { useLoad } from '../lib/use-load.ts';

const loading = new Map<string, Promise<TaskView | null>>();

/** A task once: the map's, else asked for (null: it does not exist, or not for this device). Other failures reject. */
export function fetchTask(id: string): Promise<TaskView | null> {
  const known = taskViews.peek().get(id);
  if (known) return Promise.resolve(known);
  let request = loading.get(id);
  if (!request) {
    request = rpc.call('tasks.get', { id })
      .then((view) => { putIntoMap(view); return taskViews.peek().get(id) ?? view; }, (error: unknown) => {
        if (error instanceof RpcError && error.code === 'not_found') return null;
        throw error;
      })
      .finally(() => { loading.delete(id); });
    loading.set(id, request);
  }
  return request;
}

/** The live view of one task: undefined while it loads, null when it is gone. Asks again after a reconnect while missing. */
export function useTask(id: string | undefined): TaskView | null | undefined {
  const view = id ? taskViews.value.get(id) : undefined;
  const [gone, setGone] = useState<string | null>(null);
  useLoad(() => {
    if (!id || view) return;
    let alive = true;
    fetchTask(id).then((found) => { if (alive) setGone(found ? null : id); }, () => undefined);
    return () => { alive = false; };
  }, [id, view === undefined]);
  return view ?? (gone === id ? null : undefined);
}

/** Puts a fresh view from an RPC result into the one map at once (events follow anyway). */
export const putTask = putIntoMap;
