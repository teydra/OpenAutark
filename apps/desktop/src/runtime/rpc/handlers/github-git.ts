// github.credential (2.1.101): the stored GitHub sign-in for one git command of an agent. git asks its credential helper, that is
// `wf git-credential` (wf-cli/git-credential.ts) in the agent's own shell, and that asks here – so clone, pull and push of a private
// repository work wherever an agent runs, without the token in a file, an argument or the environment.
// Who may: an agent's own shell alone, named and proven (Hello `agent`, http/ws.ts). The switch is the one for sign-ins
// (security/rpc-needs.ts githubGitNeed): open in Trust AI mode, asked in Secure mode by the gate every step passes.
// Owns: that the token goes to an agent, for https://github.com, and what stands in its way in plain words.
// Never: gives it to a phone, a browser, a linked PC or the bare launch token, or writes it anywhere (secrets/service.ts logs the use).

import '../../../shared/api/methods-github.ts'; // the method shapes (module augmentation)
import { WorkforceError } from '../../../shared/errors.ts';
import { GITHUB_SECRET_ID, isGitHubGit } from '../../../shared/model/github.ts';
import { githubGitNeed } from '../../security/rpc-needs.ts';
import type { HandlerTable } from '../table.ts';

export const NO_GITHUB = 'There is no GitHub sign-in on this device. The person signs in once in Autark under Settings › Apps › GitHub; then git reaches private repositories.';

export function register(table: HandlerTable): void {
  table.add('github.credential', {
    agent: githubGitNeed, secure: true,
    params: {
      type: 'object', required: ['protocol', 'host'], additionalProperties: false,
      properties: { protocol: { type: 'string', maxLength: 20 }, host: { type: 'string', maxLength: 300 } },
      description: 'For git\'s credential helper in an agent\'s shell: the stored GitHub sign-in for https://github.com. Agents run git itself, not this.',
    },
  }, async (params, ctx) => {
    const { scope } = ctx;
    if (scope?.kind !== 'owner' || !scope.agentId || scope.guest) throw new WorkforceError('forbidden', 'Only git in an agent\'s own shell gets the GitHub sign-in.');
    if (!isGitHubGit(params.protocol, params.host)) throw new WorkforceError('bad_request', 'The GitHub sign-in is for https://github.com only.');
    const { secrets } = ctx.services;
    if (!secrets.hasToken(GITHUB_SECRET_ID)) throw new WorkforceError('not_found', NO_GITHUB);
    const token = (await secrets.use(GITHUB_SECRET_ID, scope.agentId, 'github.com')).trim();
    if (!/^[\x21-\x7e]+$/.test(token)) throw new WorkforceError('unavailable', 'The stored GitHub sign-in is damaged. The person signs in again in Autark under Settings › Apps › GitHub.');
    return { token };
  });
}
