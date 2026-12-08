// Settings › General, Behavior (08.12.2026): on a Wayland PC the app opens no floating bubble (main/bubble-owner.ts);
// one line says so, so nobody looks for it. Everywhere else, and on a phone, nothing.
// Owns: that line. Never: offers a switch – there is nothing to turn on.

import { desktopBubble } from '../shell/DesktopBubbleHandle.tsx';
import { Row } from './controls.tsx';

export function BubbleRow() {
  return desktopBubble.value.wayland ? <Row label="Floating bubble isn't available on Wayland yet" /> : null;
}
