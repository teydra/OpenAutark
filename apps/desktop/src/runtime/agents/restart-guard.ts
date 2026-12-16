// Retry/review wakes and model.set now share one durable budget per agent. A cooldown
// delays only automatic work; real messages still run. The wake timer already handles due dates.
// Owns: automatic restart limits. Never: drops a wake or pauses an agent.

import { KvRepo } from '../store/kv.ts';
import type { RuntimeServices } from '../contracts.ts';
import type { WakeReason } from '../../shared/model/runs.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { findDirect } from '../chat/direct.ts';
import { wakeIds, type WakeGroup } from './dispatch-groups.ts';

export const RESTART_LIMIT = 30;
export const RESTART_WINDOW_MS = 10 * 60_000;
export const RESTART_COOLDOWN_MS = 10 * 60_000;

/** Wakes only the agent's own earlier work queues: the ownership loop's retries and re-checks, a lead's pick, a chat retry. */
export const AUTOMATIC_REASONS: ReadonlySet<WakeReason> = new Set<WakeReason>(['retry', 'review']);

export interface RestartLimit {
  limit: number;
  windowMs: number;
  cooldownMs: number;
}

export const DEFAULT_RESTART_LIMIT: RestartLimit = { limit: RESTART_LIMIT, windowMs: RESTART_WINDOW_MS, cooldownMs: RESTART_COOLDOWN_MS };

/** A group every wake of which is an automatic restart (an empty group is none). */
export function automaticGroup(group: Pick<WakeGroup, 'wakes'>): boolean {
  return group.wakes.length > 0 && group.wakes.every((wake) => AUTOMATIC_REASONS.has(wake.reason));
}

export class RestartGuard {
  readonly limits: RestartLimit;
  private readonly kv: KvRepo;

  constructor(db: RuntimeServices['db'], limits: Partial<RestartLimit> = {}) {
    this.kv = new KvRepo(db);
    const pick = (value: number | undefined, fallback: number, min: number) => (value !== undefined && Number.isFinite(value) ? Math.max(min, Math.floor(value)) : fallback);
    this.limits = {
      limit: pick(limits.limit, RESTART_LIMIT, 1),
      windowMs: pick(limits.windowMs, RESTART_WINDOW_MS, 1),
      cooldownMs: pick(limits.cooldownMs, RESTART_COOLDOWN_MS, 1),
    };
  }

  holdUntil(agentId: string, now: number): number | undefined {
    const until = this.kv.get<{ until?: number }>('restarts', agentId)?.until;
    return until !== undefined && until > now ? until : undefined;
  }

  /** At the limit the cooldown replaces the timestamps, starting a fresh window after it. */
  record(agentId: string, now: number): number | undefined {
    const starts = this.kv.get<{ starts?: number[] }>('restarts', agentId)?.starts ?? [];
    const recent = starts.filter(at => now - at < this.limits.windowMs);
    recent.push(now);
    const until = recent.length >= this.limits.limit ? now + this.limits.cooldownMs : undefined;
    this.kv.set('restarts', agentId, until === undefined ? { starts: recent } : { until }, now);
    return until;
  }
}

/**
 * The dispatcher's gate before it picks a group: while the agent cools down, its automatic groups go back to the queue,
 * due when the cooldown ends (not counted as a run attempt); the rest – a message, an answer … – still competes.
 */
export function holdRestarts(services: RuntimeServices, guard: RestartGuard, agentId: string, groups: WakeGroup[]): WakeGroup[] {
  const until = guard.holdUntil(agentId, services.clock.now());
  if (until === undefined) return groups;
  const automatic = groups.filter(automaticGroup);
  if (!automatic.length) return groups;
  services.wakes.release(wakeIds(automatic), until, true);
  return groups.filter((group) => !automatic.includes(group));
}

/** Counts an automatic restart that starts now (a group the dispatcher runs, or a model.set now); at the limit: log and chat line. */
export function countRestart(services: RuntimeServices, guard: RestartGuard, agentId: string, conversationId: string | undefined): void {
  const now = services.clock.now();
  const until = guard.record(agentId, now);
  if (until === undefined) return;
  const { limit, windowMs, cooldownMs } = guard.limits;
  services.log.warn('agent restart limit reached', { agentId, restarts: limit, windowMs, cooldownMs, until });
  try {
    const name = services.org.get(agentId)?.name ?? 'The agent';
    const chat = conversationId ?? findDirect(services, agentId, HUMAN_ID);
    if (!chat) return;
    const text = `${name} restarted its own work ${limit} times within ${minutes(windowMs)}, so its automatic restarts pause for ${minutes(cooldownMs)}. A message still reaches it at once.`;
    services.chats.status(chat, { type: 'note', text, details: { restartLimit: { restarts: limit, windowMs, cooldownMs, until } } }, { authorId: agentId });
  } catch (error) {
    services.log.warn('restart limit line not written', { agentId, error: String(error) });
  }
}

function minutes(ms: number): string {
  const value = Math.max(1, Math.round(ms / 60_000));
  return value === 1 ? '1 minute' : `${value} minutes`;
}
