// The plugins of <data>/plugins as a member of RuntimeServices (merged by module augmentation, like the other late
// additions in this folder). Implemented by runtime/plugins/service.ts, created and started in compose/services.ts,
// closed by the compose/lifecycle.ts stop step 'plugins'.
// Owns: the member declaration only. Never: behaviour.

import type { Plugins } from '../plugins/service.ts';

declare module '../contracts.ts' {
  interface RuntimeServices {
    /** The plugins on this PC: the list, their pages, adding and removing. Missing = not wired (fakes). */
    plugins?: Plugins;
  }
}

export type { Plugins };
