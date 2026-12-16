// Owns: the Android header button and native messages. Never: moves the floating window itself.
import { signal } from '@preact/signals';
import { useBubbleHandle } from '../lib/bubble-handle.ts';
import { BUBBLE_BG, MARK_PATHS } from '../../shared/brand/autark-mark.ts';
import type { HeaderCell } from '../lib/header-model.ts';
import { onNative, sendNative } from './native-port.ts';
import { ICON_SIZE, bubbleStateOf, startPull, type BubbleState } from './bubble-pull.ts';

/** What the app said last: whether it has phone use and whether the bubble is out. */
export const bubbleState = signal<BubbleState>({ available: false, out: false });

if (typeof window !== 'undefined') onNative('bubble.state', (msg) => { bubbleState.value = bubbleStateOf(msg); });

/** The phone row's lead while the app has phone use and the row has no Back; else undefined (reads the signal). */
export function bubbleLead(): HeaderCell | undefined {
  return bubbleState.value.available ? LEAD : undefined;
}

const LEAD: HeaderCell = { id: 'bubble', slot: <BubbleHandle /> };

function reportHome(at: { x: number; y: number } | null) {
  sendNative({ t: 'bubble.home', ...at });
}

function BubbleHandle() {
  const { out } = bubbleState.value;
  const handle = useBubbleHandle(reportHome, (x, y, home) => {
    if (out) return; // tap to put it back, never pull a second copy
    const pull = startPull(x, y, home);
    return {
      move(x, y) {
        const step = pull.move(x, y);
        if (step) sendNative(step);
      },
      finish(at) {
        const step = at ? pull.up(at.x, at.y) : pull.cancel();
        if (step) sendNative(step);
        return pull.pulled;
      },
    };
  }, () => sendNative({ t: out ? 'bubble.back' : 'bubble.pull' }));
  return (
    <button
      {...handle} type="button" class="bubble-handle" aria-label={out ? 'Put your bubble back' : 'Pull your bubble out'} aria-pressed={out}
      title={out ? 'Put your bubble back' : 'Pull out your bubble'}
      style={{
        width: `${ICON_SIZE}px`, height: `${ICON_SIZE}px`, margin: 0, padding: 0, border: 0, borderRadius: '50%', background: BUBBLE_BG,
        display: 'grid', placeItems: 'center', touchAction: 'none', opacity: out ? 0.35 : 1, cursor: out ? 'pointer' : 'grab',
      }}
    >
      <svg width="20" height="20" viewBox="0 0 512 512" aria-hidden="true">
        {MARK_PATHS.map((d) => <path fill="#fff" d={d} />)}
      </svg>
    </button>
  );
}
