// Left rail: first the plugins' dashboards, which scroll in a stretch of their own (plugins/BarIcon.tsx), then the global
// destinations, which always stay in view, in the order of the phone tabs (by default Tasks – the one task page, with the
// For-you badge – · Chats · Calls; feedback 20031F6D: the person arranges them by drag, Alt+Arrow or the
// right-click menu, rail-order.ts) and, from the bottom up, Profile → weekly quotas → Update (only when relevant).
// Owns: rail layout and destination highlighting. Never: sidebar content or the order rule (nav-order.ts, rail-order.ts).

import { IconButton } from '../lib/ui.tsx';
import type { IconName } from '../lib/ui.tsx';
import { forYouCount, preferences, route } from '../lib/store.ts';
import { navigate } from '../lib/router.ts';
import type { RouteView } from '../lib/router.ts';
import { useContextMenu } from '../lib/context-menu.tsx';
import { DESTINATIONS } from '../lib/vocab.ts';
import { openChats } from './navigation.ts';
import type { RailKey } from './nav-order.ts';
import { dropSide, isDragged, navDrag, navMenu, navOrder, onNavKey } from './rail-order.ts';
import { UpdateButton } from './UpdateButton.tsx';
import { QuotaRail } from './QuotaRail.tsx';
import { ProfileButton } from './ProfileMenu.tsx';
import { RailDashboards } from '../plugins/BarIcon.tsx';
import { DesktopBubbleHandle, desktopBubble } from './DesktopBubbleHandle.tsx';
import { SidebarToggle } from './WindowBar.tsx';
import { useEffect } from 'preact/hooks';
import { missedBadge, watchCalls } from '../calls/calls-list-store.ts';

interface Destination {
  icon: IconName;
  views: RouteView[];
  open: () => void;
}

/** The rail's destinations and the phone's tabs (MobileShell.tsx). */
export const destinations: Readonly<Record<RailKey, Destination>> = {
  tasks: { icon: 'list-checks', views: ['tasks'], open: () => navigate({ view: 'tasks' }) },
  chats: { icon: 'chat-circle', views: ['chats', 'chat'], open: openChats },
  calls: { icon: 'phone', views: ['calls', 'meeting'], open: () => navigate({ view: 'calls' }) }, // Calls rebuilt 07.12.2026 (DESIGN §2.2)
};

/** What waits behind a destination: For you on Tasks, the missed calls not yet seen on this device on Calls (3.1.91). */
export const navBadge = (id: RailKey): number => (id === 'tasks' ? forYouCount.value : id === 'calls' ? missedBadge.value : 0);

/** One destination: its button, the Tasks badge, the drag and the right-click menu (rail-order.ts). */
function RailItem(props: { id: RailKey }) {
  const { id } = props;
  const destination = destinations[id];
  const current = destination.views.includes(route.value.view);
  const badge = navBadge(id);
  const menu = useContextMenu(() => navMenu(id));
  const side = dropSide(id);
  return (
    <div class={`rail-item${side ? ` drop-${side}` : ''}${isDragged(id) ? ' dragging' : ''}`} data-nav={id} {...menu} {...navDrag(id)}>
      <IconButton
        icon={destination.icon}
        label={DESTINATIONS[id]}
        pressed={current}
        aria-current={current ? 'page' : undefined}
        aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
        onClick={destination.open}
        onKeyDown={(event) => onNavKey(id, event)}
      />
      {badge > 0 && <span class="rail-badge tabular" aria-label={`${badge} in ${DESTINATIONS[id]}`}>{badge > 99 ? '99+' : badge}</span>}
    </div>
  );
}

export function Rail() {
  useEffect(() => { if (navOrder.peek().includes('calls')) watchCalls(); }, []); // 3.1.91: the Calls badge
  // CEO 17.12.2026 ("so versetzt … ganz in der Ecke"): the bubble's Autark icon sits in the window's top left corner, the
  // sidebar toggle in the sidebar's row (Sidebar.tsx), or at the rail's top while the sidebar is closed.
  const bubble = desktopBubble.value.available;
  return (
    <nav class="rail" aria-label="Main">
      <div class="rail-header">{bubble ? <DesktopBubbleHandle /> : <SidebarToggle />}</div>
      {bubble && !preferences.value.sidebarOpen && <div class="rail-top"><SidebarToggle /></div>}
      <RailDashboards />
      <div class="rail-top">
        {navOrder.value.map((id) => <RailItem key={id} id={id} />)}
      </div>
      <div class="rail-bottom">
        <UpdateButton />
        <QuotaRail />
        <ProfileButton />
      </div>
    </nav>
  );
}
