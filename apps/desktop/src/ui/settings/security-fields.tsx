// Settings › Security's editable parts with the double confirm (owner 19.11.2026: "muss doppelt auf den
// Bestätigungsbutton klicken … jedes Mal"): useDoubleConfirm, the lock button in its fixed slot (Edit → Yes, change it →
// Done; one width for all three words), the mode row and a topic text field. A field that needs it (security-model.ts
// needsDoubleConfirm) is read-only until the person clicks Edit and then "Yes, change it" – every time it is opened;
// focus leaving the field locks it again (a text is saved then). Other topic fields are plain fields saved on leaving
// them. A topic text is one file (security.saveTopic); without one the field shows the default in full, editable
// (owner 21.12.2026, 1.1.2 #361). `null` = back to the default: "Reset to default" while the text has a file of its own and
// the topic has a default; it waits behind the same double confirm as the field. Each field is as tall as its text, on the
// PC and at phone width (lib/field/auto-height.ts; review of PR 920: no box scrolling inside the scrolling page).
// 22.12.2026 (task 2.1.91): a field nobody typed in follows its text, whoever changed it; typed words are never replaced, and
// saving them over a text that changed elsewhere meanwhile is the person's own choice, made under the field (Clash). A save
// that fails keeps them in the field and says so there (Unsaved); once the field is gone it is sent again when the connection
// is back, and a toast says what still failed. Saves of one field go out one after another, each over what the last one left.
// Owns: these fields and their lock state. Never: decides which field is critical (security-model.ts) or holds a
// value beyond the field being edited.

import { useEffect, useRef, useState } from 'preact/hooks';
import type { TopicText } from '../../shared/api/methods-security-mode.ts';
import { COMPANY_NOTE_MAX, DEVICE_USE_MAX } from '../../shared/model/settings-scope.ts';
import { securityOf, type Settings } from '../../shared/model/system.ts';
import { MAX_TOPIC_TEXT, pcUseOf, type SecurityMode, type SecurityTopic } from '../../shared/model/security-settings.ts';
import { useAutoHeight, useFitOnWidth } from '../lib/field/auto-height.ts';
import { connectionFailure } from '../lib/rpc-error.ts';
import { rpc, RpcError } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { receiveSettings, settings } from '../lib/store.ts';
import { Button } from '../lib/ui.tsx';
import { setSecurityMode } from '../onboarding/security-mode.ts';
import { CLEAR, Group, Note, Row, Segmented, useBusy } from './controls.tsx';
import {
  confirmText, lockedState, LOCK_WORD, MEMBER_PC_NOTE, MODE_ROWS, MODE_TEXT, modeTitle, needsDoubleConfirm, nextLock, topicWrite, type LockState,
} from './security-model.ts';

/** The lock of one field: open at once when it needs no double confirm, else Edit → confirm → open; lock() closes it. */
export function useDoubleConfirm(needed: boolean) {
  const [state, setState] = useState<LockState>(lockedState(needed));
  useEffect(() => setState(lockedState(needed)), [needed]);
  return { state, step: () => setState(nextLock), lock: () => setState(lockedState(needed)) };
}

/** `rest`: what it says before the first click, in place of "Edit" (the ask card's trust-switch.tsx). */
export function LockButton(props: { state: LockState; rest?: string; onStep: () => void; onDone: () => void; busy?: boolean }) {
  return (
    <Button variant={props.state === 'confirm' ? 'danger' : 'secondary'} class="small sec-lock" busy={props.busy}
      onMouseDown={(event) => { if (props.state === 'open') event.preventDefault(); }} // Done keeps the field's focus until it saves
      onClick={() => (props.state === 'open' ? props.onDone() : props.onStep())}>
      {props.state === 'locked' && props.rest ? props.rest : LOCK_WORD[props.state]}
    </Button>
  );
}

/** Focus left `box` (not just moved inside it). */
export const leftBox = (event: FocusEvent, box: HTMLElement | null): boolean => !box?.contains(event.relatedTarget as Node | null);

/**
 * The mode row: Trust AI | Secure, read-only until Edit and "Yes, change it"; the reserved two lines say what the mode means.
 * `onChoose`: another PC's mode (a member's PC on a CEO's device, 2.1.83) – else this PC's, with its line to the Manager.
 */
export function ModeRow(props: { mode: SecurityMode; editable: boolean; lockNote: string; onChoose?: (to: SecurityMode) => Promise<unknown> }) {
  const lock = useDoubleConfirm(true);
  const [busy, run] = useBusy();
  const box = useRef<HTMLDivElement>(null);
  const choose = (to: SecurityMode) => {
    if (lock.state === 'open' && !busy) void run(() => (props.onChoose ? props.onChoose(to) : setSecurityMode(to)), 'Could not change the mode').finally(lock.lock);
  };
  const hint = !props.editable ? props.lockNote : lock.state === 'confirm' ? confirmText(props.mode, 'mode') : MODE_TEXT[props.mode];
  return (
    <div ref={box} class="sec-mode" onFocusOut={(event) => { if (!busy && leftBox(event, box.current)) lock.lock(); }}>
      <Row label="Mode" hint={hint} reserve={2} class={lock.state === 'confirm' ? 'sec-confirming' : undefined}>
        {props.editable
          ? <>
            <Segmented label="Mode" value={props.mode} mark disabled={lock.state !== 'open' || busy} onChange={choose}
              options={MODE_ROWS.map((row) => ({ value: row.id, label: row.title }))} />
            <LockButton state={lock.state} busy={busy} onStep={lock.step} onDone={lock.lock} />
          </>
          : <Note>{modeTitle(props.mode)}</Note>}
      </Row>
    </div>
  );
}

/** What a text field holds: `draft`, the text it was typed over (`base`), `clash`: a save met a text changed elsewhere, `failed`: a save did not go through. */
interface Edit { draft: string; base: string; clash: boolean; failed: boolean }
const untouched = (text: string): Edit => ({ draft: text, base: text, clash: false, failed: false });
/** `draft` says what `text` says: a space at its end is no typed word. */
const same = (text: string, draft: string): boolean => topicWrite({ text }, draft) === undefined;

/** The text of now that a refused save brings (security.saveTopic 'conflict'); undefined for any other failure. */
const newerText = (error: unknown): TopicText | undefined =>
  (error instanceof RpcError && error.code === 'conflict' ? (error.data.details as { now?: TopicText } | undefined)?.now : undefined);

/** Under a field whose words were not saved because its text changed elsewhere: that text, and the person's choice between the two. */
function Clash(props: { now: string; busy: boolean; onMine: () => void; onNew: () => void }) {
  return (
    <div class="sec-clash" role="alert">
      <span>{`This text was changed elsewhere meanwhile, so yours is not saved yet. ${props.now ? 'The new text:' : 'The new text is empty.'}`}</span>
      {props.now && <span class="sec-change-text">{props.now}</span>}
      <span class="sec-clash-actions">
        <Button variant="secondary" class="small" busy={props.busy} onClick={props.onMine}>Save mine</Button>
        <Button variant="ghost" class="small" disabled={props.busy} onClick={props.onNew}>Use the new text</Button>
      </span>
    </div>
  );
}

/** Under a field whose save failed (the connection went away, say): the words still stand in it, and can be saved again. */
function Unsaved(props: { busy: boolean; onAgain: () => void; onDiscard: () => void }) {
  return (
    <div class="sec-clash" role="alert">
      <span>Your text is not saved yet.</span>
      <span class="sec-clash-actions">
        <Button variant="secondary" class="small" busy={props.busy} onClick={props.onAgain}>Save again</Button>
        <Button variant="ghost" class="small" disabled={props.busy} onClick={props.onDiscard}>Discard</Button>
      </span>
    </div>
  );
}

/**
 * One of Trust AI's two free texts, which live in the profile and are no local topic. Only Save writes it. `empty`: what
 * stands above the field while there is no text; it is never the editable value.
 */
function NoteGroup(props: { name: 'deviceUse' | 'companyNote'; max: number; title: string; label: string; hint: string; empty: string; settings: Settings; editable: boolean }) {
  const { name, label, max } = props;
  const textOf = (from: Settings): string => from.profile?.[name]?.trim() || '';
  const shown = textOf(props.settings);
  const [edit, setEdit] = useState<{ base: string; draft: string }>();
  const [busy, run] = useBusy();
  const draft = edit?.draft ?? shown;
  const area = useRef<HTMLTextAreaElement>(null);
  useAutoHeight(area, [draft], Infinity, true);
  useFitOnWidth(area, Infinity, true);
  useEffect(() => setEdit((at) => at?.draft === shown ? undefined : at), [shown]);
  const discard = () => setEdit(undefined);
  const save = (base: string) => {
    if (!props.editable || !edit || busy) return;
    void run(async () => {
      const current = await rpc.call('settings.get');
      const live = settings.value; // an event may have arrived while the read was on the wire
      if (!live || securityOf(live).mode !== 'trust' || textOf(live) !== base) return;
      if (textOf(current) !== base || securityOf(current).mode !== 'trust') {
        receiveSettings(current); // a missed change: keep the draft, let the person compare
        return;
      }
      receiveSettings(await rpc.call('settings.update', { profile: { [name]: draft.trim() || CLEAR } }));
      discard();
    }, 'Could not save this text');
  };
  if (!props.editable && !can('security.topics')) return null;
  const clash = edit && edit.base !== shown && draft.trim() !== shown;
  return (
    <Group title={props.title} hint={props.hint}>
      <div class="sec-topic">
        {!shown && <Note tone="muted">{props.empty}</Note>}
        <textarea ref={area} class="set-textarea sec-topic-text" aria-label={label} rows={3} maxLength={max}
          readOnly={!props.editable || busy} value={draft} spellcheck
          onInput={(event) => {
            const typed = event.currentTarget.value;
            setEdit((at) => typed === shown ? undefined : { base: at?.base ?? shown, draft: typed });
          }}
          onKeyDown={(event) => { if (event.key === 'Escape' && !busy) discard(); }} />
        {props.editable && edit && (clash
          ? <Clash now={shown} busy={busy} onMine={() => save(shown)} onNew={discard} />
          : <div class="sec-topic-head">
            <span class="sec-topic-sub">{`${draft.length} / ${max}`}</span>
            <span class="sec-topic-actions">
              <Button variant="ghost" class="small" disabled={busy} onClick={discard}>Discard</Button>
              <Button variant="secondary" class="small" busy={busy} disabled={draft.trim() === shown} onClick={() => save(shown)}>Save</Button>
            </span>
          </div>)}
      </div>
    </Group>
  );
}

/** The person's own words for all their devices. The old choice for this PC stands beside it, never in it: it must not become a rule for every device. */
export function DeviceUseGroup(props: { settings: Settings; editable: boolean }) {
  const fallback = pcUseOf(securityOf(props.settings)) === 'team'
    ? 'Current setting for this PC only: only the team uses it.'
    : 'Current setting for this PC only: you use it too.';
  return (
    <NoteGroup {...props} name="deviceUse" max={DEVICE_USE_MAX} title="For you" label="For you: who uses which devices"
      hint="Name each device, who uses it and what is private. This text guides agents in Trust AI on all your devices, in all your companies. It does not grant access."
      empty={props.settings.onboarding?.deviceSetup ? 'Not settled yet. Who uses each device, when should the team stay out of your way, and what is private?' : fallback} />
  );
}

/** What holds for everyone in the company (owner 24.12.2026, 19.1.2 #18). `ceoSets`: this PC only takes it over, a CEO writes it. */
export function CompanyNoteGroup(props: { settings: Settings; editable: boolean; ceoSets: boolean }) {
  const { settings: current, editable, ceoSets } = props;
  return (
    <NoteGroup settings={current} editable={editable && !ceoSets} name="companyNote" max={COMPANY_NOTE_MAX} title="For the whole company" label="For the whole company: what holds for everyone"
      hint={ceoSets ? MEMBER_PC_NOTE : 'What holds for everyone in this company. It goes to every PC of the company, team members can read it there, so leave out secrets. A team member with a company of their own on their PC keeps their own text. It does not grant access.'}
      empty={ceoSets ? 'No text yet' : 'No text yet. For example: "The office PC is only for the AI team. Customer files stay on it."'} />
  );
}

/**
 * One topic text. `label`: the head line's name (`sub`: the quieter name of a text under a switch). `plain`: a note
 * without a default and without a head line (security-model.ts plainNote). `editable`: this session may change the settings.
 */
export function TopicField(props: {
  mode: SecurityMode; topic: SecurityTopic; text: TopicText | undefined; label?: string; sub?: boolean; rows: number; placeholder?: string;
  plain?: boolean; editable: boolean; onSaved: (text: TopicText) => void;
}) {
  const { mode, topic, text } = props;
  const shown = text?.text ?? '';
  const critical = needsDoubleConfirm(mode, topic);
  const lock = useDoubleConfirm(critical);
  const [edit, setEdit] = useState(() => untouched(shown));
  const { draft } = edit;
  const [busy, run] = useBusy();
  const box = useRef<HTMLDivElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const dropped = useRef(false); // Escape: leave without saving
  const gone = useRef(false); // the person left the page: nothing under the field is seen any more
  useEffect(() => () => { gone.current = true; }, []);
  const writable = props.editable && Boolean(text) && lock.state === 'open';
  // Whether something was typed decides, not where the focus is: a field only clicked into, or opened with "Edit", would keep the
  // old text and write it back on leaving. Typed words that stand in the text by now are saved (an answer that got lost).
  useEffect(() => setEdit((at) => (at.base === shown ? at : same(at.base, at.draft) ? untouched(shown)
    : same(shown, at.draft) ? { ...untouched(shown), draft: at.draft } : at)), [shown]); // a space just typed stays under the fingers
  useEffect(() => { if (critical && lock.state === 'open') area.current?.focus(); }, [lock.state]);
  useAutoHeight(area, [draft], Infinity, true); // the whole text stands, also while typing; `rows` is the least height
  useFitOnWidth(area, Infinity, true);

  /** The saves under way: `over` = what they were written over, `left` = the text the last of them left. */
  const line = useRef({ waiting: 0, last: Promise.resolve() as Promise<unknown>, over: new Set<string>(), left: '' });
  /** One save after the other: words typed on while the first was under way go over its text, not over the one before it. */
  const send = (value: string | null, base: string): Promise<TopicText> => {
    const at = line.current;
    if (at.waiting++ === 0) at.over.clear();
    const sent = at.last.then(async () => {
      const call = () => rpc.call('security.saveTopic', { mode, topic, text: value, base: at.over.has(base) ? at.left : base });
      const saved = await call().catch((error: unknown) => { // no field left to say it under: again once the connection is back (over the same text, so twice is once)
        if (gone.current && connectionFailure(error) === 'lost') return call();
        throw error;
      });
      at.over.add(base).add(at.left = saved.text);
      return saved;
    }).finally(() => { at.waiting--; });
    at.last = sent.catch(() => undefined);
    return sent;
  };
  /**
   * Saves `value` over the text `base`. Refused because that changed meanwhile: typed words wait for the choice (Clash), a reset
   * says so and shows the text. Failed otherwise: typed words stay as they are and the field says so (Unsaved).
   */
  const write = async (value: string | null, base: string, reset = false) => {
    let newer: TopicText | undefined;
    const saved = await run(() => send(value, base).catch((error: unknown) => {
      newer = newerText(error);
      if (newer && !reset && !gone.current) return undefined; // said under the field, not as a failure
      throw error;
    }), 'Could not save the text');
    const now = saved ?? newer;
    if (now) props.onSaved(now); // a refused save too: the event of the change may never have come here
    setEdit((at) => {
      if (at.draft !== draft) return saved ? { ...at, base: saved.text, clash: false, failed: false } : at; // typed on while it was saved
      if (newer && !reset) return { ...at, clash: true, failed: false };
      return now ? untouched(now.text) : at.clash || (reset && same(at.base, at.draft)) ? at : { ...at, failed: true };
    });
  };
  const leave = () => {
    if (text && props.editable && lock.state === 'open' && !dropped.current) {
      const value = topicWrite({ ...text, text: edit.clash ? shown : edit.base }, draft);
      if (value === undefined) setEdit(untouched(shown)); // nothing typed, or by now it says the same
      else if (!edit.clash) void write(value, edit.base); // else it waits for the choice
    }
    dropped.current = false;
    lock.lock();
  };
  const reset = () => {
    if (document.activeElement === area.current) { dropped.current = true; area.current?.blur(); } // the edit goes with the reset
    void write(null, shown, true);
    lock.lock();
  };
  const saveMine = () => {
    const value = text && topicWrite(text, draft);
    if (value === undefined) setEdit(untouched(shown));
    else void write(value, shown);
    lock.lock();
  };
  const takeNew = () => { setEdit(untouched(shown)); lock.lock(); };
  const again = () => {
    const value = text && topicWrite({ ...text, text: edit.base }, draft);
    if (value === undefined) setEdit(untouched(shown));
    else void write(value, edit.base);
    lock.lock();
  };
  const hasDefault = text?.hasDefault === true;
  const confirming = lock.state === 'confirm';
  return (
    <div ref={box} class={`sec-topic${confirming ? ' sec-confirming' : ''}`} onFocusOut={(event) => { if (leftBox(event, box.current)) leave(); }}>
      {!props.plain && (
        <div class="sec-topic-head">
          <span class={props.sub ? 'sec-topic-sub' : 'sec-topic-label'}>{props.label}</span>
          {props.editable && (hasDefault || critical) && (
            <span class="sec-topic-actions">
              {hasDefault && (text?.isDefault
                ? <span class="button ghost small sec-reset inert" aria-hidden="true">Reset to default</span> // keeps the head's height
                : <Button variant="ghost" class="small sec-reset" disabled={busy || (critical && lock.state !== 'open')}
                  onMouseDown={(event) => event.preventDefault()} onClick={reset}>Reset to default</Button>)}
              {critical && <LockButton state={lock.state} onStep={lock.step} onDone={() => area.current?.blur()} />}
            </span>
          )}
        </div>
      )}
      <div class="sec-topic-field">
        <textarea ref={area} class="set-textarea sec-topic-text" rows={props.rows} maxLength={MAX_TOPIC_TEXT} value={draft} readOnly={!writable}
          aria-label={props.label || props.placeholder || topic} placeholder={props.placeholder} spellcheck
          onInput={(event) => { const typed = event.currentTarget.value; setEdit((at) => ({ ...at, draft: typed })); }}
          onKeyDown={(event) => { if (event.key === 'Escape' && writable) { dropped.current = true; setEdit(untouched(shown)); event.currentTarget.blur(); } }} />
        {confirming && <div class="sec-confirm" role="alert">{confirmText(mode, topic)}</div>}
      </div>
      {edit.clash && props.editable && <Clash now={shown} busy={busy} onMine={saveMine} onNew={takeNew} />}
      {edit.failed && props.editable && <Unsaved busy={busy} onAgain={again} onDiscard={takeNew} />}
    </div>
  );
}
