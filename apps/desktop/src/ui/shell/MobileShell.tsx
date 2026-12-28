// Phone layout (PWA, narrow windows): the same frame as a stack – one top row, the body, the status line (above the body on
// a pushed screen; mobile.css places it, a screen reader always meets it before the body), the bottom tabs in the rail's
// order (rail-order.ts navOrder), left of them the plugins' dashboards (plugins/BarIcon.tsx) – all from shell/views.ts
// phoneView. Right above the tabs one line says who is working while somebody does (team/WhoWorks.tsx). Pushed screens (a chat, agent,
// person, a to-do's detail, Settings) have Back and no tab bar. The top row (lib/header.tsx, zone 'phone') is drawn by
// the frame unless the screen is pushed (its body draws its own): Back, the title, and fixed cells – the update item (no room
// while empty, first so only the title shortens), search (the nav's own, else the palette), feedback (feedback/cell.tsx,
// a same-size placeholder where not allowed), the moon in the Android app that can work its phone (workspace/MoonSheet.tsx,
// a dot while the person's own job runs), the plans (PlanRings.tsx; none without a reading), Settings and the profile.
// Every other cell keeps its box, so nothing moves.
// The global space's tabs are one pushed full-screen sheet (PhonePane, workspace/phone-pane.ts) with its own row; Back or
// any navigation closes it. Destination tabs are always there; one this connection may not read shows its empty body.
// In a chat a sideways swipe switches messages and area or replies to a message (workspace/phone-swipe.ts); Back goes
// layer by layer (pwa/back.ts); a pull down on a tab root refreshes (pwa/pull-refresh.ts).
// Moonwalk's sheet closes when another screen opens, only not for the chats: a finished job's notice leads there, and its
// answer stands in the sheet.
// A tap on "A new PC wants to join" leaves a pushed screen for the chats, where the profile menu is.
// Until a phone's person accepted the terms, their card is the whole frame (pwa/phone-terms.ts).
// Owns: the phone frame, its top row, the tab bar and the global sheet. Never: view content or which view a route shows.

import { useEffect, useRef } from 'preact/hooks';
import { GLOBAL_SPACE } from '../../shared/api/workspace-browser.ts';
import { Icon } from '../lib/ui.tsx';
import { Header, backCell, searchCell } from '../lib/header.tsx';
import type { HeaderCell } from '../lib/header.tsx';
import { messagesFor, route } from '../lib/store.ts';
import { back, go, navigate, settingsOriginBehind } from '../lib/router.ts';
import { platform } from '../lib/platform.ts';
import { DESTINATIONS } from '../lib/vocab.ts';
import { paletteOpen } from '../lib/shell-state.ts';
import { feedbackCells } from '../feedback/cell.tsx';
import { workspaceAttention } from '../workspace/attention.ts';
import { phonePaneOpen } from '../workspace/phone-pane.ts';
import { chatSwipe, watchChatSwipe } from '../workspace/phone-swipe.ts';
import { canReply, reply } from '../chat/message-tools.ts';
import { buzz } from '../lib/context-menu.tsx';
import { watchPullRefresh } from '../pwa/pull-refresh.ts';
import { refresh, rpc } from '../lib/rpc.ts';
import { setChatArea } from '../lib/shell-state.ts';
import { phonePane } from '../workspace/phone-tabs.ts';
import { MoonSheet } from '../workspace/MoonSheet.tsx';
import { moonOnPhone, moonSheetOpen, myMoonJob, openMoonSheet } from '../workspace/moonwalk.ts';
import { WorkspacePane } from '../workspace/WorkspacePane.tsx';
import { TermsCard, termsAsked } from '../onboarding/TermsCard.tsx';
import { ProfileButton } from './ProfileMenu.tsx';
import { planCells } from './PlanRings.tsx';
import { UpdateButton } from './UpdateButton.tsx';
import { StatusLine } from './StatusLine.tsx';
import { watchCalls } from '../calls/calls-list-store.ts';
import { CallPillRow } from '../calls/CallPill.tsx';
import { PanelHost } from '../lib/panel.tsx';
import { iosStoreTextOnly } from '../lib/store-text-only.ts';
import { requestWaits } from './my-id/state.ts';
import { phoneView } from './views.ts';
import { destinations, navBadge } from './Rail.tsx';
import { navOrder } from './rail-order.ts';
import { TabDashboards } from '../plugins/BarIcon.tsx';
import { WhoWorksEntry } from '../team/WhoWorks.tsx';
import type { PhoneView } from './views.ts';

const UPDATE: HeaderCell = { id: 'update', slot: <UpdateButton compact /> };
const PROFILE: HeaderCell = { id: 'profile', slot: <ProfileButton size={30} placement="bottom-end" /> };
const SETTINGS: HeaderCell = { id: 'settings', icon: 'gear-six', label: 'Settings', onClick: () => go.settings() };
const PALETTE: HeaderCell = { id: 'search', icon: 'magnifying-glass', label: 'Search', onClick: () => { paletteOpen.value = true; } };

/** The Browser cell (the desktop app, and the phone showing its PC's pane): the global tabs as the pushed sheet (a dot while an agent's new tab waits there). */
function browserCell(): HeaderCell {
  return {
    id: 'browser', icon: 'browsers', label: 'Browser', badge: workspaceAttention.value ? 'dot' : undefined,
    onClick: () => { workspaceAttention.value = false; phonePaneOpen.value = true; },
  };
}

/** Moonwalk's cell, where it can work this phone's apps: a job of the person's, typed or spoken, and how it stands. */
function moonCell(): HeaderCell {
  const job = myMoonJob();
  return { id: 'moonwalk', icon: 'moon', label: 'Moonwalk', badge: job && !job.end ? 'dot' : undefined, onClick: openMoonSheet };
}

/** The frame's top row of a phone screen (the body's own row replaces it where views.ts says so). */
function TopRow(props: { view: PhoneView }) {
  const { view } = props;
  const nav = view.header?.();
  const lead = !view.back ? undefined
    : { ...backCell(back), ...(view.back === 'settings' && !settingsOriginBehind(route.value) ? { label: 'All settings' } : {}) };
  // the update slot first: it takes no room while empty (mobile.css), and when an update arrives it opens left of
  // the magnifier – search and the profile keep their place at the caption controls, the title only gets shorter
  const desktop = platform === 'desktop';
  // the title keeps its room: a Settings page (lead) needs no way to Settings or its plans, and a row that already has a
  // screen's own cell beside the Browser one (Calls) leaves the plans out
  const crowded = !!nav?.cells?.length && (desktop || !!phonePane());
  const plans = lead || crowded ? [] : planCells();
  const cells = [...(desktop ? [UPDATE] : []), nav?.search ? searchCell(nav.search) : PALETTE, ...(nav?.cells ?? []), ...(desktop || phonePane() ? [browserCell()] : []), ...(moonOnPhone() ? [moonCell()] : []), ...feedbackCells(), ...plans, ...(lead ? [] : [SETTINGS]), PROFILE]; // pushed screens draw their own row (views.ts); a nav's own cells after its search
  return <Header zone="phone" class="mobile-top" lead={lead} title={view.title} search={nav?.search} cells={cells} />;
}

/** A sideways swipe in a chat (workspace/phone-swipe.ts): F30 towards the right on a message replies to it with a tick;
 *  otherwise the area or the messages. */
function swiped(chatId: string, to: 'area' | 'messages', messageId?: string): void {
  const message = messageId ? messagesFor(chatId).peek().find((entry) => entry.id === messageId) : undefined;
  if (message && chatSwipe(to, message.id) === 'reply' && reply(message)) { buzz(); return; }
  setChatArea(chatId, to === 'area');
}

/** R10: the messages a reply swipe pulls along – those it would reply to (a message this connection may answer). */
const replyPullCheck = {
  can: (chatId: string, messageId: string) => {
    const message = messagesFor(chatId).peek().find((entry) => entry.id === messageId);
    return !!message && canReply(message);
  },
};

/** The global space's surface: a pushed screen over the stack, under the status line (mobile.css). */
function PhonePane() {
  return (
    <section class="phone-pane" aria-label="Workspace" id="workspace">
      <Header zone="phone" lead={{ ...backCell(() => { phonePaneOpen.value = false; }), label: 'Close browser' }} title="Browser" cells={feedbackCells()} />
      <StatusLine /> {/* the sheet covers the shell's own line: this one sits in its flow under its row, so the tabs stay free (task_73gq3c97) */}
      <WorkspacePane space={GLOBAL_SPACE} />
    </section>
  );
}

export function MobileShell() {
  const current = route.value;
  const view = phoneView(current);
  useEffect(() => () => { phonePaneOpen.value = false; }, [current]); // any navigation (a line's Open too) shows its screen
  useEffect(() => { if (current.view !== 'chats') moonSheetOpen.value = false; }, [current]);
  const main = useRef<HTMLElement>(null);
  useEffect(() => (main.current ? watchChatSwipe(main.current, () => { const r = route.peek(); return r.view === 'chat' ? r.id : undefined; }, swiped, replyPullCheck) : undefined), []);
  useEffect(() => (main.current && platform !== 'desktop' ? watchPullRefresh(main.current, refresh, rpc.onOpen) : undefined), []); // phones only (pwa/pull-refresh.ts)
  // every screen with Back has no tab bar: the pushed ones and the frame's rows with Back – the settings list (Back to
  // Tasks) and a settings section (Back to all settings)
  const terms = termsAsked.value; // the question alone, nothing of the company beside it; a call still rings over it (Shell.tsx Overlays)
  const deep = view.pushed || !!view.back || terms;
  // a tap on "A new PC wants to join": the menu that answers it stands in the frame's row – a pushed screen has none, and the sheet lies over it
  const asked = requestWaits() && !terms;
  useEffect(() => {
    if (!asked) return;
    phonePaneOpen.value = false;
    moonSheetOpen.value = false;
    if (view.pushed) navigate({ view: 'chats' });
  }, [asked]);
  useEffect(() => { if (navOrder.peek().includes('calls')) watchCalls(); }, []);
  return (
    <div class={`mobile-shell${deep ? ' pushed' : ''}${view.pushed ? ' own-header' : ''}`}>
      {!view.pushed && !terms && <TopRow key={view.key} view={view} />}
      <StatusLine />
      {!iosStoreTextOnly() && <CallPillRow />} {/* Calls rebuilt: the shrunk call's pill, in its own row like the status line */}
      <main class="mobile-main" id="main" ref={main}>
        {terms ? <TermsCard /> : view.body}
      </main>
      {!deep && <WhoWorksEntry />}
      {!deep && (
        <nav class="tab-bar" aria-label="Main">
          <TabDashboards />
          {navOrder.value.map((id) => {
            const tab = destinations[id];
            const active = tab.views.includes(current.view);
            const badge = navBadge(id);
            return (
              <button type="button" key={id} class={`tab${active ? ' active' : ''}`} aria-current={active ? 'page' : undefined} onClick={tab.open}>
                <span class="tab-icon">
                  <Icon name={tab.icon} size={22} />
                  {badge > 0 && <span class="tab-badge tabular">{badge > 99 ? '99+' : badge}</span>}
                </span>
                <span class="tab-label">{DESTINATIONS[id]}</span>
              </button>
            );
          })}
        </nav>
      )}
      {phonePaneOpen.value && <PhonePane />}
      <PanelHost />
      <MoonSheet />
    </div>
  );
}
