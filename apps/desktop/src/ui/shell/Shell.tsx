// The one persistent frame (the frame draws the surfaces and header rows, views hand over content and cell
// data – shell/views.ts). Desktop zones, left to right:
//   rail | side (Sidebar: header row + scrolling body, resizable) | main
// and the person's own workspace pane (the global space, resizable) below the header row at the right, in the room the
// main zone keeps free for it: the main zone's header row runs on over the pane, so opening or closing it moves no header
// cell. Its tab strip is the row's part above it (`strip-in-row`) only where the row leaves it room for three titled tabs
// after the caption controls and the frame's cells (measured on .pane-row-room, shell.css; strip-slots.ts ROW_ROOM), else
// its first line under the row: a drag of the pane or the window may move the strip, a click never does. B-080: in a
// narrow window the pane yields its width: the chat keeps 340 px, the list 200 px; full view gives a page the whole zone.
// Each zone's header row is the top --header-h of the zone; its body scrolls below it. The main zone
// is `rightmost` (shell.css turns that into --caption-space: the caption controls plus the frame's workspace
// and feedback cells, WindowBar.tsx). The status line (StatusLine.tsx) lies over the top of the main zone.
// In full view (workspace/full-view.ts) the pane lies over the main zone's body. A chat's own tabs are its area
// in the chat column (chat/ChatArea.tsx), not here.
// Everything that used to pop up shows in one fixed area (lib/panel.tsx PanelHost); the palette, confirm, Mark a
// region, the feedback form and Who is working are mounted here. The phone layout
// (MobileShell) is the same frame as a stack; the global tabs are a pushed sheet there instead of the pane. 19.11.2026 (D1):
// the frame shows from the first paint, also before data and with the PC away – views show their empty states, the
// status line says why (connection-line.ts).
// Owns: layout composition, the caption assignment and global hotkeys. Never: view content.

import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import { useSignal } from '@preact/signals';
import { GLOBAL_SPACE } from '../../shared/api/workspace-browser.ts';
import { isMobile, loadError, loaded, preferences, route, updatePreferences } from '../lib/store.ts';
import { rpc } from '../lib/rpc.ts';
import { watchConnection } from './connection-line.ts';
import { bridge, os, platform } from '../lib/platform.ts';
import { pushToast, toasts } from '../lib/toasts.ts';
import { restoreTextSizes, setSize, TEXT, textPx, zoomKey } from '../lib/text-size.ts';
import { hotkey } from '../lib/hotkeys.ts';
import { toggleSettings } from '../lib/router.ts';
import { ConfirmHost } from '../lib/dialog.tsx';
import { HearChoice } from '../onboarding/HearChoice.tsx';
import { PanelHost, panelOpen } from '../lib/panel.tsx';
import { callVoiceHere, paletteOpen } from '../lib/shell-state.ts';
import { FeedbackCell, toggleSidebar, WorkspaceCell } from './WindowBar.tsx';
import { Rail } from './Rail.tsx';
import { Sidebar, SIDEBAR_DEFAULT, SIDEBAR_MAX, SIDEBAR_MIN } from './Sidebar.tsx';
import { desktopViews, fullWidth, ZoneHeader } from './views.ts';
import { StatusLine, registerShellNotices } from './StatusLine.tsx';
import { CommandPalette } from './CommandPalette.tsx';
import { ShortcutsDialog } from './ShortcutsDialog.tsx';
import { MobileShell } from './MobileShell.tsx';
import { WorkspacePane } from '../workspace/WorkspacePane.tsx';
import { watchWorkspaceAttention } from '../workspace/attention.ts'; // B-044: the cells' dots, browser.show, where ways in land
import { fullView } from '../workspace/full-view.ts';
import { ROW_ROOM } from '../workspace/strip-slots.ts';
import { RegionDialog } from '../workspace/RegionDialog.tsx'; // once for both surfaces (its ask is one signal)
import { startFeedback } from '../feedback/feedback.ts';
import { FeedbackPanel } from '../feedback/FeedbackPanel.tsx';
import { JobFeed } from '../team/JobFeed.tsx';
import { WhoWorksPanel } from '../team/WhoWorks.tsx';
import { ColumnResize } from './ColumnResize.tsx';
import { realtimeChat } from '../chat/call/realtime-call.ts';
import { CallLayer } from '../calls/CallPill.tsx'; // Calls rebuilt 07.12.2026: the phone's in-call screen (its pill: MobileShell.tsx)
import { IncomingCall } from '../calls/IncomingCall.tsx';
import { FriendsLayer } from './friends/FriendsLayer.tsx';
import { SignInSheet } from '../settings/SignInSheet.tsx'; // 2.1.110: once for the app, so it stands wherever the person comes back from the browser
import { iosStoreTextOnly } from '../lib/store-text-only.ts';
import { bareWindow, beforeUser, firstRunActive } from '../onboarding/first-run.ts';
import { inHome, useHome } from '../onboarding/home.ts';
import { HoldCard, StartHold } from '../onboarding/HomeCards.tsx';
import { readTerms, TermsCard, termsAsked } from '../onboarding/TermsCard.tsx';
import { termsKnown, termsUnread } from '../onboarding/terms-asked.ts';

function useGlobalHotkeys(): void {
  useEffect(() => {
    const off = [
      hotkey('mod+k', () => { if (!bareWindow()) paletteOpen.value = !paletteOpen.value; }, { label: 'Search and commands' }),
      hotkey('mod+,', () => { if (!beforeUser()) toggleSettings(); }, { label: 'Open or close Settings' }),
      hotkey('mod+b', () => { if (!bareWindow()) toggleSidebar(); }, { label: 'Show or hide sidebar', shown: () => !isMobile.value }), // the phone stack has no sidebar
    ];
    return () => off.forEach((fn) => fn());
  }, []);
  // 17.11.2026 (Theo, portrait videos): Ctrl +/−/0 sizes the text on the desktop (lib/text-size.ts) – after
  // workspace/pane-shortcuts.ts, which keeps the key for a website tab the keyboard is in. 21.11.2026: both stored sizes
  // apply on every device; the keys are the desktop's (a browser has its own zoom).
  useEffect(() => {
    restoreTextSizes();
    if (platform !== 'desktop') return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const dir = zoomKey({ key: event.key, mod: os === 'mac' ? event.metaKey : event.ctrlKey, alt: event.altKey });
      if (dir === undefined) return;
      event.preventDefault();
      const px = setSize(TEXT, dir === 0 ? TEXT.base : textPx.peek() + dir);
      toasts.value = toasts.peek().filter((toast) => !toast.title.startsWith('Text size ')); // one size line, not a pile
      pushToast({ title: `Text size ${px} px`, body: px === TEXT.base ? undefined : `${os === 'mac' ? '⌘' : 'Ctrl'}+0 resets` }, 1500);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

/** Desktop: the caption controls follow the layout (main/title-bar.ts); sent on change only. */
function useCaptionLayout(compact: boolean): void {
  useEffect(() => { bridge?.setTitleBarLayout?.(compact ? 'compact' : 'columns'); }, [compact]);
}

const inCompanyCall = (): boolean => realtimeChat.peek() !== null || callVoiceHere.peek();

function Overlays() {
  useEffect(() => startFeedback(), []); // sends what an earlier run left; the Android crash report
  return (
    <>
      {!bareWindow() && <CommandPalette />}
      <ShortcutsDialog />
      <ConfirmHost />
      <SignInSheet />
      <HearChoice />
      <RegionDialog />
      <FeedbackPanel />
      <JobFeed />
      <WhoWorksPanel />
      {!iosStoreTextOnly() && <><CallLayer /><IncomingCall /></>}
      {!bareWindow() && <FriendsLayer busy={inCompanyCall} />}
    </>
  );
}

/** `bare`: the user has no company yet – no rail, chats or pane; only the settings have their list beside them. */
function DesktopShell({ bare }: { bare: boolean }) {
  const prefs = preferences.value;
  const held = inHome() && !termsKnown.value; // the terms come before the first question, so it waits until they are read
  const sidebarShown = (bare ? route.value.view === 'settings' && !isMobile.value && !held && !beforeUser() : prefs.sidebarOpen && !firstRunActive()) && !fullWidth(route.value) && !termsAsked.value; // 3.1.184: a meeting takes the whole width; CEO 17.12.2026 (#281): no chats or Manager beside the setup
  const live = useSignal<number | null>(null);
  const paneLive = useSignal<number | null>(null);
  const stored = Math.max(SIDEBAR_MIN, Math.min(SIDEBAR_MAX, prefs.sidebarWidth || SIDEBAR_DEFAULT));
  const width = live.value ?? stored;
  const paneWidth = paneLive.value ?? Math.max(280, Math.min(800, prefs.workspaceWidth || 400));
  const showPane = prefs.workspaceOpen && !termsAsked.value && !bare;
  const rowRoom = useRef<HTMLDivElement>(null); // the strip's tab room in the title row (shell.css .pane-row-room)
  const stripInRow = useSignal(false);
  useLayoutEffect(() => {
    const element = rowRoom.current;
    if (!element) return;
    const measure = () => { stripInRow.value = element.getBoundingClientRect().width >= ROW_ROOM; };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const views = desktopViews(route.value);
  const side = views.side;
  const main: typeof views.main = termsAsked.value ? { key: 'terms', body: <TermsCard /> }
    : held && !(loaded.value || loadError.value) ? { key: 'start-hold', body: <StartHold /> } // the terms are read only after the first load
    : held ? { key: 'terms-hold', body: <HoldCard failed={termsUnread.value} again={readTerms} /> } : views.main; // 19.12.2026 (#115): before anything else, on every route
  return (
    <div class="app">
      <div class={bare ? 'shell bare' : 'shell'}>
        {!bare && <Rail />}
        <div
          class={`app-frame${sidebarShown ? '' : ' sidebar-closed'}${showPane || (panelOpen.value && !bare) ? ' with-pane' : ''}${showPane && fullView.value === GLOBAL_SPACE ? ' pane-full' : ''}${stripInRow.value ? ' strip-in-row' : ''}`}
          style={{ '--sidebar-width': `${width}px`, '--pane-width': `${paneWidth}px` }}
        >
          {sidebarShown && <Sidebar view={side} width={width} onLiveWidth={(value) => { live.value = value; }} />}
          <main class="main-slot rightmost" id="main">
            {main.header && <ZoneHeader key={main.key} read={main.header} zone="main" />}
            {main.body}
            <StatusLine />
          </main>
          {showPane && (
            <aside class="global-pane" aria-label="Workspace" id="workspace">
              <ColumnResize label="Resize workspace" class="workspace-resize" width={paneWidth} min={280} max={800} defaultWidth={400} direction={-1}
                onLive={(value) => { paneLive.value = value; }} onSave={(value) => updatePreferences({ workspaceWidth: value })} />
              <WorkspacePane space={GLOBAL_SPACE} />
            </aside>
          )}
          {!bare && <><PanelHost /><WorkspaceCell /><FeedbackCell /></>}
          <div class="pane-row-room" ref={rowRoom} aria-hidden="true" />
        </div>
      </div>
      <Overlays />
    </div>
  );
}

export function Shell() {
  useGlobalHotkeys();
  useCaptionLayout(isMobile.value);
  useEffect(() => registerShellNotices(), []);
  useEffect(() => watchConnection(rpc.status), []); // the connection line comes after a short grace (connection-line.ts)
  useHome();
  const home = bareWindow(); // also while it is not known yet: the rail does not flash up
  useEffect(() => { if (home) paletteOpen.value = false; }, [home]); // it lists a company's places; without one it does not come back later
  const ready = loaded.value || Boolean(loadError.value);
  useEffect(() => (ready ? watchWorkspaceAttention() : undefined), [ready]); // both layouts: the phone's ways in land in the open chat's area, else in its global sheet
  useEffect(() => { if (ready) readTerms(); }, [ready]);
  const open = rpc.status.value === 'open';
  useEffect(() => { if (ready && open && termsUnread.peek() && bareWindow()) readTerms(); }, [open]); // back again: nobody has to press
  // 19.11.2026 (D1): the frame is there from the first paint – before any data, with the PC away – never a lone word.
  if (isMobile.value && !home && !(termsAsked.value && platform === 'desktop')) { // a narrow PC window asks for the terms beside its rail
    return (
      <>
        <MobileShell />
        <Overlays />
      </>
    );
  }
  return <DesktopShell bare={home} />;
}
