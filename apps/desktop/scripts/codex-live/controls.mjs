// The counter-proofs of the Codex live check: readback.mjs against a temporary copy of the product with one behaviour
// broken. First an unbroken copy has to hold in both tool envelopes and names the model of each. A control passes only
// when the check goes red for exactly that reason (a shell control in its envelope); a check that stays green, or fails
// over something else, is not proof of anything and fails this script.
// Owns: the copy, each one-line breakage and the reason it must be caught with. Never: changes the checkout it copies,
// or reports its runs as results of the check.
//
//   node scripts/codex-live/controls.mjs <apps/desktop> <codex.exe> <pwsh.exe> <version> [--local]

import { spawn } from 'node:child_process';
import { cp, lstat, mkdtemp, readFile, rm, rmdir, symlink, unlink, writeFile, appendFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ENVELOPES, missingEnvelopes, PASSED } from './report.mjs';

const HELPER = 'src/runtime/engines/codex/helper-thread.ts';
const SESSIONS = 'src/runtime/engines/managed-session.ts';
const FEATURES = "...(features && typeof features === 'object' && !Array.isArray(features) ? features : {}), ";
const shellOn = { file: HELPER, find: `${FEATURES}...NATIVE_SHELL_OFF },`, put: `${FEATURES}shell_tool: true, unified_exec: true },`,
  reason: 'native shell', seen: (failed) => failed.last?.facts?.nativeOffered?.length > 0 };

/** Each breakage: the one place it changes (found exactly once), and how the check must name it. */
export const CONTROLS = [
  { name: 'shell-on-code-mode', ...shellOn, envelope: 'code mode' },
  { name: 'shell-on-direct', ...shellOn, envelope: 'direct' },
  { name: 'output-unmasked', file: 'src/runtime/tools/builtin/command.ts',
    // Only the head of the line: the live check runs a branch's counter-proofs against main, where the masking may read otherwise.
    find: 'const redact = (value: string) => ', put: 'const redact = (value: string) => value || ',
    reason: 'managed tool roundtrip with masked output not observed', seen: (failed) => failed.last?.facts?.output?.raw === true },
  { name: 'unmarked-ref-trusted', file: SESSIONS, find: 'if (!store) return false;', put: 'if (!store) return true;',
    reason: 'untrusted native ref must not reach provider' },
  { name: 'never-sealed', file: SESSIONS, find: 'if (file && measured) store.seal(key, file, measured, cli);',
    put: 'if (file && measured) store.pending(key, file);', reason: 'mark sealed' },
  { name: 'cold-after-restart', file: 'src/runtime/engines/managed-path.ts',
    find: "if (!row || row.state !== 'ready' || row.device_id !== this.device()) return false;", put: 'return false;',
    reason: 'after a restart the sealed ref resumes natively' },
];

/** `source` with the control's breakage; throws unless its place is there exactly once. */
export function breakSource(source, control) {
  const parts = source.split(control.find);
  if (parts.length !== 2) throw new Error(`control ${control.name}: its place is ${parts.length - 1} times in ${control.file}, expected once`);
  return parts.join(control.put);
}

/** Whether a run's outcome is the proof the control asks for. */
export function caught(control, code, failed) {
  // A signal or the timeout leaves no exit code: that is not the check going red.
  return typeof code === 'number' && code !== 0 && failed?.result === 'incomplete' && String(failed.reason).startsWith('assertion: ')
    && failed.reason.includes(control.reason) && (!control.envelope || failed.last?.facts?.envelope === control.envelope)
    && (control.seen?.(failed) ?? true);
}

/** The model per tool envelope the unbroken copy completed a session life with; throws unless it held in both. */
export function provenModels(code, result) {
  const missing = missingEnvelopes(result?.lifecycles);
  if (code !== 0 || result?.result !== PASSED || missing.length) {
    throw new Error(`the unbroken copy did not hold in both envelopes (exit ${code}, ${result?.result ?? 'no result'}${missing.length ? ', missing: ' + missing.join(', ') : ''})`);
  }
  return Object.fromEntries(ENVELOPES.map((envelope) => [envelope, result.lifecycles[envelope].model]));
}

function runCheck(copy, rest, control, model) {
  const readback = path.join(path.dirname(fileURLToPath(import.meta.url)), 'readback.mjs');
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [readback, copy, ...rest], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, AUTARK_LIVE_CONTROL: control.name, AUTARK_LIVE_MODEL: model ?? '' } });
    let out = '', err = '';
    child.stdout.on('data', (chunk) => { out += chunk; });
    // Only the result line is read from stderr; its free text is never repeated here.
    child.stderr.on('data', (chunk) => { err += chunk; });
    const timer = setTimeout(() => child.kill(), 180_000);
    child.on('close', (code) => {
      clearTimeout(timer);
      const line = `${out}\n${err}`.split(/\r?\n/).filter((one) => one.startsWith('{"result"')).at(-1);
      resolve({ code, result: line ? JSON.parse(line) : undefined });
    });
  });
}

async function inCopy(desktop, control, use) {
  const copy = await mkdtemp(path.join(process.env.RUNNER_TEMP || tmpdir(), 'codex-live-control-'));
  const modules = path.join(copy, 'node_modules');
  try {
    for (const part of ['src', 'test/unit', 'package.json']) await cp(path.join(desktop, part), path.join(copy, part), { recursive: true });
    await symlink(path.join(desktop, 'node_modules'), modules, 'junction');
    if (control.file) {
      const file = path.join(copy, control.file);
      await writeFile(file, breakSource(await readFile(file, 'utf8'), control));
    }
    return await use(copy);
  } finally {
    // The link first and on its own: the recursive removal must never walk into the checkout's node_modules.
    if (await lstat(modules).then(() => true, () => false)) await (process.platform === 'win32' ? rmdir(modules) : unlink(modules));
    await rm(copy, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
  }
}

const runControl = (desktop, rest, control, models) => inCopy(desktop, control, async (copy) => {
  const model = control.envelope && models[control.envelope];
  const { code, result } = await runCheck(copy, rest, control, model);
  const facts = result?.last?.facts;
  return { name: control.name, caught: caught(control, code, result), exit: code, phase: result?.phase,
    reason: result?.reason?.slice(0, 400) ?? result?.result ?? 'no result', model, envelope: facts?.envelope,
    turn: result?.last?.key, rawOutput: facts?.output?.raw };
});

async function main() {
  const [desktopArg, ...rest] = process.argv.slice(2);
  if (!desktopArg || rest.length < 3) throw new Error('usage: controls.mjs <apps/desktop> <codex.exe> <pwsh.exe> <version> [--local]');
  const [exe, ps, version, ...flags] = rest;
  const forward = [path.resolve(exe), ps, version, ...flags];
  const desktop = path.resolve(desktopArg);
  const baseline = { name: 'baseline' };
  const models = await inCopy(desktop, baseline, async (copy) => {
    const { code, result } = await runCheck(copy, forward, baseline);
    return provenModels(code, result);
  });
  console.log(`unbroken copy holds: ${ENVELOPES.map((envelope) => `${envelope} with ${models[envelope]}`).join(', ')}`);
  const results = [];
  for (const control of CONTROLS) {
    const one = await runControl(desktop, forward, control, models);
    results.push(one);
    console.log(`${one.caught ? 'red as expected' : 'NOT PROVEN'}: ${one.name} – ${String(one.reason).split('\n')[0]}`);
  }
  const missed = results.filter((one) => !one.caught).map((one) => one.name);
  const text = missed.length ? `controls not caught: ${missed.join(', ')}` : `all ${results.length} controls red as expected: ${results.map((one) => one.name).join(', ')}`;
  console.log(JSON.stringify({ result: text, cli: version, run: process.env.GITHUB_RUN_ID, controls: results }));
  if (process.env.GITHUB_ACTIONS === 'true') console.log(`::${missed.length ? 'error' : 'notice'} title=Codex live check ${version} counter-proofs::${text}`);
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, `### Counter-proofs\n\n${results.map((one) => `- ${one.caught ? 'red as expected' : '**not proven**'}: ${one.name}`).join('\n')}\n`);
  if (missed.length) process.exitCode = 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) await main();
