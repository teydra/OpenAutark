// RPC handlers of the one GitHub sign-in (task 3.1.152): github.status (open), github.signIn and github.signOut (the
// 'accounts' switch, like connecting an app; only on a secure transport – the code signs this app in).
// Owns: who may call. Never: the flow itself (github/signin.ts), or a token in an answer (git's one: github-git.ts).

import '../../../shared/api/methods-github.ts'; // the method shapes (module augmentation)
import '../../contracts/github.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import type { HandlerContext, HandlerTable } from '../table.ts';

const NONE = { type: 'object', properties: {}, additionalProperties: false } as const;

function service(ctx: HandlerContext) {
  const github = ctx.services.github;
  if (!github) throw new WorkforceError('unavailable', 'The GitHub sign-in is not available yet.');
  return github;
}

export function register(table: HandlerTable): void {
  table.add('github.status', { agent: 'open', params: { ...NONE, description: 'The GitHub sign-in: signed out, waiting for the code, or signed in as @login (never the token).' } },
    (_params, ctx) => service(ctx).view());
  table.add('github.signIn', { agent: 'accounts', secure: true, params: { ...NONE, description: 'Starts the GitHub sign-in (device flow): returns the code the person enters at github.com/login/device.' } },
    (_params, ctx) => service(ctx).begin());
  table.add('github.signOut', { agent: 'accounts', secure: true, params: { ...NONE, description: 'Stops a running GitHub sign-in or signs out; the catalog entry sec_github-signin goes.' } },
    (_params, ctx) => service(ctx).signOut());
}
