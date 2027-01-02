// services.waits: what agents sleep on and wait for (merged by module augmentation, like the other late additions here).
// Owns: that member. Never: behaviour.

import type { Waits } from '../waits/service.ts';

declare module '../contracts.ts' {
  interface RuntimeServices {
    /** Alarm clocks and waits of agents (waits/service.ts); set by compose/services.ts. */
    waits?: Waits;
  }
}
