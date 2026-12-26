// Piece C: the tools as a turn of the agent calls them, on the world of a part that stays (stay-world.ts): the main part's
// turn or a part's, with the note a running part or the origin is told kept in `told`.
// Owns: fixtures only. Never: imported by src/; no engine, no timers.

import type { SplitTurn } from '../../../src/shared/model/splits.ts';
import type { ToolContext, ToolDef } from '../../../src/runtime/tools/types.ts';
import { tellTool } from '../../../src/runtime/tools/builtin/agents-split-tell.ts';
import { chatTools } from '../../../src/runtime/tools/builtin/chat.ts';
import { AVA, stayWorld, type StayWorld } from './stay-world.ts';

export interface Turn { split?: SplitTurn; conversationId?: string; runId?: string }

export function wordsRig(w: StayWorld = stayWorld()) {
  const told: Array<{ runId: string; text: string }> = [];
  Object.assign(w.lanes, {
    tell: async (_agentId: string, runId: string, text: string) => { told.push({ runId, text }); return 'all'; },
    activity: () => [],
  });
  const ctxOf = (turn: Turn): ToolContext => ({
    agent: { id: AVA, name: 'Ava' }, runId: turn.runId ?? (turn.split ? 'run_part' : 'run_origin'), mode: 'general', services: w.s,
    signal: new AbortController().signal, status: () => {}, ...(turn.split ? { split: turn.split } : {}),
    ...(turn.conversationId ? { conversationId: turn.conversationId } : {}),
  } as unknown as ToolContext);
  const call = async (tool: ToolDef, args: Record<string, unknown>, turn: Turn = {}) => {
    const out = await tool.run(args as never, ctxOf(turn));
    const text = out.content.map((item) => ('text' in item ? item.text : '')).join('\n');
    let data: Record<string, any> = {};
    try { data = JSON.parse(text); } catch { /* a refusal is plain text */ }
    return { failed: Boolean(out.isError), text, data };
  };
  /** agents.split_tell and chat.send, by default in the main part's turn in its home chat. */
  const tell = (args: Record<string, unknown>, turn: Turn = { conversationId: w.home }) => call(tellTool as ToolDef, args, turn);
  const send = (args: Record<string, unknown>, turn: Turn = { conversationId: w.home }) => call(chatTools.find((tool) => tool.name === 'chat.send')!, args, turn);
  /** The turn a part runs in now. */
  const turnOf = (splitId: string): SplitTurn => w.lanes.turns.findLast((entry) => entry.turn.splitId === splitId)!.turn;
  /** The lines of a chat, as the person reads them. */
  const lines = (conversationId: string) => w.s.chats.messages(conversationId, { limit: 50 }).map((message) => message.body);
  return { w, told, ctxOf, call, tell, send, turnOf, lines };
}
