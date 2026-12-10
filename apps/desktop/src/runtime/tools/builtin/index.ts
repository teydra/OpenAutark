// Registers every built-in workforce tool (one file per domain).
// Owns: the list of built-in tool groups and their injected dependencies (shell, fetch).
// Never: registers device/computer/browser tools – those come from devices/tools.ts.

import type { ToolDef } from '../types.ts';
import { chatTools } from './chat.ts';
import { taskTools } from './tasks.ts'; // Quests round 20.11.2026: tasks.add, tasks.update, tasks.list, tasks.remind
import { memoryTools } from './memory.ts';
import { subconsciousTools } from './subconscious.ts';
import { agentTools } from './agents.ts';
import { agentOrgTools } from './agents-org.ts';
import { agentLogTools } from './agents-log.ts';
import { skillTools } from './skills.ts';
import { fileTools, type ShellSpawn } from './files.ts';
import { webTools, type FetchFn } from './web.ts';
import { feedbackTools } from './feedback.ts';
import { mediaTools } from './media.ts';
import { secretTools } from './secrets.ts';
import { spaceTools } from './spaces.ts';
import { appStatusTools } from './app-status.ts';
import { appsTools } from './apps.ts';
import { modelTools } from './models.ts';
import { uiTools } from './ui.ts';
import { modeTools } from './modes.ts';
import { decideTools } from './decide.ts';
import { splitMergeTools } from './agents-split-merge.ts';
import { findTools } from './find.ts';
import { notesTools } from './notes.ts';
import { calendarTools } from './calendar.ts';
import { peopleTools } from './people.ts';
import { browserShowTools } from '../../browser/show-tool.ts';
import { accountTools } from './accounts.ts';
import { metaTools } from './tools-meta.ts';
import { splitTools } from './agents-split.ts';
import { vectorTools } from './vector-search.ts';
import { contextTools } from './context.ts';
import { spendTools } from './spend.ts';
import { libraryTools } from './library.ts';
import { appInstallTools } from './app-install.ts';
import { callTools } from './call-tool.ts'; // B-081: chat.call
import { callSayTools } from './call-say.ts'; // calls rebuilt (P2): call.say
import { callAnswerPhoneTools } from './call-answer-phone.ts'; // 3.1.161: call.answer_phone
import { callInviteTools } from './call-invite.ts'; // Calls rebuilt (P3): call.invite
import { callLeaveTools } from './call-leave.ts'; // Calls rebuilt (P3): call.leave
import { callLookTools } from './call-look.ts'; // call.look: what the call shows

export interface BuiltinDeps {
  shell?: ShellSpawn;
  fetch?: FetchFn;
}

export function builtinTools(deps: BuiltinDeps = {}): ToolDef[] {
  return [
    ...chatTools, ...taskTools, ...memoryTools, ...agentTools, ...agentOrgTools, ...agentLogTools,
    ...skillTools, ...fileTools({ shell: deps.shell }), ...webTools({ fetch: deps.fetch }),
    ...feedbackTools, ...mediaTools, ...secretTools,
    ...spaceTools, ...appStatusTools, ...modelTools, ...uiTools, ...modeTools, ...decideTools,
    ...splitMergeTools, ...findTools, ...notesTools,
    ...calendarTools, ...peopleTools, ...browserShowTools, ...accountTools,
    ...subconsciousTools, // the main AI's own call of the subconscious
    ...metaTools, // tools.find / tools.call – every tool beyond the core set, found and run through the registry
    ...splitTools,
    ...vectorTools, // vector.embed / vector.search, found through tools.find
    ...contextTools, // context.restore, found through tools.find
    ...spendTools, // spend.note, found through tools.find
    ...libraryTools, // B-078: library.* (public library), found through tools.find
    ...appInstallTools, // B-080: app.install – a build installed the way an update installs, found through tools.find
    ...callTools, // B-081: chat.call – I ring the person on all their devices, found through tools.find
    ...callAnswerPhoneTools, // 3.1.161: the AI answers the person's phone calls
    ...callSayTools, // calls rebuilt (P2): call.say – the live call's voice says, knows or corrects
    ...callInviteTools, // Calls rebuilt (P3): call.invite – I bring agents or people into my call, or knock
    ...callLeaveTools, // Calls rebuilt (P3): call.leave – I step back to the background or out
    ...callLookTools, // call.look – I see the screen or camera shared in my call
    ...appsTools, // R64: apps.catalog – the services of Settings › Apps; apps.reconnect – a connector or mailbox connects again; found through tools.find
  ];
}

export function registerBuiltinTools(registry: { register(tool: ToolDef): void }, deps: BuiltinDeps = {}): void {
  for (const tool of builtinTools(deps)) registry.register(tool);
}
