// Device information for the agents (CEO 18.12.2026): one short live line about the PC an agent works on, and one line into
// the running turns when something on it turns low. The only place that says when a disk or memory is low and how it is put;
// STATUS.md's Disk line (root/status.ts) reads its limit and its reader here.
// - the line (volatile section 'device', context/prompt-volatile.ts): "Device: RAM 3.5 of 12 GB free · C: 120 of 237 GB free".
//   Its own section, so a changed number sends these few tokens again and nothing else; numbers move in coarse steps.
//   The operating system stands once, in the stable "This PC:" line.
// - the alert: read every CHECK_MS, only while turns run. A value that falls below its limit is told once to every turn at
//   work (an app note with its next tool result, agents/app-notes.ts – never as a person's line; nobody is woken). It is told again only after it was back above the upper
//   limit for RECOVER_MS. What was low before the first turn started stands in that turn's line and is not told on top.
// Every PC runs its own: an agent reads the device its turn runs on, its home PC.
// Owns: the limits, the two texts, what was told. Never: wakes an agent, shows the person anything, frees or closes something.

import { statfsSync } from 'node:fs';
import { totalmem } from 'node:os';
import path from 'node:path';
import type { Bus } from '../bus.ts';
import type { Logger } from '../contracts.ts';
import type { PowerEvent } from '../../shared/api/host-bridge.ts';
import type { AgentActivity } from '../../shared/model/runs.ts';
import { CRITICAL_BYTES } from '../agents/dispatch-memory.ts';
import type { MemoryReadings } from './memory-reading.ts';

const GB = 1024 ** 3;

/** Low below `low`, fine again from `fine` on. Memory is low where the turn gate holds further turns. */
export const DISK_LIMITS = { low: 2 * GB, fine: 3 * GB };
export const MEMORY_LIMITS = { low: CRITICAL_BYTES, fine: 1.5 * CRITICAL_BYTES };
/** The readings are compared this often while turns run. */
export const CHECK_MS = 30_000;
/** A value counts as recovered after it was fine for this long (one that swings around its limit is told once). */
export const RECOVER_MS = 5 * 60_000;

export interface DiskSpace { free: number; total: number }

/** Free and total bytes of the disk `dir` lies on; undefined when it cannot be read. */
export function diskSpace(dir: string): DiskSpace | undefined {
  try {
    const stats = statfsSync(dir);
    return { free: Number(stats.bavail) * Number(stats.bsize), total: Number(stats.blocks) * Number(stats.bsize) };
  } catch { return undefined; }
}

export interface DeviceReading {
  /** The disk of the data folder; `name`: "C:" on Windows, "disk" elsewhere. */
  disk?: DiskSpace & { name: string };
  ram: { free: number; total: number };
  /** Windows: what programs may still be promised (RAM plus page file). */
  commit?: number;
  /** Linux, macOS: the system itself reports memory pressure. */
  pressured?: boolean;
  battery?: boolean;
}

type Kind = 'disk' | 'memory' | 'battery';
const KINDS: readonly Kind[] = ['memory', 'disk', 'battery'];

const isLow: Record<Kind, (device: DeviceReading) => boolean> = {
  disk: ({ disk }) => disk !== undefined && disk.free < DISK_LIMITS.low,
  memory: ({ ram, commit, pressured }) => pressured === true || Math.min(ram.free, commit ?? Infinity) < MEMORY_LIMITS.low,
  battery: ({ battery }) => battery === true,
};
const isFine: Record<Kind, (device: DeviceReading) => boolean> = {
  disk: ({ disk }) => disk !== undefined && disk.free >= DISK_LIMITS.fine,
  memory: ({ ram, commit, pressured }) => pressured !== true && Math.min(ram.free, commit ?? Infinity) >= MEMORY_LIMITS.fine,
  battery: ({ battery }) => battery !== true,
};

/** Rounded down in coarse steps, so the line seldom changes: 0.1 GB below 2, 0.5 below 10, 1 below 100, else 10. */
export function gb(bytes: number): string {
  const value = Math.max(0, bytes) / GB;
  if (value < 2) return (Math.floor(value * 10) / 10).toFixed(1);
  if (value < 10) return String(Math.floor(value * 2) / 2);
  const step = value < 100 ? 1 : 10;
  return String(Math.floor(value / step) * step);
}

/** What holds memory down, the tightest first. */
function memoryLow({ ram, commit }: DeviceReading): string {
  if (commit !== undefined && commit < MEMORY_LIMITS.low && commit <= ram.free) return `has only ${gb(commit)} GB left of RAM plus page file`;
  if (ram.free < MEMORY_LIMITS.low) return `has only ${gb(ram.free)} GB of RAM free`;
  return 'reports memory pressure';
}

/** The live line. */
export function deviceLine(device: DeviceReading): string {
  const { ram, disk, commit } = device;
  const total = (bytes: number) => Math.round(bytes / GB);
  const parts = [`RAM ${gb(ram.free)} of ${total(ram.total)} GB free${isLow.memory(device) ? ' (low)' : ''}`];
  if (commit !== undefined && commit < MEMORY_LIMITS.low) parts.push(`RAM plus page file ${gb(commit)} GB left`);
  if (device.battery) parts.push('on battery');
  if (disk) parts.push(`${disk.name} ${gb(disk.free)} of ${total(disk.total)} GB free${isLow.disk(device) ? " (low) – I make room from temp files, caches and build output, never from anyone's work or data" : ''}`);
  return `Device: ${parts.join(' · ')}`;
}

/** One line for everything that turned low at this check. */
function alertText(kinds: readonly Kind[], device: DeviceReading): string {
  const say: Record<Kind, () => string> = {
    memory: () => `This PC ${memoryLow(device)}. I run heavy steps one after another until it is back.`,
    disk: () => `This PC has only ${gb(device.disk!.free)} GB free on ${device.disk!.name === 'disk' ? 'its disk' : device.disk!.name}. I make room from temp files, caches and build output, never from anyone's work or data.`,
    battery: () => 'This PC runs on battery now.',
  };
  return `(Autark) ${kinds.map((kind) => say[kind]()).join(' ')}`;
}

export interface DeviceInfoDeps {
  /** The data folder: its disk is the one that counts. */
  dir: string;
  readings: Pick<MemoryReadings, 'available' | 'commit' | 'pressured'>;
  bus: Pick<Bus, 'on'>;
  onPower: (listener: (event: PowerEvent) => void) => () => void;
  /** The turns at work on this PC, and a line into one of them. */
  runs: () => readonly Pick<AgentActivity, 'agentId' | 'runId' | 'queued'>[];
  tell: (agentId: string, runId: string, text: string) => Promise<unknown>;
  log: Pick<Logger, 'warn'>;
  now?: () => number;
  platform?: NodeJS.Platform;
  disk?: (dir: string) => DiskSpace | undefined;
  totalMemory?: () => number;
}

export class DeviceInfo {
  private readonly deps: DeviceInfoDeps;
  private battery = false;
  private offs: Array<() => void> = [];
  private timer?: NodeJS.Timeout;
  /** What is low and was told; the value: since when it is fine again. */
  private readonly low = new Map<Kind, number | undefined>();

  constructor(deps: DeviceInfoDeps) { this.deps = deps; }

  start(): void {
    this.stop();
    this.offs = [
      this.deps.onPower((event) => { if (event === 'ac' || event === 'battery') this.battery = event === 'battery'; }),
      this.deps.bus.on('agent.activity', ({ active }) => this.follow(active.length > 0)),
    ];
  }

  stop(): void {
    for (const off of this.offs.splice(0)) off();
    this.follow(false);
  }

  read(): DeviceReading {
    const { readings, dir, platform = process.platform } = this.deps;
    const disk = (this.deps.disk ?? diskSpace)(dir);
    const commit = readings.commit();
    return {
      ram: { free: readings.available(), total: (this.deps.totalMemory ?? totalmem)() },
      ...(disk ? { disk: { ...disk, name: (platform === 'win32' && path.win32.parse(dir).root.replace(/\\$/, '')) || 'disk' } } : {}),
      ...(commit !== undefined ? { commit } : {}),
      pressured: readings.pressured(), battery: this.battery,
    };
  }

  /** The live line now. */
  line(): string { return deviceLine(this.read()); }

  /** Turns at work: the readings are followed. The first look only notes what is low – the starting turn's line shows it. */
  private follow(working: boolean): void {
    if (!working) { clearInterval(this.timer); this.timer = undefined; return; }
    if (this.timer) return;
    this.timer = setInterval(() => this.check(), CHECK_MS);
    this.timer.unref?.();
    this.check(false);
  }

  /** Compares the readings with their limits; what turned low since the last look goes to the turns at work. */
  private check(tell = true): void {
    try {
      const device = this.read();
      const now = (this.deps.now ?? (() => performance.now()))();
      const fresh = KINDS.filter((kind) => this.turnedLow(kind, device, now));
      if (!fresh.length) return;
      const text = alertText(fresh, device);
      // The log's warn also has STATUS.md written again, like the gate's long wait.
      if (fresh.some((kind) => kind !== 'battery')) this.deps.log.warn('device low', { device: deviceLine(device) });
      if (!tell) return;
      // A turn still held at the memory gate has no prompt yet: its own line will show it.
      for (const run of this.deps.runs()) if (!run.queued) void this.deps.tell(run.agentId, run.runId, text).catch(() => undefined);
    } catch (error) {
      this.deps.log.warn('device information not read', { error: String(error) });
    }
  }

  private turnedLow(kind: Kind, device: DeviceReading, now: number): boolean {
    if (!this.low.has(kind)) {
      if (!isLow[kind](device)) return false;
      this.low.set(kind, undefined);
      return true;
    }
    const since = isFine[kind](device) ? this.low.get(kind) ?? now : undefined;
    if (since !== undefined && now - since >= RECOVER_MS) this.low.delete(kind);
    else this.low.set(kind, since);
    return false;
  }
}
