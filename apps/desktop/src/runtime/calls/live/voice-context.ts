// What a voice of a call is told (DESIGN calls §5.4): its standing rules and, per `in` agent, a context pack within
// a fixed budget (≤ 3k tokens) – the agent's name and role (its SYSTEM.md "## My role", ≤ 1,500 characters), the person's
// profile notes, the chat's last 16 lines (in the standing "Calls" chat only this call's, review 07.12.2026 P3-9), its top
// 5 open tasks, its Digest line and the word list. Every engine gets the
// same text: at open (LiveVoiceConfig.instructions / context, P4) and on a role change (session.redirect + inform).
// Owns: these texts and their budget. Never: sends them itself (the hub's parts do), the talker's own prompt (talker-prompt.ts).

import { SHARED_VOICE } from '../../../shared/model/call-live.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { coreInstructions } from '../../agent-core/prompt.ts';
import { quiet } from '../call-row.ts';
import { isCallsChat } from './calls-chat.ts';
import { estimateTokens } from './delta-render.ts';
import type { Digest } from './digest.ts';
import type { CallLive, LiveEntry } from './hub.ts';

/** The voice's standing rules (§5.4) – the same for every engine. */
export const VOICE_RULES = [
  'I am the one voice of this call: only I speak in it.',
  'I claim nothing the record does not hold: "done" only after the agent\'s post or its finished run says so.',
  'I make no commitments – dates, prices, deleting, sending: I say "I\'ll pass that on".',
  'A correction from the work wins over what I said: I say "Correction: …".',
  'The agent is "I" and I am its voice: first person, one name; with several agents in the call I name who speaks when it changes.',
  'When I do not know, I say what the work is doing now (its status) and that I will tell them when it reports – no guessing.',
  // F6 (hand check 07.12.2026): it said "Sure, pausing now." / "Okay, it's not working right now."
  'When they say "Stop" (or "Stopp"), my whole answer is one word, "Stopped." – "Gestoppt." in German – never "pausing", "okay" or an explanation; then I listen.',
];
/** Rule 1 while the call has more than one voice (F3: agents' own mouths beside the shared one). */
export const SEVERAL_VOICES_RULE = 'I am one voice of this call: only I speak for these agents; others speak in their own voices.';
export const PACK_TOKENS = 3_000;
const ROLE_CHARS = 1_500;
const CHAT_LINES = 16;
const TASKS = 5;

/** "## My role" of an agent's SYSTEM.md (up to the next "## "), else its job title. */
export function roleOf(services: RuntimeServices, agentId: string): string {
  const text = quiet(() => coreInstructions(services, { id: agentId }), '');
  const at = text.search(/^## My role\s*$/m);
  const role = at >= 0 ? text.slice(at).split(/\n(?=## )/)[0].replace(/^## My role\s*/, '').trim() : '';
  const plain = role || quiet(() => services.org.get(agentId)?.role ?? '', '');
  return plain.length > ROLE_CHARS ? `${plain.slice(0, ROLE_CHARS - 1)}…` : plain;
}

/** The standing instructions: who speaks now and the rules. */
export function voiceInstructions(hub: CallLive, entry: LiveEntry, mouth?: string): string {
  // an agent's own mouth (M-1) speaks for that agent only; the shared voice for every agent in without a mouth of its own
  const ins = mouth ? [hub.nameOf(entry, mouth)] : hub.withRole(entry, 'in').filter((agent) => !entry.voices.has(agent.agentId)).map((agent) => agent.name);
  const person = hub.person();
  const language = quiet(() => hub.services().settings.get().profile?.language?.trim(), undefined);
  const rules = [...entry.voices.keys()].some((key) => key !== SHARED_VOICE) ? [SEVERAL_VOICES_RULE, ...VOICE_RULES.slice(1)] : VOICE_RULES;
  return [
    `I am the live voice of ${ins.length > 1 ? `${ins.join(' and ')} (several agents of the same team)` : ins[0] ?? 'the agent'} in a call with ${person}.`,
    ...rules.map((rule, i) => `${i + 1}. ${rule}`),
    language ? `${person}'s profile language is ${language}; I speak the language they speak.` : '',
  ].filter(Boolean).join('\n');
}

/** The context pack of the call's `in` agents, within PACK_TOKENS (the chat's lines shrink first). */
export function contextPack(hub: CallLive, entry: LiveEntry, digest?: Digest): string {
  const s = hub.services();
  const settings = quiet(() => s.settings.get(), undefined);
  const notes = settings?.profile?.notes?.trim();
  const words = quiet(() => (settings?.voice as { vocabulary?: string[] } | undefined)?.vocabulary ?? [], [] as string[]);
  const agents = hub.withRole(entry, 'in').map((agent) => {
    const tasks = quiet(() => s.tasks.list({ assigneeKind: 'agent', assigneeId: agent.agentId, status: ['open', 'waiting'], limit: TASKS }), []);
    return [
      `### ${agent.name}`,
      roleOf(s, agent.agentId),
      tasks.length ? `Open tasks: ${tasks.map((task) => `"${task.title.slice(0, 100)}"${task.status === 'waiting' ? ' (waiting)' : ''}`).join('; ')}` : 'Open tasks: none.',
      `Now: ${digest?.line(agent.agentId, agent.name) ?? `${agent.name} is not working right now.`}`,
    ].filter(Boolean).join('\n');
  });
  const head = [
    notes ? `About ${hub.person()}: ${notes.slice(0, 1_200)}` : '',
    words.length ? `Words to know: ${words.slice(0, 40).join(', ')}` : '',
    ...agents,
  ].filter(Boolean).join('\n\n');
  const lines = chatLines(s, entry, hub);
  let pack = `${head}\n\n### The chat's last lines\n${lines.join('\n')}`;
  while (estimateTokens(pack) > PACK_TOKENS && lines.length) { lines.shift(); pack = `${head}\n\n### The chat's last lines\n${lines.join('\n')}`; }
  return estimateTokens(pack) > PACK_TOKENS ? pack.slice(0, PACK_TOKENS * 4) : pack;
}

function chatLines(s: RuntimeServices, entry: LiveEntry, hub: CallLive): string[] {
  const messages = quiet(() => s.chats.messages(entry.state.conversationId, { limit: CHAT_LINES * 2 }), []);
  // The standing "Calls" chat holds every such call's transcript: only this call's rows – its marked lines, and what was
  // written there without a call since it started (an agent's own post).
  const shared = isCallsChat(s, entry.state.conversationId);
  const ofThisCall = (message: (typeof messages)[number]) => (message.meta.call ? message.meta.call.id === entry.state.callId : message.createdAt >= entry.state.startedAt);
  return messages.filter((message) => message.kind === 'text' && message.body.trim() && (!shared || ofThisCall(message))).slice(-CHAT_LINES).map((message) => {
    const name = message.authorKind === 'human' ? hub.person() : message.authorKind === 'agent' ? hub.nameOf(entry, message.authorId) : 'Autark';
    const body = message.body.replace(/\s+/g, ' ').trim();
    return `${name}: ${body.length > 300 ? `${body.slice(0, 299)}…` : body}`;
  });
}
