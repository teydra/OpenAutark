// The shell of a runtime that lives inside the iPhone app: one line after the other, in a worker thread, in plain JavaScript (just-bash),
// with git (git.mjs). The runtime starts the thread and ends it (apps/desktop/src/host/inside-process.ts); the message in is
// {line, cwd, env}, the one back {stdout, stderr, code, busy}. Each line gets a new shell: it sees the files of the one before, not its variables.
// Owns: what a line sees (the mounted folders at their real paths, the commands the app ships) and its limits.
// Never: starts a program, runs a script in another language, or sees a file outside the mounted folders.

import { parentPort, workerData } from 'node:worker_threads';
import { Bash, InMemoryFs, MountableFs, ReadWriteFs, getCommandNames } from 'just-bash';
import { gitCommand } from './git.mjs';

/** Commands that would run code the app does not ship, or need a file it does not carry. */
const LEFT_OUT = new Set(['python', 'python3', 'js-exec', 'node', 'sqlite3']);
/** Where just-bash keeps its commands. The app's own PATH names folders of the device (on a simulator the Mac's) and would hide them all. */
const PATH = '/usr/bin:/bin';
/** The shell tool ends a line at its own time limit, so the shell's guards only have to stay out of the way of real work. Not so the one for
    output: it is held whole, beside the thread's own memory limit, and iOS ends an app that takes too much. */
const LIMITS = { maxExecutionTimeMs: 2 ** 31 - 1, maxLoopIterations: 1e9, maxCommandCount: 1e9, maxOutputSize: 16 * 1024 * 1024 };

const git = gitCommand(workerData.mounts);
/** git calls still at work. `timeout` stops waiting for one but cannot end it: the thread then says it is busy, and ends with the line. */
let working = 0;
const counted = { ...git, execute: async (...call) => { working += 1; try { return await git.execute(...call); } finally { working -= 1; } } };

parentPort.on('message', async ({ line, cwd, env }) => {
  const answer = (stdout, stderr, code) => { parentPort.postMessage({ stdout, stderr, code, busy: working > 0 }); };
  try {
    const { mounts } = workerData;
    const files = new MountableFs({ base: new InMemoryFs(), mounts: mounts.map(({ at, dir }) => ({ mountPoint: at, filesystem: new ReadWriteFs({ root: dir }) })) });
    if (!(await files.exists(cwd))) { answer('', `cd: ${cwd}: this folder is not open to the shell\n`, 1); return; }
    const shell = new Bash({ fs: files, cwd, env: { ...env, PATH }, commands: getCommandNames().filter((name) => !LEFT_OUT.has(name)), customCommands: [counted], executionLimits: LIMITS });
    const out = await shell.exec(line);
    answer(out.stdout, out.stderr, out.exitCode);
  } catch (error) { answer('', `${error?.message ?? error}\n`, 1); }
});
