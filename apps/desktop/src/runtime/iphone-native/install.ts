// The native iPhone helper is a separate GPL-3.0 program, fetched only when the person turns it on.
// Owns: a private, pinned Python environment and its removal. Never: system Python, pip configuration, or bundled GPL code.
import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { WorkforceError } from '../../shared/errors.ts';
import { run } from './process.ts';

const UV = 'https://github.com/astral-sh/uv/releases/download/0.14.0/uv-x86_64-pc-windows-msvc.zip';
const UV_HASH = '4599e5fcab7f4eb1c1524c2ead0a95f825971b5d32015cdc22477193b4b7e27f';
export const PMD_VERSION = '11.85.1';
export const PYTHON_VERSION = '3.12.12';

export class NativeHelper {
  readonly folder: string;
  readonly python: string;
  busy = false;
  private resources: string;
  constructor(data: string, resources: string) {
    this.resources = resources;
    this.folder = path.join(data, 'iphone-native-helper');
    this.python = path.join(this.folder, 'env', 'Scripts', 'python.exe');
  }
  installed(): boolean { return existsSync(path.join(this.folder, 'ready.json')) && existsSync(this.python); }
  async install(signal?: AbortSignal): Promise<void> {
    if (process.platform !== 'win32' || process.arch !== 'x64') throw new WorkforceError('unavailable', 'This preview sets up the iPhone helper on Windows x64 only.');
    if (this.busy) throw new WorkforceError('conflict', 'The iPhone helper is already being set up.');
    if (this.installed()) return;
    this.busy = true;
    // The managed Python lives at its final path: virtual environments cannot be moved afterwards.
    const download = path.join(this.folder, `download-${randomUUID()}`);
    try {
      await mkdir(download, { recursive: true });
      const response = await fetch(UV, { signal: AbortSignal.any([signal ?? new AbortController().signal, AbortSignal.timeout(120_000)]) });
      if (!response.ok) throw new Error('download');
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length > 80 * 1024 * 1024 || createHash('sha256').update(bytes).digest('hex') !== UV_HASH) throw new Error('checksum');
      const archive = path.join(download, 'uv.zip');
      await writeFile(archive, bytes);
      // Only a checked archive, into our new empty directory; no downloaded script is executed.
      const quote = (s: string) => `'${s.replaceAll("'", "''")}'`;
      await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$ProgressPreference='SilentlyContinue'; Expand-Archive -LiteralPath ${quote(archive)} -DestinationPath ${quote(path.join(download, 'uv'))} -ErrorAction Stop`], { cwd: download, signal, ms: 120_000 });
      const uv = path.join(download, 'uv', 'uv.exe');
      const env: NodeJS.ProcessEnv = { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, TEMP: download, TMP: download, HOME: this.folder, USERPROFILE: this.folder,
        UV_PYTHON_INSTALL_DIR: path.join(this.folder, 'python'), UV_CACHE_DIR: path.join(this.folder, 'cache'), UV_NO_CONFIG: '1', UV_NO_PROGRESS: '1' };
      // uv's pinned distribution includes Python download hashes; it verifies the managed runtime itself.
      await run(uv, ['--no-config', 'venv', '--managed-python', '--python', PYTHON_VERSION, path.join(this.folder, 'env')], { cwd: download, env, signal, ms: 300_000 });
      const lock = path.join(this.resources, 'iphone-native', 'windows-py312.lock');
      await run(uv, ['--no-config', 'pip', 'sync', '--python', this.python, '--require-hashes', '--only-binary', ':all:', '--index-url', 'https://pypi.org/simple', lock], { cwd: download, env, signal, ms: 300_000 });
      const version = await run(this.python, ['-I', '-c', 'import importlib.metadata;print(importlib.metadata.version("pymobiledevice3"))'], { cwd: this.folder, signal });
      if (version.trim() !== PMD_VERSION) throw new Error('version');
      await writeFile(path.join(this.folder, 'ready.json'), JSON.stringify({ helper: PMD_VERSION, python: PYTHON_VERSION }));
    } catch {
      throw new WorkforceError('unavailable', 'The iPhone helper could not be installed. Check the internet connection and free disk space, then try again. No system Python was changed.');
    } finally { this.busy = false; await rm(download, { recursive: true, force: true }).catch(() => undefined); }
  }
  async remove(): Promise<void> {
    if (this.busy) throw new WorkforceError('conflict', 'Wait until the iPhone helper setup finishes.');
    await rm(this.folder, { recursive: true, force: true });
  }
}
