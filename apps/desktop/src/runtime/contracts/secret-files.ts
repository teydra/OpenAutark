// B-044: the route files of the secrets catalog (<data>/secrets/<route>.md, the one store of what describes a secret)
// as a member of RuntimeServices (merged by module augmentation, like the other late additions in this folder).
// Implemented by runtime/secrets/files.ts, created in compose/services.ts, started by the vault's init(), stopped by the
// compose/lifecycle.ts stop step 'secret files'.
// Owns: the member declaration only.

import type { SecretFiles } from '../secrets/files.ts';

declare module '../contracts.ts' {
  interface RuntimeServices {
    /** The route files of the vault: "value missing" entries, quiet notices, the folder. Missing = not wired (fakes). */
    secretFiles?: SecretFiles;
  }
}

export type { SecretFiles };
