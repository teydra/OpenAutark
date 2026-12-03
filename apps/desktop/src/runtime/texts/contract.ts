// The text feed (service.ts) as an optional member of RuntimeServices (module augmentation, like usage/contract.ts).
// Wired in compose/services.ts. Missing = not wired (fakes, tests, a build from source): the shipped texts only.
// Owns: the member declaration. Never: behaviour.

import type { TextFeed } from './service.ts';

declare module '../contracts.ts' {
  interface RuntimeServices {
    /** 03.12.2026: the AI text feed – newer prompts and skill texts from GitHub main, checked and kept beside the shipped ones. */
    texts?: TextFeed;
  }
}
