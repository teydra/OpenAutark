// Feedback 16.11.2026 (F20, owner; Mika's UX pass): one agent's own Stop – icon and the word, so it reads without
// hover and on touch. While runs.cancel goes out and until the run's row goes it says "Stopping…"; a failure says
// why in a toast and offers Stop again. Used at each job of the chat's work view (F21, WorkRow.tsx – a run
// on another of the person's PCs too: runs.cancel forwards it) and on an agent's Work card (team/WorkNow.tsx).
// 20.11.2026 (2F66178A): in a chat's line it names that line's agent and chat too, so the runtime stops what the line
// shows even when its run id is a moment behind (rpc/handlers/org.ts stopShown). A Stop that went through while its line
// still shows after AGAIN_MS offers Stop again (the button lives only while its run is shown: a run that goes takes it along).
// 27.12.2026: a split part's line stops exactly that part (`part`: splits.stop) – its agent and the other parts go on.
// Owns: that button. Never: stops another run than its own, all work of a chat (ChatStop.tsx) or all agent work (shell/work-stop.ts).

import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { rpc } from '../lib/rpc.ts';
import { toastError } from '../lib/toasts.ts';
import { Icon } from '../lib/ui.tsx';

/** After a Stop went through, its line still showing this long offers Stop again. */
export const AGAIN_MS = 5_000;

/** `shown`: the chat's line this Stop sits in (its agent and chat) – a run that is over by then stops that agent's run the chat shows now. */
export function StopRun(props: { runId: string; name: string; class?: string; shown?: { agentId: string; chatId: string }; part?: string; beforeFocusLost?: (button: HTMLButtonElement) => void }) {
  const [stopping, setStopping] = useState(false);
  const again = useRef<ReturnType<typeof setTimeout>>();
  const button = useRef<HTMLButtonElement | null>(null);
  const { beforeFocusLost } = props;
  const keepFocus = useCallback((el: HTMLButtonElement | null) => {
    const old = button.current;
    if (!el && old && old.ownerDocument.activeElement === old && old.matches(':focus-visible')) beforeFocusLost?.(old);
    button.current = el;
  }, [beforeFocusLost]);
  useEffect(() => () => clearTimeout(again.current), []);
  const stop = async () => {
    if (stopping) return;
    setStopping(true);
    try {
      if (props.part) await rpc.call('splits.stop', { id: props.part });
      else await rpc.call('runs.cancel', { runId: props.runId, ...props.shown });
      again.current = setTimeout(() => setStopping(false), AGAIN_MS);
    } catch (err) { toastError(err, `Could not stop ${props.name}`); setStopping(false); }
  };
  return (
    <button type="button" class={`stop-run${props.class ? ` ${props.class}` : ''}`} ref={beforeFocusLost ? keepFocus : undefined}
      aria-busy={stopping || undefined} aria-disabled={beforeFocusLost && stopping || undefined} disabled={!beforeFocusLost && stopping}
      title={`Stop ${props.name} now – others keep working`} aria-label={stopping ? `Stopping ${props.name}` : `Stop ${props.name}`} onClick={() => void stop()}>
      <Icon name="stop-circle" size={14} />
      <span>{stopping ? 'Stopping…' : 'Stop'}</span>
    </button>
  );
}
