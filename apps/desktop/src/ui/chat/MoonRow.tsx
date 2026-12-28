// Under an agent's job in the chat's work view: the Moonwalk job its run does on a phone – which phone, the step it is at, for how
// long – with a Stop for that job alone. The job above it stops the agent; this one only takes the phone out of its hands.
// Owns: that row. Never: a job in a browser tab (workspace/MoonBar.tsx shows it where the page is), or words of its own for a step.

import { useEffect, useState } from 'preact/hooks';
import type { MoonwalkJob } from '../../shared/model/moonwalk.ts';
import { can } from '../lib/session.ts';
import { Icon } from '../lib/ui.tsx';
import { phoneJobOf, stopMoonwalk, watchMoonwalk } from '../workspace/moonwalk.ts';
import { capital } from './live-text.ts';

export function MoonRow(props: { runId: string }) {
  useEffect(() => { if (can('moonwalk.state')) watchMoonwalk(); }, []);
  const job = phoneJobOf(props.runId);
  return job ? <Row key={job.id} job={job} /> : null;
}

function Row(props: { job: MoonwalkJob }) {
  const { job } = props;
  const [now, setNow] = useState(Date.now());
  const [stopping, setStopping] = useState(false);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const name = `Moonwalk on ${job.phone}`;
  const step = capital(job.step); // as the agent's own words above it
  const stop = async () => {
    setStopping(true);
    if (!await stopMoonwalk(job.id)) setStopping(false);
  };
  return (
    <div class="work-moon" data-moon-job={job.id} title={`${name}\n${step}`}>
      <Icon name="moon" size={13} /><span class="sr-only">{`${name}: `}</span>
      <span class="work-words"><span class="work-say">{step}</span></span>
      <span class="work-time tabular">{Math.max(0, Math.floor((now - job.startedAt) / 1000))} s</span>
      {can('moonwalk.stop') && (
        <button type="button" class="stop-run" aria-busy={stopping || undefined} disabled={stopping} onClick={() => void stop()}
          title="Stop this job on the phone – the agent hears it and goes on without it" aria-label={`${stopping ? 'Stopping' : 'Stop'} ${name}`}>
          <Icon name="stop-circle" size={14} />
          <span>{stopping ? 'Stopping…' : 'Stop'}</span>
        </button>
      )}
    </div>
  );
}
