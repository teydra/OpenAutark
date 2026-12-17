// Phone layout (PWA, narrow windows): the same frame as a stack – one top row, the status line, the body, the bottom tabs
// in the rail's order (rail-order.ts navOrder) – all from shell/views.ts phoneView. Pushed screens (a chat, agent,
// person, a to-do's detail, Settings) have Back and no tab bar. The top row (lib/header.tsx, zone 'phone') is drawn by
// the frame unless the body draws its own (views.ts ownHeader): Back, the title, and fixed cells – the update item (no room
// while empty, first so only the title shortens), search (the nav's own, else the palette), feedback (feedback/cell.tsx,
// a same-size placeholder where not allowed) and the profile. Every other cell keeps its box, so nothing moves.
// The global space's tabs are one pushed full-screen sheet (PhonePane, workspace/phone-pane.ts) with its own row; Back or
// any navigation closes it. Destination tabs are always there; one this connection may not read shows its empty body.
// In a chat a sideways swipe switches messages and area or replies to a message (workspace/phone-swipe.ts); Back goes
// layer by layer (pwa/back.ts); a pull down on a tab root refreshes (pwa/pull-refresh.ts).
// Owns: the phone frame, its top row, the tab bar and the global sheet. Never: view content or which view a route shows.

import { useEffect, useRef } from 'preact/hooks';
import { GLOBAL_SPACE } from '../../shared/api/workspace-browser.ts';
import { Icon } from '../lib/ui.tsx';
import type { IconName } from '../lib/ui.tsx';
import { Header, backCell, searchCell } from '../lib/header.tsx';
import type { HeaderCell } from '../lib/header.tsx';
import { forYouCount, messagesFor, route } from '../lib/store.ts';
import { navigate } from '../lib/router.ts';
import type { Route } from '../lib/router.ts';
import { platform } from '../lib/platform.ts';
import { DESTINATIONS } from '../lib/vocab.ts';
import { paletteOpen } from '../lib/shell-state.ts';
import { feedbackCell } from '../feedback/cell.tsx';
import { workspaceAttention } from '../workspace/attention.ts';
import { phonePaneOpen } from '../workspace/phone-pane.ts';
import { chatSwipe, watchChatSwipe } from '../workspace/phone-swipe.ts';
import { canReply, reply } from '../chat/message-tools.ts';
import { buzz } from '../lib/context-menu.tsx';
import { watchPullRefresh } from '../pwa/pull-refresh.ts';
import { refresh, rpc } from '../lib/rpc.ts';
import { isChatAreaOpen, setChatArea } from '../lib/shell-state.ts';
import { phonePane } from '../workspace/phone-tabs.ts';
import { WorkspacePane } from '../workspace/WorkspacePane.tsx';
import { ProfileButton } from './ProfileMenu.tsx';
import { UpdateButton } from './UpdateButton.tsx';
import { StatusLine } from './StatusLine.tsx';
import { missedBadge, watchCalls } from '../calls/calls-list-store.ts';
import { CallPillRow } from '../calls/CallPill.tsx';
import { PanelHost } from '../lib/panel.tsx';
import { iosStoreTextOnly } from '../lib/store-text-only.ts';
import { phoneView } from './views.ts';
import type { RailKey } from './nav-order.ts';
import { navOrder } from './rail-order.ts';
import type { PhoneView } from './views.ts';

interface Tab { key: RailKey; icon: IconName; route: Route; match: (r: Route) => boolean }

const TABS: Readonly<Record<RailKey, Tab>> = {
  tasks: { key: 'tasks', icon: 'list-checks', route: { view: 'tasks' }, match: (r) => r.view === 'tasks' },
  chats: { key: 'chats', icon: 'chat-circle', route: { view: 'chats' }, match: (r) => r.view === 'chats' || r.view === 'chat' },
  calls: { key: 'calls', icon: 'phone', route: { view: 'calls' }, match: (r) => r.view === 'calls' || r.view === 'meeting' }, // Calls rebuilt 07.12.2026 (DESIGN §2.2)
};

const UPDATE: HeaderCell = { id: 'update', slot: <UpdateButton compact /> };
const PROFILE: HeaderCell = { id: 'profile', slot: <ProfileButton size={30} placement="bottom-end" /> };
const PALETTE: HeaderCell = { id: 'search', icon: 'magnifying-glass', label: 'Search', onClick: () => { paletteOpen.value = true; } };

/** The Browser cell (the desktop app, and the phone showing its PC's pane): the global tabs as the pushed sheet (a dot while an agent's new tab waits there). */
function browserCell(): HeaderCell {
  return {
    id: 'browser', icon: 'browsers', label: 'Browser', badge: workspaceAttention.value ? 'dot' : undefined,
    onClick: () => { workspaceAttention.value = false; phonePaneOpen.value = true; },
  };
}

/** The frame's top row of a phone screen (the body's own row replaces it where views.ts says so). */
function TopRow(props: { view: PhoneView }) {
  const { view } = props;
  const nav = view.header?.();
  const lead = view.back === 'tasks' ? backCell(() => navigate({ view: 'tasks' }))
    : view.back === 'settings' ? { ...backCell(() => navigate({ view: 'settings' })), label: 'All settings' } : undefined;
  // the update slot first: it takes no room while empty (mobile.css), and when an update arrives it opens left of
  // the magnifier – search and the profile keep their place at the caption controls, the title only gets shorter
  const desktop = platform === 'desktop';
  const cells = [...(desktop ? [UPDATE] : []), nav?.search ? searchCell(nav.search) : PALETTE, ...(nav?.cells ?? []), ...(desktop || phonePane() ? [browserCell()] : []), feedbackCell(), PROFILE]; // pushed screens draw their own row (views.ts); a nav's own cells (Calls: New call) after its search
  return <Header zone="phone" class="mobile-top" lead={lead} title={view.title} search={nav?.search} cells={cells} />;
}

/** A sideways swipe in a chat (workspace/phone-swipe.ts): F30 towards the right on a message, the area closed, replies to it with
 *  a tick; otherwise the area or the messages. */
function swiped(chatId: string, to: 'area' | 'messages', messageId?: string): void {
  const message = messageId ? messagesFor(chatId).peek().find((entry) => entry.id === messageId) : undefined;
  if (message && chatSwipe(to, message.id, isChatAreaOpen(chatId)) === 'reply' && reply(message)) { buzz(); return; }
  setChatArea(chatId, to === 'area');
}

/** R10: the messages a reply swipe pulls along – those it would reply to (the area closed, a message this connection may answer). */
const replyPullCheck = {
  can: (chatId: string, messageId: string) => {
    const message = messagesFor(chatId).peek().find((entry) => entry.id === messageId);
    return !!message && !isChatAreaOpen(chatId) && canReply(message);
  },
};

/** The global space's surface: a pushed screen over the stack, under the status line (mobile.css). */
function PhonePane() {
  return (
    <section class="phone-pane" aria-label="Workspace" id="workspace">
      <Header zone="phone" lead={{ ...backCell(() => { phonePaneOpen.value = false; }), label: 'Close browser' }} title="Browser" cells={[feedbackCell()]} />
      <StatusLine /> {/* the sheet covers the shell's own line: this one sits in its flow under its row, so the tabs stay free (task_73gq3c97) */}
      <WorkspacePane space={GLOBAL_SPACE} />
    </section>
  );
}

export function MobileShell() {
  const current = route.value;
  const view = phoneView(current);
  useEffect(() => () => { phonePaneOpen.value = false; }, [current]); // any navigation (a line's Open too) shows its screen
  const main = useRef<HTMLElement>(null);
  useEffect(() => (main.current ? watchChatSwipe(main.current, () => { const r = route.peek(); return r.view === 'chat' ? r.id : undefined; }, swiped, replyPullCheck) : undefined), []);
  useEffect(() => (main.current && platform !== 'desktop' ? watchPullRefresh(main.current, refresh, rpc.onOpen) : undefined), []); // phones only (pwa/pull-refresh.ts)
  // every screen with Back is pushed and has no tab bar: a task's detail (a detail page like the others) and the
  // frame's rows with Back – the settings list (Back to Tasks) and a settings section (Back to all settings)
  const pushed = view.pushed || view.back !== null || (current.view === 'tasks' && !!current.task);
  const badge = forYouCount.value;
  const missed = missedBadge.value; // 3.1.91: missed calls not yet seen on this device
  useEffect(() => { if (navOrder.peek().includes('calls')) watchCalls(); }, []);
  const tabs = navOrder.value.map((key) => TABS[key]);
  return (
    <div class={`mobile-shell${pushed ? ' pushed' : ''}${view.ownHeader ? ' own-header' : ''}`}>
      {!view.ownHeader && <TopRow key={view.key} view={view} />}
      <StatusLine />
      {!iosStoreTextOnly() && <CallPillRow />} {/* Calls rebuilt: the shrunk call's pill, in its own row like the status line */}
      <main class="mobile-main" id="main" ref={main}>
        {view.body}
      </main>
      {!pushed && (
        <nav class="tab-bar" aria-label="Main" style={{ '--tabs': String(tabs.length) }}>
          {tabs.map((tab) => {
            const active = tab.match(current);
            return (
              <button type="button" key={tab.key} class={`tab${active ? ' active' : ''}`} aria-current={active ? 'page' : undefined} onClick={() => navigate(tab.route)}>
                <span class="tab-icon">
                  <Icon name={tab.icon} size={22} />
                  {tab.key === 'tasks' && badge > 0 && <span class="tab-badge tabular">{badge > 99 ? '99+' : badge}</span>}
                  {tab.key === 'calls' && missed > 0 && <span class="tab-badge tabular">{missed > 99 ? '99+' : missed}</span>}
                </span>
                <span class="tab-label">{DESTINATIONS[tab.key]}</span>
              </button>
            );
          })}
        </nav>
      )}
      {phonePaneOpen.value && <PhonePane />}
      <PanelHost />
    </div>
  );
}
