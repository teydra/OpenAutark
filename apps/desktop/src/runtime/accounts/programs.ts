// 22.12.2026 (Claude Opus 5.6 came out, and Autark listed it nowhere: the Codex desktop app's copy stayed at 0.177.4 for good,
// since Autark never touches a copy another app manages): Autark's own copies of the plan CLIs, one folder per version in this
// PC's programs folder beside the companies (root/companies.ts programsFolder), shared by every company's runtime:
// "<programs>/<cli>/<version>/node_modules/…", installed by npm from the official package (engines/cli-update.ts) when the
// copy on this PC is managed by another app or cannot be updated while it runs. The finder takes the newest of them before
// any other copy (accounts/executables.ts). A version folder holding RETIRED_FILE is no longer chosen – the copy on the PC
// got ahead of it, or a newer own one came – and goes once nothing runs from it.
// 28.12.2026: on a phone (accounts/phone-install.ts) also Grok Build, Kimi Code, GitHub Copilot CLI and Gemini CLI live here; a PC keeps
// those four where their makers' installers put them. Two of them are Node.js scripts, so ownExecutable says how a program starts.
// Owns: the folder layout, the version order, the program inside a version folder. Never: installs, deletes or runs anything.

import * as path from 'node:path';
import type { Executable } from './executables.ts';

/** Named as the finder names them (accounts/executables.ts CliId). */
export const OWN_CLIS = ['claude', 'codex', 'grok', 'kimi', 'copilot', 'gemini'] as const;
export type OwnCli = (typeof OWN_CLIS)[number];
export const isOwnCli = (id: string | undefined): id is OwnCli => (OWN_CLIS as readonly (string | undefined)[]).includes(id);
/** The official npm package each own copy is installed from. */
export const OWN_PACKAGES: Record<OwnCli, string> = {
  claude: '@anthropic-ai/claude-code', codex: '@openai/codex', grok: '@xai-official/grok', kimi: '@moonshot-ai/kimi-code', copilot: '@github/copilot', gemini: '@google/gemini-cli',
};
/** In a version folder: this copy is no longer chosen and goes once nothing runs from it. */
export const RETIRED_FILE = '.retired';
/** A version folder's name, also the only version an install takes: a plain release ("2.1.354", "0.179.0"). */
export const RELEASE = /^\d{1,4}\.\d{1,4}\.\d{1,6}$/;
/** Codex's native package and its target per platform and processor, as @openai/codex's bin/codex.js names them. */
const CODEX_TARGETS: Record<string, string> = {
  'linux-x64': 'x86_64-unknown-linux-musl', 'linux-arm64': 'aarch64-unknown-linux-musl',
  'darwin-x64': 'x86_64-apple-darwin', 'darwin-arm64': 'aarch64-apple-darwin',
  'win32-x64': 'x86_64-pc-windows-msvc', 'win32-arm64': 'aarch64-pc-windows-msvc',
};

/** The program of the CLIs Autark keeps only on a phone, in their packages for its Linux (musl). */
const PHONE_PROGRAMS: Record<Exclude<OwnCli, 'claude' | 'codex'>, (arch: string) => string> = {
  grok: (arch) => `@xai-official/grok-linux-${arch}/bin/grok`,
  kimi: () => '@moonshot-ai/kimi-code/dist/main.mjs',
  copilot: (arch) => `@github/copilot-linuxmusl-${arch}/copilot`,
  gemini: () => '@google/gemini-cli/bundle/gemini.js',
};

/** How the program of an own copy starts: a script by this runtime's own Node.js, anything else by itself. */
export function ownExecutable(file: string): Executable {
  return /\.m?js$/.test(file) ? { command: process.execPath, prefixArgs: [file], path: file } : { command: file, prefixArgs: [], path: file };
}

/** The folder of one CLI's own copies. */
export function cliFolder(programs: string, cli: OwnCli, platform: NodeJS.Platform = process.platform): string {
  return (platform === 'win32' ? path.win32 : path.posix).join(programs, cli);
}

/**
 * The program inside a version folder, first the place npm puts it in a plain install, then the one of a nested install;
 * empty where this platform has no build (Codex on a 32-bit PC). Claude Code's package names its program bin/claude.exe on
 * every platform (its postinstall puts the native build there); Codex's wrapper script only starts the native build of its
 * platform package, so the finder starts that one directly (no Node.js in between).
 */
export function ownPrograms(versionDir: string, cli: OwnCli, platform: NodeJS.Platform = process.platform, arch: string = process.arch): string[] {
  const join = platform === 'win32' ? path.win32.join : path.posix.join;
  if (cli === 'claude') return [join(versionDir, 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe')];
  if (cli !== 'codex') return platform === 'linux' ? [join(versionDir, 'node_modules', PHONE_PROGRAMS[cli](arch))] : [];
  const target = CODEX_TARGETS[`${platform}-${arch}`];
  if (!target) return [];
  const pkg = join('@openai', `codex-${platform}-${arch}`);
  const tail = join('vendor', target, 'bin', platform === 'win32' ? 'codex.exe' : 'codex');
  return [join(versionDir, 'node_modules', pkg, tail), join(versionDir, 'node_modules', '@openai', 'codex', 'node_modules', pkg, tail)];
}

const PARTS = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/;

/** Orders two versions as "--version" and npm print them ("0.171.0-alpha.13" < "0.171.0" < "0.172.0"); unreadable ones first. */
export function compareVersions(a: string, b: string): number {
  const left = PARTS.exec(a.trim());
  const right = PARTS.exec(b.trim());
  if (!left || !right) return Number(Boolean(left)) - Number(Boolean(right));
  for (let i = 1; i <= 3; i++) {
    const diff = Number(left[i]) - Number(right[i]);
    if (diff) return Math.sign(diff);
  }
  if (!left[4] || !right[4]) return Number(!left[4]) - Number(!right[4]); // a release after its pre-releases
  const x = left[4].split('.');
  const y = right[4].split('.');
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if (x[i] === undefined || y[i] === undefined) return x[i] === undefined ? -1 : 1;
    const nx = /^\d+$/.test(x[i]) ? Number(x[i]) : undefined;
    const ny = /^\d+$/.test(y[i]) ? Number(y[i]) : undefined;
    if (nx !== undefined && ny !== undefined) { if (nx !== ny) return Math.sign(nx - ny); continue; }
    if (nx !== undefined || ny !== undefined) return nx !== undefined ? -1 : 1;
    if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  }
  return 0;
}
