// The first run's last card, About you: the person's name and the company (both required; company in
// Settings › General) and the company's security mode (owner 19.11.2026: "Beim Onboarding nur den Modus wählen") – two
// radio rows at the top, "Trust AI" or "Secure", with short summaries (settings/security-model.ts
// MODE_ROWS; a choice changes only the rows' colour, nothing moves). Start writes settings.json `security` as that
// mode's defaults (firstRunSecurity: Secure starts with much closed; Set up again keeps a company's own switches when
// the mode stays) and ends the first run: onboarding.start has the runtime post the app's start text in the Manager's
// chat as the person's own line, and the Manager answers it.
// The mode can be changed later in Settings › Security. On a member's PC a CEO sets it from their device (2.1.83): the card
// says so in place of the mode rows and Start writes no security (the runtime would refuse it, security/pc-security.ts).
// No dictation button here: the app's dictation hooks belong to their own fields (chat, the Tasks page's line, feedback).
// 17.11.2026 (owner 06.11.: sharing stays on by default; it must be seen and easy to turn off): under the mode rows one
// box, "Public library" – ticked by default (CEO 14.12.2026; aboutDefaults); Start writes settings.library.publish false when unticked (Settings › Security has the switch).
// The typed name, company, the mode choice and the tick survive a remount (desktop ↔ phone shell) and Back until Start.
// 25.11.2026: below it the anonymous usage count; since 02.12.2026 it has no tick – one line says what is counted
// (settings/usage-count.ts; README › What Autark counts).
// 30.11.2026 (Felix, Konrad's decision on Mika's first-minute finding, task_mp9q72bg): the mode choice comes first, above
// the name, next to the library choice, under the question "How far may your team go?" – the welcome card points here
// ("in step 2 you choose how much it may do without asking"). Trust AI is the settings default (owner 19.11.2026); a new company's first run preselects Secure (aboutDefaults); the Trust AI row says
// concretely what it does without asking, with Secure right beside it (MODE_ROWS).
// 08.12.2026 (Konrad, on Sara's first-setup test, task 3.1.83): a company in its first ever run finds Secure chosen;
// one that ran before sees what it has (first-run-model.ts aboutDefaults). Only the form: the settings' defaults stay,
// so an update changes nothing.
// 14.12.2026 (CEO: "es soll nur auf Englisch sein"): no language choice – the app is English only; agents still answer a
// person in the language they write in, by themselves.
// 08.12.2026 (benchmark: a first reply came from a model nobody expected): the status line names the model the Manager
// answers with – routing.preview, no turn and nothing spent. No answer, no line; Start never waits; a Start error takes it.
// 15.12.2026 (Stanislaus: "Das muss man nicht anklicken. Die Agenten können das selber"): Start ends the layer again – the
// saved-passwords card after it is gone; it saves these choices and opens the Manager's chat (first-run.ts finishFirstRun).
// 08.12.2026 (Stanislaus, task 3.4.14): Start with Secure preselected and untouched says once, in one line above the
// buttons, what Secure means for the team, with a one-tap switch to Trust AI; Start then starts with Secure.
// CEO 20.12.2026: a company made with "New company" (first-run.ts newCompany) has its name and person from that dialog –
// the card then shows no name, company or picture fields (first-run-model.ts asksNames).
// 2.1.90: on a Mac without Full Disk Access, the foot offers the one step that stops macOS asking for folders (DiskAccessNote.tsx).
// Owns: this card. Never: creates agents, changes a setting other than the profile (name, company), security and library.publish, or
// draws the tour.

import { useDevices } from '../lib/devices.ts';
import { rpc, RpcError } from '../lib/rpc.ts';
import { uploadFile } from '../lib/files.ts';
import { CLEAR } from '../settings/controls.tsx';
import { companyList } from '../settings/settings-lists.ts';
import { Photo } from '../shell/LocalProfile.tsx';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { SecurityMode } from '../../shared/model/security-settings.ts';
import { modelShortName } from '../lib/model-name.ts';
import { useRoutePreview } from '../lib/route-preview.ts';
import { agents, conversations, models, settings, updateSettings } from '../lib/store.ts';
import { toastError } from '../lib/toasts.ts';
import { AgentModelPicker } from '../team/AgentModelPicker.tsx';
import { Button } from '../lib/ui.tsx';
import { firstRunSecurity, MEMBER_PC_FIRST_RUN, MODE_ROWS, SECURE_WEAKER } from '../settings/security-model.ts';
import { USAGE_LINE } from '../settings/usage-count.ts';
import { managerAgent } from '../../shared/text/manager-chat.ts';
import { aboutDefaults, asksNames, cannotUseTools, libraryPatch, noToolsLine, secureAsks, previousStep, profilePatch, ranBefore } from './first-run-model.ts';
import { finishFirstRun, goStep, newCompany } from './first-run.ts';
import { inHome } from './home.ts';
import { Card, StatusLine } from './parts.tsx';
import { DiskAccessNote } from './DiskAccessNote.tsx';

const value = (event: Event) => (event.currentTarget as HTMLInputElement).value;

/** What the person typed and chose outlives a remount (the window switching between desktop and phone shell) until Start. */
const draft: { name?: string; company?: string; mode?: SecurityMode; share?: boolean; noted?: boolean } = {};

/** The mode choice's heading (the website's words) and where it can be changed later. */
export const MODE_QUESTION = 'How far may your team go?';
export const MODE_LATER = 'You can change this later in Settings › Security.';

/** The tick's text (the README's "The public library" says the same in full). */
export const SHARE_TITLE = 'Public library';
export const SHARE_TEXT = 'Let agents share skills and notes anyone can reuse. Autark checks for private details first.';

/** Said once when Start is pressed with Secure on a first run, preselected or clicked (secureAsks). */
export const SECURE_NOTE = `Secure: you have to approve many steps, and your team can't do everything on its own. ${SECURE_WEAKER} You can switch any time in Settings › Security.`;
export const SECURE_SWITCH = 'Start with Trust AI';
export const SECURE_START = 'Start with Secure';

export function AboutCard() {
  const profile = settings.value?.profile;
  const [typedName, setNameState] = useState(draft.name ?? profile?.name ?? '');
  const [typedCompany, setCompanyState] = useState(draft.company ?? profile?.company ?? '');
  const names = asksNames(newCompany.value, profile); // "New company" asked both already
  const home = inHome();
  const known = home && !!profile?.name?.trim(); // the first start asked for the user already: only the company is new
  const name = names && !known ? typedName : profile!.name;
  const company = names ? typedCompany : profile!.company;
  const defaults = aboutDefaults(settings.value, conversations.value); // read each render: the chats may arrive after the card
  const [chosenMode, setModeState] = useState<SecurityMode | undefined>(draft.mode);
  const mode = chosenMode ?? defaults.mode;
  const setName = (next: string) => { draft.name = next; setNameState(next); };
  const setCompany = (next: string) => { draft.company = next; setCompanyState(next); };
  const setMode = (next: SecurityMode) => { draft.mode = next; setModeState(next); };
  const [chosenShare, setShareState] = useState<boolean | undefined>(draft.share);
  const share = chosenShare ?? defaults.share;
  const setShare = (next: boolean) => { draft.share = next; setShareState(next); };
  const [noted, setNotedState] = useState(draft.noted ?? false); // in the draft too: a resize to the phone layout remounts the card
  const setNoted = (next: boolean) => { draft.noted = next; setNotedState(next); };
  const firstRun = !ranBefore(settings.value, conversations.value);
  const memberPc = useDevices().find((device) => device.self)?.member === true; // a CEO sets this PC's mode (2.1.83)
  const asks = !memberPc && secureAsks({ firstRun, mode });
  const secureNote = noted && asks; // shown once said, until the person picks Trust AI
  const noteLine = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (secureNote) noteLine.current?.scrollIntoView({ block: 'nearest' }); }, [secureNote]); // once, not on every keystroke
  const [busy, setBusy] = useState<'start' | 'back' | null>(null);
  const [error, setError] = useState<string | undefined>(undefined);
  const manager = managerAgent(agents.value);
  const route = useRoutePreview(manager?.id, undefined, [models.value, manager?.modelPolicy, settings.value]); // asked anew when the catalog or the Manager's model changes
  const model = modelShortName(route?.modelId);
  const noTools = cannotUseTools(models.value, route?.modelId); // 3.1.223: only models that cannot call tools are left – say so, and offer the way out of the 'too small' card

  const account = companyList.items.value.find((row) => row.current)?.profile;
  const [photo, setPhoto] = useState<string | undefined | null>(null);
  const [original, setOriginal] = useState<File>();
  const canStart = busy === null && !!name.trim() && !!company.trim();
  const start = async (pick?: SecurityMode) => {
    if (!canStart) return;
    if (!pick && asks && !noted) { setNoted(true); return; }
    if (pick) setMode(pick);
    setBusy('start');
    setError(undefined);
    try {
      const patch = profilePatch(settings.value?.profile, name, company);
      // 21.12.2026: the photo picked here is also the person's own picture – one for all the person's companies –
      // and a removed one is removed there too, so the profile's thumbnail (shell/LocalProfile.tsx) never shows another
      const picked = photo && original ? await uploadFile(original).then((file) => file.fileId, () => undefined) : undefined;
      if (picked || photo === undefined) await updateSettings({ profile: { avatarFileId: picked ?? CLEAR } });
      if (account && (!account.name || name.trim() !== account.name || photo !== null || !profile?.name)) {
        await rpc.call('profiles.save', { name, ...(photo !== null ? { photo: photo ?? null } : {}), ...(picked ? { photoOf: picked } : {}) });
        companyList.reload();
      }
      const library = libraryPatch(settings.value?.library, share);
      // the list may not have answered yet: asked once more, so a member's PC never writes a mode the runtime refuses
      const member = memberPc || await rpc.call('devices.list', undefined).then((list) => list.find((device) => device.self)?.member === true, () => false);
      const security = member ? undefined : firstRunSecurity(settings.value?.security, pick ?? mode);
      if (patch || library || security) await updateSettings({ ...(patch ? { profile: patch } : {}), ...(library ? { library } : {}), ...(security ? { security } : {}) });
      await finishFirstRun(); // the last card: the Manager's chat opens
      delete draft.name; delete draft.company; delete draft.mode; delete draft.share; // saved: a later "Set up again" starts from the settings
    } catch (failure) { toastError(failure, 'Could not start'); setError(home && failure instanceof RpcError && failure.code === 'conflict' ? failure.message : 'Could not start – try again.'); } finally { setBusy(null); }
  };
  const back = async () => {
    setBusy('back');
    try {
      const patch = profilePatch(settings.value?.profile, name, company); // typed text is kept when going back; the mode is saved with Start
      await goStep(previousStep('about'), patch ? { profile: patch } : {});
    } catch (failure) { toastError(failure, 'Could not go back'); } finally { setBusy(null); }
  };
  return (
    <Card id="first-run-about" title={known ? 'Your new company' : 'About you'} status={<><StatusLine text={error ?? (noTools ? noToolsLine(model ?? '') : (model && !home ? `Your Manager answers with ${model}.` : undefined))} tone={error || noTools ? 'error' : undefined} />{noTools && !error && manager && <AgentModelPicker agent={manager} required={1} label="Choose another model" className="button secondary small model-limit-pick" />}</>} actions={<>
      <Button variant="secondary" busy={busy === 'back'} disabled={busy !== null} onClick={() => void back()}>Back</Button>
      <Button variant="primary" busy={busy === 'start'} disabled={!canStart} onClick={() => void start()}>{secureNote ? SECURE_START : 'Start'}</Button>
    </>}>
      {memberPc ? <p class="first-run-access-note">{MEMBER_PC_FIRST_RUN}</p> : <fieldset class="first-run-access first-run-mode">
        <legend class="field-label">{MODE_QUESTION} <span class="first-run-access-note">{MODE_LATER}</span></legend>
        {MODE_ROWS.map((row) => (
          <label key={row.id} class={`first-run-access-row${mode === row.id ? ' chosen' : ''}`}>
            <input type="radio" name="first-run-mode" value={row.id} checked={mode === row.id} onChange={() => setMode(row.id)} />
            <span class="first-run-access-text"><span class="first-run-access-title">{row.title}</span><span class="first-run-mode-summary">{row.summary}</span></span>
          </label>
        ))}
      </fieldset>}
      <label class={`first-run-access-row first-run-share${share ? ' chosen' : ''}`}>
        <input type="checkbox" checked={share} onChange={(event) => setShare(event.currentTarget.checked)} />
        <span class="first-run-access-text"><span class="first-run-access-title">{SHARE_TITLE}</span> – {SHARE_TEXT}</span>
      </label>
      {names && <div class="first-run-fields">
        {!known && <label class="first-run-field">
          <span class="field-label">Your name</span>
          <input class="input" required autocomplete="name" maxLength={120} value={name} onInput={(event) => setName(value(event))} />
        </label>}
        <div class="first-run-field">
          <label class="field-label" for="first-run-company">Company name</label>
          <input id="first-run-company" required class="input" aria-describedby="first-run-company-help" autocomplete="organization" maxLength={200} placeholder="e.g. Studio North" value={company} onInput={(event) => setCompany(value(event))} />
          <small id="first-run-company-help" class="first-run-access-note">Your agents use this name to know who they work for.</small>
        </div>
      </div>}
      {names && !known && account && <Photo name={name} photo={photo === null ? account.photo : photo} change={(value, file) => { setPhoto(value); setOriginal(file); }} />}
      <p class="first-run-note first-run-usage">{USAGE_LINE}</p>
      <DiskAccessNote />
      {secureNote && (
        <p class="first-run-note first-run-secure-note" role="status" ref={noteLine}>
          <span>{SECURE_NOTE}</span>
          <Button variant="secondary" disabled={busy !== null} onClick={() => void start('trust')}>{SECURE_SWITCH}</Button>
        </p>
      )}
    </Card>
  );
}
