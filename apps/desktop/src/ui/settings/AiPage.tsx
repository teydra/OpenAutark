// Settings › AI (owner 02.12.2026, "ein Platz dafür, wie die KI arbeitet"): (0) the company's own lines on how agents work
// (settings.json `ai.how`, owner 07.12.2026: they add to the standard in every prompt, so the standard keeps its updates);
// (1) the team's standard system prompt "How I work"
// with where it comes from, a read-only view and one edit for the whole team; (2) the language the team writes in (a switch
// in settings.json `ai.language`) and the language text agents read in every turn; (3) the updates Autark fetches from
// GitHub – last check, the texts in use, the tasks from Autark, "Check now". Every text has three levels – the standard,
// the company's copy (here) and an agent's copy (the agent's prompt view); the copy highest up stands.
// A session that may not change the company's settings sees everything read-only (canEditOwnerSettings, as on Security).
// Owns: the page's order. Never: decides which copy stands – the runtime does (texts.company).

import { aiOf } from '../../shared/model/system.ts';
import type { TeamLanguage } from '../../shared/model/system.ts';
import type { FeedView, TextBlock } from '../../shared/api/methods-texts.ts';
import { relative } from '../lib/format.ts';
import { isPersonSession } from '../lib/people.ts';
import { rpc } from '../lib/rpc.ts';
import { canEditOwnerSettings, settingsLockNote } from '../lib/session.ts';
import { settings, updateSettings } from '../lib/store.ts';
import { ActionButton, Group, Note, Row, Segmented, act, useAsync } from './controls.tsx';
import { TextEditor } from './ai-text-edit.tsx';
import { companyLine } from './ai-texts.ts';

const LANGUAGES: Array<{ value: TeamLanguage; label: string }> = [
  { value: 'same', label: 'Same as with you' },
  { value: 'english', label: 'English inside the team' },
];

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
        backLabel={block.level === 'company' ? (block.id === 'how' ? 'Back to the Autark standard' : 'Back to the standard') : undefined}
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
  const language = aiOf(current ?? undefined).language;
  const texts = useAsync(() => rpc.call('texts.company'), [language]);
  const block = (id: string) => texts.data?.find((entry) => entry.id === id);
  const lock = !editable ? (isPersonSession() ? 'Set by the owner of the organisation' : settingsLockNote()) : undefined;
  const reload = async () => { await texts.reload(); };
  const how = aiOf(current ?? undefined).how;
  const saveHow = async (text: string | null) => (await act(async () => { await updateSettings({ ai: { how: (text ?? '').trim() } }); return true; }, 'Could not save')) === true;
  return (
    <>
      <Group title="How agents work – your own lines" hint={<>
        {lock && <>{lock}. </>}
        {'Every agent reads the Autark standard below in every turn; it gets better with Autark\'s updates. What you write here stands under it in every agent\'s prompt and adds to it – e.g. which model should lead, or what your team always checks. Leave it empty to use only the standard.'}
      </>}>
        <TextEditor id="ai.how" text={how} editable={editable} rows={6} label="Your own lines for every agent"
          saveLabel="Save for every agent" backLabel={how ? 'Remove my lines' : undefined} onSave={saveHow} />
      </Group>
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
      <UpdatesGroup editable={editable} />
    </>
  );
}
