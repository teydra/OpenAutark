// B-085 T2: the spotlight tour's steps and its pure rules (Spotlight.tsx draws them). At most six short steps over the
// Manager's chat right after the first run's Start – only what people would not find themselves; each names an
// existing selector of OUR markup (no data-tour attribute anywhere) and, where a class is shared, the text the
// target carries. A step whose target is not on screen is left out, so "Security settings" shows only while the
// status line offers it (the Secure-mode notice, ui/onboarding/ai-notice.ts). The bubble sits below the
// target, else above it, else (no room, or a window under 560 px) as a sheet – at the top when the hole lies in the
// bottom part (the composer's steps on a phone). A target gone by its turn is passed over in the direction the person
// was going (passOver). 08.12.2026 (Sara's first-setup finding: bubble 1 lay over the first lines of the Manager's
// greeting): the bubble leaves the newest message's text free (`keep`) – where below and above would cover it, it
// goes beside the target or to the window's foot, so a bubble's words name their button, not "here".
// Owns: the step list, the hole and bubble geometry, passing over, the keys. Never: reads the DOM, stores or settings.

export interface SpotlightStep {
  /** CSS selector of the target; the first visible match that is no inert placeholder counts. */
  selector: string;
  /** Text the target must contain (a class several notices share). */
  text?: string;
  title: string;
  body: string;
}

export const SPOTLIGHT_STEPS: readonly SpotlightStep[] = [
  { selector: '[data-cell="feedback"]', title: 'Feedback', body: 'Something odd, or an idea? Press the megaphone – talk or mark the screen. It goes straight to the people who build Autark.' },
  { selector: '.frame-header [data-cell="call"]', title: 'Talk', body: 'Talk with your agent by voice. It can also ring you when something needs you.' },
  { selector: '[data-cell="workspace"]', title: 'Side pane', body: 'A real browser, notes and files in tabs. Your agents work in the same tabs.' },
  { selector: '.composer .composer-plus', title: 'Add', body: 'Add files, hand over a secret, or make your message a task.' },
  { selector: '.composer .send-button', title: 'Send options', body: 'Right-click Send (or press and hold) to send it as important, silently or at a set time.' },
  { selector: '.status-note .status-action', text: 'Security settings', title: 'Secure mode', body: 'Your team works freely in its own folders; for most other things the app asks you first. Choose what is open in Settings › Security.' },
];

export interface Box { left: number; top: number; width: number; height: number }
export interface Size { width: number; height: number }
export type Placement = { kind: 'below' | 'above' | 'beside' | 'foot'; left: number; top: number } | { kind: 'sheet'; top: boolean };

/** Below this window width the bubble is a sheet. */
export const SHEET_BELOW = 560;
const GAP = 12;
const EDGE = 16;
const PAD = 6;

/** Whether a candidate counts as the step's target: visible, not an inert placeholder, carrying the step's text. */
export function isTarget(step: Pick<SpotlightStep, 'text'>, candidate: { width: number; height: number; placeholder: boolean; text: string }): boolean {
  return candidate.width > 0 && candidate.height > 0 && !candidate.placeholder && (!step.text || candidate.text.includes(step.text));
}

/** Where the tour goes from a step whose target is gone: on in the direction of the last move (1 forwards, -1 back);
 * back from the first step turns forwards. null = past the last step, the tour ends. */
export function passOver(index: number, count: number, direction: 1 | -1): number | null {
  const to = direction === -1 && index > 0 ? index - 1 : index + 1;
  return to < count ? to : null;
}

export function sameBox(a: Box | null, b: Box): boolean {
  return !!a && a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height;
}

/** The hole around the target: a few pixels of room, kept inside the window. */
export function holeOf(target: Box, viewport: Size): Box {
  const left = Math.max(0, target.left - PAD);
  const top = Math.max(0, target.top - PAD);
  const right = Math.min(viewport.width, target.left + target.width + PAD);
  const bottom = Math.min(viewport.height, target.top + target.height + PAD);
  return { left, top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
}

/** The part of a box that shows inside a frame (a message inside its scroller); undefined when nothing of it does. */
export function visiblePart(box: Box, frame: Box): Box | undefined {
  const left = Math.max(box.left, frame.left);
  const top = Math.max(box.top, frame.top);
  const width = Math.min(box.left + box.width, frame.left + frame.width) - left;
  const height = Math.min(box.top + box.height, frame.top + frame.height) - top;
  return width > 0 && height > 0 ? { left, top, width, height } : undefined;
}

const overlaps = (a: Box, b: Box): boolean => a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height;

/** Where the bubble goes: below the hole, else above it, else a sheet (also in a narrow window) – at the top when a
 * bottom sheet would cover the hole. With text to keep free (`keep`), the first place that covers neither it nor the
 * hole: below, above, beside the hole (left, right), the window's foot, the foot left of the text; none: as without. */
export function placeBubble(hole: Box, bubble: Size, viewport: Size, keep?: Box): Placement {
  const sheet = { kind: 'sheet', top: hole.top + hole.height > viewport.height - bubble.height - GAP } as const;
  if (viewport.width < SHEET_BELOW || bubble.width + 2 * EDGE > viewport.width) return sheet;
  const maxLeft = viewport.width - bubble.width - EDGE;
  const maxTop = viewport.height - bubble.height - EDGE;
  const left = Math.min(Math.max(EDGE, hole.left + hole.width / 2 - bubble.width / 2), maxLeft);
  const middle = Math.min(Math.max(EDGE, hole.top + hole.height / 2 - bubble.height / 2), maxTop);
  type Spot = Exclude<Placement, { kind: 'sheet' }>;
  const fits = (spot: Spot) => spot.left >= EDGE && spot.left <= maxLeft && spot.top >= EDGE && spot.top <= maxTop;
  const near: Spot[] = [
    { kind: 'below', left, top: hole.top + hole.height + GAP },
    { kind: 'above', left, top: hole.top - GAP - bubble.height },
  ];
  const usual = near.find(fits) ?? sheet;
  if (!keep) return usual;
  const away: Spot[] = [
    { kind: 'beside', left: hole.left - GAP - bubble.width, top: middle },
    { kind: 'beside', left: hole.left + hole.width + GAP, top: middle },
    { kind: 'foot', left, top: maxTop },
    { kind: 'foot', left: keep.left - GAP - bubble.width, top: maxTop },
  ];
  const free = (spot: Spot) => {
    const box = { left: spot.left, top: spot.top, ...bubble };
    return fits(spot) && !overlaps(box, hole) && !overlaps(box, keep);
  };
  return [...near, ...away].find(free) ?? usual;
}

/** What a key does: Enter and → go on (Enter on a focused button presses that button), ← goes back. Esc is the dialog's cancel. */
export function keyStep(key: string, onButton: boolean): 'next' | 'back' | null {
  if (key === 'ArrowRight' || (key === 'Enter' && !onButton)) return 'next';
  if (key === 'ArrowLeft') return 'back';
  return null;
}
