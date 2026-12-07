// KI-Texte 02.12.2026: the AI texts' standards and their feed from GitHub (runtime/texts/service.ts) as a member of
// RuntimeServices (merged by module augmentation, like the other late additions in this folder). Created in
// compose/services.ts; started in main.ts, stopped in compose/lifecycle.ts.
// Owns: the member declaration only.

import type { Texts } from '../texts/service.ts';

declare module '../contracts.ts' {
  interface RuntimeServices {
    /** Every AI text's standard (the app's own or a newer one from the feed) and the feed's timing. Missing = not wired (fakes). */
    texts?: Texts;
  }
}

export type { Texts };
