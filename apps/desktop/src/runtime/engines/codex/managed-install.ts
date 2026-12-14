// Owns: an explicitly provisioned Windows x64 installation. Each slot contains the publisher's vendor tree and
// receipt. Only the small "selected" file changes on promotion. A lease holding an old path can still finish.
// Never: adopts a discovered CLI, edits a previous slot or hands an account home to a probe.

import fs from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { runCli } from '../../accounts/cli.ts';
import type { Executable } from '../../accounts/executables.ts';
import type { CliUpdateDeps } from '../cli-update.ts';
import { verifiedCli } from '../managed-path.ts';
import { publishedArchive, sha256, unpackCodex } from './package.ts';
import { codexUpdateOffer, TAGS_URL } from './release.ts';

const executable = (file: string): Executable => ({ path: file, command: file, prefixArgs: [] });
const LIST_LIMIT = 16 * 1024 * 1024;
type Update = 'unmanaged' | 'busy' | 'current' | { from: string; to: string };

export class ManagedCodex {
  private readonly root: string;
  private readonly pointer: string;

  constructor(root: string) {
    if (!path.isAbsolute(root)) throw new Error('Expected an absolute managed CLI directory');
    this.root = root;
    this.pointer = path.join(root, 'selected');
  }

  private selected() {
    if (!fs.lstatSync(this.root).isDirectory() || !fs.lstatSync(this.pointer).isFile()) throw new Error('Invalid Codex selection');
    const slot = fs.readFileSync(this.pointer, 'utf8');
    if (!/^codex-[a-zA-Z0-9]{6}$/.test(slot)) throw new Error('Invalid Codex slot');
    const dir = path.join(this.root, slot);
    const vendor = path.join(dir, 'vendor');
    const bin = path.join(vendor, 'bin');
    const exe = path.join(bin, 'codex.exe');
    const receipt = path.join(dir, 'receipt.json');
    if (![dir, vendor, bin].every((p) => fs.lstatSync(p).isDirectory()) ||
        ![receipt, exe].every((p) => fs.lstatSync(p).isFile())) throw new Error('Invalid Codex installation');
    const { version, package: pkg, tarball, integrity, exeSha256 } = JSON.parse(fs.readFileSync(receipt, 'utf8'));
    if (typeof version !== 'string' || !verifiedCli('codex', version) || pkg !== `@openai/codex@${version}-win32-x64` ||
        typeof exeSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(exeSha256)) throw new Error('Unverified Codex selection');
    publishedArchive({ name: '@openai/codex', version: `${version}-win32-x64`, dist: { tarball, integrity } }, version);
    return { slot, exe, version, hash: exeSha256 };
  }

  async executable(): Promise<Executable | null> {
    const current = this.selected();
    return await sha256(current.exe) === current.hash ? executable(current.exe) : null;
  }

  async update(found: Executable, deps: CliUpdateDeps, idle: () => boolean): Promise<Update> {
    const current = this.selected();
    if (found.path !== current.exe || found.command !== current.exe || found.prefixArgs.length) return 'unmanaged';
    const lock = path.join(this.root, 'updating');
    try { fs.mkdirSync(lock); } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') return 'busy';
      throw error;
    }
    try {
      const fetcher = deps.fetcher ?? fetch;
      const tags = await fetcher(TAGS_URL, { redirect: 'error', signal: AbortSignal.timeout(30_000) });
      if (!tags.ok) throw new Error('Could not read Codex releases');
      const version = codexUpdateOffer(current.version, (await tags.json() as { latest?: unknown }).latest);
      if (!version || !verifiedCli('codex', version)) return 'current';
      if (!idle()) return 'busy';
      const slot = await mkdtemp(path.join(this.root, 'codex-'));
      let selected = false;
      try {
        if (!await this.probe(slot, version, deps, fetcher, idle)) return 'busy';
        const next = path.join(slot, 'selected');
        await writeFile(next, path.basename(slot), { flag: 'wx' });
        // No await between the final lease/selection check and the sole commit. No in-place write on a sharing violation.
        const prior = this.selected();
        if (prior.slot !== current.slot || prior.version !== current.version || prior.hash !== current.hash || !idle()) return 'busy';
        fs.renameSync(next, this.pointer);
        selected = true;
        return { from: current.version, to: version };
      } finally {
        if (!selected) await rm(slot, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
      }
    } finally {
      try { fs.rmdirSync(lock); } catch { deps.log.warn('Codex update lock could not be released'); }
    }
  }

  /** Use only the system tar and the candidate, both under a fresh home with an allowlisted environment. */
  private async probe(slot: string, version: string, deps: CliUpdateDeps, fetcher: typeof fetch, idle: () => boolean) {
    const home = path.join(slot, 'probe');
    await mkdir(home);
    const system = (deps.env ?? process.env).SystemRoot;
    if (!system || !path.win32.isAbsolute(system)) throw new Error('Missing Windows system directory');
    const env = { SystemRoot: system, HOME: home, USERPROFILE: home, CODEX_HOME: home, TEMP: home, TMP: home };
    const options = { env, cwd: home, owner: 'codex-update', timeoutMs: deps.timeoutMs ?? 30_000 };
    const tar = executable(path.win32.join(system, 'System32', 'tar.exe'));
    const { exe, receipt } = await unpackCodex(version, slot, fetcher, async (args) => {
      const result = await runCli(deps.supervisor, tar, args, { ...options, maxBytes: LIST_LIMIT, timeoutMs: deps.timeoutMs ?? 300_000 });
      if (result.timedOut || result.code !== 0 || result.stdout.length >= LIST_LIMIT) throw new Error('Codex archive failed');
      return result.stdout;
    });
    if (!idle()) return false;
    const smoke = await runCli(deps.supervisor, executable(exe), ['--version'], options);
    if (smoke.timedOut || smoke.code !== 0 || smoke.stdout.length > 256 || smoke.stdout.trim() !== `codex-cli ${version}` ||
        await sha256(exe) !== receipt.exeSha256) throw new Error('Codex smoke failed');
    await rm(home, { recursive: true, force: true });
    await writeFile(path.join(slot, 'receipt.json'), JSON.stringify(receipt), { flag: 'wx' });
    return true;
  }
}
