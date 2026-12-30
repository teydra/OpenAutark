// Windows native timer/power helper idle memory. No remote wake: that belongs to the bundled Node script.
// node measure.mjs --exe <AutarkWakeHelper.exe> [--minutes 5] [--env NAME=VALUE]... [--out result.json]
// --pid <pid> samples an existing helper instead. --regions adds a private memory breakdown.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const option = (name, fallback) => { const at = args.indexOf(`--${name}`); return at >= 0 && args[at + 1] !== undefined ? args[at + 1] : fallback; };
const exe = option('exe');
const attach = option('pid');
const minutes = Number(option('minutes', '5'));
const out = option('out');
// like production (broker supervisor and sleeper.ts start the helper with these two GC settings); `--plain` starts it without
const gcEnv = args.includes('--plain') ? {} : { COMPlus_gcConcurrent: '0', COMPlus_GCgen0size: '100000' };
const extraEnv = { ...gcEnv, ...Object.fromEntries(args.flatMap((value, at) => (value === '--env' && args[at + 1]?.includes('=') ? [args[at + 1].split(/=(.*)/s).slice(0, 2)] : []))) };
if (!exe && !attach) { console.error('usage: node measure.mjs --exe <AutarkWakeHelper.exe> | --pid <pid> [--minutes 5] [--env NAME=VALUE] [--out file.json]'); process.exit(2); }

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..'); // apps/desktop
const src = (rel) => import(pathToFileURL(path.join(root, 'src', rel)).href);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const stamp = (what) => console.error(`${new Date().toISOString()} ${what}`);
const mb = (bytes) => Math.round((bytes / 1048576) * 10) / 10;

/** Working set, private bytes and private working set of one process, by the same numbers Task Manager and Get-Process show. */
function sample(pid, modules = false) {
  const script = `$p = Get-Process -Id ${pid} -ErrorAction Stop; $c = Get-CimInstance Win32_PerfFormattedData_PerfProc_Process -Filter 'IDProcess=${pid}';`
    + ` $m = if (${modules ? '$true' : '$false'}) { @($p.Modules | Sort-Object ModuleMemorySize -Descending | Select-Object -First 12 | ForEach-Object { $_.ModuleName + ' ' + [int]($_.ModuleMemorySize / 1024) + 'K' }) } else { @() };`
    + ` [pscustomobject]@{ ws = $p.WorkingSet64; pb = $p.PrivateMemorySize64; pws = [int64]$c.WorkingSetPrivate; threads = $p.Threads.Count; handles = $p.HandleCount; modules = $m; moduleCount = $p.Modules.Count } | ConvertTo-Json -Compress`;
  const run = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', windowsHide: true });
  if (run.status !== 0) throw new Error(`sampling ${pid} failed: ${run.stderr || run.stdout}`);
  const value = JSON.parse(run.stdout.trim());
  return { at: new Date().toISOString(), workingSetMB: mb(value.ws), privateBytesMB: mb(value.pb), privateWorkingSetMB: mb(value.pws), threads: value.threads, handles: value.handles, moduleCount: value.moduleCount, modules: value.modules };
}

const samples = [];
let child; let work; let result; let regionsText = '';
try {
  let pid = attach ? Number(attach) : undefined;
  if (exe) {
    if (!existsSync(exe)) throw new Error(`no such file: ${exe}`);
    const { generateEd25519, rawPublic, exportPrivate, b64url } = await src('runtime/devices/keys.ts');
    work = mkdtempSync(path.join(tmpdir(), 'wf-measure-'));
    const data = path.join(work, 'data');
    mkdirSync(path.join(data, 'logs'), { recursive: true });
    const helperKey = generateEd25519();
    const helperPub = b64url(rawPublic(helperKey.publicKey));
    writeFileSync(path.join(data, 'wake.json'), JSON.stringify({ v: 1, key: { pub: helperPub, pkcs8: exportPrivate(helperKey.privateKey) }, pins: [] }));
    // No work or due time is present, so this executable must never start.
    const stubExe = process.execPath;
    child = spawn(exe, [path.join(data, 'wake.json'), '--app', stubExe, '--', '--company=company-9'], { env: { ...process.env, ...extraEnv }, stdio: 'ignore', windowsHide: true });
    pid = child.pid;
    stamp(`helper started, pid ${pid}${Object.keys(extraEnv).length ? ` with ${Object.keys(extraEnv).join(', ')}` : ''}`);
  }
  // idle: a sample every 30 s after a first one 10 s in; the last one is the "after N minutes" value
  const idleStart = Date.now();
  await sleep(10_000);
  samples.push({ afterSeconds: 10, ...sample(pid) });
  while (Date.now() - idleStart < minutes * 60_000) {
    await sleep(Math.min(30_000, Math.max(0, minutes * 60_000 - (Date.now() - idleStart))));
    const modules = Date.now() - idleStart >= minutes * 60_000 - 1_000;
    samples.push({ afterSeconds: Math.round((Date.now() - idleStart) / 1000), ...sample(pid, modules) });
    stamp(`idle ${samples.at(-1).afterSeconds} s: ws ${samples.at(-1).workingSetMB} MB, private bytes ${samples.at(-1).privateBytesMB} MB`);
  }
  const last = samples.at(-1);
  if (args.includes('--regions')) {
    const run = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(path.dirname(fileURLToPath(import.meta.url)), 'regions.ps1'), '-ProcessId', String(pid)], { encoding: 'utf8', windowsHide: true });
    regionsText = run.status === 0 ? run.stdout.trim() : `regions failed: ${run.stderr || run.stdout}`;
  }
  result = { exe: exe ? path.basename(exe) : `pid ${attach}`, env: extraEnv, minutes, afterMinutes: { workingSetMB: last.workingSetMB, privateBytesMB: last.privateBytesMB, privateWorkingSetMB: last.privateWorkingSetMB, threads: last.threads, handles: last.handles, moduleCount: last.moduleCount }, modules: last.modules, samples: samples.map(({ modules: _modules, ...rest }) => rest) };
} finally {
  if (child && child.exitCode === null) child.kill();
  await sleep(300);
  if (work) try { rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* a stand-in still ends */ }
}

if (out) writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`);
const row = (value) => `| ${value.afterSeconds} s | ${value.workingSetMB} | ${value.privateBytesMB} | ${value.privateWorkingSetMB} | ${value.threads} |`;
console.log(`## Wake helper at idle – ${result.exe}${Object.keys(result.env).length ? ` with ${Object.entries(result.env).map(([k, v]) => `${k}=${v}`).join(' ')}` : ''}\n`);
console.log(`**After ${minutes} min: working set ${result.afterMinutes.workingSetMB} MB, private bytes ${result.afterMinutes.privateBytesMB} MB** (private working set ${result.afterMinutes.privateWorkingSetMB} MB, ${result.afterMinutes.threads} threads, ${result.afterMinutes.handles} handles, ${result.afterMinutes.moduleCount} modules). Target: each under 20 MB.\n`);
console.log('| idle | working set MB | private bytes MB | private working set MB | threads |\n|---|---|---|---|---|');
for (const value of samples) console.log(row(value));
if (result.modules?.length) console.log(`\nLargest modules: ${result.modules.join(', ')}`);
if (regionsText) console.log(`\nWhere the private memory sits:\n${regionsText}`);
