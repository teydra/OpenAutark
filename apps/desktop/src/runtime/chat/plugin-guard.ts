// How often a plugin's lines may wake the agents of a chat (delivery-route.ts asks). A plugin is a program: one that answers
// every line of an agent would keep it running, and paying, forever. Two limits, in memory only: a new start of Autark counts them
// anew, and the account of a plugin over all its chats (plugin-account.ts), which is kept, holds above them.
//  - back-and-forth: a plugin and the agents taking turns, 8 lines (4 each) with no work between them. An agent's line that
//    carries work starts the count over. A plugin's line is an answer only within 2 minutes after the agent's: one that
//    reports on a timer is not in a conversation, and its next line starts anew.
//  - an outer limit for a plugin in a chat, whatever the agents do with it: 30 waking lines an hour, 100 a day (rolling). A
//    slow loop, or one where the agent uses a tool every time, ends here. It lifts by itself at half the count.
// A person's line in the chat ends both. A plugin counts by its id: a new title is no way around. The brake between agents
// (loop-guard.ts) stays apart: a plugin's lines neither fill nor clear it.
// Owns: these counts per chat. Never: wakes, writes lines, or counts a chat no plugin wrote in.

import { pluginOf } from '../../shared/model/external-contacts.ts';

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

export const PLUGIN_LIMITS = { turns: 8, answerMs: 2 * 60_000, perHour: 30, perDay: 100 } as const;

/** 'paused': a pause that was reported before. */
export type PluginVerdict = 'ok' | 'back_and_forth' | 'hour' | 'day' | 'paused';

/** Lines taking turns between the plugins and the agents of a chat. */
interface Run { plugin: string; agents: Set<string>; last: 'plugin' | 'agent'; turns: number; agentAt: number; paused: boolean }
interface Rate { wakes: number[]; paused?: 'hour' | 'day' }
interface ChatState { run?: Run; rates: Map<string, Rate> }

export class PluginGuard {
  private readonly chats = new Map<string, ChatState>();

  /** Whether a plugin's line woke an agent in this chat since a person last wrote there. */
  has(conversationId: string): boolean {
    return this.chats.has(conversationId);
  }

  /** Counts a plugin's line that would wake an agent; it wakes nobody unless 'ok'. */
  pluginLine(conversationId: string, authorId: string, now: number): PluginVerdict {
    let chat = this.chats.get(conversationId);
    if (!chat) this.chats.set(conversationId, chat = { rates: new Map() });
    let run = chat.run;
    if (!run || (run.last === 'agent' && now - run.agentAt > PLUGIN_LIMITS.answerMs)) {
      run = chat.run = { plugin: authorId, agents: new Set(), last: 'plugin', turns: 1, agentAt: 0, paused: false };
    } else if (run.last === 'agent' && !run.paused) {
      run.last = 'plugin';
      run.turns++;
      run.plugin = authorId;
    }
    if (run.paused) return 'paused';
    const key = pluginOf(authorId) ?? authorId;
    let rate = chat.rates.get(key);
    if (!rate) chat.rates.set(key, rate = { wakes: [] });
    return count(rate, now);
  }

  /** Counts an agent's line where a plugin wrote; 'back_and_forth' when the pause begins with it. `work`: it carries work. */
  agentLine(conversationId: string, agentId: string, now: number, work: boolean): 'ok' | 'back_and_forth' {
    const chat = this.chats.get(conversationId);
    if (work) this.progress(conversationId);
    const run = chat?.run;
    if (!run) return 'ok';
    run.agentAt = now;
    run.agents.add(agentId);
    if (run.last === 'agent') return 'ok';
    run.last = 'agent';
    if (++run.turns < PLUGIN_LIMITS.turns || run.paused) return 'ok';
    run.paused = true;
    return 'back_and_forth';
  }

  /** Work in the chat: the back-and-forth starts over. The outer limit stays. */
  progress(conversationId: string): void {
    const chat = this.chats.get(conversationId);
    if (chat) chat.run = undefined;
  }

  /** A person wrote in the chat: everything starts over. */
  reset(conversationId: string): void {
    this.chats.delete(conversationId);
  }

  /** Who takes turns there: the agents, and the plugin that wrote last. */
  parties(conversationId: string): { plugin: string; agents: string[] } | undefined {
    const run = this.chats.get(conversationId)?.run;
    return run && { plugin: run.plugin, agents: [...run.agents] };
  }
}

function count(rate: Rate, now: number): PluginVerdict {
  rate.wakes = rate.wakes.filter((at) => now - at < DAY);
  const inDay = rate.wakes.length;
  const inHour = rate.wakes.filter((at) => now - at < HOUR).length;
  if (rate.paused === 'day' && inDay > PLUGIN_LIMITS.perDay / 2) return 'paused';
  if (rate.paused === 'hour' && inHour > PLUGIN_LIMITS.perHour / 2) return 'paused';
  rate.paused = inDay >= PLUGIN_LIMITS.perDay ? 'day' : inHour >= PLUGIN_LIMITS.perHour ? 'hour' : undefined;
  if (rate.paused) return rate.paused;
  rate.wakes.push(now);
  return 'ok';
}
