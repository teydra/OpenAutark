// Command palette (Ctrl/Cmd+K; search icon on mobile): chats (main chats and Team activity rooms, never
// the app-owned system chats), agents, Settings (F20: also the pages a query finds by their keywords or what they hold –
// settings/settings-words.ts –, opened with the settings search set to it) and actions (new task in this chat, Tasks, feedback, "Who is working", "Keyboard
// shortcuts" (not on a phone), "Set up team again" for the owner while a Manager exists, "Stop all
// agent work" / "Resume agent work"), and calls (Calls rebuilt 07.12.2026: "Call everyone", "Call <agent>"). Actions this connection may not call are left out (shell/gates.ts
// paletteActions). Matching: a label that starts with or contains the query, then a hint; a loose subsequence only
// for 3+ characters starting at a word ("tsb" → Toggle sidebar); the matched words are marked. The list keeps one
// height, so typing never resizes it.
// Phone: full screen with Back at the start of the search row.
// Owns: the palette dialog, ranking and keyboard navigation. Never: implements the actions' business logic.

import { iosStoreTextOnly } from '../lib/store-text-only.ts';
import { computed } from '@preact/signals';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { Icon, Dialog } from '../lib/ui.tsx';
import type { IconName } from '../lib/ui.tsx';
import { Marked } from '../lib/mark.tsx';
import { listSection } from '../chat/archive.ts';
import { agents, conversationMap, conversations, isMobile, shownConversationId } from '../lib/store.ts';
import { chatTitle } from '../lib/chat-face.tsx';
import { isTaskRoom } from '../chat/threads.ts';
import { go, navigate } from '../lib/router.ts';
import { can, session } from '../lib/session.ts';
import { platform } from '../lib/platform.ts';
import { searchSections, visibleSections } from '../settings/sections.ts';
import { settingsWords, useSettingsWords } from '../settings/settings-words.ts';
import { settingsSearch } from '../settings/SettingsNav.tsx';
import { composerFill, paletteOpen, shortcutsOpen } from '../lib/shell-state.ts';
import { DESTINATIONS } from '../lib/vocab.ts';
import { bareWindow } from '../onboarding/first-run.ts';
import { setupAgainAllowed, startSetupAgain } from '../onboarding/setup-again.ts';
import { paletteActions } from './gates.ts';
import type { PaletteActionId } from './gates.ts';
import { openFeedback } from '../feedback/feedback.ts';
import { toggleSidebar } from './WindowBar.tsx';
import { resumeAllWork, stopAllWork, watchWorkStop, workStop } from './work-stop.ts';
import { shortcutHint } from '../lib/hotkeys.ts';
import type { CallScope } from '../../shared/model/call-live.ts';
import { toastError } from '../lib/toasts.ts';
import { startScoped } from '../calls/call-live-store.ts';
import { openWhoWorks } from '../team/WhoWorks.tsx';
import { moonOnPhone, openMoonwalk } from '../workspace/moonwalk.ts';

interface Entry {
  id: string;
  group: string;
  label: string;
  hint?: string;
  icon: IconName;
  run: () => void;
}

function buildEntries(): Entry[] {
  const chatId = shownConversationId.value;
  const allowed = paletteActions(chatId);
  const own: Array<Entry & { id: PaletteActionId }> = [
    ...(chatId ? [{ id: 'a:new-task' as const, group: 'Actions', label: 'New task in this chat', icon: 'chat-text' as IconName, run: () => { composerFill.value = { conversationId: chatId, text: '/task ' }; /* only into an empty composer */ } }] : []),
    { id: 'a:tasks', group: 'Actions', label: DESTINATIONS.tasks, icon: 'list-checks', run: () => go.tasks() },
    ...(isMobile.value ? [] : [{ id: 'a:sidebar' as const, group: 'Actions', label: 'Toggle sidebar', icon: 'sidebar-simple' as IconName, run: toggleSidebar }]), // the phone stack has no sidebar
    ...(iosStoreTextOnly() ? [] : [{ id: 'a:feedback' as const, group: 'Actions', label: 'Feedback', icon: 'megaphone' as IconName, run: openFeedback }]), // not "Send": a build without a sender saves only
    { id: 'a:moonwalk', group: 'Actions', label: moonOnPhone() ? 'Moonwalk: a job for this phone' : 'Moonwalk: a job for the browser', icon: 'moon', run: openMoonwalk },
    // the emergency stop (no Stop in the chat): Stop while work may run, Resume while stopped
    ...(workStop.value?.stopped
      ? [{ id: 'a:work-resume' as const, group: 'Actions', label: workStop.value.why === 'restored' ? 'Start agent work' : 'Resume agent work', icon: 'arrow-clockwise' as IconName, run: () => { void resumeAllWork(); } }]
      : [{ id: 'a:work-stop' as const, group: 'Actions', label: 'Stop all agent work', icon: 'stop-circle' as IconName, run: () => { void stopAllWork(); } }]),
  ];
  const setup: Entry[] = setupAgainAllowed() // the same confirmed flow as Team's Add › Start setup again
    ? [{ id: 'a:setup', group: 'Actions', label: 'Set up team again', icon: 'users-three', run: () => { void startSetupAgain(); } }]
    : [];
  const shortcuts: Entry[] = platform === 'desktop' || !isMobile.value // where there is a keyboard: not on a phone
    ? [{ id: 'a:shortcuts', group: 'Actions', label: 'Keyboard shortcuts', icon: 'command', run: () => { shortcutsOpen.value = true; } }] : [];
  const actions: Entry[] = [
    ...own.filter((entry) => allowed.has(entry.id)),
    { id: 'a:who-works', group: 'Actions', label: 'Who is working', icon: 'users-three', run: openWhoWorks },
    ...setup,
    ...shortcuts,
  ];
  const viewer = session.value;
  const chats = conversations.value
    .filter((chat) => ['main', 'team'].includes(listSection(chat) ?? '') && !isTaskRoom(chat)) // none of "Archived"; a task's room opens in its task
    .sort((a, b) => (b.lastMessageAt ?? 0) - (a.lastMessageAt ?? 0))
    .map((chat): Entry => {
      const label = chatTitle(chat), section = listSection(chat);
      return {
        id: `c:${section}:${chat.id}`, group: 'Chats', label, hint: section === 'team' ? 'Team activity' : undefined,
        icon: 'chat-circle', run: () => {
          // A click can beat the next render. Recheck the viewer and the live row.
          const now = conversationMap.peek().get(chat.id);
          if (viewer !== session.peek() || !now || isTaskRoom(now) || listSection(now) !== section || chatTitle(now) !== label) return;
          navigate({ view: 'chat', id: now.id });
        },
      };
    });
  const agentEntries: Entry[] = agents.value
    .filter((agent) => !agent.archivedAt)
    .map((agent) => ({ id: `g:${agent.id}`, group: 'Agents', label: agent.name, hint: agent.role, icon: 'user', run: () => go.agent(agent.id) }));
  const settingsEntry: Entry = { id: 's:settings', group: 'Settings', label: 'Settings', hint: shortcutHint('mod+,'), icon: 'gear-six', run: () => go.settings() };
  const pages: Entry[] = visibleSections(can).map((section) => ({ id: `s:${section.id}`, group: 'Settings', label: section.title, hint: 'Settings', icon: section.icon, run: () => go.settings(section.id) }));
  return [...actions, ...callEntries(), ...chats, ...agentEntries, settingsEntry, ...pages];
}

/** Calls rebuilt (DESIGN 07.12.2026 §2.2): "Call everyone" starts a whole-system call, "Call <name>" a call with that agent. */
function callEntries(): Entry[] {
  if (iosStoreTextOnly() || !can('calls.start')) return [];
  const call = (scope: CallScope) => () => {
    void startScoped({ conversationId: '', scope })
      .then((home) => { if (home) navigate({ view: 'chat', id: home }); })
      .catch((error: unknown) => toastError(error, 'Call not started'));
  };
  return [
    { id: 'k:everyone', group: 'Calls', label: 'Call everyone', hint: 'Brings in who\'s needed', icon: 'phone', run: call({ kind: 'system' }) },
    ...agents.value.filter((agent) => !agent.archivedAt)
      .map((agent): Entry => ({ id: `k:${agent.id}`, group: 'Calls', label: `Call ${agent.name}`, hint: agent.role, icon: 'phone', run: call({ kind: 'pick', members: [agent.id] }) })),
  ];
}

function score(entry: Entry, query: string): number {
  if (!query) return entry.group === 'Actions' ? 2 : entry.group === 'Chats' ? 1 : 0;
  const label = entry.label.toLowerCase();
  const words = label.split(/\s+/);
  if (label.startsWith(query)) return 10;
  if (words.some((word) => word.startsWith(query))) return 8;
  if (label.includes(query)) return 6;
  if (entry.hint?.toLowerCase().includes(query)) return 3;
  // loose subsequence match ("tsb" → "toggle sidebar"): 3+ characters, from a word that starts with the
  // first one – two letters scattered over a label ("la" in "Toggle sidebar") are no match
  const first = words.findIndex((word) => word.startsWith(query[0]));
  if (query.length < 3 || first < 0) return -1;
  let index = 0;
  for (const char of words.slice(first).join(' ')) if (char === query[index]) index++;
  return index === query.length ? 1 : -1;
}

/**
 * F20: the settings pages a query finds by their keywords or what they hold (a secret's, app's or skill's name) and not by
 * their title – each opens with the settings search set to the query, so the page marks it.
 */
function settingsHits(query: string, scored: ReadonlyArray<{ entry: Entry; s: number }>): Array<{ entry: Entry; s: number }> {
  const titled = new Set(scored.filter((item) => item.entry.group === 'Settings' && item.s >= 0).map((item) => item.entry.id));
  return searchSections(query, visibleSections(can), settingsWords.value)
    .filter((section) => !titled.has(`s:${section.id}`))
    .map((section) => ({
      s: 2,
      entry: { id: `s:${section.id}:holds`, group: 'Settings', label: section.title, hint: 'Settings', icon: section.icon, run: () => { settingsSearch.value = query; go.settings(section.id); } },
    }));
}

// Follow membership and names while open, without rebuilding every entry for each keystroke.
const liveEntries = computed(() => paletteOpen.value ? buildEntries() : []);

export function CommandPalette() {
  const open = paletteOpen.value && !bareWindow();
  const [query, setQuery] = useState('');
  const [activeId, setActiveId] = useState<string>();
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (open) watchWorkStop(); }, [open]); // the brake entry knows whether work is stopped
  const entries = liveEntries.value;
  const q = query.trim().toLowerCase();
  useSettingsWords(open && q !== ''); // F20: what the settings pages hold, read while the query holds text
  const scored = entries.map((entry) => ({ entry, s: score(entry, q) }));
  const results = [...scored, ...(q ? settingsHits(query.trim(), scored) : [])]
    .filter((item) => item.s >= 0)
    .sort((a, b) => b.s - a.s)
    .slice(0, q ? 40 : 14)
    .map((item) => item.entry);

  // A chat may move up or disappear while selected. Enter still means that row, not its replacement.
  const active = activeId === undefined ? 0 : results.findIndex((entry) => entry.id === activeId);

  // The query is cleared when the palette closes, never after it opens: an effect after opening
  // could land after the first typed characters and wipe them.
  useEffect(() => {
    if (open) requestAnimationFrame(() => inputRef.current?.focus());
    else { setQuery(''); setActiveId(undefined); }
  }, [open]);
  const firstId = results[0]?.id;
  useLayoutEffect(() => {
    if (open && activeId === undefined && firstId !== undefined) setActiveId(firstId);
  }, [open, activeId, firstId]);
  useEffect(() => { listRef.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }); }, [active]);

  const close = () => { paletteOpen.value = false; };
  const runEntry = (entry: Entry | undefined) => { if (!entry) return; close(); entry.run(); };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown') { event.preventDefault(); setActiveId(results[(active + 1) % Math.max(1, results.length)]?.id); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); setActiveId(results[(Math.max(0, active) - 1 + results.length) % Math.max(1, results.length)]?.id); }
    else if (event.key === 'Enter') { event.preventDefault(); runEntry(results[active]); }
  };

  let lastGroup = '';
  return (
    <Dialog open={open} onClose={close} title="Search" class="palette">
      <div class="palette-search">
        <Icon name="magnifying-glass" size={18} />
        <input ref={inputRef} class="palette-input" placeholder="Search" value={query} aria-label="Search commands"
          role="combobox" aria-expanded="true" aria-controls="palette-list"
          onInput={(event) => { setQuery(event.currentTarget.value); setActiveId(undefined); }} onKeyDown={onKeyDown} />
      </div>
      <div class="palette-list" id="palette-list" role="listbox" ref={listRef}>
        {results.map((entry, index) => {
          const header = entry.group !== lastGroup ? entry.group : null;
          lastGroup = entry.group;
          return (
            <div key={entry.id}>
              {header && <div class="menu-title">{header}</div>}
              <button type="button" role="option" aria-selected={index === active} class="palette-row"
                onMouseMove={() => { if (index !== active) setActiveId(entry.id); }} onClick={() => runEntry(entry)}>
                <Icon name={entry.icon} size={17} />
                <span class="palette-label"><Marked text={entry.label} query={q} /></span>
                {entry.hint && <span class="menu-hint">{entry.hint}</span>}
              </button>
            </div>
          );
        })}
        {!results.length && <p class="empty-state palette-empty">No results</p>}
      </div>
    </Dialog>
  );
}
