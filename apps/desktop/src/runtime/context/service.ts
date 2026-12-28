// Context: the one context service of the runtime (ARCHITECTURE §4 "assemble context").
// prompt() builds {stable, volatile}, each also by section (B-049 F6, S2); delta() renders unseen chat lines from the canonical
// store; checkpoint() makes the portable Handoff; prepare() extracts attachment text ahead of delta() (optional, async).
// 13.11.2026: no chat summaries any more – an agent's context is its own record (agents/history-text.ts).
// Owns: wiring of the sub-builders, the lazily loaded prompt templates (B-044: the runtime's shared set, which
// takes the person's own versions in <data>/prompts – context/templates.ts) and the final secret
// redaction of everything handed to an engine (prompt, delta, handoff).
// Never: advances cursors, starts engines or treats memory as instructions (see sub-modules).

import type { ContextService, PromptParts, RuntimeServices } from '../contracts.ts';
import type { Agent } from '../../shared/model/org.ts';
import type { Handoff, ModeInfo } from '../../shared/model/knowledge.ts';
import type { RouteDecision } from '../../shared/model/providers.ts';
import path from 'node:path';
import { PromptTemplates } from './templates.ts';
import { stableSections } from './prompt-stable.ts';
import { volatileSections } from './prompt-volatile.ts';
import { buildDelta, unseenAttachments, type DeltaInput, type DeltaResult } from './delta.ts';
import { AttachmentTexts } from './attachments.ts';
import { redactText } from './render.ts';
import type { Message } from '../../shared/model/chat.ts';
import type { TaskView } from '../../shared/model/tasks.ts';
import { isSplitThread } from '../../shared/model/splits.ts';
import { uiBlocksOf } from '../../shared/blocks/parse.ts';
import { excerpt, isPrivatePhoneCall } from '../../shared/text/chat-names.ts';
import { said } from '../../shared/text/plugin-label.ts';
import { isPluginAuthor } from '../../shared/model/external-contacts.ts';
import { goalChain, resultWord, waitWhy } from './task-text.ts';
import { roomOf } from '../tasks/thread.ts';


export interface ContextDeps {
  services: () => RuntimeServices;
  /** Folder with the base prompt templates (default `<resources>/prompts`). */
  promptsDir?: string;
  /** B-044: the runtime's one prompt set with the person's own versions (<data>/prompts, compose/services.ts); absent = shipped prompts only. */
  templates?: PromptTemplates;
}

export class Context implements ContextService {
  private readonly deps: ContextDeps;
  private readonly templates: PromptTemplates;
  private readonly texts: AttachmentTexts;

  constructor(deps: ContextDeps) {
    this.deps = deps;
    this.templates = deps.templates ?? new PromptTemplates(
      () => deps.promptsDir ?? (deps.services().paths?.resources ? path.join(deps.services().paths.resources, 'prompts') : undefined),
      () => deps.services().log,
    );
    this.texts = new AttachmentTexts(deps.services);
  }

  // Everything returned to the engine passes the secret redactor (known values → secret://).
  prompt(input: { agent: Agent; conversationId?: string; taskId?: string; thread?: string; mode: ModeInfo; route: RouteDecision }): PromptParts {
    const services = this.deps.services();
    const stable = stableSections(services, this.templates, { agent: input.agent, mode: input.mode, route: input.route, split: !!input.thread && isSplitThread(input.thread) })
      .map((section) => ({ ...section, text: redactText(services, section.text), ...(section.standard === undefined ? {} : { standard: redactText(services, section.standard) }) }));
    // B-049 F6: the volatile part also by section (built once – some sections show once), each redacted.
    const sections = volatileSections(services, { agent: input.agent, conversationId: input.conversationId, taskId: input.taskId, thread: input.thread, mode: input.mode, route: input.route }, this.templates)
      .map((section) => ({ ...section, text: redactText(services, section.text) }));
    return {
      stable: stable.map((section) => section.text).join('\n\n'),
      stableSections: stable,
      volatile: sections.filter((section) => !section.failed).map((section) => section.text).join('\n\n'),
      sections,
    };
  }

  delta(input: DeltaInput): DeltaResult {
    const services = this.deps.services();
    const result = buildDelta(services, this.texts, input);
    return { ...result, text: redactText(services, result.text) };
  }

  checkpoint(input: { agentId: string; taskId?: string; conversationId?: string }): Handoff {
    const services = this.deps.services();
    const handoff = buildCheckpoint(services, input);
    const clean = (text: string) => redactText(services, text);
    const out: Handoff = {
      goal: clean(handoff.goal), verified: handoff.verified.map(clean), open: handoff.open.map(clean), next: clean(handoff.next),
      artifacts: handoff.artifacts.map((item) => ({ label: clean(item.label), ref: item.ref })),
    };
    if (handoff.constraints) out.constraints = handoff.constraints.map(clean);
    return out;
  }

  /** Extracts text of unseen text/PDF attachments so the next delta() can include it; `model` hears or not (recordings). */
  async prepare(input: Parameters<NonNullable<ContextService['prepare']>>[0]): Promise<void> {
    const services = this.deps.services();
    try {
      await this.texts.prepare(unseenAttachments(services, input), { conversationId: input.conversationId, model: input.model });
    } catch (error) {
      services.log.debug('attachment preparation failed', { conversationId: input.conversationId, error: String(error) });
    }
  }
}

const RECENT = 20;
const MAX_ARTIFACTS = 12;

function artifactsOf(services: RuntimeServices, task: TaskView | undefined, recent: Message[]): Handoff['artifacts'] {
  const out: Handoff['artifacts'] = [];
  const seen = new Set<string>();
  const add = (label: string, ref: string | undefined) => {
    if (!ref || seen.has(ref) || out.length >= MAX_ARTIFACTS) return;
    seen.add(ref);
    out.push({ label: excerpt(label || ref, 120), ref });
  };
  for (const item of task?.result?.evidence ?? []) {
    if (item.ref && item.kind !== 'note' && item.kind !== 'check') add(item.label, item.ref);
  }
  for (const message of [...recent].reverse()) {
    for (const file of message.attachments) {
      let ref = `file:${file.fileId}`;
      try { ref = services.files.path(file.fileId); } catch { /* keep the id form */ }
      add(file.name, ref);
    }
    if (message.authorKind !== 'agent' || !message.body.includes('```ui')) continue;
    for (const { block } of uiBlocksOf(message.body)) {
      if (block.type === 'file' && typeof block.path === 'string') add(typeof block.label === 'string' ? block.label : path.basename(block.path), block.path);
    }
  }
  return out;
}

/** The human's newest request; task anchors count only when no task is being handed off. */
function lastHumanRequest(recent: Message[], withTasks: boolean): Message | undefined {
  return [...recent].reverse().find((message) => message.authorKind === 'human' && (message.kind === 'text' || (withTasks && message.kind === 'task')) && !message.meta.recording && message.body.trim());
}

function buildCheckpoint(services: RuntimeServices, input: { agentId: string; taskId?: string; conversationId?: string }): Handoff {
  const task = input.taskId ? services.tasks.get(input.taskId) : undefined;
  const conversationId = input.conversationId ?? (task ? roomOf(task) : undefined); // a task's work: its room (rebuild tasks P2)
  const conversation = conversationId ? services.chats.get(conversationId) : undefined;
  const recent = conversation ? services.chats.messages(conversation.id, { limit: RECENT }) : [];
  const human = lastHumanRequest(recent, !task);

  if (!task) {
    const goal = human ? excerpt(human.body, 300) : conversation ? `Continue the work in "${isPrivatePhoneCall(conversation.settings) ? 'Private phone call' : conversation.title || conversationId}"` : 'Continue the current work';
    return {
      goal,
      verified: [],
      open: human ? [`Latest request: ${excerpt(human.body, 300)}`] : [],
      next: human ? 'Answer the latest request.' : 'Continue where the conversation left off.',
      artifacts: artifactsOf(services, undefined, recent),
    };
  }

  const chain = goalChain(services, task, 160);
  const own = said(task.createdBy, task.title);
  const goal = chain.length ? `${own} (part of: ${chain[0]})` : own;
  const why = task.waitingOn ? waitWhy(services, task.waitingOn) : '';
  const verified: string[] = [];
  const open: string[] = [];
  for (const piece of task.steps) {
    if (piece.status === 'done') verified.push(`Piece done: ${said(piece.createdBy, piece.title, 160)}${piece.result?.summary ? ` – ${said(piece.result.plugin, piece.result.summary, 160)}` : ''}`);
    else if (piece.status !== 'dropped') open.push(`Piece: ${said(piece.createdBy, piece.title, 160)}${piece.status !== 'open' ? ` (${piece.status})` : ''}`);
  }
  if (task.result) {
    verified.push(`Result (${resultWord(task)}): ${said(task.result.plugin, task.result.summary, 300)}`);
    for (const item of task.result.evidence.slice(0, 8)) verified.push(`Evidence – ${item.kind}: ${excerpt(item.label, 160)}${item.ref ? ` (${item.ref})` : ''}`);
  }
  const done = task.status === 'done' || task.status === 'dropped';
  if (!done && task.doneWhen) open.push(isPluginAuthor(task.createdBy) ? `Done-condition: ${said(task.createdBy, task.doneWhen)}` : `Meet the done-condition: ${task.doneWhen}`);
  if (task.waitingOn) open.push(`Waiting on ${task.waitingOn.who ?? task.waitingOn.on}: ${excerpt(why, 200)}`);
  if (human && human.createdAt >= task.createdAt) open.push(`Latest request in the chat: ${excerpt(human.body, 300)}`);

  let next: string;
  if (done) next = task.status === 'done' ? 'Report the result and set up follow-ups.' : 'Nothing – the task was dropped.';
  else if (task.waitingOn) next = `Check whether this is resolved: ${excerpt(why, 160)}.`;
  else next = task.doneWhen ? 'Finish the work, check the done-condition and finish the task with evidence.' : 'Do the work and finish the task with evidence.';

  const constraints = (task.ledger?.facts ?? []).slice(-5).map((fact) => `Known: ${excerpt(fact, 200)}`);

  const handoff: Handoff = { goal, verified, open, next, artifacts: artifactsOf(services, task, recent) };
  if (constraints.length) handoff.constraints = constraints;
  return handoff;
}
