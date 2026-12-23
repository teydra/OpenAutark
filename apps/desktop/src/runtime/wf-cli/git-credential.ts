// `wf git-credential get|store|erase` (2.1.101): the credential helper git itself runs in an agent's shell (engines/git-signin.ts
// names it to git, for https://github.com alone). `get` asks the runtime for the stored GitHub sign-in (github.credential) and
// answers in git's own words (git-scm.com/docs/git-credential); `store` and `erase` do nothing: the sign-in lives in Autark.
// The answer is a ready Authorization header marked ephemeral. git hands it to every other helper it has for github.com with that
// mark, and its own `store` and `cache` keep none of it (git 2.46, credential-store.c, credential-cache--daemon.c). As user name and
// password `store` wrote it to its file (tried 23.12.2026 with git 2.43 and 2.56). So a git that cannot take the header gets no
// token, but a sentence.
// Owns: reading git's question strictly, and the answer. Never: answers for another address, or prints the token anywhere but to git.

import { isGitHubGit } from '../../shared/model/github.ts';
import type { Command } from './commands.ts';
import { CliError } from './errors.ts';

const ACTIONS = ['get', 'store', 'erase'];

export interface GitQuestion { protocol: string; host: string; capabilities: string[] }

/** git's question: `key=value` lines up to an empty one. Anything git would not write is refused, never guessed at (CVE-2020-5260 and after). */
export function gitQuestion(input: string): GitQuestion {
  const odd = () => new CliError('bad_request', 'git asked for a sign-in in a form Autark does not know.');
  if (/[\r\0]/.test(input)) throw odd();
  const one = new Map<string, string>();
  const capabilities: string[] = [];
  for (const line of input.split('\n')) {
    if (!line) break;
    const eq = line.indexOf('=');
    if (eq < 1) throw odd();
    const [key, value] = [line.slice(0, eq), line.slice(eq + 1)];
    if (key === 'capability[]') capabilities.push(value);
    if (key.endsWith('[]')) continue;
    if (one.has(key)) throw odd();
    one.set(key, value);
  }
  const [protocol, host] = [one.get('protocol'), one.get('host')];
  if (!protocol || !host) throw odd();
  return { protocol, host, capabilities };
}

/** What git reads back: the header for this one request. */
export const gitAnswer = (token: string): string[] => [
  'capability[]=authtype', 'authtype=Basic', `credential=${Buffer.from(`x-access-token:${token}`).toString('base64')}`, 'ephemeral=1', '',
];

export const gitCredential: Command = {
  usage: 'git-credential get|store|erase',
  summary: 'What git itself runs for a sign-in at github.com.',
  hidden: true,
  options: [],
  arity: [1, 1],
  check(parsed) {
    if (!ACTIONS.includes(parsed.args[0]!)) throw new CliError('bad_request', 'Usage: wf git-credential get|store|erase');
  },
  nothingToDo: (parsed) => parsed.args[0] !== 'get',
  async run(ctx) {
    const asked = gitQuestion(await ctx.stdin());
    if (!isGitHubGit(asked.protocol, asked.host)) throw new CliError('bad_request', 'Autark\'s GitHub sign-in is for https://github.com only.');
    if (!asked.capabilities.includes('authtype')) throw new CliError('failed', 'This git is too old to take the GitHub sign-in safely: it needs git 2.46 or newer.');
    const { token } = await ctx.rpc.call('github.credential', { protocol: asked.protocol, host: asked.host }) as { token: string };
    ctx.out.lines(gitAnswer(token));
  },
};
