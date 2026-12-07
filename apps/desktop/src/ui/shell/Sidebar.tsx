// The frame's side zone: one persistent sidebar across all routes – its header row (the nav's
// header data from shell/views.ts, drawn by lib/header.tsx) sits above the scrolling body, so
// neither scrolling nor a focused search field can move the heading; the zone clips (shell.css),
// the body reserves its scrollbar gutter. The divider grip resizes it.
// Owns: the side zone's structure and its width preference. Never: navigation contents or which
// nav a route shows (views.ts).

import { t } from '../lib/i18n.ts';
import { updatePreferences } from '../lib/store.ts';
import { ColumnResize } from './ColumnResize.tsx';
import { Header } from '../lib/header.tsx';
import { desktopBubble, desktopBubbleLead } from './DesktopBubbleHandle.tsx';
import { SidebarToggle } from './WindowBar.tsx';
import type { DesktopViews } from './views.ts';

export const SIDEBAR_MIN = 200;
export const SIDEBAR_MAX = 420;
export const SIDEBAR_DEFAULT = 288;

export function Sidebar(props: { view: DesktopViews['side']; width: number; onLiveWidth: (width: number | null) => void }) {
  const { view } = props;
  const header = view.header();
  const bubble = desktopBubble.value.available;
  // Owner 01.12.2026: the bubble icon stands top left, left of the title, and the sidebar toggle right beside it
  // (header.css .has-lead-pair); without the bubble the rail keeps the toggle (Rail.tsx).
  return <>
    <aside class="sidebar" aria-label={t('shell.sidebar')}>
      <Header key={view.key} {...header} zone="side" lead={bubble ? desktopBubbleLead(<SidebarToggle />) : header.lead}
        class={bubble ? [header.class, 'has-lead-pair'].filter(Boolean).join(' ') : header.class} />
      <div class="sidebar-body" key={view.key}>{view.body}</div>
    </aside>
    <ColumnResize label={t('shell.resizeSidebar')} class="sidebar-resize" width={props.width} min={SIDEBAR_MIN} max={SIDEBAR_MAX}
      defaultWidth={SIDEBAR_DEFAULT} onLive={props.onLiveWidth} onSave={(width) => updatePreferences({ sidebarWidth: width })} />
  </>;
}
