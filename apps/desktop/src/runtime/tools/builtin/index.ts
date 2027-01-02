// Registers every built-in workforce tool (one file per domain).
// Owns: the list of built-in tool groups and their injected dependencies (shell, fetch).
// Never: registers device/computer/browser tools – those come from devices/tools.ts.

import type { ToolDef } from '../types.ts';
import { chatTools } from './chat.ts';
import { taskTools } from './tasks.ts'; // Quests round 20.11.2026: tasks.add, tasks.update, tasks.list
import { memoryTools } from './memory.ts';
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
import { wakeTools } from './wake.ts';
import { splitMergeTools } from './agents-split-merge.ts';
import { findToolsWith } from './find.ts';
import { notesTools } from './notes.ts';
import { calendarTools } from './calendar.ts';
import { peopleTools } from './people.ts';
import { browserShowTools } from '../../browser/show-tool.ts';
import { accountTools } from './accounts.ts';
import { metaTools } from './tools-meta.ts';
import { splitTools } from './agents-split.ts';
import { compactTools } from './compact.ts';
import { spendTools } from './spend.ts';
import { libraryTools } from './library.ts';
import { appInstallTools } from './app-install.ts';
import { pluginTools } from './plugins.ts';
import { cloudTools } from '../../cloud/tools.ts'; // 2.1.107: cloud.run, cloud.job
import { callRoomReplyTools } from './call-room-reply.ts';
import { callAskTools } from './call-ask.ts';
import { callPresenceTools } from './call-presence.ts';
import { callTools } from './call-tool.ts'; // B-081: chat.call
import { callSayTools } from './call-say.ts'; // calls rebuilt (P2): call.say
import { incomingCall } from './app-call.ts';
import { callPhoneTools } from './call-phone.ts'; // 3.1.161: call.phone
import { callApps } from './call-apps.ts';
import { callInviteTools } from './call-invite.ts'; // Calls rebuilt (P3): call.invite
import { callLeaveTools } from './call-leave.ts'; // Calls rebuilt (P3): call.leave
import { callLookTools } from './call-look.ts'; // call.look: what the call shows
import { callShowTools } from './call-show.ts'; // call.show: my picture in the call
import { callOutsideTools } from './call-outside.ts'; // call.outside: my seat in a Meet, Teams or Zoom meeting

interface BuiltinDeps {
  shell?: ShellSpawn;
  fetch?: FetchFn;
}

export function builtinTools(deps: BuiltinDeps = {}): ToolDef[] {
  return [
    ...chatTools, ...taskTools, ...memoryTools, ...agentTools, ...agentOrgTools, ...agentLogTools,
    ...skillTools, ...fileTools({ shell: deps.shell }), ...webTools({ fetch: deps.fetch }),
    ...feedbackTools, ...mediaTools, ...secretTools,
    ...spaceTools, ...appStatusTools, ...modelTools, ...uiTools, ...modeTools, ...decideTools, ...wakeTools,
    ...splitMergeTools, ...findToolsWith({ fetch: deps.fetch }), ...notesTools,
    ...calendarTools, ...peopleTools, ...browserShowTools, ...accountTools,
    ...metaTools, // tools.find / tools.call – every tool beyond the core set, found and run through the registry
    ...splitTools,
    ...compactTools, // compact and context.restore – the agent makes its own context small
    ...spendTools, // spend.note, found through tools.find (spend.used is an old name of tasks.list)
    ...libraryTools, // B-078: library.* (public library), found through tools.find
    ...appInstallTools, // B-080: app.install – a build installed the way an update installs, found through tools.find
    ...pluginTools, // plugins.find / plugins.install – the store of plugins other people made, found through tools.find
    ...cloudTools, // 2.1.107: cloud.run / cloud.job – whole jobs for a cloud machine, found through tools.find
    ...callRoomReplyTools, ...callAskTools, ...callPresenceTools,
    ...callTools, // B-081: chat.call – I ring the person on all their devices, found through tools.find
    incomingCall,
    ...callPhoneTools, // 3.1.161: the AI answers the person's phone calls
    callApps,
    ...callSayTools, // calls rebuilt (P2): call.say – the live call's voice says, knows or corrects
    ...callInviteTools, // Calls rebuilt (P3): call.invite – I bring agents or people into my call, or knock
    ...callLeaveTools, // Calls rebuilt (P3): call.leave – I step back to the background or out
    ...callLookTools, // call.look – I see the screen or camera shared in my call
    ...callShowTools, // call.show – I fill my picture in a call: a screen, a window, an area, an image or a video
    ...callOutsideTools, // call.outside – I join a Meet, Teams or Zoom meeting and show something there
    ...appsTools, // R64: apps.catalog – the services of Settings › Apps; apps.reconnect – a connector or mailbox connects again; found through tools.find
  ];
}

export function registerBuiltinTools(registry: { register(tool: ToolDef): void }, deps: BuiltinDeps = {}): void {
  for (const tool of builtinTools(deps)) registry.register(tool);
}
