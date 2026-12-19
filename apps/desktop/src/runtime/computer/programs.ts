// The other programs of this Windows PC (19.12.2026): which of them are in use right now, and the normal close request to
// one that is not. Each question is one short process of resources/computer/windows-programs.ps1, spawned like a recording
// (input-record.ts); the rule what stands unused is system/unused-programs.ts, its users are system/pc-cleanup.ts (the
// regular cleaning) and memory-tool.ts (computer.memory).
// Owns: that script's requests and answers, and the two readings both users share (roomOf, otherPrograms). Never: decides what to close, ends a process, or trusts an answer it cannot read.

import { freemem, totalmem } from 'node:os';
import type { RuntimeServices } from '../contracts.ts';
import type { PcRoom } from '../system/pc-cleanup.ts';
import { listProcesses } from '../system/pc-usage.ts';
import type { Supervisor } from '../system/supervisor.ts';
import { IDLE_MS, programsOf, type PcScene, type Program, type ProgramWindow } from '../system/unused-programs.ts';
import type { ComputerService } from './service.ts';

/** How long the script measures processor time (SampleMs there). */
const SAMPLE_MS = 2000;
/** It compiles its C#, measures, and waits up to 15 s for a program to close; after this it is ended. */
const LIMIT_MS = 45_000;

/** closed: it ended. hidden: its windows are gone, but it runs on without one and keeps its memory. open: a window stayed, it may
    ask about unsaved work. used: nothing was asked, it is in use after all. */
const RESULTS = ['closed', 'hidden', 'open', 'used'] as const;
export type CloseResult = (typeof RESULTS)[number];

export interface ProgramsDeps {
  supervisor: Pick<Supervisor, 'spawn'>;
  /** resources/computer/windows-programs.ps1 (unpacked in a packaged app). */
  script: string;
  platform: NodeJS.Platform;
}

export class PcPrograms {
  private readonly deps: ProgramsDeps;

  constructor(deps: ProgramsDeps) { this.deps = deps; }

  /** What is in use on this PC now; undefined: not Windows, or it could not be read. */
  async look(signal?: AbortSignal): Promise<PcScene | undefined> {
    return sceneOf(await this.ask({}, signal));
  }

  /** Asks every window of a program to close, after the script looked once more whether it is in use; undefined: no answer. */
  async close(program: Pick<Program, 'pids' | 'windows'>, signal?: AbortSignal): Promise<CloseResult | undefined> {
    const answer = await this.ask({ close: program.windows.map((window) => window.hwnd), pids: program.pids, idleMs: IDLE_MS }, signal);
    const result = (answer as { result?: unknown } | undefined)?.result;
    return RESULTS.find((one) => one === result);
  }

  private async ask(request: object, signal?: AbortSignal): Promise<unknown> {
    if (this.deps.platform !== 'win32' || signal?.aborted) return undefined;
    const lease = this.deps.supervisor.spawn({
      command: 'powershell.exe',
      args: ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', this.deps.script,
        '-Request', Buffer.from(JSON.stringify(request), 'utf8').toString('base64')],
      owner: 'computer:programs', kind: 'light', stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    lease.child.stdout?.on('data', (chunk: Buffer) => { stdout = `${stdout}${chunk.toString('utf8')}`.slice(-400_000); });
    const stop = () => { void lease.release(); };
    signal?.addEventListener('abort', stop, { once: true });
    const limit = setTimeout(stop, LIMIT_MS);
    (limit as { unref?: () => void }).unref?.();
    try {
      await lease.exited;
    } finally {
      clearTimeout(limit);
      signal?.removeEventListener('abort', stop);
    }
    try { return JSON.parse(stdout.trim()); } catch { return undefined; }
  }
}

/** What this PC has left now; Windows' commit is read fresh, the device line's may be minutes old. */
export async function roomOf(s: Pick<RuntimeServices, 'deviceInfo' | 'host'>, computer: Pick<ComputerService, 'platform'>): Promise<PcRoom> {
  const room = s.deviceInfo?.read() ?? { ram: { free: freemem(), total: totalmem() } };
  const info = room.commit === undefined && computer.platform !== 'win32' ? undefined : await s.host.memory?.info().catch(() => undefined);
  return { ...room, ...(info?.swapFreeKb ? { commit: info.swapFreeKb * 1024 } : {}) };
}

/** The heavy other programs with why each stays open; undefined: they could not be read now, e.g. while another company reads them. */
export async function otherPrograms(s: Pick<RuntimeServices, 'pcMemory'>, computer: Pick<ComputerService, 'platform' | 'programs'>, signal?: AbortSignal): Promise<Program[] | undefined> {
  const list = await s.pcMemory?.alone(() => listProcesses(computer.platform));
  if (!list) return undefined;
  const scene = await computer.programs().look(signal);
  return scene || computer.platform !== 'win32' ? programsOf(list, scene) : undefined;
}

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** The script's look as a scene; undefined when a part that says "in use" is missing or malformed. */
export function sceneOf(answer: unknown): PcScene | undefined {
  const raw = answer as { idleMs?: unknown; front?: unknown; windows?: unknown; sound?: unknown; cpu?: unknown } | undefined;
  if (!raw || !isNumber(raw.idleMs) || !Array.isArray(raw.windows) || !Array.isArray(raw.cpu)) return undefined;
  const windows = raw.windows as ProgramWindow[];
  const cpu = raw.cpu as { pid: number; ms: number }[];
  if (windows.some((one) => !isNumber(one?.hwnd) || !isNumber(one.pid) || typeof one.title !== 'string') || cpu.some((one) => !isNumber(one?.pid) || !isNumber(one.ms))) return undefined;
  return {
    idleMs: raw.idleMs,
    ...(isNumber(raw.front) && raw.front > 0 ? { front: raw.front } : {}),
    windows: windows.map(({ hwnd, pid, title, enabled }) => ({ hwnd, pid, title, enabled: enabled !== false })),
    ...(Array.isArray(raw.sound) && raw.sound.every(isNumber) ? { sound: raw.sound } : {}),
    cpu: new Map(cpu.map((one) => [one.pid, one.ms])),
    sampleMs: SAMPLE_MS,
  };
}
