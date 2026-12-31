// Settings navigation in the shell's single sidebar while Settings is open (and the phone's settings list): its header
// data (settingsNavHeader – "Settings" with the in-place search, drawn by the frame's header row, shell/views.ts; on the
// phone a page's top row holds the same search) and the pages this connection may use (sections.ts). The search matches page
// titles, every row keyword and (F20) what a page holds (settings-words.ts, loaded once the search holds text); the open page
// stays listed while it holds hits (search-marks.ts pageHits). Enter goes to the open page's next hit, else opens the first
// other page that matches. CEO 17.12.2026: the company's logo and name on top
// (CompanyHead.tsx), then the pages under their headings – this user, this company, devices, the device in front of you
// (sections.ts settingsGroups); a heading without matching pages is left out –, and last, without a heading, About.
// 31.12.2026: under "This phone" stands "Agents on this phone" too, in an app with that switch: it opens the devices page, whose
// first rows it is (someone looked for phone use there and found no entry).
// No page names a PC (order 14.12.2026); the pages themselves do.
// Under it, in the Android app once the person knows the volume keys, "Send feedback" – the megaphone's place then (feedback/shortcut.ts).
// Owns: the page list and the search text. Never: renders page content or header markup.

import { signal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { canSendFeedback, openFeedback } from '../feedback/feedback.ts';
import { feedbackInSettings } from '../feedback/shortcut.ts';
import { AGENTS_HERE, usePhoneAgents } from '../lib/agents-phone.ts';
import { Icon } from '../lib/icons.tsx';
import type { HeaderProps } from '../lib/header.tsx';
import { isMobile } from '../lib/platform.ts';
import { closeSettings, navigate, route } from '../lib/router.ts';
import { can } from '../lib/session.ts';
import { nextSearchHit, pageHits } from './search-marks.ts';
import { CompanyHead } from './CompanyHead.tsx';
import { asksForAgentsHere, resolveVisibleSection, searchSections, settingsGroups, visibleSections, type SectionInfo } from './sections.ts';
import { settingsWords, wantSettingsWords } from './settings-words.ts';

/** Shared with Settings.tsx so the content can highlight matching rows. */
export const settingsSearch = signal('');
/** The search field is open (it stays open while it holds text). */
const searchOpen = signal(false);

/**
 * 11.12.2026 (0.3.51 check: a search typed once still hid most pages the next time Settings opened): when the page list or a
 * page goes (unmount of SettingsNav or Settings.tsx) and Settings itself was left, its search goes too. Moving between the
 * phone's list and a page keeps it; the palette's "Settings › … holds" sets the search before it opens Settings, so it stays.
 */
export function leftSettings(): void {
  if (route.value.view === 'settings') return;
  settingsSearch.value = '';
  searchOpen.value = false;
  wantSettingsWords(false);
}

/** The Settings header: "Settings" and the magnifier, whose field takes the title's place. */
export function settingsNavHeader(): HeaderProps {
  const query = settingsSearch.value;
  return {
    title: 'Settings',
    search: {
      label: 'Search settings', placeholder: 'Search settings', open: searchOpen.value || query !== '', query,
      onQuery: (text) => { settingsSearch.value = text; wantSettingsWords(text.trim() !== ''); }, // its lists only while it holds text
      onOpenChange: (open) => { searchOpen.value = open; },
      onSubmit: (text) => {
        if (nextSearchHit()) return;
        const open = route.value.view === 'settings' ? route.value.section : undefined;
        const matches = searchSections(text, visibleSections(can), settingsWords.value);
        const first = matches.find((section) => section.id !== open) ?? matches[0];
        if (first) navigate({ view: 'settings', section: first.id });
      },
    },
  };
}

/** Where Back leads in the window of a user without a company. */
export const HOME_BACK = 'Back to your menu';

/** The list's header where the list is the whole window: a narrow one of a user without a company. */
export function homeSettingsHeader(): HeaderProps {
  return { ...settingsNavHeader(), lead: { id: 'back', icon: 'arrow-left', label: HOME_BACK, onClick: closeSettings } };
}

/** `home`: no company stands on top, because there is none yet. */
export function SettingsNav({ home = false }: { home?: boolean }) {
  useEffect(() => leftSettings, []);
  // The phone's list shows only while no page is open: nothing is highlighted there.
  const current = route.value.view === 'settings' && !isMobile.value ? resolveVisibleSection(route.value.section, can).id : null;
  const found = new Set(searchSections(settingsSearch.value, visibleSections(can), settingsWords.value).map((section) => section.id));
  const matches = visibleSections(can).filter((section) => found.has(section.id) || (section.id === current && pageHits.value > 0));
  const feedback = feedbackInSettings() && canSendFeedback() && 'send feedback'.includes(settingsSearch.value.trim().toLowerCase());
  const agentsHere = usePhoneAgents() !== null && !home && asksForAgentsHere(settingsSearch.value);
  const open = (section: SectionInfo['id']) => navigate({ view: 'settings', section }, { replace: !isMobile.value && route.value.view === 'settings' });
  const item = (section: SectionInfo) => (
    <li key={section.id} class={section.scope ? undefined : 'settings-nav-last'}>
      <button type="button" class={`settings-nav-item${section.id === current ? ' selected' : ''}`} aria-current={section.id === current ? 'page' : undefined}
        onClick={() => open(section.id)}>
        <Icon name={section.icon} size={18} />
        <span>{section.listed ?? section.title}</span>
      </button>
    </li>
  );
  return (
    <nav class="settings-nav" aria-label="Settings pages">
      {!home && <CompanyHead />}
      <ul class="settings-nav-list">
        {settingsGroups().map((scope) => {
          const pages = matches.filter((section) => section.scope === scope.id);
          const here = agentsHere && scope.id === 'device';
          return (pages.length > 0 || here) && [
            <li key={scope.id} class="settings-nav-group">{scope.title}</li>,
            ...pages.map(item),
            here && (
              <li key="agents-here">
                <button type="button" class="settings-nav-item" onClick={() => open('devices')}>
                  <Icon name="device-mobile" size={18} />
                  <span>{AGENTS_HERE}</span>
                </button>
              </li>
            ),
          ];
        })}
        {matches.filter((section) => !section.scope).map(item)}
        {feedback && (
          <li>
            <button type="button" class="settings-nav-item" onClick={() => { void openFeedback(); }}>
              <Icon name="megaphone" size={18} />
              <span>Send feedback</span>
            </button>
          </li>
        )}
        {!matches.length && !feedback && !agentsHere && <li class="settings-nav-empty">No matching settings</li>}
      </ul>
    </nav>
  );
}
