// B-078: one Back on the phone, layer by layer – an open dialog (search, plans, a context menu, a
// confirm), the global sheet, the chat's Profile page or Details sheet, the chat's
// area, a pushed screen (a chat → Chats, a Group info member → Group info, other Team details → Settings › Team, an open task → where the person came from, the
// Tasks page only on a cold start – the task header's one rule, tasks/jump.ts closeTask), Settings → where it
// was opened from (lib/router.ts leaveSettings: any other area, the settings list for a page opened there; else a section →
// all settings → Tasks), a meeting's settings → the list or the meeting under them, any other tab → Tasks; on Tasks it is done (false). The Android app's Back calls
// window.autarkBack() (evaluateJavascript) and puts itself in the background on false – it never closes. In a browser
// PWA the sheet, the chat's panel (phone layout) and the chat's area get a history entry of their own while open, so
// the system Back closes them first. Profile search is one nested entry above the panel.
// Pushed screens are history entries already (lib/router.ts navigate).
// Owns: that order and the PWA's layer entries. Never: what a screen shows, or closes the app.

import { effect } from '@preact/signals';
import type { Route } from '../lib/router.ts';
import { back, closeMeetingSettings, fromGroupInfo, leaveSettings, meetingSettingsOpen, navigate, teamDirectory } from '../lib/router.ts';
import { backLayerOpen, chatHistoryLayer, closeBackLayer } from '../lib/back-layers.ts';
import { chatPanel, isChatAreaOpen, paletteOpen, setChatArea, setChatPanel, usageOpen } from '../lib/shell-state.ts';
import { isMobile, route } from '../lib/store.ts';
import { phonePaneOpen } from '../workspace/phone-pane.ts';
import { closeTask } from '../tasks/jump.ts';
import { isAndroidApp } from './native.ts';

declare global {
  interface Window {
    /** One layer back; false when there is none left (Tasks). */
    autarkBack?: () => boolean;
  }
}

export interface Layers { overlay: boolean; sheet: boolean; area: boolean; panel?: boolean }

/** What one Back does from here (pure): close a layer, go to a route, or nothing left (false). */
export function nextBack(current: Route, open: Layers): 'overlay' | 'sheet' | 'panel' | 'area' | 'task' | Route | false {
  if (open.overlay) return 'overlay';
  if (open.sheet) return 'sheet';
  switch (current.view) {
    case 'chat': return open.panel ? 'panel' : open.area ? 'area' : { view: 'chats' };
    case 'team': return teamDirectory();
    case 'tasks': return current.task ? 'task' : false; // an open task closes as its header's Back does; the page is the tab root
    case 'settings': return current.section ? { view: 'settings' } : { view: 'tasks' };
    case 'chats':
    case 'dashboard': return { view: 'tasks' };
    case 'calls': return current.settings ? { view: 'calls' } : { view: 'tasks' }; // Calls rebuilt 07.12.2026: a tab root like Chats
    case 'meeting': return current.messages || current.settings ? { view: 'meeting', chat: current.chat } : { view: 'calls' }; // 3.1.184: the meeting goes on
  }
}

/** The chat's side panel as a layer: only in the phone layout, where it is a details sheet. */
const panelOpen = (current: Route, panel = chatPanel.peek()) => current.view === 'chat' && isMobile.peek() && panel !== null;

function layers(current: Route): Layers {
  return {
    overlay: paletteOpen.peek() || usageOpen.peek() || backLayerOpen(),
    sheet: phonePaneOpen.peek(),
    panel: panelOpen(current),
    area: current.view === 'chat' && isChatAreaOpen(current.id),
  };
}

/** One layer back (window.autarkBack). */
export function autarkBack(): boolean {
  const current = route.peek();
  const step = nextBack(current, layers(current));
  if (step === false) return false;
  if (step === 'overlay') {
    if (backLayerOpen()) { closeBackLayer(); return true; } // a menu or a confirm is the topmost
    paletteOpen.value = false; usageOpen.value = false; return true;
  }
  if (step === 'sheet') { phonePaneOpen.value = false; return true; }
  if (step === 'panel') { if (current.view === 'chat') setChatPanel(current.id, null); return true; }
  if (step === 'area') { if (current.view === 'chat') setChatArea(current.id, false); return true; }
  if (step === 'task') { closeTask(); return true; } // to where the person came from, the Tasks page on a cold start

  if (isAndroidApp() && fromGroupInfo(current)) { back(); return true; }
  if (current.view === 'settings') { leaveSettings(); return true; }
  if (meetingSettingsOpen(current)) { closeMeetingSettings(); return true; }
  navigate(step, { up: true });
  return true;
}

const LAYER = 'autark-layer';
const CHAT_CHILD = 'autark-chat-child';
const marked = (key: string) => (history.state as Record<string, unknown> | null)?.[key] === true;

/** Starts Back for this page: window.autarkBack and, in a browser PWA, layer history. */
export function startBack(): () => void {
  window.autarkBack = autarkBack;
  if (isAndroidApp()) return () => { delete window.autarkBack; };
  let held = false;
  let child: typeof chatHistoryLayer.value = null;
  let droppingChild = false;
  let parentOpen = false;
  const offEffect = effect(() => {
    const current = route.value;
    const panel = current.view === 'chat' && isMobile.value && chatPanel.value !== null;
    parentOpen = phonePaneOpen.value || panel || (current.view === 'chat' && isChatAreaOpen(current.id));
    const requested = chatHistoryLayer.value;
    const nextChild = panel && current.view === 'chat' && requested?.historyChat === current.id ? requested : null;
    if (droppingChild) return; // popstate will consume only the child's entry
    if (child && child !== nextChild) {
      child = null;
      if (marked(CHAT_CHILD)) { droppingChild = true; history.back(); return; }
    }
    if (parentOpen && !held) { history.pushState({ [LAYER]: true }, '', location.hash); held = true; }
    else if (!parentOpen && held) {
      held = false;
      if (marked(LAYER)) history.back(); // closed by a click: its entry goes too
    }
    if (nextChild && !child && !droppingChild) {
      child = nextChild;
      history.pushState({ [LAYER]: true, [CHAT_CHILD]: true }, '', location.hash);
    }
  });
  const popped = () => {
    if (child || droppingChild) {
      const closing = child;
      child = null;
      droppingChild = false;
      closing?.close();
      // A search hit can close the panel as well as the search. Discard its now-unused parent entry.
      if (!parentOpen && held && marked(LAYER)) { held = false; history.back(); }
      return;
    }
    if (!held) return;
    held = false; // the browser took the layer's entry
    const current = route.peek();
    if (phonePaneOpen.peek()) phonePaneOpen.value = false;
    else if (current.view === 'chat' && panelOpen(current)) setChatPanel(current.id, null);
    else if (current.view === 'chat' && isChatAreaOpen(current.id)) setChatArea(current.id, false);
  };
  window.addEventListener('popstate', popped);
  return () => { offEffect(); window.removeEventListener('popstate', popped); delete window.autarkBack; };
}
