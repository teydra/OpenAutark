// Windows integration: real descendants, no elevation, no unrelated PID is ever terminated by the test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { MEMORY_REFUSED, shellCommands, shellJobArgs, shellJobBroker, brokerPath } from '../../../src/runtime/system/shell-job.ts';
import { defaultShell, windowsShell, type ShellSpawn } from '../../../src/runtime/tools/builtin/files.ts';
import { runCommand } from '../../../src/runtime/tools/builtin/command.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';

test('broker discovery uses the app resource, not an installed service or cwd', () => {
  const base = path.resolve('parent with spaces', 'resources');
  assert.equal(brokerPath(path.join(base, 'app.asar', 'app', 'runtime.mjs'), false),
    path.join(base, 'app.asar.unpacked', 'resources', 'broker', 'AutarkDesktopBroker.exe'));
  assert.equal(brokerPath(path.join(base, 'src', 'runtime.mjs'), false), '');
});

test('the shell tool\'s command is known while it runs, one that did not start never is (the memory guard reads it)', async () => {
  const signal = new AbortController().signal;
  const owner = { agentId: '1.1.1', runId: 'run_a' };
  const child = defaultShell('exit 0', { cwd: os.tmpdir(), signal, owner });
  assert.deepEqual([...shellCommands()], [[child.pid, owner]]);
  await once(child, 'exit');
  assert.equal(shellCommands().size, 0);
  const failed = defaultShell('exit 0', { cwd: path.join(os.tmpdir(), 'no such folder', 'here'), signal });
  await once(failed, 'error');
  assert.equal(shellCommands().size, 0);
});

test('a command names the turn that started it; one of an agent of another PC or company names none, its number may be one of ours', async () => {
  const seen: unknown[] = [];
  const shell: ShellSpawn = (_command, options) => { seen.push(options.owner); throw new Error('not here'); };
  const services = { secrets: { redact: (text: string) => text }, runs: { item() {} } };
  for (const from of [{}, { fromPc: 'Studio' }, { fromCompany: 'ACME' }]) {
    const ctx = { agent: { id: '1.1.1' }, runId: 'run_a', signal: new AbortController().signal, status() {}, services, ...from } as unknown as ToolContext;
    await runCommand(shell, ctx, { command: 'exit 0', cwd: os.tmpdir(), timeoutSeconds: 5 });
  }
  assert.deepEqual(seen, [{ agentId: '1.1.1', runId: 'run_a' }, {}, {}]);
});

test('a command that hangs after Windows refused it memory: its turn still reads why, though the time limit cuts its last characters', async (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'autark-refused-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const script = path.join(dir, 'hang.cjs');
  writeFileSync(script, `console.error(${JSON.stringify(`${MEMORY_REFUSED}: short`)}); setTimeout(() => {}, 10_000);`);
  const ctx = { signal: new AbortController().signal, status() {}, services: { secrets: { redact: (text: string) => text }, runs: { item() {} } } } as unknown as ToolContext;
  const result = await runCommand(defaultShell, ctx, { command: `${process.platform === 'win32' ? '& ' : ''}"${process.execPath}" "${script}"`, cwd: os.tmpdir(), timeoutSeconds: 5 });
  const text = JSON.stringify(result.content);
  assert.match(text, /exit timeout/);
  assert.ok(text.includes(`${MEMORY_REFUSED}: this PC was almost out of it`), text);
});

const WIN = { skip: process.platform !== 'win32' || process.env.AUTARK_SHELL_JOB_TEST !== '1', timeout: 30_000 };
const quote = (text: string) => "'" + text.replaceAll("'", "''") + "'";
const alive = (pid: number) => {
  try { process.kill(pid, 0); return true; } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ESRCH') return false;
    throw e;
  }
};

async function until<T>(check: () => T | undefined, problem: string): Promise<T> {
  const deadline = Date.now() + 8_000;
  for (;;) {
    const result = check();
    if (result !== undefined) return result;
    assert.ok(Date.now() < deadline, problem);
    await wait(30);
  }
}

for (const end of ['timeout', 'cancel', 'control EOF'] as const) {
  test(`a Windows Job reaps root, child and grandchild on ${end}`, WIN, async (t) => {
    assert.ok(shellJobBroker(), 'CI must exercise the compiled job wrapper, not the compatibility fallback');
    const dir = mkdtempSync(path.join(os.tmpdir(), 'autark-shell job-'));
    t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
    const ready = path.join(dir, 'ready.json');
    const script = path.join(dir, 'tree.cjs');
    writeFileSync(script, `
      const { spawn } = require('node:child_process');
      const fs = require('node:fs');
      const [role, ready, parent, root] = process.argv.slice(2);
      const start = (role, parent) => spawn(process.execPath, [__filename, role, ready, parent, root],
        { stdio: 'inherit', windowsHide: true, detached: true });
      if (role === 'root') {
        start('child', 0).unref();
        setTimeout(() => {}, 25_000);
      } else if (role === 'child') {
        start('leaf', process.pid);
        setTimeout(() => {}, 25_000);
      } else {
        fs.writeFileSync(ready, JSON.stringify([Number(root), Number(parent), process.pid]));
        process.stdout.write('tree ready\\n');
        setTimeout(() => {}, 25_000);
      }
    `);
    const command = `& ${quote(process.execPath)} ${quote(script)} root ${quote(ready)} 0 $PID; exit 17`;
    const readTree = (): number[] | undefined => {
      try {
        const pids: number[] = JSON.parse(readFileSync(ready, 'utf8'));
        assert.equal(new Set(pids).size, 3);
        assert.ok(pids.every((pid) => Number.isSafeInteger(pid) && pid > 0));
        return pids;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT' || error instanceof SyntaxError) return undefined;
        throw error;
      }
    };
    const control = new AbortController();
    t.after(() => control.abort());
    // Concurrent control shell must survive cleanup of the tested tree.
    const neighbor = defaultShell("'neighbor'; Start-Sleep -Seconds 25", { cwd: dir, signal: control.signal });
    const neighborReady = once(neighbor.stdout!, 'data');

    if (end === 'timeout') {
      const limit = new AbortController();
      t.after(() => limit.abort());
      const ctx = {
        signal: limit.signal, status() {},
        services: {
          secrets: { redact: (text: string) => text },
          runs: { item() {} },
        },
      } as unknown as ToolContext;
      let close: Promise<unknown[]> | undefined;
      const shell: ShellSpawn = (cmd, opts) => {
        const child = defaultShell(cmd, opts);
        child.on('error', () => undefined); // runCommand handles the error; observe only close here
        close = new Promise((resolve) => child.once('close', (...args) => resolve(args)));
        return child;
      };
      const result = await runCommand(shell, ctx, { command, cwd: dir, timeoutSeconds: 12 }); // time for the fixture to start its tree
      assert.match(JSON.stringify(result.content), /exit timeout/);
      await close;
    } else {
      const stop = new AbortController();
      t.after(() => stop.abort());
      const child = defaultShell(command, { cwd: dir, signal: stop.signal });
      const close = once(child, 'close');
      child.stdout?.resume();
      child.stderr?.resume();
      const pids = await until(readTree, 'fixture did not start');
      assert.ok(pids.every(alive), 'tree existed before cleanup');
      if (end === 'cancel') stop.abort();
      if (end === 'control EOF') child.stdin!.end(); // same EOF as abrupt runtime exit
      const [code] = await close;
      if (end === 'control EOF') assert.equal(code, 1);
    }

    const pids = await until(readTree, 'fixture never registered descendants');
    await until(() => pids.every((pid) => !alive(pid)) || undefined, 'one or more descendants outlived the job');
    assert.match(String((await neighborReady)[0]), /neighbor/);
    assert.ok(alive(neighbor.pid!), 'one call must not kill the other');
    const neighborClose = once(neighbor, 'close');
    control.abort();
    await neighborClose;
  });
}

// The same limit with numbers of its own: "almost out of memory" begins at once, so the PC is never really used up here.
test('a command that takes memory as fast as it can is refused more, its turn reads why, and its neighbours run on', WIN, async (t) => {
  const broker = shellJobBroker();
  assert.ok(broker, 'CI must use the real job wrapper');
  const dir = mkdtempSync(path.join(os.tmpdir(), 'autark-shell memory-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const script = path.join(dir, 'grab.cjs');
  writeFileSync(script, `const kept = [];
    for (let i = 0; i < Number(process.argv[2]); i++) kept.push(Buffer.alloc(20 * 1048576, 1));
    console.log('took all of it');`);
  const MB = 1024 ** 2;
  const memory = { least: 500 * MB, keep: Number.MAX_SAFE_INTEGER };
  const shell: ShellSpawn = (command, options) => {
    const { file, args } = windowsShell(command, options.env);
    return spawn(broker, shellJobArgs(file, args, memory), { cwd: options.cwd, env: options.env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  };
  const grab = async (pieces: number) => {
    const ctx = { signal: new AbortController().signal, status() {}, services: { secrets: { redact: (text: string) => text }, runs: { item() {} } } } as unknown as ToolContext;
    const result = await runCommand(shell, ctx, { command: `& ${quote(process.execPath)} ${quote(script)} ${pieces}; exit $LASTEXITCODE`, cwd: dir, timeoutSeconds: 25 });
    return { failed: result.isError, text: JSON.stringify(result.content) };
  };
  const [small, big] = await Promise.all([grab(5), grab(60)]); // 100 MB and 1.2 GB
  assert.match(small.text, /took all of it/, 'a small command runs on a PC that is almost out of memory');
  assert.equal(small.failed, false);
  assert.doesNotMatch(small.text, /\[Autark\]/);
  assert.doesNotMatch(big.text, /took all of it/);
  assert.equal(big.failed, true, big.text);
  assert.match(big.text, /\[Autark\] Windows refused this command more memory/);
});

// 1.1.2027: PowerShell crashed after the refusal, and the type check below it kept 2.9 GB for 20 minutes.
for (const [how, last] of [['crashes', "[Environment]::FailFast('out of memory')"], ['fails', 'exit 3']] as const) {
  test(`a shell that ${how} after Windows refused its command memory leaves nothing of it running`, WIN, async (t) => {
    const broker = shellJobBroker();
    assert.ok(broker, 'CI must use the real job wrapper');
    const dir = mkdtempSync(path.join(os.tmpdir(), 'autark-shell crash-'));
    const ready = path.join(dir, 'ready.json'), stop = path.join(dir, 'stop'), script = path.join(dir, 'hang.cjs');
    t.after(async () => {
      writeFileSync(stop, 'stop'); // without the repair both would still run
      await wait(300);
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    });
    writeFileSync(script, `
      const fs = require('node:fs');
      const [role, ready, stop, parent] = process.argv.slice(2);
      setInterval(() => { if (fs.existsSync(stop)) process.exit(); }, 50);
      setTimeout(() => process.exit(), 25_000);
      if (role === 'child') require('node:child_process').spawn(process.execPath, [__filename, 'leaf', ready, stop, process.pid], { stdio: 'ignore', windowsHide: true });
      else {
        fs.writeFileSync(ready + '.part', JSON.stringify([Number(parent), process.pid]));
        fs.renameSync(ready + '.part', ready);
      }
    `);
    const quoted = [script, 'child', ready, stop].map((arg) => `"${arg}"`).join(' ');
    const command = [
      `Start-Process -FilePath ${quote(process.execPath)} -ArgumentList ${quote(quoted)} -WindowStyle Hidden;`,
      `while (-not (Test-Path -LiteralPath ${quote(ready)})) { Start-Sleep -Milliseconds 50 }`,
      `& ${quote(process.execPath)} -e 'const kept = []; for (let i = 0; i < 60; i++) kept.push(Buffer.alloc(20 * 1048576, 1))';`,
      last,
    ].join(' ');
    const { file, args } = windowsShell(command);
    const memory = { least: 500 * 1024 ** 2, keep: Number.MAX_SAFE_INTEGER };
    const child = spawn(broker, shellJobArgs(file, args, memory), { cwd: dir, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    t.after(() => child.kill());
    let said = '';
    child.stdout.resume();
    child.stderr.on('data', (data: Buffer) => { said += data; });
    const [code] = await once(child, 'exit');
    assert.ok(said.includes(MEMORY_REFUSED), said);
    assert.ok(how === 'crashes' ? code >= 0x80000000 : code === 3, `exit ${code}`);
    const pids: number[] = JSON.parse(readFileSync(ready, 'utf8'));
    // Windows' own list: a process that hangs while it ends keeps its memory, though process.kill(pid, 0) no longer finds it.
    const list = `@(Get-CimInstance Win32_Process -Filter '${pids.map((pid) => `ProcessId=${pid}`).join(' OR ')}').ProcessId -join ' '`;
    let left = '';
    for (let i = 0; i < 5; i++) {
      const asked = spawnSync(file, ['-NoProfile', '-NonInteractive', '-Command', list], { encoding: 'utf8', windowsHide: true });
      assert.equal(asked.status, 0, asked.stderr);
      left = asked.stdout.trim();
      if (!left) return;
      await wait(500);
    }
    assert.fail(`still running after the crash: ${left} of ${pids.join(' ')}`);
  });
}

test('a redirected Start-Process child survives a successful shell exit', WIN, async (t) => {
  assert.ok(shellJobBroker(), 'CI must use the real job wrapper');
  const dir = mkdtempSync(path.join(os.tmpdir(), 'autark-shell detached-'));
  const ready = path.join(dir, 'ready'), stopFile = path.join(dir, 'stop');
  const script = path.join(dir, 'job.cjs');
  let pid: number | undefined;
  t.after(async () => {
    writeFileSync(stopFile, 'stop');
    if (pid !== undefined) await until(() => !alive(pid!) || undefined, 'detached fixture did not stop');
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  writeFileSync(script, [
    "const fs = require('node:fs');",
    "const [ready, stop] = process.argv.slice(2);",
    "fs.writeFileSync(ready, String(process.pid));",
    "const timer = setInterval(() => { if (fs.existsSync(stop)) clearInterval(timer); }, 50);",
    "setTimeout(() => clearInterval(timer), 20_000).unref();",
  ].join('\n'));
  const quotedArgs = [script, ready, stopFile].map((arg) => '"' + arg + '"').join(' ');
  const command = [
    `$p = Start-Process -FilePath ${quote(process.execPath)} -ArgumentList ${quote(quotedArgs)} -WindowStyle Hidden -PassThru`,
    `-RedirectStandardOutput ${quote(path.join(dir, 'stdout.log'))} -RedirectStandardError ${quote(path.join(dir, 'stderr.log'))};`,
    '$p.Id; exit 17',
  ].join(' ');
  const controller = new AbortController();
  t.after(() => controller.abort());
  const child = defaultShell(command, { cwd: dir, signal: controller.signal });
  const stdout: Buffer[] = [], stderr: Buffer[] = [];
  child.stdout?.on('data', (data: Buffer) => stdout.push(data));
  child.stderr?.on('data', (data: Buffer) => stderr.push(data));
  const [code] = await once(child, 'close');
  assert.equal(code, 17, Buffer.concat(stderr).toString('utf8'));
  pid = Number(Buffer.concat(stdout).toString('utf8').trim());
  assert.ok(Number.isSafeInteger(pid) && pid > 0, 'Start-Process returned its child PID');
  const running = await until(() => {
    try { return Number(readFileSync(ready, 'utf8')) || undefined; }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error; }
  }, 'normal exit reaped the detached child');
  assert.equal(running, pid);
  assert.ok(alive(pid), 'a normal shell return keeps Start-Process alive');
});
