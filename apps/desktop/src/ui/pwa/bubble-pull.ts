// Owner 19.11.2026 (the way back to the Android to-do bubble): the round icon left of the title in the phone's top row
// (bubble-handle.tsx) is grabbed and pulled a little away – then the bubble comes out under the finger and follows it.
// This is that gesture as plain steps: a finger that moves less than PULL_SLOP is still a press; beyond it the pull
// starts ({t:'bubble.pull', x, y}), every further move follows ({t:'bubble.move'}) and the finger's lift drops it there
// ({t:'bubble.drop'}) – or, when the finger is within SNAP_RADIUS of the icon's middle, the bubble sits exactly on the icon's
// place while it moves there and the lift parks it ({t:'bubble.park'}: the bubble is off, as with the ✕); a cancelled gesture drops it where the last move put it.
// A lift before the slop sends nothing (the handle's click is the press without a drag). The app's
// {t:'bubble.state', available, out} is read here too: available – the app has phone use (the icon shows); out – the
// bubble is on the screen (no second pull).
// Owns: the gesture's steps and reading the state message. Never: the DOM, the port or the bubble itself (the app).

/** CSS px a finger moves before a press becomes the pull. */
export const PULL_SLOP = 8;

export type PullStep = { t: 'bubble.pull' | 'bubble.move' | 'bubble.drop' | 'bubble.park'; x: number; y: number };

/** CSS px: the icon's size, which is also the bubble's – pulled out it does not grow (owner 26.11.2026). */
export const ICON_SIZE = 40;
/** CSS px from the icon's middle within which the bubble sits on its place: it snaps there and a lift parks it. */
export const SNAP_RADIUS = 22;

/** The icon's middle in the page (CSS px), read fresh at every move – the row may scroll or resize under the finger. */
export type Home = () => { x: number; y: number } | undefined;

export interface BubbleState { available: boolean; out: boolean; phoneUse?: boolean; pcConfirmed?: boolean }

/** The app's state message as the icon reads it (anything unexpected: no icon). */
export function bubbleStateOf(msg: Record<string, unknown>): BubbleState {
  const state: BubbleState = { available: msg.available === true, out: msg.out === true };
  // Older apps cannot report readiness or open the disclosure from Settings.
  if (state.available && typeof msg.phoneUse === 'boolean') state.phoneUse = msg.phoneUse;
  if (state.phoneUse) state.pcConfirmed = msg.pcConfirmed === true;
  return state;
}

export function phoneUseHint(state: BubbleState): string | undefined {
  if (state.phoneUse === undefined) return undefined;
  if (!state.phoneUse) return 'Off on this phone';
  return state.pcConfirmed ? 'Allowed · PC confirmed' : 'Allowed · PC unconfirmed';
}

/** One finger on the icon from (x, y): what each move and the lift send to the app. */
export function startPull(x: number, y: number, home?: Home): { move(x: number, y: number): PullStep | null; up(x: number, y: number): PullStep | null; cancel(): PullStep | null; readonly pulled: boolean } {
  let pulled = false;
  let last = { x, y };
  /** The last move sat on the icon's place: that is what the person sees, so the lift parks even when its own point is a hair off. */
  let onIcon: { x: number; y: number } | undefined;
  /** Where the finger is, snapped to the icon's middle when it is within SNAP_RADIUS of it (else undefined). */
  const snapped = (nx: number, ny: number) => { const at = home?.(); return at && Math.hypot(nx - at.x, ny - at.y) <= SNAP_RADIUS ? at : undefined; };
  return {
    get pulled() { return pulled; },
    move(nx, ny) {
      last = { x: nx, y: ny };
      if (pulled) { const at = snapped(nx, ny); onIcon = at; return { t: 'bubble.move', x: at?.x ?? nx, y: at?.y ?? ny }; }
      if (Math.hypot(nx - x, ny - y) <= PULL_SLOP) return null;
      pulled = true;
      return { t: 'bubble.pull', x: nx, y: ny };
    },
    up(nx, ny) { if (!pulled) return null; const at = snapped(nx, ny) ?? onIcon; return at ? { t: 'bubble.park', ...at } : { t: 'bubble.drop', x: nx, y: ny }; },
    cancel() { return pulled ? { t: 'bubble.drop', ...last } : null; }, // a cancel never parks: it is not the person's lift
  };
}
