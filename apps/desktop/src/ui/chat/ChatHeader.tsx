// Chat header (lib/header.tsx): one row above the chat column and its side panel. The title cell: the chat's
// avatar (a 1:1's other member opens their page; a group's picture toggles the details) and two fixed lines –
// the chat name, a button that toggles the details panel, and the sub line, always reserved: while the connection is
// away the PC's quiet state (shell/connection-line.ts connectionAway, owner 27.11.2026: no line over the chat), else who
// is working (LiveLine.tsx – a click opens the lines of the live bar above the composer, LiveBar.tsx) or the chat's resting line. Right-click (long press) on the title opens the chat's menu (chat-actions.ts).
// Desktop: a segmented row – the title track has one fixed width and right after it sit Call (the chat's voice
// mode, call/CallHeader.tsx) and Chat tabs (opens and closes the chat's area above the messages, ChatArea.tsx; pressed
// while open, a dot while an agent's new tab waits there – workspace/attention.ts), so nothing moves when the title, the
// live line, the area or a panel changes; the open details panel's name and its X sit in the row above that panel (no
// second header inside it). Phone: Back as the lead and the cells [call][chat tabs][feedback] at the row's end (the
// feedback cell as on every phone row, feedback/cell.tsx; the details sheet keeps its own top line). Who works and what comes from the chat's running runs
// (lib/working.ts runsIn) – the same line on every device –, a running split group as one entry (B-057).
// 04.12.2026 (a task opens as the normal chat): a task's room has Back as its lead on the desktop too (to where the person
// came from – a chat, the page, a link, the side pane –, the Tasks page only on a cold start straight into the task:
// tasks/jump.ts closeTask; a recording not sent yet asks first), the task's state as its resting line
// (chat-face.tsx chatSubtitle), the task's menu on its title (chat-actions.ts) and "Task details" as its panel's name.
// Owns: the chat header's data and title markup. Never: shows provider logos or invented titles.

import { useEffect, useState } from 'preact/hooks';
import type { ConversationSummary } from '../../shared/model/chat.ts';
import { Icon } from '../lib/ui.tsx';
import { ChatFace, chatPartner, chatSubtitle, chatTitle, partnerPage } from '../lib/chat-face.tsx';
import { Header, backCell } from '../lib/header.tsx';
import type { HeaderCell, HeaderProps } from '../lib/header.tsx';
import { useContextMenu } from '../lib/context-menu.tsx';
import { isMobile, knownAgentMap, route } from '../lib/store.ts';
import { back, go } from '../lib/router.ts';
import { chatAreaOpen, chatPanel, setChatPanel, toggleChatArea, toggleChatPanel } from '../lib/shell-state.ts';
import { taskViews } from '../lib/task-map.ts';
import { askFor } from '../tasks/asks.ts';
import { AskLine } from '../tasks/AskLine.tsx';
import { closeTask } from '../tasks/jump.ts';
import { letGoOfTake } from '../tasks/TodoWidget.tsx';
import { LiveLine } from './LiveLine.tsx';
import { linesOpen, toggleLines } from './LiveBar.tsx';
import { clock12 } from '../lib/format.ts';
import { liveNames, liveShort, liveStatus } from './live-text.ts';
import { runsIn } from '../lib/working.ts';
import { useCallCell } from './call/CallHeader.tsx';
import { chatMenu } from './chat-actions.ts';
import { chatAttention } from '../workspace/attention.ts';
import { feedbackCell } from '../feedback/cell.tsx';
import { connectionAway } from '../shell/connection-line.ts';

/** The details panel's name: a task's room's is the task's. */
export const panelTitle = (chat: Pick<ConversationSummary, 'task'>): string => (chat.task ? 'Task details' : 'Chat details');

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

/** 23.1.108 D: a fresh render each minute while `on` (a run on a local model is in view), so its wait's minutes count on (live-text.ts localWaitText). */
function useMinute(on: boolean): void {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!on) return undefined;
    const timer = setInterval(() => setTick((tick) => tick + 1), 60_000);
    return () => clearInterval(timer);
  }, [on]);
}

function ChatTitle(props: { chat: ConversationSummary }) {
  const { chat } = props;
  const partner = chatPartner(chat);
  const solo = partner?.kind === 'agent' ? partner.memberId : undefined; // a 1:1 names only what its agent does
  const runs = runsIn(chat.id);
  useMinute(runs.some((run) => run.local === true));
  const nameOf = (id: string) => knownAgentMap.value.get(id)?.name;
  const asking = chat.task && askFor(chat.id) !== undefined; // its agent's step waits for the person's click: said above the live line, one tap to the card
  const status = asking ? '' : liveStatus(solo, runs, nameOf);
  const resting = status ? '' : chatSubtitle(chat);
  const away = connectionAway.value; // the connection away: said here, in the line the header reserves (shell/connection-line.ts)
  const open = chatPanel.value === 'details';
  const runIds = runs.map((run) => run.runId); // F21: each agent's Stop sits at its line in the live bar – one Stop per run in view
  const menu = useContextMenu(() => chatMenu(chat));
  const page = partnerPage(partner);
  const onAvatar = page ? () => (page.kind === 'agent' ? go.agent(page.id) : go.person(page.id)) : () => toggleChatPanel(chat.id, 'details');
  return (
    <div class="chat-head" {...menu}>
      <span class="chat-head-avatar">
        <ChatFace chat={chat} size={28} onClick={onAvatar} />
      </span>
      <div class="chat-head-text">
        <button type="button" class="chat-title-button" aria-expanded={open} onClick={() => toggleChatPanel(chat.id, 'details')}>
          <span class="chat-title">{chatTitle(chat)}</span>
          <Icon name={open ? 'caret-up' : 'caret-down'} size={12} class="chat-title-caret" />
        </button>
        <div class="chat-sub" data-clock={clock12 ? '12' : undefined}>
          {away ? <span class="chat-resting chat-away" title={away}><span class="away-long">{away}</span><span class="away-short" aria-hidden="true">Offline</span></span> : status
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
  if (isMobile.value) return { zone: 'main', class: 'chat-header', lead: chatLead(chat), title, cells: [call, tabs('workspace'), feedbackCell()] };
  return {
    zone: 'main', class: 'chat-header', lead: chatLead(chat), title, near: [call, tabs('browser')], cells: [],
    panel: panel ? { title: panelTitle(chat), onClose: () => setChatPanel(chat.id, null) } : undefined,
  };
}

export function ChatHeader(props: { chat: ConversationSummary }) {
  return <Header {...useChatHeader(props.chat)} />;
}
