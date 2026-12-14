// The draft lines the Tasks page's "Recording interrupted" card shows (12.12.2026): ONE hook over the window's one task map
// (lib/task-map.ts draftViews – the task events put a draft in like any row; the list calls leave it out). It reads the PC's
// drafts once on mount and after every (re)connect (tasks.list status draft – a call without status never returns them), and
// re-asks which are interrupted (draft-model.ts, shared isInterruptedDraft) every 30 s – a bubble that was killed shows
// after DRAFT_IDLE_MS without anyone writing – and with every change of the map. The draft this page's field holds (Continue)
// is not shown again until the field lets it go.
// Owns: the hook. Never: keeps a second list of drafts or decides which show (draft-model.ts).

import { useEffect, useMemo, useState } from 'preact/hooks';
import type { Task } from '../../shared/model/tasks.ts';
import { readsLocal } from '../lib/local-store.ts';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { draftViews, putDrafts } from '../lib/task-map.ts';
import { useLoad } from '../lib/use-load.ts';
import { interruptedDrafts } from './draft-model.ts';
import { lineOf, type PageScope } from './page-state.ts';

/** How often the card re-checks which drafts went quiet. */
export const DRAFT_CHECK_MS = 30_000;

export function useInterruptedDrafts(scope: PageScope): Task[] {
  useLoad(() => {
    if (!can('tasks.list') || readsLocal()) return; // a phone app's drafts are its local store's (they are in the map already)
    let alive = true;
    rpc.call('tasks.list', { status: ['draft'] }).then((list) => { if (alive) putDrafts(list); }, () => undefined); // keep what is shown; the next connect asks again
    return () => { alive = false; };
  }, []);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), DRAFT_CHECK_MS);
    return () => clearInterval(timer);
  }, []);
  const drafts = draftViews.value;
  const held = lineOf(scope).continues.value?.id;
  return useMemo(() => interruptedDrafts(drafts, now).filter((task) => task.id !== held), [drafts, now, held]);
}
