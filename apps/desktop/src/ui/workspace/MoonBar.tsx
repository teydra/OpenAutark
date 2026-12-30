// Moonwalk under the page: while an agent's job runs in this tab or in its own browser, the line that says who works
// here, what they do right now and for how long, with Stop. A person's own job has no place here: it lives in the live
// panel (moonwalk.ts openMoonwalk).
// Owns: that line. Never: starts a job, or the jobs themselves (moonwalk.ts, runtime/browser/moon-*.ts).

import { useEffect, useState } from 'preact/hooks';
import { orderOf, type MoonwalkJob } from '../../shared/model/moonwalk.ts';
import { can } from '../lib/session.ts';
import { agentName } from '../lib/store.ts';
import { Icon } from '../lib/ui.tsx';
import type { TabEntry } from './browser-model.ts';
import { moonJobOf, moonJobOn, moonTabOf, stopMoonwalk, watchMoonwalk } from './moonwalk.ts';

/** Whole seconds since `from`, counted here. */
function useSeconds(from: number): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [from]);
  return Math.max(0, Math.floor((now - from) / 1000));
}

export function MoonLine(props: { job: MoonwalkJob }) {
  const { job } = props;
  const [stopping, setStopping] = useState(false);
  const seconds = useSeconds(job.startedAt);
  return (
    <div class="moon-line" title={job.agentId ? undefined : orderOf(job)}>
      <span class="work-dot" aria-hidden="true" />
      <span class="moon-who">{job.agentId ? agentName(job.agentId) : 'Moonwalk'}</span>
      <span class="moon-step">{job.step}</span>
      <span class="moon-time">{seconds}s</span>
      <button type="button" class="stop-run" disabled={stopping} aria-busy={stopping || undefined}
        title={job.agentId ? 'Stop this job in the browser – the agent hears it and goes on without it' : 'Stop this job'}
        onClick={() => { setStopping(true); void stopMoonwalk(job.id).then((ok) => { if (!ok) setStopping(false); }); }}>
        <Icon name="stop-circle" size={14} /><span>{stopping ? 'Stopping…' : 'Stop'}</span>
      </button>
    </div>
  );
}

export function MoonBar(props: { entry: TabEntry | undefined }) {
  const { entry } = props;
  const allowed = can('moonwalk.start');
  useEffect(() => { if (allowed) watchMoonwalk(); }, [allowed]);
  if (!allowed) return null;
  const job = entry?.kind === 'agent' ? moonJobOf(entry.agentId) : moonJobOn(moonTabOf(entry));
  if (!job) return null;
  return (
    <div class="moon-bar" role="region" aria-label="Moonwalk">
      <MoonLine key={job.id} job={job} />
    </div>
  );
}
