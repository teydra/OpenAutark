// The Autark mark – the Λ and its dot – as SVG paths on a 512 viewBox: the very shapes of the Android app's
// ic_stat_autark.xml (the phone bubble's mark), so the bubble looks the same on the phone and the PC (owner 15.12.2026:
// "muss einfach eben ein Logo sein"): a dark round dot with the white mark at half its size. The PC's floating dot
// (main/float-bar-page.ts), the PC sidebar's bubble icon (ui/shell/DesktopBubbleHandle.tsx, its colour in tokens.css) and
// the phone page's icon (ui/pwa/bubble-handle.tsx) all draw it from here; test/unit/shared/autark-mark.test.ts keeps them
// and the Android file equal.
// Owns: the mark's shapes, the bubble's colour and how near its home spot it snaps. Never: places or behaviour.

export const MARK_PATHS = [
  'M216,43 L296,43 L480,468 L396,468 L256,138 L116,468 L32,468 Z',
  'M208,376 a48,48 0 1,0 96,0 a48,48 0 1,0 -96,0 Z',
] as const;

/** The bubble's round background on every device: the phone dot's colour (TodoButton BG 32/36/34) as it shows there. */
export const BUBBLE_BG = 'rgba(32, 36, 34, 0.68)';

/**
 * How near (px between the middles) the dragged bubble must come to its home spot – the icon it is pulled from – to
 * snap onto it; let go there, it goes home (hidden). Half the dot: "ziemlich ähnlich drüber" (owner 15.12.2026).
 */
export const HOME_SNAP = 22;

/** The mark as one SVG string (for pages without a component library). */
export function markSvg(size: number, fill = '#fff'): string {
  return `<svg width="${size}" height="${size}" viewBox="0 0 512 512" aria-hidden="true">${MARK_PATHS.map((d) => `<path fill="${fill}" d="${d}"/>`).join('')}</svg>`;
}
