// Settings main view for #/settings/<page>: the header (lib/header.tsx: the page's name, Back to the workspace as the lead and,
// right after the title (a near cell, clear of the pane's tab strip in the row), one cell that opens the file behind the page in
// the pane's file tab, on a right click with the system's own app) and the page content. The sidebar shows SettingsNav; its search text
// marks the words in matching rows here (search-marks.ts, F20: blue, colour only). On the phone the frame's own top row names the
// page, holds the same search and Back goes to all settings (shell/views.ts). A page this connection may not use opens the first it may (sections.ts).
// Owns: page → component mapping and when the search marks are applied. Never: setting values – every row is a view on settings.json,
// a file of the data folder, or an RPC; the AI edits the same.

import type { ComponentType } from 'preact';
import type { AbilityId } from '../../shared/model/abilities.ts';
import type { ModelUse } from '../../shared/model/models-uses.ts';
import { useEffect, useRef } from 'preact/hooks';
import { Boundary } from '../blocks/Boundary.tsx';
import { Header } from '../lib/header.tsx';
import { closeSettings, navigate, route, type SettingsPage } from '../lib/router.ts';
import { can } from '../lib/session.ts';
import { isMobile } from '../lib/store.ts';
import { TeamNav } from '../team/TeamNav.tsx';
import { AboutPage } from './AboutPage.tsx';
import { AppsPage } from './AppsPage.tsx';
import { CalendarPage } from './calendar-sources.tsx';
import { Group, Note, Row } from './controls.tsx';
import { DevicesGroup } from './DevicesGroup.tsx';
import { CallVoice, AudioPortGroup } from './CallVoice.tsx';
import { GeneralPage } from './GeneralPage.tsx';
import { MoonwalkSettings } from './Moonwalk.tsx';
import { PersonPrefs } from './PersonPrefs.tsx';
import { PcBehavior } from './PcBehavior.tsx';
import { PLACE } from './place.ts';
import { ModelSetup } from './ModelSetup.tsx';
import { openInData, openInTab } from './open-file.ts';
import { MeetingsPage } from './MeetingsPage.tsx';
import { PluginsPage } from './PluginsPage.tsx';
import { SecretsPage } from './SecretsPage.tsx';
import { SecurityPage } from './SecurityPage.tsx';
import { clearSearchMarks, markSearch } from './search-marks.ts';
import { resolveVisibleSection } from './sections.ts';
import { HOME_BACK, leftSettings, settingsSearch } from './SettingsNav.tsx';
import { SkillsPage } from './SkillsPage.tsx';
import { SpeechModelRows } from './speech-models-rows.tsx';
import { SpendGroup } from './SpendGroup.tsx';
import { AbilityRows, UseRows, useAbilities, useUses } from './UseRows.tsx';
import { LearnedWordsRow, ReadingVoiceRow } from './voice-words.tsx';

/** What the AI can do, one group per area (the CEO's wish C17, 19.12.2026): the models it uses there, then what needs no choice. */
const AREAS: ReadonlyArray<{ id: string; title: string; uses: readonly ModelUse[]; Own?: ComponentType; abilities: readonly AbilityId[] }> = [
  { id: 'settings-hearing', title: 'Hearing', uses: ['stt'], Own: LearnedWordsRow, abilities: ['hear-sounds'] },
  { id: 'settings-speaking', title: 'Speaking', uses: ['tts', 'speech'], Own: ReadingVoiceRow, abilities: [] },
  { id: 'settings-images', title: 'Images', uses: ['image'], abilities: ['see-images'] },
  { id: 'settings-video', title: 'Video', uses: ['video'], abilities: ['see-video'] },
  { id: 'settings-sounds', title: 'Music and sounds', uses: ['music', 'sound'], abilities: [] },
  { id: 'settings-using', title: 'Websites and this PC', uses: [], abilities: ['use-web', 'use-pc'] },
];

/**
 * Models, top to bottom: Providers (ModelSetup: every account and the tiles that add one), Calling, then one group per area.
 * A session without accounts.detect (a phone) sees all but the providers; an area this session can read nothing of is left out.
 */
function ModelsPage() {
  const uses = useUses();
  const abilities = useAbilities();
  const error = uses.error ?? abilities.error;
  const loading = !error && !(uses.data && abilities.data);
  const areas = AREAS.filter((area) => area.Own || loading
    || uses.data?.some((now) => area.uses.includes(now.use)) || abilities.data?.some((ability) => area.abilities.includes(ability.id)));
  return (
    <>
      {can('accounts.detect') && <Group title="Providers" id="settings-models"><ModelSetup /></Group>}
      <SpendGroup />
      <CallVoice />
      {error && <Group><Row label="Models"><Note tone="error">{error}</Note></Row></Group>}
      {areas.map(({ id, title, Own, ...area }) => (
        <Group key={id} title={title} id={id}>
          <UseRows uses={uses} only={area.uses} />
          {Own && <Own />}
          <AbilityRows abilities={abilities} only={area.abilities} />
        </Group>
      ))}
    </>
  );
}

function TeamSettingsPage() { return <TeamNav query={settingsSearch.value} showAdd />; }

/** What is the PC's: its behavior, its Audio Port and its speech models, these last (a removed one moves nothing below it). */
function PcPage() {
  return <><PcBehavior />{can('calls.audioPort') && <AudioPortGroup />}<SpeechModelRows /></>;
}

// CEO 17.12.2026: this device, this user, this company (sections.ts). The PC's rows are General's in its own window, a page of their own elsewhere.
const CONTENT: Readonly<Record<SettingsPage, ComponentType>> = {
  general: () => <><GeneralPage /><PersonPrefs />{PLACE === 'pc' && <PcPage />}</>,
  pc: PcPage,
  security: SecurityPage,
  devices: DevicesGroup,
  calendar: CalendarPage,
  meetings: MeetingsPage,
  team: TeamSettingsPage,
  models: ModelsPage,
  moonwalk: MoonwalkSettings,
  skills: SkillsPage,
  secrets: SecretsPage,
  apps: AppsPage,
  plugins: PluginsPage,
  about: AboutPage,
};

/** The name of the page #/settings/<section> shows on this connection (the phone's top row). */
export function settingsSectionTitle(section: string | undefined): string {
  return resolveVisibleSection(section, can).title;
}

/** `home`: the window of a user without a company. It has no pane for a file and, while it is narrow, no phone frame with a Back. */
export function Settings({ home = false }: { home?: boolean }) {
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
      {(!isMobile.value || home) && <Header zone="main" class="settings-top" title={info.title}
        lead={home && isMobile.value ? { id: 'back', icon: 'arrow-left', label: 'All settings', onClick: () => navigate({ view: 'settings' }, { replace: true }) }
          : { id: 'back', icon: 'arrow-left', label: home ? HOME_BACK : 'Back to workspace', onClick: closeSettings }}
        near={can('system.root') ? [{ id: 'open-file', icon: info.file.path.includes('.') ? 'file' : 'folder', label: info.file.label, onClick: () => void (home ? openInData : openInTab)(info.file.path, info.file.base), contextMenu: () => [{ items: [{ label: 'Open with system', onSelect: () => void openInData(info.file.path, info.file.base) }] }] }] : []} />}
      <div class="settings-body" ref={body}>
        <div class="settings-content" data-section={info.id}>
          <Boundary key={info.id}><Content /></Boundary>
        </div>
      </div>
    </div>
  );
}
