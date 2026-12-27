// The end-to-end tests of a night (.github/workflows/e2e-nightly.yml): every file in test/e2e by itself, one after another, each
// with its own time limit, so that one hanging file neither hides the others nor leaves its runtime behind. A new file joins by
// lying there. At the end one line per file, the red ones last with the test that failed.
// A file in which no test ran counts as red: a test that skips itself every night is as good as none (6.1.4 – the two-PC test had
// been out of date for weeks, and nobody saw it).
// node --test tells why a test failed only once its file ends. A file that never ends is killed at its limit, so this script is
// also a second reporter: it notes each test's start and failure, and a killed file prints them with the processes still there.
// Owns: which file belongs to which job, the time limit, the verdict. Never: builds the app, installs anything, tries a red file again.
// Run: npm run build && node scripts/e2e-night.mjs headless|browser [part of a file name …]

import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LIMIT_MS = 8 * 60_000;
/** Not at night, with the reason. */
const LEFT_OUT = [[/^runtime-real/, 'needs a signed-in model account'], [/^meeting-media-proof/, 'opt-in: MEETING_PROOF, Linux with turnserver']];
const BROWSER = /^(pwa|browser|meeting-guest|phone-app)-?/;

/** Which files a job runs, and which none runs, with the reason. */
export function share(files) {
  const out = { headless: [], browser: [], left: [] };
  for (const file of files.filter((name) => name.endsWith('.test.mjs')).sort()) {
    const why = LEFT_OUT.find(([name]) => name.test(file))?.[1];
    if (why) out.left.push({ file, why });
    else out[BROWSER.test(file) ? 'browser' : 'headless'].push(file);
  }
  return out;
}

/** What a file's run says: its exit code, whether its time ran out, and the end of what node --test printed. */
export function verdict({ code, late, text }) {
  const count = (what) => Number(new RegExp(`^ℹ ${what} (\\d+)`, 'm').exec(text)?.[1] ?? 0);
  const failed = [...new Set([...text.matchAll(/^\s*✖ (.+?)(?: \([\d.]+ms\))?$/gm)].map((match) => match[1]))].filter((name) => name !== 'failing tests:');
  const pass = count('pass');
  if (late) return { ok: false, note: `stopped after ${LIMIT_MS / 60_000} minutes${failed.length ? `, still running after a failure: ${failed.slice(0, 3).join('; ')}` : ''}` };
  if (code !== 0) return { ok: false, note: failed.slice(0, 3).join('; ') || `exit code ${code}` };
  if (!pass) return { ok: false, note: 'no test ran in it' };
  const skipped = count('skipped');
  return { ok: true, note: `${pass} passed${skipped ? `, ${skipped} skipped` : ''}` };
}

/** The second reporter (node --test loads this file for it): what began and what failed, at once. */
export default async function* asItHappens(source) {
  for await (const { type, data } of source) {
    if (type === 'test:dequeue') yield `began: ${data.name}\n`;
    if (type === 'test:fail') yield `failed: ${data.name}\n${data.details?.error?.cause?.stack ?? data.details?.error?.stack ?? data.details?.error}\n`;
  }
}

/** Why a file did not end: what its tests said so far and which of its processes (group `pid`) still run. */
function whyLate(pid, notes) {
  let said = '';
  try { said = readFileSync(notes, 'utf8'); } catch { /* it wrote none */ }
  let running = '';
  try { running = execFileSync('ps', ['-eo', 'pgid,pid,etime,rss,args'], { encoding: 'utf8' }).split('\n').filter((line) => line.trim().startsWith(`${pid} `)).map((line) => line.slice(0, 300)).join('\n'); } catch { /* no ps here */ }
  return `\nStopped at its limit. Its tests so far:\n${said || '(nothing)'}\nStill running (group, pid, time, KB, command):\n${running || '(unknown)'}\n`;
}

function run(file) {
  return new Promise((resolve) => {
    const notes = path.join(os.tmpdir(), `e2e-night-${process.pid}.txt`);
    const child = spawn(process.execPath, ['--test', '--test-reporter=spec', '--test-reporter-destination=stdout', '--test-reporter=./scripts/e2e-night.mjs', `--test-reporter-destination=${notes}`, path.join('test', 'e2e', file)], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
    // Its whole group: a runtime the test started must not stay behind and take the next file's memory.
    const end = () => { try { if (process.platform === 'win32') child.kill('SIGKILL'); else process.kill(-child.pid, 'SIGKILL'); } catch { /* nothing left of it */ } };
    let text = '';
    let late = false;
    for (const from of [child.stdout, child.stderr]) from.on('data', (chunk) => { process.stdout.write(chunk); text = (text + chunk).slice(-400_000); });
    const timer = setTimeout(() => { late = true; console.log(whyLate(child.pid, notes)); end(); }, LIMIT_MS);
    child.once('exit', end);
    child.once('close', (code) => { clearTimeout(timer); rmSync(notes, { force: true }); resolve({ code, late, text }); });
  });
}

async function main([job, ...parts]) {
  const all = share(readdirSync(path.join(root, 'test', 'e2e')));
  if (job !== 'headless' && job !== 'browser') { console.error('Which job? headless or browser'); return 2; }
  const files = all[job].filter((file) => !parts.length || parts.some((part) => file.includes(part)));
  if (!files.length) { console.error('No file fits.'); return 2; }
  const rows = [];
  for (const file of files) {
    console.log(`::group::${file}`);
    const from = Date.now();
    const said = verdict(await run(file));
    console.log('::endgroup::');
    rows.push({ file, ...said, seconds: Math.round((Date.now() - from) / 1000) });
    console.log(`${said.ok ? 'ok ' : 'RED'} ${file} – ${said.note} (${rows.at(-1).seconds} s)`);
  }
  const red = rows.filter((row) => !row.ok);
  console.log(`\n${rows.length - red.length} of ${rows.length} files green`);
  for (const row of rows.filter((one) => one.ok)) console.log(`ok  ${row.file} (${row.seconds} s) ${row.note}`);
  for (const { file, why } of all.left) console.log(`--  ${file}: ${why}`);
  for (const row of red) console.log(`RED ${row.file} (${row.seconds} s) ${row.note}`);
  const table = [`### ${job}: ${rows.length - red.length} of ${rows.length} files green`, '', '| file | | seconds | |', '|---|---|---|---|',
    ...[...red, ...rows.filter((row) => row.ok)].map((row) => `| ${row.file} | ${row.ok ? 'ok' : '**red**'} | ${row.seconds} | ${row.note.replaceAll('|', '\\|')} |`), ''];
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, table.join('\n'));
  return red.length ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
