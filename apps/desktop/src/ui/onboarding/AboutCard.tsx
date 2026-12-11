// The first run's last card, About you: the person's name and the company (both optional; settings.profile, also in
// Settings › General) and the company's security mode (owner 19.11.2026: "Beim Onboarding nur den Modus wählen") – two
// radio rows at the top, "Trust AI" or "Secure", with short summaries (settings/security-model.ts
// MODE_ROWS; a choice changes only the rows' colour, nothing moves). Start writes settings.json `security` as that
// mode's defaults (firstRunSecurity: Secure starts with much closed; Set up again keeps a company's own switches when
// the mode stays) and ends the first run: onboarding.start has the runtime post the app's start text in the Manager's
// chat as the person's own line, and the Manager answers it; then the short spotlight tour (ui/tour/Spotlight.tsx) runs
// once over that chat. The mode can be changed later in Settings › Security.
// No dictation button here: the app's dictation hooks belong to their own fields (chat, the Tasks page's line, feedback).
// 17.11.2026 (owner 06.11.: sharing stays on by default; it must be seen and easy to turn off): under the mode rows one
// box, "Public library" – a new company's first run finds it unticked (aboutDefaults); Start writes settings.library.publish false when unticked (Settings › Security has the switch).
// The typed name, company, the mode choice and the tick survive a remount (desktop ↔ phone shell) and Back until Start.
// 25.11.2026: below it the anonymous usage count; since 02.12.2026 it has no tick – one line says what is counted
// (settings/usage-count.ts; README › What Autark counts).
// 30.11.2026 (Felix, Konrad's decision on Mika's first-minute finding, task_mp9q72bg): the mode choice comes first, above
// the name, next to the library choice, under the question "How far may your team go?" – the welcome card points here
// ("in step 2 you choose how much it may do without asking"). Trust AI is the settings default (owner 19.11.2026); a new company's first run preselects Secure (aboutDefaults); the Trust AI row says
// concretely what it does without asking, with Secure right beside it (MODE_ROWS).
// 08.12.2026 (Konrad, on Sara's first-setup test, task 3.1.83): a company in its first ever run finds Secure chosen and
// "Public library" unticked; one that ran before sees what it has (first-run-model.ts aboutDefaults). Only the form:
// the settings' defaults stay, so an update changes nothing.
// 07.12.2026 (Vera, task 3.1.83): a language choice next to the name – the greeting's four languages (shared/text/welcome-languages.ts);
// it writes only profile.language, the team's internal language stays in Settings › AI.
// 10.12.2026 (Sara on 0.3.44, German system): people picked Deutsch and expected the app to switch. The app's own words
// stay English (owner 15.11 + 18.11.2026: "immer Englisch"; the preselected language too), so the field says whose
// language it is. And Start waits for nothing the person has to type: a grey button without a reason read as broken, so
// the company is optional (unnamed until named in Settings › General).
// 08.12.2026 (benchmark: a first reply came from a model nobody expected): the status line names the model the Manager
// answers with – routing.preview, no turn and nothing spent. No answer, no line; Start never waits; a Start error takes it.
// 09.12.2026 (task 3.4.38): Start no longer ends the layer – it saves these choices and goes on to the skippable
// "Bring in your saved passwords?" card (BrowsersCard.tsx), which opens the Manager's chat and runs the tour.
// 08.12.2026 (Stanislaus, task 3.4.14): Start with Secure preselected and untouched says once, in one line above the
// buttons, what Secure means for the team, with a one-tap switch to Trust AI; Start then starts with Secure.
// Owns: this card. Never: creates agents, changes a setting other than the profile (name, company, language), security and library.publish, or
// draws the tour.

import { useEffect, useRef, useState } from 'preact/hooks';
import type { SecurityMode } from '../../shared/model/security-settings.ts';
import { modelShortName } from '../lib/model-name.ts';
import { useRoutePreview } from '../lib/route-preview.ts';
import { agents, conversations, models, settings, updateSettings } from '../lib/store.ts';
import { toastError } from '../lib/toasts.ts';
import { AgentModelPicker } from '../team/AgentModelPicker.tsx';
import { Button } from '../lib/ui.tsx';
import { firstRunSecurity, MODE_ROWS } from '../settings/security-model.ts';
import { USAGE_LINE } from '../settings/usage-count.ts';
import { WELCOME_LANGUAGE_NAMES, welcomeLanguage, type WelcomeLanguage } from '../../shared/text/welcome-languages.ts';
import { managerAgent } from '../../shared/text/manager-chat.ts';
import { aboutDefaults, cannotUseTools, libraryPatch, noToolsLine, untouchedSecure, previousStep, profilePatch, ranBefore } from './first-run-model.ts';
import { goStep } from './first-run.ts';
import { Card, StatusLine } from './parts.tsx';

const value = (event: Event) => (event.currentTarget as HTMLInputElement).value;

/** What the person typed and chose outlives a remount (the window switching between desktop and phone shell) until Start. */
const draft: { name?: string; company?: string; language?: WelcomeLanguage; mode?: SecurityMode; share?: boolean; noted?: boolean } = {};

/** The mode choice's heading (the website's words) and where it can be changed later. */
export const MODE_QUESTION = 'How far may your team go?';
export const MODE_LATER = 'You can change this later in Settings › Security.';

/** The language field: it sets what the team writes and speaks, not the app's menus. */
export const LANGUAGE_LABEL = 'Your team\'s language';
export const LANGUAGE_HELP = 'Menus stay in English.';

/** The tick's text (the README's "The public library" says the same in full). */
export const SHARE_TITLE = 'Public library';
export const SHARE_TEXT = 'Let agents share skills and notes anyone can reuse. Autark checks for private details first.';

/** Said once when Start is pressed with Secure preselected and untouched (untouchedSecure). */
export const SECURE_NOTE = 'Secure: your team asks you before many steps and can\'t do everything on its own. You can switch any time in Settings › Security.';
export const SECURE_SWITCH = 'Start with Trust AI';
export const SECURE_START = 'Start with Secure';

export function AboutCard() {
  const profile = settings.value?.profile;
  const [name, setNameState] = useState(draft.name ?? profile?.name ?? '');
  const [company, setCompanyState] = useState(draft.company ?? profile?.company ?? '');
  const [language, setLanguageState] = useState<WelcomeLanguage>(draft.language ?? welcomeLanguage(profile?.language));
  const defaults = aboutDefaults(settings.value, conversations.value); // read each render: the chats may arrive after the card
  const [chosenMode, setModeState] = useState<SecurityMode | undefined>(draft.mode);
  const mode = chosenMode ?? defaults.mode;
  const setName = (next: string) => { draft.name = next; setNameState(next); };
  const setCompany = (next: string) => { draft.company = next; setCompanyState(next); };
  const setLanguage = (next: WelcomeLanguage) => { draft.language = next; setLanguageState(next); };
  const setMode = (next: SecurityMode) => { draft.mode = next; setModeState(next); };
  const [chosenShare, setShareState] = useState<boolean | undefined>(draft.share);
  const share = chosenShare ?? defaults.share;
  const setShare = (next: boolean) => { draft.share = next; setShareState(next); };
  const [noted, setNotedState] = useState(draft.noted ?? false); // in the draft too: a resize to the phone layout remounts the card
  const setNoted = (next: boolean) => { draft.noted = next; setNotedState(next); };
  const firstRun = !ranBefore(settings.value, conversations.value);
  const untouched = untouchedSecure({ firstRun, chosen: chosenMode, mode });
  const secureNote = noted && untouched; // shown once said, until the person picks a row
  const noteLine = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (secureNote) noteLine.current?.scrollIntoView({ block: 'nearest' }); }, [secureNote]); // once, not on every keystroke
  const [busy, setBusy] = useState<'start' | 'back' | null>(null);
  const [error, setError] = useState<string | undefined>(undefined);
  const manager = managerAgent(agents.value);
  const route = useRoutePreview(manager?.id, undefined, [models.value, manager?.modelPolicy, settings.value], false); // asked anew when the catalog or the Manager's model changes
  const model = modelShortName(route?.modelId);
  const noTools = cannotUseTools(models.value, route?.modelId); // 3.1.223: only models that cannot call tools are left – say so, and offer the way out of the 'too small' card

  const canStart = busy === null;
  const start = async (pick?: SecurityMode) => {
    if (!canStart) return;
    if (!pick && untouched && !noted) { setNoted(true); return; }
    if (pick) setMode(pick);
    setBusy('start');
    setError(undefined);
    try {
      const patch = profilePatch(settings.value?.profile, name, company, language);
      const library = libraryPatch(settings.value?.library, share);
      const security = firstRunSecurity(settings.value?.security, pick ?? mode);
      if (patch || library || security) await updateSettings({ ...(patch ? { profile: patch } : {}), ...(library ? { library } : {}), ...(security ? { security } : {}) });
      await goStep('browsers'); // 09.12.2026: the safety choice is made; the last card offers the browsers' saved passwords (BrowsersCard.tsx), which ends the layer
      delete draft.name; delete draft.company; delete draft.language; delete draft.mode; delete draft.share; // saved: a later "Set up again" starts from the settings
    } catch (failure) { toastError(failure, 'Could not start'); setError('Could not start – try again.'); } finally { setBusy(null); }
  };
  const back = async () => {
    setBusy('back');
    try {
      const patch = profilePatch(settings.value?.profile, name, company, language); // typed text is kept when going back; the mode is saved with Start
      await goStep(previousStep('about'), patch ? { profile: patch } : {});
    } catch (failure) { toastError(failure, 'Could not go back'); } finally { setBusy(null); }
  };
  return (
    <Card id="first-run-about" title="About you" status={<><StatusLine text={error ?? (noTools ? noToolsLine(model ?? '') : model && `Your Manager answers with ${model}.`)} tone={error || noTools ? 'error' : undefined} />{noTools && !error && manager && <AgentModelPicker agent={manager} required={1} label="Choose another model" className="button secondary small model-limit-pick" />}</>} actions={<>
      <Button variant="secondary" busy={busy === 'back'} disabled={busy !== null} onClick={() => void back()}>Back</Button>
      <Button variant="primary" busy={busy === 'start'} disabled={!canStart} onClick={() => void start()}>{secureNote ? SECURE_START : 'Start'}</Button>
    </>}>
      <fieldset class="first-run-access first-run-mode">
        <legend class="field-label">{MODE_QUESTION} <span class="first-run-access-note">{MODE_LATER}</span></legend>
        {MODE_ROWS.map((row) => (
          <label key={row.id} class={`first-run-access-row${mode === row.id ? ' chosen' : ''}`}>
            <input type="radio" name="first-run-mode" value={row.id} checked={mode === row.id} onChange={() => setMode(row.id)} />
            <span class="first-run-access-text"><span class="first-run-access-title">{row.title}</span><span class="first-run-mode-summary">{row.summary}</span></span>
          </label>
        ))}
      </fieldset>
      <label class={`first-run-access-row first-run-share${share ? ' chosen' : ''}`}>
        <input type="checkbox" checked={share} onChange={(event) => setShare(event.currentTarget.checked)} />
        <span class="first-run-access-text"><span class="first-run-access-title">{SHARE_TITLE}</span> – {SHARE_TEXT}</span>
      </label>
      <div class="first-run-fields">
        <label class="first-run-field">
          <span class="field-label">Your name</span>
          <input class="input" autocomplete="name" maxLength={120} value={name} onInput={(event) => setName(value(event))} />
        </label>
        <div class="first-run-field">
          <label class="field-label" for="first-run-company">Company <span class="first-run-access-note">(optional)</span></label>
          <input id="first-run-company" class="input" aria-describedby="first-run-company-help" autocomplete="organization" maxLength={200} placeholder="e.g. Studio North" value={company} onInput={(event) => setCompany(value(event))} />
          <small id="first-run-company-help" class="first-run-access-note">Your agents use this name to know who they work for.</small>
        </div>
        <div class="first-run-field">
          <label class="field-label" for="first-run-language">{LANGUAGE_LABEL}</label>
          <select id="first-run-language" class="select" aria-describedby="first-run-language-help" value={language} onChange={(event) => setLanguage((event.currentTarget as HTMLSelectElement).value as WelcomeLanguage)}>
            {(Object.keys(WELCOME_LANGUAGE_NAMES) as WelcomeLanguage[]).map((code) => <option key={code} value={code}>{WELCOME_LANGUAGE_NAMES[code]}</option>)}
          </select>
          <small id="first-run-language-help" class="first-run-access-note">{LANGUAGE_HELP}</small>
        </div>
      </div>
      <p class="first-run-note first-run-usage">{USAGE_LINE}</p>
      {secureNote && (
        <p class="first-run-note first-run-secure-note" role="status" ref={noteLine}>
          <span>{SECURE_NOTE}</span>
          <Button variant="secondary" disabled={busy !== null} onClick={() => void start('trust')}>{SECURE_SWITCH}</Button>
        </p>
      )}
    </Card>
  );
}
