// Chat header (lib/header.tsx): one row above the chat column and its side panel. The title cell: the chat's
// avatar (a 1:1's opens the agent's or person's own page, else the details) and two fixed lines –
// the chat name, a button that toggles the details panel (members, search, notes – never an agent's prompt or model: those
// live on the agent's page) and covers the whole cell, so the name, the line under it and the empty space beside them all
// open the panel (chat.css), and the sub line, always reserved: while the connection is
// away the PC's quiet state (shell/connection-line.ts connectionAway, owner 27.11.2026: no line over the chat) with Start where
// this phone can start Autark on that PC (connectionStart), else who
// is working (LiveLine.tsx – a click opens the jobs of the work view at the end of the messages, WorkView.tsx) or the chat's resting line.
// Desktop: a segmented row – the title track has one fixed width and right after it sit Call (the chat's voice
// mode, call/CallHeader.tsx) and Chat tabs (opens and closes the chat's area above the messages, ChatArea.tsx; pressed
// while open, a dot while an agent's new tab waits there – workspace/attention.ts), so nothing moves when the title, the
// live line, the area or a panel changes; the open details panel's name and its X sit in the row above that panel (no
// second header inside it). Phone: Back as the lead and the cells [call][chat tabs][feedback] at the row's end (the
// feedback cell as on every phone row, feedback/cell.tsx; the details sheet keeps its own top line). Who works and what comes from the chat's running runs
// (lib/working.ts runsIn) – the same line on every device –, a running split group as one entry (B-057).
// 04.12.2026 (a task opens as the normal chat): a task's room has Back as its lead on the desktop too (to where the person
// came from – a chat, the page, a link, the side pane –, the Tasks page only on a cold start straight into the task:
// tasks/jump.ts closeTask; a recording not sent yet asks first) and the task's state as its resting line
// (chat-face.tsx chatSubtitle). 22.12.2026 (2.1.103, a task is only a chat): its menu – Done, Later, Can't do… – is the ⋯ at
// the row's end; on the phone Feedback stands in it, so the title keeps its width.
// Owns: the chat header's data and title markup. Never: shows provider logos or invented titles.

import type { ConversationSummary } from '../../shared/model/chat.ts';
import { Icon } from '../lib/ui.tsx';
import { ChatFace, chatPartner, chatSubtitle, chatTitle, partnerPage } from '../lib/chat-face.tsx';
import { Header, backCell } from '../lib/header.tsx';
import type { HeaderCell, HeaderProps } from '../lib/header.tsx';
import { isMobile, knownAgentMap, route } from '../lib/store.ts';
import { openMemberPage } from '../lib/member-page.ts';
import { back } from '../lib/router.ts';
import { type ChatPanel, chatAreaOpen, chatPanel, setChatPanel, showsGroupInfo, toggleChatArea, toggleChatPanel } from '../lib/shell-state.ts';
import { taskViews } from '../lib/task-map.ts';
import { askFor } from '../tasks/asks.ts';
import { AskLine } from '../tasks/AskLine.tsx';
import { closeTask } from '../tasks/jump.ts';
import { menuOfTask } from '../tasks/task-menu.ts';
import { letGoOfTake } from '../tasks/TodoWidget.tsx';
import { LiveLine } from './LiveLine.tsx';
import { linesOpen, toggleLines } from './WorkView.tsx';
import { clock12 } from '../lib/format.ts';
import { liveNames, liveShort, liveStatus } from './live-text.ts';
import { runsIn } from '../lib/working.ts';
import { useCallCell } from './call/CallHeader.tsx';
import { chatAttention } from '../workspace/attention.ts';
import { feedbackCells } from '../feedback/cell.tsx';
import { canSendFeedback, openFeedback } from '../feedback/feedback.ts';
import { CONNECTION_ACTIONS, connectionAway, connectionStart, connectionStartLabel } from '../shell/connection-line.ts';
import { START, STARTING } from '../settings/device-start.ts';
import { profilePartner } from '../team/profile-model.ts';

/** The open panel's name in the desktop header and the phone sheet. */
export const panelTitle = (chat: ConversationSummary, panel: ChatPanel = 'details'): string => panel === 'context' ? 'Context' :
  showsGroupInfo(chat) && !profilePartner(chat) ? 'Group info' : 'Chat details';

/** A task's chat: ⋯ with the task's one menu (tasks/task-menu.ts); its box stands empty until the task is here. */
function taskCell(chat: ConversationSummary): HeaderCell {
  const task = taskViews.value.get(chat.id);
  if (!task) return { id: 'task', placeholder: true };
  const feedback = isMobile.value && canSendFeedback() ? [{ items: [{ label: 'Feedback', onSelect: () => void openFeedback() }] }] : [];
  return { id: 'task', icon: 'dots-three', label: 'More', menu: [...menuOfTask(task), ...feedback] };
}

/** Back from the open task – after "Discard recording?" when its tool holds a take not sent yet. */
function leaveTask(): void {
  const at = route.peek();
  const task = at.view === 'tasks' && at.task ? taskViews.peek().get(at.task) : undefined;
  if (!task) { closeTask(); return; }
  void letGoOfTake(task).then((ok) => { if (ok) closeTask(); });
}

/** The lead: Back from a task's room (desktop too), the phone's Back for any other chat (desktop: none). */
export function chatLead(chat?: Pick<ConversationSummary, 'task'>): HeaderCell | undefined {
  if (chat?.task) return backCell(leaveTask);
  return isMobile.value ? backCell(back) : undefined;
}

function ChatTitle(props: { chat: ConversationSummary }) {
  const { chat } = props;
  const partner = chatPartner(chat);
  const solo = partner?.kind === 'agent' ? partner.memberId : undefined; // a 1:1 names only what its agent does
  const runs = runsIn(chat.id);
  const nameOf = (id: string) => knownAgentMap.value.get(id)?.name;
  const asking = chat.task && askFor(chat.id) !== undefined; // its agent's step waits for the person's click: said above the live line, one tap to the card
  const status = asking ? '' : liveStatus(solo, runs, nameOf);
  const resting = status ? '' : chatSubtitle(chat);
  const away = connectionAway.value; // the connection away: said here, in the line the header reserves (shell/connection-line.ts)
  const start = connectionStart.value;
  const open = chatPanel.value === 'details';
  const runIds = runs.map((run) => run.runId); // F21: each agent's Stop sits at its line in the work view – one Stop per run in view
  const page = partnerPage(partner);
  const toggle = () => toggleChatPanel(chat.id, 'details');
  const onAvatar = page ? () => openMemberPage(page) : toggle;
  return (
    <div class={`chat-head${page ? ' has-page' : ''}`}>
      <span class="chat-head-avatar">
        <ChatFace chat={chat} size={28} onClick={onAvatar} />
      </span>
      <div class="chat-head-text">
        <button type="button" class="chat-title-button" aria-expanded={open} onClick={toggle}>
          <span class="chat-title">{chatTitle(chat)}</span>
          <Icon name={open ? 'caret-up' : 'caret-down'} size={12} class="chat-title-caret" />
        </button>
        <div class="chat-sub" data-clock={clock12 ? '12' : undefined}>
          {away ? <>
            <span class="chat-resting chat-away" title={away}><span class="away-long">{away}</span><span class="away-short" aria-hidden="true">{start === 'busy' ? STARTING : 'Offline'}</span></span>
            {start === 'offered' && <button type="button" class="chat-away-start" aria-label={connectionStartLabel.value} onClick={() => void CONNECTION_ACTIONS.start?.()}>{START}</button>}
          </> : status
            ? <LiveLine text={status} short={liveShort(solo, runs, nameOf)} names={liveNames(solo, runs, nameOf)} open={linesOpen(runIds)} onToggle={() => toggleLines(runIds)} />
            : asking ? <AskLine taskId={chat.id} text={resting} class="chat-resting chat-ask" />
              : resting && <span class="chat-resting">{resting}</span>}
        </div>
      </div>
    </div>
  );
}

/** The chat header's data: title cell, the chat's own cells and (desktop) the open panel's name and X. */
function useChatHeader(chat: ConversationSummary): HeaderProps {
  const panel = chatPanel.value;
  const call = useCallCell(chat);
  const title = <ChatTitle chat={chat} />;
  const open = chatAreaOpen.value;
  const tabs = (id: string): HeaderCell => ({
    id, icon: 'globe', label: 'Chat tabs', pressed: open, expanded: open, badge: !open && chatAttention.value === chat.id ? 'dot' : undefined, onClick: () => toggleChatArea(chat.id),
  });
  if (isMobile.value) return { zone: 'main', class: 'chat-header', lead: chatLead(chat), title, cells: [call, tabs('workspace'), ...(chat.task ? [taskCell(chat)] : feedbackCells())] };
  return {
    zone: 'main', class: 'chat-header', lead: chatLead(chat), title, near: [call, tabs('browser'), ...(chat.task ? [taskCell(chat)] : [])], cells: [],
    panel: panel ? { title: panelTitle(chat, panel), onClose: () => setChatPanel(chat.id, null) } : undefined,
  };
}

export function ChatHeader(props: { chat: ConversationSummary }) {
  return <Header {...useChatHeader(props.chat)} />;
}
