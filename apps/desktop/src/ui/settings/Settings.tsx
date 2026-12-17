// Settings main view for #/settings/<page>: the header (lib/header.tsx: the page's name, Back to the workspace as the lead and,
// right after the title (a near cell, clear of the pane's tab strip in the row), one cell that opens the file behind the page in
// the pane's file tab, on a right click with the system's own app) and the page content. The sidebar shows SettingsNav; its search text
// marks the words in matching rows here (search-marks.ts, F20: blue, colour only). On the phone the frame's own top row names the
// page, holds the same search and Back goes to all settings (shell/views.ts). A page this connection may not use opens the first it may (sections.ts).
// Owns: page → component mapping and when the search marks are applied. Never: setting values – every row is a view on settings.json,
// a file of the data folder, or an RPC; the AI edits the same.

import type { ComponentType } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { Boundary } from '../blocks/Boundary.tsx';
import { Header } from '../lib/header.tsx';
import { closeSettings, route, type SettingsPage } from '../lib/router.ts';
import { isPersonSession } from '../lib/people.ts';
import { can } from '../lib/session.ts';
import { isMobile } from '../lib/store.ts';
import { TeamNav } from '../team/TeamNav.tsx';
import { AboutPage } from './AboutPage.tsx';
import { AppsPage } from './AppsPage.tsx';
import { DayGroup } from './calendar-day.tsx';
import { CalendarsGroup } from './calendar-sources.tsx';
import { Group } from './controls.tsx';
import { DevicesGroup } from './DevicesGroup.tsx';
import { CallVoice, AudioPortGroup } from './CallVoice.tsx';
import { FeedbackPage } from './FeedbackPage.tsx';
import { GeneralPage } from './GeneralPage.tsx';
import { ModelSetup } from './ModelSetup.tsx';
import { openInData, openInTab } from './open-file.ts';
import { ProfilePage } from './ProfilePage.tsx';
import { SecretsPage } from './SecretsPage.tsx';
import { SecurityPage } from './SecurityPage.tsx';
import { clearSearchMarks, markSearch } from './search-marks.ts';
import { resolveVisibleSection } from './sections.ts';
import { leftSettings, settingsSearch } from './SettingsNav.tsx';
import { SkillsPage } from './SkillsPage.tsx';
import { SpeechModelRows } from './speech-models-rows.tsx';
import { AbilityRows, UseRows, useUses } from './UseRows.tsx';
import { LearnedWordsRow, ReadingVoiceRow } from './voice-words.tsx';

/**
 * Models, top to bottom (spec A, 15.12.2026): Providers (ModelSetup: every account and the tiles that add one), the
 * decision models (work, decisions), Calling, Capabilities (the media uses, reading voice, the other abilities) and,
 * last, the speech models on this PC (so a removed one moves nothing below it). A session without accounts.detect (a phone)
 * sees all but the providers.
 */
function ModelsPage() {
  const uses = useUses();
  return (
    <>
      {can('accounts.detect') && <Group title="Providers" id="settings-models"><ModelSetup /></Group>}
      <Group title="Decision models" id="settings-decisions"><UseRows uses={uses} only={['work', 'decision']} /></Group>
      <CallVoice />
      <Group title="Capabilities" id="settings-capabilities">
        <UseRows uses={uses} only={['stt', 'tts', 'speech', 'image', 'video', 'music', 'sound']} />
        <ReadingVoiceRow />
        <LearnedWordsRow />
        <AbilityRows />
      </Group>
      <SpeechModelRows />
    </>
  );
}

function CalendarPage() {
  return (
    <div class="calendar-settings">
      {!isPersonSession() && <DayGroup />}{/* a colleague (B-078 D20) connects their own calendars; the day is the owner's */}
      <CalendarsGroup />
    </div>
  );
}

function TeamSettingsPage() { return <TeamNav query={settingsSearch.value} showAdd />; }

// CEO 17.12.2026: this device, this user, this company (sections.ts SCOPES); the Audio Port is this PC's, so it sits in General.
const CONTENT: Readonly<Record<SettingsPage, ComponentType>> = {
  general: () => <><GeneralPage />{can('calls.audioPort') && <AudioPortGroup />}</>,
  security: SecurityPage,
  devices: DevicesGroup,
  about: AboutPage,
  profile: ProfilePage,
  calendar: CalendarPage,
  feedback: FeedbackPage,
  team: TeamSettingsPage,
  models: ModelsPage,
  skills: SkillsPage,
  secrets: SecretsPage,
  apps: AppsPage,
};

/** The name of the page #/settings/<section> shows on this connection (the phone's top row). */
export function settingsSectionTitle(section: string | undefined): string {
  return resolveVisibleSection(section, can).title;
}

export function Settings() {
  const current = route.value;
  const info = resolveVisibleSection(current.view === 'settings' ? current.section : undefined, can);
  const Content = CONTENT[info.id];
  const body = useRef<HTMLDivElement>(null);
  const search = settingsSearch.value;
  useEffect(() => { if (body.current) body.current.scrollTop = 0; }, [info.id]);
  useEffect(() => () => { clearSearchMarks(); leftSettings(); }, []); // the page went: its marks go; Settings left: its search too
  // Re-apply the marks while searching (content may render late, so observe changes briefly).
  useEffect(() => {
    const el = body.current;
    if (!el) return;
    let scrolled = false;
    const apply = () => {
      const first = markSearch(el, search);
      if (first && !scrolled) { scrolled = true; first.scrollIntoView({ block: 'center' }); }
    };
    apply();
    if (!search.trim()) return;
    let pending = 0;
    const observer = new MutationObserver(() => {
      if (pending) return;
      pending = requestAnimationFrame(() => { pending = 0; apply(); });
    });
    observer.observe(el, { childList: true, subtree: true });
    const stop = setTimeout(() => observer.disconnect(), 3000);
    return () => { observer.disconnect(); clearTimeout(stop); if (pending) cancelAnimationFrame(pending); };
  }, [search, info.id]);
  return (
    <div class="settings-view">
      {!isMobile.value && <Header zone="main" class="settings-top" title={info.title}
        lead={{ id: 'back', icon: 'arrow-left', label: 'Back to workspace', onClick: closeSettings }}
        near={can('system.root') ? [{ id: 'open-file', icon: info.file.path.includes('.') ? 'file' : 'folder', label: info.file.label, onClick: () => void openInTab(info.file.path, info.file.base), contextMenu: () => [{ items: [{ label: 'Open with system', onSelect: () => void openInData(info.file.path, info.file.base) }] }] }] : []} />}
      <div class="settings-body" ref={body}>
        <div class="settings-content" data-section={info.id}>
          <Boundary key={info.id}><Content /></Boundary>
        </div>
      </div>
    </div>
  );
}
