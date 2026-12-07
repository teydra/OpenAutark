// Command palette (Ctrl/Cmd+K; search icon on mobile): chats (main chats and Team activity rooms, never
// the app-owned system chats), agents, Settings (F20: also the pages a query finds by their keywords or what they hold –
// settings/settings-words.ts –, opened with the settings search set to it) and actions (new chat, new task in this chat, Tasks, feedback, the
// feedback tour's replay "Watch how it works", "Set up team again" for the owner while a Manager exists, "Stop all
// agent work" / "Resume agent work"), and calls (Calls rebuilt 07.12.2026: "Call everyone", "Call <agent>"). Actions this connection may not call are left out (shell/gates.ts
// paletteActions). Matching: a label that starts with or contains the query, then a hint; a loose subsequence only
// for 3+ characters starting at a word ("nwc" → New chat); the matched words are marked. The list keeps one
// height, so typing never resizes it.
// Phone: full screen with Back at the start of the search row.
// Owns: the palette dialog, ranking and keyboard navigation. Never: implements the actions' business logic.

import { language, t } from '../lib/i18n.ts';
import { iosStoreTextOnly } from '../lib/store-text-only.ts';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Icon, IconButton, Dialog } from '../lib/ui.tsx';
import type { IconName } from '../lib/ui.tsx';
import { Marked } from '../lib/mark.tsx';
import { chatSection } from '../../shared/text/chat-sections.ts';
import { agents, conversations, isMobile } from '../lib/store.ts';
import { chatTitle } from '../lib/chat-face.tsx';
import { isTaskRoom } from '../chat/threads.ts';
import { go, navigate } from '../lib/router.ts';
import { can } from '../lib/session.ts';
import { searchSections, visibleSections } from '../settings/sections.ts';
import { settingsWords, useSettingsWords } from '../settings/settings-words.ts';
import { settingsSearch } from '../settings/SettingsNav.tsx';
import { composerFill, newChatOpen, paletteOpen } from '../lib/shell-state.ts';
import { shownConversationId } from '../lib/store.ts';
import { destination } from '../lib/vocab.ts';
import { setupAgainAllowed, startSetupAgain } from '../onboarding/setup-again.ts';
import { paletteActions } from './gates.ts';
import type { PaletteActionId } from './gates.ts';
import { openFeedback } from './ProfileMenu.tsx';
import { openTour } from '../tour/open.ts';
import { toggleSidebar } from './WindowBar.tsx';
import { resumeAllWork, stopAllWork, watchWorkStop, workStop } from './work-stop.ts';
import { comboLabel } from '../lib/hotkeys.ts';
import type { CallScope } from '../../shared/model/call-live.ts';
import { toastError } from '../lib/toasts.ts';
import { startScoped } from '../calls/call-live-store.ts';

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
    { id: 'a:new-chat', group: 'Actions', label: t('shell.newChat'), icon: 'plus', run: () => { newChatOpen.value = {}; } },
    ...(chatId ? [{ id: 'a:new-task' as const, group: 'Actions', label: t('shell.newChatTask'), icon: 'chat-text' as IconName, run: () => { composerFill.value = { conversationId: chatId, text: '/task ' }; /* only into an empty composer */ } }] : []),
    { id: 'a:tasks', group: 'Actions', label: destination('tasks'), icon: 'list-checks', run: () => go.tasks() },
    ...(isMobile.value ? [] : [{ id: 'a:sidebar' as const, group: 'Actions', label: t('shell.sidebarToggle'), icon: 'sidebar-simple' as IconName, run: toggleSidebar }]), // the phone stack has no sidebar
    ...(iosStoreTextOnly() ? [] : [{ id: 'a:feedback' as const, group: 'Actions', label: t('shell.feedback'), icon: 'megaphone' as IconName, run: openFeedback }]), // not "Send": a build without a sender saves only
    // the emergency stop (no Stop in the chat): Stop while work may run, Resume while stopped
    ...(workStop.value?.stopped
      ? [{ id: 'a:work-resume' as const, group: 'Actions', label: t('shell.resumeWork'), icon: 'arrow-clockwise' as IconName, run: () => { void resumeAllWork(); } }]
      : [{ id: 'a:work-stop' as const, group: 'Actions', label: t('shell.stopWork'), icon: 'stop-circle' as IconName, run: () => { void stopAllWork(); } }]),
  ];
  const setup: Entry[] = setupAgainAllowed() // the same confirmed flow as Team's Add › Start setup again
    ? [{ id: 'a:setup', group: 'Actions', label: t('shell.setupAgain'), icon: 'users-three', run: () => { void startSetupAgain(); } }]
    : [];
  // B-055: the feedback tour's replay (ui/tour/TourDialog.tsx), also on Settings › Feedback
  const tour: Entry = { id: 'a:tour', group: 'Actions', label: t('shell.watch'), icon: 'play', run: () => openTour() };
  const actions: Entry[] = [
    ...own.filter((entry) => allowed.has(entry.id)),
    ...setup,
    tour,
  ];
  const chats: Entry[] = conversations.value
    .filter((chat) => !chat.archivedAt && chatSection(chat) !== 'system' && !isTaskRoom(chat)) // a task's room opens in its task
    .sort((a, b) => (b.lastMessageAt ?? 0) - (a.lastMessageAt ?? 0))
    .map((chat) => ({
      id: `c:${chat.id}`, group: 'Chats', label: chatTitle(chat) || t('shell.untitled'), hint: chatSection(chat) === 'team' ? t('shell.activity') : undefined,
      icon: 'chat-circle', run: () => navigate({ view: 'chat', id: chat.id }),
    }));
  const agentEntries: Entry[] = agents.value
    .filter((agent) => !agent.archivedAt)
    .map((agent) => ({ id: `g:${agent.id}`, group: 'Agents', label: agent.name, hint: agent.role, icon: 'user', run: () => go.agent(agent.id) }));
  const settingsEntry: Entry = { id: 's:settings', group: 'Settings', label: t('shell.settings'), hint: comboLabel('mod+,'), icon: 'gear-six', run: () => go.settings() };
  const pages: Entry[] = visibleSections(can).map((section) => ({ id: `s:${section.id}`, group: 'Settings', label: section.title, hint: t('shell.settings'), icon: section.icon, run: () => go.settings(section.id) }));
  return [...actions, ...callEntries(), ...chats, ...agentEntries, settingsEntry, ...pages];
}

/** Calls rebuilt (DESIGN 07.12.2026 §2.2): "Call everyone" starts a whole-system call, "Call <name>" a call with that agent. */
function callEntries(): Entry[] {
  if (iosStoreTextOnly() || !can('calls.start')) return [];
  const call = (scope: CallScope) => () => {
    void startScoped({ conversationId: '', scope })
      .then((home) => { if (home) navigate({ view: 'chat', id: home }); })
      .catch((error: unknown) => toastError(error, t('shell.callError')));
  };
  return [
    { id: 'k:everyone', group: 'Calls', label: t('shell.callEveryone'), hint: t('shell.lunaBrings'), icon: 'phone', run: call({ kind: 'system' }) },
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
  // loose subsequence match ("nwc" → "new chat"): 3+ characters, from a word that starts with the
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
      entry: { id: `s:${section.id}:holds`, group: 'Settings', label: section.title, hint: t('shell.settings'), icon: section.icon, run: () => { settingsSearch.value = query; go.settings(section.id); } },
    }));
}

const GROUP_LABELS: Partial<Record<string, import('../lib/i18n.ts').TextKey>> = {
  Actions: 'shell.paletteActions', Chats: 'nav.chats', Calls: 'nav.calls', People: 'shell.palettePeople',
  Agents: 'shell.paletteAgents', Settings: 'shell.settings', Apps: 'shell.paletteApps',
};

export function CommandPalette() {
  const open = paletteOpen.value;
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (open) watchWorkStop(); }, [open]); // the brake entry knows whether work is stopped
  const entries = useMemo(() => (open ? buildEntries() : []), [open, workStop.value?.stopped, language.value]);
  const q = query.trim().toLowerCase();
  useSettingsWords(open && q !== ''); // F20: what the settings pages hold, read while the query holds text
  const scored = entries.map((entry) => ({ entry, s: score(entry, q) }));
  const results = [...scored, ...(q ? settingsHits(query.trim(), scored) : [])]
    .filter((item) => item.s >= 0)
    .sort((a, b) => b.s - a.s)
    .slice(0, q ? 40 : 14)
    .map((item) => item.entry);

  // The query is cleared when the palette closes, never after it opens: an effect after opening
  // could land after the first typed characters and wipe them.
  useEffect(() => {
    if (open) requestAnimationFrame(() => inputRef.current?.focus());
    else { setQuery(''); setActive(0); }
  }, [open]);
  useEffect(() => { setActive(0); }, [q]);
  useEffect(() => { listRef.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }); }, [active]);

  const close = () => { paletteOpen.value = false; };
  const runEntry = (entry: Entry | undefined) => { if (!entry) return; close(); entry.run(); };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown') { event.preventDefault(); setActive((active + 1) % Math.max(1, results.length)); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); setActive((active - 1 + results.length) % Math.max(1, results.length)); }
    else if (event.key === 'Enter') { event.preventDefault(); runEntry(results[active]); }
  };

  let lastGroup = '';
  return (
    <Dialog open={open} onClose={close} class="palette" width={560}>
      <div class="palette-search">
        {isMobile.value ? <IconButton icon="arrow-left" label={t('shell.close')} iconSize={20} class="palette-back" onClick={close} /> : <Icon name="magnifying-glass" size={18} />}
        <input ref={inputRef} class="palette-input" placeholder={t('shell.search')} value={query} aria-label={t('shell.searchCommands')}
          role="combobox" aria-expanded="true" aria-controls="palette-list"
          onInput={(event) => setQuery((event.target as HTMLInputElement).value)} onKeyDown={onKeyDown} />
      </div>
      <div class="palette-list" id="palette-list" role="listbox" ref={listRef}>
        {results.map((entry, index) => {
          const header = entry.group !== lastGroup ? entry.group : null;
          lastGroup = entry.group;
          return (
            <div key={entry.id}>
              {header && <div class="menu-title">{header}</div>}
              <button type="button" role="option" aria-selected={index === active} class="palette-row"
                onMouseMove={() => { if (index !== active) setActive(index); }} onClick={() => runEntry(entry)}>
                <Icon name={entry.icon} size={17} />
                <span class="palette-label"><Marked text={entry.label} query={q} /></span>
                {entry.hint && <span class="menu-hint">{entry.hint}</span>}
              </button>
            </div>
          );
        })}
        {!results.length && <p class="empty-state palette-empty">{t('shell.noResults')}</p>}
      </div>
    </Dialog>
  );
}
