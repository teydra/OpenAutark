// The first run's last card, About you: the person's name and the company (settings.profile, also in
// Settings › General) and the company's security mode (owner 19.11.2026: "Beim Onboarding nur den Modus wählen") – two
// radio rows above Start, "Trust AI" (default) or "Secure", one or two sentences each (settings/security-model.ts
// MODE_ROWS; a choice changes only the rows' colour, nothing moves). Start writes settings.json `security` as that
// mode's defaults (firstRunSecurity: Secure starts with much closed; Set up again keeps a company's own switches when
// the mode stays) and ends the first run: onboarding.start has the runtime post the app's start text in the Manager's
// chat as the person's own line, and the Manager answers it; then the short spotlight tour (ui/tour/Spotlight.tsx) runs
// once over that chat. The mode can be changed later in Settings › Security.
// No dictation button here: the app's dictation hooks belong to their own fields (chat, the Tasks page's line, feedback).
// 17.11.2026 (owner 06.11.: sharing stays on by default; it must be seen and easy to turn off): under the mode rows one
// ticked box, "Public library" – unticked, Start writes settings.library.publish false (Settings › Security has the switch).
// The typed name, company, the mode choice and the tick survive a remount (desktop ↔ phone shell) and Back until Start.
// 25.11.2026: below it the anonymous usage count; since 02.12.2026 it has no tick – one line says what is counted
// (lib/ui-words.ts; README › What Autark counts).
// 30.11.2026 (Felix, Konrad's decision on Mika's first-minute finding, task_mp9q72bg): the mode choice comes first, above
// the name and well before the two ticks, under the question "How far may your team go?" – the welcome card points here
// ("in step 2 you choose how much it may do without asking"). Trust AI stays the default (owner 19.11.2026); its row says
// concretely what it does without asking, with Secure right beside it (MODE_ROWS).
// 07.12.2026 (Vera, task 3.1.83): a "Language" choice next to the name – the greeting's four languages (shared/text/welcome-languages.ts);
// it writes only profile.language, the team's internal language stays in Settings › AI.
// Owns: this card. Never: creates agents, changes a setting other than the profile (name, company, language), security and library.publish, or
// draws the tour.

import { browserLanguage, textIn, uiLanguage, type TextKey, type TextParams } from '../lib/i18n.ts';
import { useState } from 'preact/hooks';
import type { SecurityMode } from '../../shared/model/security-settings.ts';
import { settings, updateSettings } from '../lib/store.ts';
import { toastError } from '../lib/toasts.ts';
import { Button } from '../lib/ui.tsx';
import { firstRunSecurity, MODE_ROWS } from '../settings/security-model.ts';
import { WELCOME_LANGUAGES, WELCOME_LANGUAGE_NAMES, welcomeLanguage, type WelcomeLanguage } from '../../shared/text/welcome-languages.ts';
import { startSpotlight } from '../tour/Spotlight.tsx';
import { hasCompany, libraryPatch, previousStep, profilePatch } from './first-run-model.ts';
import { finishFirstRun, goStep } from './first-run.ts';
import { Card, StatusLine } from './parts.tsx';

const value = (event: Event) => (event.currentTarget as HTMLInputElement).value;

/** What the person typed and chose outlives a remount (the window switching between desktop and phone shell) until Start. */
const draft: { name?: string; company?: string; language?: WelcomeLanguage; mode?: SecurityMode; share?: boolean } = {};

/** The mode choice's heading (the website's words) and where it can be changed later. */

/** The tick's text (the README's "The public library" says the same in full). */

export function AboutCard() {
  const current = settings.value;
  const profile = current?.profile;
  // On a fresh setup, the operating-system language preselects the unsaved choice.
  const preferred = current?.onboarding.completed || profile?.company?.trim() || (profile?.language && profile.language !== 'en')
    ? profile?.language : browserLanguage();
  const [name, setNameState] = useState(draft.name ?? profile?.name ?? '');
  const [company, setCompanyState] = useState(draft.company ?? profile?.company ?? '');
  const [language, setLanguageState] = useState<WelcomeLanguage>(draft.language ?? welcomeLanguage(preferred));
  const preview = uiLanguage(language);
  const t = (key: TextKey, params?: TextParams) => textIn(preview, key, params);
  const [mode, setModeState] = useState<SecurityMode>(draft.mode ?? settings.value?.security?.mode ?? 'trust');
  const setName = (next: string) => { draft.name = next; setNameState(next); };
  const setCompany = (next: string) => { draft.company = next; setCompanyState(next); };
  const setLanguage = (next: WelcomeLanguage) => { draft.language = next; setLanguageState(next); };
  const setMode = (next: SecurityMode) => { draft.mode = next; setModeState(next); };
  const [share, setShareState] = useState(draft.share ?? settings.value?.library?.publish !== false);
  const setShare = (next: boolean) => { draft.share = next; setShareState(next); };
  const [busy, setBusy] = useState<'start' | 'back' | null>(null);
  const [error, setError] = useState<string | undefined>(undefined);

  const canStart = busy === null && hasCompany(company);
  const start = async () => {
    if (!canStart) return;
    setBusy('start');
    setError(undefined);
    try {
      const patch = profilePatch(settings.value?.profile, name, company, language);
      const library = libraryPatch(settings.value?.library, share);
      const security = firstRunSecurity(settings.value?.security, mode);
      if (patch || library || security) await updateSettings({ ...(patch ? { profile: patch } : {}), ...(library ? { library } : {}), ...(security ? { security } : {}) });
      await finishFirstRun();
      delete draft.name; delete draft.company; delete draft.language; delete draft.mode; delete draft.share; // saved: a later "Set up again" starts from the settings
      startSpotlight(); // B-085: the short tour over the Manager's chat the first run just opened
    } catch (failure) { toastError(failure, t('setup.startError')); setError(t('setup.startRetry')); } finally { setBusy(null); }
  };
  const back = async () => {
    setBusy('back');
    try {
      const patch = profilePatch(settings.value?.profile, name, company); // Back keeps the choice as a draft; Start confirms it
      await goStep(previousStep('about'), patch ? { profile: patch } : {});
    } catch (failure) { toastError(failure, t('setup.backError')); } finally { setBusy(null); }
  };
  return (
    <Card id="first-run-about" lang={preview} title={t('setup.aboutYou')} actions={<>
      <Button variant="secondary" busy={busy === 'back'} disabled={busy !== null} onClick={() => void back()}>{t('setup.back')}</Button>
      <Button variant="primary" busy={busy === 'start'} disabled={!canStart} onClick={() => void start()}>{t('setup.start')}</Button>
    </>}>
      <fieldset class="first-run-access first-run-mode">
        <legend class="field-label">{t('setup.mode')} <span class="first-run-access-note">{t('setup.modeLater')}</span></legend>
        {MODE_ROWS.map((row) => (
          <label key={row.id} class={`first-run-access-row${mode === row.id ? ' chosen' : ''}`}>
            <input type="radio" name="first-run-mode" value={row.id} checked={mode === row.id} onChange={() => setMode(row.id)} />
            <span class="first-run-access-text"><span class="first-run-access-title">{t(row.id === 'trust' ? 'setup.trustTitle' : 'setup.secureTitle')}</span> – {t(row.id === 'trust' ? 'setup.trustText' : 'setup.secureText')}</span>
          </label>
        ))}
      </fieldset>
      <div class="first-run-fields">
        <label class="first-run-field">
          <span class="field-label">{t('setup.name')}</span>
          <input class="input" autocomplete="name" maxLength={120} value={name} onInput={(event) => setName(value(event))} />
        </label>
        <div class="first-run-field">
          <label class="field-label" for="first-run-company">{t('setup.company')}</label>
          <input id="first-run-company" class="input" required aria-describedby="first-run-company-help" autocomplete="organization" maxLength={200} placeholder={t('setup.companyExample')} value={company} onInput={(event) => setCompany(value(event))} />
          <small id="first-run-company-help" class="first-run-access-note">{t('setup.companyHint')}</small>
        </div>
        <label class="first-run-field">
          <span class="field-label">{t('general.language')}</span>
          <select class="select" value={language} onChange={(event) => setLanguage((event.currentTarget as HTMLSelectElement).value as WelcomeLanguage)}>
            {WELCOME_LANGUAGES.map((code) => <option key={code} value={code} lang={code}>{WELCOME_LANGUAGE_NAMES[code]}</option>)}
          </select>
        </label>
      </div>
      <label class={`first-run-access-row first-run-share${share ? ' chosen' : ''}`}>
        <input type="checkbox" checked={share} onChange={(event) => setShare(event.currentTarget.checked)} />
        <span class="first-run-access-text"><span class="first-run-access-title">{t('setup.library')}</span> – {t('setup.libraryHint')}</span>
      </label>
      <p class="first-run-note first-run-usage">{t('setup.usage')}</p>
      <StatusLine text={error} tone="error" />
    </Card>
  );
}
