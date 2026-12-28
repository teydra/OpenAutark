// Under an agent's line in the chat's live bar: the Moonwalk job its run does on a phone – which phone, the step it is at, for how
// long – with a Stop for that job alone. The line above it stops the agent; this one only takes the phone out of its hands.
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
  const step = capital(job.step); // as the agent's own line above it
  const stop = async () => {
    setStopping(true);
    if (!await stopMoonwalk(job.id)) setStopping(false);
  };
  return (
    <div class="live-bar-row live-bar-moon" data-moon-job={job.id}>
      <span class="live-bar-caret" aria-hidden="true"><Icon name="moon" size={12} /></span>
      <div class="live-bar-line" title={`${name}\n${step}`}>
        <span class="live-bar-name">{name}</span>
        <span class="live-bar-text">{step}</span>
        <span class="live-bar-time tabular">{Math.max(0, Math.floor((now - job.startedAt) / 1000))} s</span>
      </div>
      {can('moonwalk.stop') && (
        <span class="live-bar-stop">
          <button type="button" class="stop-run" aria-busy={stopping || undefined} disabled={stopping} onClick={() => void stop()}
            title="Stop this job on the phone – the agent hears it and goes on without it" aria-label={`${stopping ? 'Stopping' : 'Stop'} ${name}`}>
            <Icon name="stop-circle" size={14} />
            <span>{stopping ? 'Stopping…' : 'Stop'}</span>
          </button>
        </span>
      )}
    </div>
  );
}
