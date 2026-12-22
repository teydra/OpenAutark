// What proot costs: the same few jobs, timed, on the phone, through proot on a Linux machine, and there without it (docs/PHONE_RUNTIME.md).
// Owns: the jobs and their one-line results. Never: judges them, or leaves its folder behind.
// Run: node speed.mjs (needs git and ripgrep). In Node, because Alpine's own date counts whole seconds only.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const cwd = mkdtempSync(join(tmpdir(), 'speed-'));
const jobs = [
  ['calculating in Node', process.execPath, '-e', 'let x = 0; for (let i = 0; i < 1e9; i++) x += i % 7'],
  ['starting Node', process.execPath, '-e', '0'],
  ['200 short programs', 'sh', '-c', 'i=0; while [ $i -lt 200 ]; do /bin/true; i=$((i+1)); done'],
  ['writing 1000 small files', 'sh', '-c', 'i=0; while [ $i -lt 1000 ]; do echo $i > f$i; i=$((i+1)); done'],
  ['git init', 'git', 'init', '-q', '.'],
  ['git add, 1000 files', 'git', 'add', '.'],
  ['git commit', 'git', '-c', 'user.name=a', '-c', 'user.email=a@example.invalid', 'commit', '-qm', 'all'],
  ['git status', 'git', 'status'],
  ['ripgrep over them', 'rg', '-c', '7', '.'],
];
let failed = false;
for (const [name, command, ...args] of jobs) {
  const from = performance.now();
  const { status, error } = spawnSync(command, args, { cwd, stdio: 'ignore' });
  console.log(`${(performance.now() - from).toFixed(0).padStart(6)} ms  ${name}${status === 0 ? '' : ` (failed: ${error?.message ?? status})`}`);
  failed ||= status !== 0;
}
rmSync(cwd, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
