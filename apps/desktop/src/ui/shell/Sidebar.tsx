// The frame's side zone: one persistent sidebar across all routes – its header row (the nav's
// header data from shell/views.ts, drawn by lib/header.tsx) sits above the scrolling body, so
// neither scrolling nor a focused search field can move the heading; the zone clips (shell.css),
// the body reserves its scrollbar gutter. Its foot says who is working while somebody does (team/WhoWorks.tsx).
// The divider grip resizes it.
// Owns: the side zone's structure and its width preference. Never: navigation contents or which
// nav a route shows (views.ts).

import { updatePreferences } from '../lib/store.ts';
import { ColumnResize } from './ColumnResize.tsx';
import { Header } from '../lib/header.tsx';
import { desktopBubble } from './DesktopBubbleHandle.tsx';
import { SidebarToggle } from './WindowBar.tsx';
import { WhoWorksEntry } from '../team/WhoWorks.tsx';
import type { DesktopViews } from './views.ts';

export const SIDEBAR_MIN = 200;
export const SIDEBAR_MAX = 420;
export const SIDEBAR_DEFAULT = 288;

export function Sidebar(props: { view: DesktopViews['side']; width: number; onLiveWidth: (width: number | null) => void }) {
  const { view } = props;
  const header = view.header();
  const bubble = desktopBubble.value.available;
  // CEO 17.12.2026: with the bubble its icon takes the rail's corner (Rail.tsx), so the sidebar toggle leads this row
  // left of the title; without the bubble the rail keeps the toggle.
  return <>
    <aside class="sidebar" aria-label="Sidebar">
      <Header key={view.key} {...header} zone="side" lead={bubble ? { id: 'sidebar-toggle', slot: <SidebarToggle /> } : header.lead} />
      <div class="sidebar-body" key={view.key}>{view.body}</div>
      <WhoWorksEntry />
    </aside>
    <ColumnResize label="Resize sidebar" class="sidebar-resize" width={props.width} min={SIDEBAR_MIN} max={SIDEBAR_MAX}
      defaultWidth={SIDEBAR_DEFAULT} onLive={props.onLiveWidth} onSave={(width) => updatePreferences({ sidebarWidth: width })} />
  </>;
}
