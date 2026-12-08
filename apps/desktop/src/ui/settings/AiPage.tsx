// Settings › AI (owner 02.12.2026, "ein Platz dafür, wie die KI arbeitet"): (0) the company's own lines on how agents work
// (the text company-how, owner 07.12.2026: they add to the standard in every prompt, so the standard keeps its updates);
// (1) the team's standard system prompt "How I work"
// with where it comes from, a read-only view and one edit for the whole team; (2) the language the team writes in (a switch
// in settings.json `ai.language`) and the language text agents read in every turn; (3) the updates Autark fetches from
// GitHub – last check, the texts in use, the tasks from Autark, "Check now"; (4) how many parts of itself an agent runs at
// once (`ai.partsAtOnce`, owner 07.12.2026 "Machen wir mal 100, dem Maximum"; the range is PARTS_AT_ONCE). Every text has three levels – the standard,
// the company's copy (here) and an agent's copy (the agent's prompt view); the copy highest up stands.
// A session that may not change the company's settings sees everything read-only (canEditOwnerSettings, as on Security).
// (0) and (4) came with 0.3.36: against an older PC (a phone's page, lib/pc-floor.ts) their groups stay away – it cannot save them.
// Owns: the page's order. Never: decides which copy stands – the runtime does (texts.company).

import { aiOf } from '../../shared/model/system.ts';
import { PARTS_AT_ONCE } from '../../shared/model/splits.ts';
import type { TeamLanguage } from '../../shared/model/system.ts';
import type { FeedView, TextBlock } from '../../shared/api/methods-texts.ts';
import { relative } from '../lib/format.ts';
import { pcFits } from '../lib/pc-floor.ts';
import { isPersonSession } from '../lib/people.ts';
import { rpc } from '../lib/rpc.ts';
import { canEditOwnerSettings, settingsLockNote } from '../lib/session.ts';
import { settings, systemInfo, updateSettings } from '../lib/store.ts';
import { ActionButton, Group, Note, PxField, Row, Segmented, act, useAsync } from './controls.tsx';
import { TextEditor } from './ai-text-edit.tsx';
import { companyLine } from './ai-texts.ts';

const LANGUAGES: Array<{ value: TeamLanguage; label: string }> = [
  { value: 'same', label: 'Same as with you' },
  { value: 'english', label: 'English inside the team' },
];

/** What "back" means for a company text whose standard is not just "the standard". */
const BACK: Record<string, string> = { how: 'Back to the Autark standard', 'company-how': 'Remove our lines' };

function CompanyText(props: { block: TextBlock | undefined; editable: boolean; collapsed?: boolean; rows?: number; onSaved: () => Promise<void> }) {
  const { block } = props;
  if (!block) return null;
  const save = async (text: string | null) => {
    const saved = await act(() => rpc.call('texts.setCompany', { id: block.id, text }), 'Could not save the text');
    if (saved) await props.onSaved();
    return Boolean(saved);
  };
  return (
    <>
      <Note>{companyLine(block)}</Note>
      <TextEditor id={block.id} text={block.text} editable={props.editable} collapsed={props.collapsed} rows={props.rows}
        label={block.title} editLabel="Edit for the whole team" saveLabel="Save for the whole team"
        backLabel={block.level === 'company' ? BACK[block.id] ?? 'Back to the standard' : undefined}
        onSave={save} />
    </>
  );
}

function UpdatesGroup(props: { editable: boolean }) {
  const feed = useAsync(() => rpc.call('texts.feed'), []);
  const view: FeedView | undefined = feed.data;
  const check = () => act(async () => { feed.set(await rpc.call('texts.check')); }, 'Could not check for updates');
  return (
    <Group title="Updates from Autark" hint="Autark fetches improved AI texts from GitHub by itself – no app update needed. A text you or an agent changed stays; the agent gets the changed lines and decides.">
      <Row label="Last check" hint={view?.checkedAt ? undefined : 'Not checked yet'}>
        {view?.checkedAt !== undefined && <Note>{relative(view.checkedAt)}</Note>}
        <ActionButton label="Check now" disabled={!props.editable} onClick={() => { void check(); }} />
      </Row>
      {(view?.error || feed.error) && <Row label="The last check did not work" hint={view?.error ?? feed.error ?? ''} />}
      {view?.texts.length ? (
        <Row label="Texts from Autark in use" stack>
          <ul class="ai-list">{view.texts.map((text) => <li key={text.rel}>{`${text.rel} – version ${text.v}`}</li>)}</ul>
        </Row>
      ) : view && <Row label="Texts from Autark in use" hint="None newer than this app's own" />}
      {view?.tasks.map((task) => (
        <Row key={task.rel} label={task.title} hint={`${task.date} · ${task.given ? `given to the Manager ${relative(task.given)}` : 'waiting'}`} />
      ))}
    </Group>
  );
}

export function AiPage() {
  const current = settings.value;
  const editable = canEditOwnerSettings();
  const { language, partsAtOnce } = aiOf(current ?? undefined);
  const setPartsAtOnce = (value: number): number => {
    if (!editable || !Number.isFinite(value)) return partsAtOnce;
    const next = Math.min(PARTS_AT_ONCE.max, Math.max(PARTS_AT_ONCE.min, Math.round(value)));
    if (next !== partsAtOnce) void act(() => updateSettings({ ai: { partsAtOnce: next } }), 'Could not save');
    return next;
  };
  const texts = useAsync(() => rpc.call('texts.company'), [language]);
  const block = (id: string) => texts.data?.find((entry) => entry.id === id);
  const lock = !editable ? (isPersonSession() ? 'Set by the owner of the organisation' : settingsLockNote()) : undefined;
  const reload = async () => { await texts.reload(); };
  const since036 = pcFits(systemInfo.value?.version, '0.3.36'); // company-how and ai.partsAtOnce
  return (
    <>
      {since036 && <Group title="How agents work – your own lines" hint={<>
        {lock && <>{lock}. </>}
        {'Every agent reads the Autark standard below in every turn; it gets better with Autark\'s updates. What you write here stands under it in every agent\'s prompt and adds to it – e.g. which model should lead, or what your team always checks. Leave it empty to use only the standard.'}
      </>}>
        <CompanyText block={block('company-how')} editable={editable} rows={6} onSaved={reload} />
      </Group>}
      <Group title="How your team works" hint={<>
        {lock && <>{lock}. </>}
        {'Every agent starts from this text. Placeholders like {{user_name}} are filled in for each agent; {{#leads}}…{{/leads}} parts are only for agents who lead others, {{#trust}}…{{/trust}} only in Trust AI mode.'}
      </>}>
        <CompanyText block={block('how')} editable={editable} collapsed rows={18} onSaved={reload} />
        {!texts.data && texts.error && <Note tone="error">{texts.error}</Note>}
      </Group>
      <Group title="Language" hint="Your agents read this in every turn. If neither fits, write it in your own words, e.g. that Maria reads German best and technical terms may stay English.">
        <Row label="Team language">
          <Segmented label="Team language" value={language} options={LANGUAGES}
            onChange={(value) => { if (editable && value !== language) void act(() => updateSettings({ ai: { language: value } }), 'Could not save'); }} />
        </Row>
        <CompanyText block={block('language')} editable={editable} rows={5} onSaved={reload} />
      </Group>
      {since036 && <Group title="Parts at once" hint={`An agent can split its work into parts of itself that run side by side. This many run at once per agent (${PARTS_AT_ONCE.min}–${PARTS_AT_ONCE.max}); more wait for one to end. Each part is its own AI session: while this PC is low on memory, a part waits before it starts.`}>
        <Row label="Parts per agent at once">
          <PxField label="Parts per agent at once" unit="" value={partsAtOnce} min={PARTS_AT_ONCE.min} max={PARTS_AT_ONCE.max} onCommit={setPartsAtOnce} />
        </Row>
      </Group>}
      <UpdatesGroup editable={editable} />
    </>
  );
}
