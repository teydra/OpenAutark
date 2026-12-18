// Update control in the rail (above the quotas) and, with `compact`, in the top row of narrow
// desktop windows (MobileShell: a fixed cell on tab views and a pushed agent; above a chat or a
// settings section a ready update is a notice-band line instead). Visible only when relevant
// (update-control.ts):
//   available   → blue circle with download arrow ("Update"; "Download" opens the download page
//                 where the app cannot install by itself, e.g. macOS)
//   downloading → value-bound ring with the real percentage + black pill tooltip
//   downloaded  → check; the click restarts at once, and the pill shows the automatic restart's countdown – one button,
//                 no second one to confirm (the person's word, 18.12.2026). After a closed password window
//                 the "Update" arrow again, and one status line "Update cancelled"
//   installing  → spinner; the pill "Autark is installing 0.x and opens again by itself in about a minute" stays
//                 visible without hover until the window closes (compact: the native title)
//   error       → retry only for a failed download/open of a verified update; check failures stay quiet
// Hidden in development, idle, checking and current states, and without the desktop bridge
// (PWA). The compact item uses the native title instead of the side pill.
// Owns: the control. Never: checks for updates itself (main does, see UpdatesBridge).

import { useEffect, useState } from 'preact/hooks';
import { Icon, Ring, Spinner } from '../lib/ui.tsx';
import { systemInfo, updateState } from '../lib/store.ts';
import { bridge } from '../lib/platform.ts';
import { pushToast, toastError } from '../lib/toasts.ts';
import { updateControl } from './update-control.ts';

function useNow(active: boolean): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1000); // only while a countdown is shown
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

async function apply(): Promise<void> {
  try {
    const after = await bridge?.updates?.apply();
    if (after?.cancelled && after.message) pushToast({ title: after.message });
  } catch (error) {
    toastError(error, 'Update failed');
  }
}

export function UpdateButton(props: { compact?: boolean }) {
  const state = updateState.value;
  const [hover, setHover] = useState(false);
  const countdown = state?.status === 'downloaded' && state.restartAt ? state.restartAt : 0;
  const now = useNow(!!countdown);
  const view = updateControl(state, systemInfo.value?.platform, now);
  if (!state || !view || !bridge?.updates) return null;
  const { status } = state;
  const { glyph, label, percent } = view;
  const shown = status === 'installing' || countdown > 0; // the pill stays until the window closes: the app comes back by itself

  return (
    <div
      class={`update-control${props.compact ? ' compact' : ''}`}
      onMouseEnter={props.compact ? undefined : () => setHover(true)}
      onMouseLeave={props.compact ? undefined : () => setHover(false)}
    >
      <button
        type="button"
        class={`update-button status-${status}`}
        aria-label={label}
        title={props.compact ? label : undefined}
        disabled={view.action === null}
        onClick={() => void apply()}
      >
        {glyph === 'download' && <Icon name="download-simple" size={21} />}
        {glyph === 'progress' && <Ring value={percent} size={36} stroke={3}><span class="tabular">{percent}%</span></Ring>}
        {glyph === 'ready' && <Icon name="check" size={20} />}
        {glyph === 'restarting' && <Spinner size={20} label="Installing" />}
        {glyph === 'retry' && <Icon name="arrow-clockwise" size={20} />}
      </button>
      {!props.compact && (hover || shown) && <span class="rail-tooltip tabular" role={status === 'installing' ? 'status' : 'tooltip'}>{label}</span>}
    </div>
  );
}
