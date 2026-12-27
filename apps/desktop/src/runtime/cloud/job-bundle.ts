// 2.1.107 (Claude cloud machine over its own channel): the small repository a cloud machine's session starts from. `claude
// --cloud` uploads it, and Claude Code's own hooks in it call Autark's runner there (resources/cloud/runner.mjs). Unlike
// bundle.ts (a whole Autark that joins the company) nothing of the company goes along: these files, all written here, and
// a key made for this one machine, which signs what the runner says (cloud/marker.ts).
//   <out>/.claude/settings.json   the two hooks
//   <out>/.autark/runner.mjs      the runner
//   <out>/.autark/machine.json    {key}
//   <out>/CLAUDE.md               what this is and how a job arrives, for the model there
// The folder stays the same for every start: Claude Code asks once per folder whether it may trust and upload it.
// Owns: what goes into that repository and its one commit. Never: starts a session, or puts anything else into it.

import { lstat, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { GitRunner } from '../git/exec.ts';
import { CloudError } from './channel.ts';

const RUNNER = 'node "$CLAUDE_PROJECT_DIR"/.autark/runner.mjs';
/** Seconds the message hook may hold: a job is waited for inside it (measured: 7200 is taken as given). */
export const HOOK_SECONDS = 7200;
/** The runner's wait may print little, yet Claude Code cuts a tool's output early by default. */
const OUTPUT_CHARS = 128_000;
const IDENTITY = { name: 'Autark', email: 'cloud@autark.invalid' };
// Git is slow on a PC whose CPU is full: `git init` alone took over 60 s (measured while git still ran below normal priority,
// 6.1.41), and its usual 30 s would end a start the person is waiting for.
const PATIENT = { timeoutMs: 300_000 };

export const jobSettings = () => ({
  hooks: {
    SessionStart: [{ hooks: [{ type: 'command', command: `${RUNNER} hook session`, timeout: 60 }] }],
    UserPromptSubmit: [{ hooks: [{ type: 'command', command: `${RUNNER} hook prompt`, timeout: HOOK_SECONDS }] }],
  },
  env: { BASH_MAX_TIMEOUT_MS: '600000' },
  bashOutputMaxChars: OUTPUT_CHARS,
});

const ABOUT = `# What this repository is

This cloud machine belongs to a user of Autark (Teydra Lab). Autark is the user's desktop app; it sends jobs to this machine as messages in this session. The repository holds only Autark's job runner, \`.autark/runner.mjs\`, which you may read.

How a job arrives: the repository's UserPromptSubmit hook takes the user's script and files out of the message, checks their sha256 and starts the script in \`~/.autark/jobs/<job>/work\`. For a job that takes longer, a message then asks you to run \`node .autark/runner.mjs wait <job>\`. It changes nothing: it waits until the job ends and prints one line that says how. A session with a running turn keeps the machine awake, which is all your turn is for.

Autark reads that line from the tool result, so nothing has to be repeated, summarised or formatted in your reply.
`;

/** Writes the repository to `out` (whatever an earlier machine left there goes) and commits it. */
export async function makeJobBundle(git: GitRunner, input: { out: string; runner: string; key: string }): Promise<void> {
  if (!git.resolve()) throw new CloudError('other', 'Git is missing on this PC.', { why: 'no_git' });
  // CloudMachines queues the uploads, but the previous terminal can still have this folder as its cwd
  // after publishing the result (on failure it even waits for Enter). Windows then refuses to remove it.
  // Keep the folder, not its contents: even .git must go so the last machine's key is not in the history.
  await mkdir(input.out, { recursive: true });
  if (!(await lstat(input.out)).isDirectory()) throw new Error('The cloud repository must not be a link.');
  for (const name of await readdir(input.out)) {
    await rm(path.join(input.out, name), { recursive: true, force: true, maxRetries: 3 });
  }
  const files: Record<string, string> = {
    '.gitattributes': '* -text\n', // the checkout there is byte for byte this one
    'CLAUDE.md': ABOUT,
    '.claude/settings.json': `${JSON.stringify(jobSettings(), null, 2)}\n`,
    '.autark/runner.mjs': (await readFile(input.runner, 'utf8')).replaceAll('\r\n', '\n'),
    '.autark/machine.json': `${JSON.stringify({ key: input.key })}\n`,
  };
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(input.out, ...name.split('/'));
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, text, { mode: 0o600 });
  }
  await git.out(input.out, ['init', '-q'], PATIENT);
  await git.out(input.out, ['add', '-f', '--', ...Object.keys(files)], PATIENT); // -f: a person's global ignore list may name .claude
  // The person's own git hooks and signing key have no part in this commit.
  await git.out(input.out, ['-c', 'core.hooksPath=.git/no-hooks', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'Autark cloud machine'], { ...PATIENT, identity: IDENTITY });
}
