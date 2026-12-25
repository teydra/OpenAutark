// Whether a slide's links and videos can be tapped (24.12.2026): among the others a slide is small, and a tap on it means the slide;
// shown alone it is large enough, and a tap means what lies under it.
// Owns: that one switch and what a video does when tapped. Never: draws.

import { createContext } from 'preact';

/** What opens a video or a sound of the slide; null: nothing on it can be tapped. */
export const Live = createContext<{ play(part: string): void } | null>(null);
