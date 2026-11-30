// identity-sync P4/P6 (30.11.2026): the numbers island (users and devices lists, each device's stamp counter – runtime/numbers)
// as an optional member of RuntimeServices (module augmentation, like the other late additions in this folder). Implemented
// and wired by P4; read by the version-vector sync (P6), the prompt legend and tools. Missing = not wired (fakes).
// Owns: the member declaration only.

import type { Numbers } from '../numbers/types.ts';

declare module '../contracts.ts' {
  interface RuntimeServices {
    /** Users and devices by number, and this device's stamps (runtime/numbers/types.ts). */
    numbers?: Numbers;
  }
}

export type { Numbers };
