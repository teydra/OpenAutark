// RPC contract part: the one GitHub sign-in (task 3.1.152) – Settings › Apps shows it, starts it and signs out. Handlers:
// runtime/rpc/handlers/github.ts. Merged into Methods by module augmentation. Owns: these shapes. Never: behaviour.

import type { GitHubSignIn } from '../model/github.ts';

declare module '../api/methods.ts' {
  interface Methods {
    /** The sign-in: signed out, waiting for the code to be entered on GitHub, or signed in as @login. */
    'github.status': { params: void; result: GitHubSignIn };
    /** Starts the device flow: the code the person enters at github.com/login/device. */
    'github.signIn': { params: void; result: GitHubSignIn };
    /** Stops a running sign-in, or signs out (the catalog entry goes). */
    'github.signOut': { params: void; result: GitHubSignIn };
    /** The stored token for one git command of an agent, asked for by its credential helper (runtime/wf-cli/git-credential.ts). Handler: github-git.ts. */
    'github.credential': { params: { protocol: string; host: string }; result: { token: string } };
  }
}

export {};
