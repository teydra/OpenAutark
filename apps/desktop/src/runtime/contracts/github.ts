// Task 3.1.152 (09.12.2026): the one GitHub sign-in (runtime/github/signin.ts) as a member of RuntimeServices (merged by
// module augmentation, like the other late additions in this folder). Created in compose/services.ts; its star reader starts
// in main.ts (github/star.ts).
// Owns: the member declaration only.

import type { GitHubSignInService } from '../github/signin.ts';

declare module '../contracts.ts' {
  interface RuntimeServices {
    /** The one GitHub sign-in: device flow, token in the catalog (sec_github-signin). Missing = not wired (fakes). */
    github?: GitHubSignInService;
  }
}

export type { GitHubSignInService };
