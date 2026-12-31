// Settings › Security (owner 19.11.2026: two modes per company – "Trust AI Mode … der Full Access Mode, den wir aktuell
// haben" and the Secure mode, "wie beim alten … man kann einzeln einstellen"), a view on settings.json `security`
// (shared/model/security-settings.ts) and the topic files under <data>/security/<mode>/ (security.topics / saveTopic):
// (1) This PC, then this company on it: its Mode – Trust AI | Secure with two reserved
// lines saying what the mode means; a change needs Edit and then
// "Yes, change it" every time (security-fields.tsx ModeRow), and the Manager hears of it (onboarding/security-mode.ts).
// (6, last so an answer moves nothing above it) Waiting requests – what agents need that is closed now (security-requests.tsx). (3) Trust AI: Agreements – one
// text per topic (shown in full and editable: its default until someone changes it, then its own file – owner 21.12.2026,
// 1.1.2 #361) – no switches since 21.12.2026 (CEO: "Da gibt's kein Allow Once … Das ist automatisch immer erlaubt"): the
// app holds nothing in Trust AI, only the report switch in the head counts.
// Secure: What the team does on its own – one row per switch with its choices, the folder or app list where it has one
// and an optional note under each (security-switches.tsx), money fixed closed; then the two remaining agreements. The
// texts security-model.ts needsDoubleConfirm names are read-only until Edit and "Yes, change it", every time.
// 18.12.2026, device and company apart (shared/model/settings-scope.ts): the first group names this PC and holds what counts
// for every company on it – at the PC itself the device switch "Agents may work on this device" (agents-here.tsx; a phone has its
// own under Devices, and the PC's there as "Agents off", 30.12.2026) and, in Secure, who uses this PC (pcUse). The second is this company's own on this PC – its mode and the report switch. In Trust AI two
// free texts follow, each in its own group (24.12.2026): "For you" – who uses which devices, it goes with the person's
// profile, not with this PC or company – and "For the whole company", which every PC of the company has, a member's too; on
// a member's PC that is only their seat it is read-only (Device.seat). None for a single device: either text can name one.
// (4) Changes, collapsed until "Show history" (security-changes.tsx). The public library switch is the company's: Skills &
// memory (17.12.2026); the anonymous usage count is Profile's. A session that may not change the company's settings sees
// everything read-only (canEditOwnerSettings, as on General).
// 2.1.83 (21.12.2026: "On a member's PC the mode and its switches belong to the CEO, the member only sees them read-only, and
// every device shows the same mode for each PC"): on a member's PC the mode, Full Autark and the switches are read-only
// (MEMBER_PC_NOTE; the runtime refuses them too, security/pc-security.ts) – who uses this PC and the texts stay its own. A
// CEO's device picks a member's PC at the top ("Shown PC") and sets that PC's mode and switches on its row of the devices
// list (devices.setSecurity, SaveSecurity) – that PC takes them as soon as it is online.
// Owns: the page's order and the topic texts it shows. Never: holds a switch's value of its own, edits an agent's text,
// or decides what a switch does at run time.

import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { signal } from '@preact/signals';
import type { TopicText } from '../../shared/api/methods-security-mode.ts';
import {
  SECURE_EXTRA_TOPICS, SECURITY_LABELS, SECURITY_SWITCHES, TRUST_TOPICS,
  type SecurityMode, type SecuritySettings, type SecurityTopic,
} from '../../shared/model/security-settings.ts';
import type { Device } from '../../shared/model/devices.ts';
import { securityOf, type Settings } from '../../shared/model/system.ts';
import { useDevices, useThisPc } from '../lib/devices.ts';
import { rpc } from '../lib/rpc.ts';
import { can, canEditOwnerSettings, settingsLockNote } from '../lib/session.ts';
import { settings } from '../lib/store.ts';
import { AgentsHere } from './agents-here.tsx';
import { ClipboardHere } from './clipboard-here.tsx';
import { act, Group, Note, Row, Select, useAsync } from './controls.tsx';
import { FullAutarkRow } from './full-autark-row.tsx';
import { ChangesGroup } from './security-changes.tsx';
import { CompanyNoteGroup, DeviceUseGroup, ModeRow, TopicField } from './security-fields.tsx';
import { PLACE, pcTitle, thePc } from './place.ts';
import { MEMBER_PC_HINT, MEMBER_PC_NOTE, memberPcs, NOT_SAID, plainNote, rowChange, rowSection, switchMode } from './security-model.ts';
import { RequestsGroup } from './security-requests.tsx';
import { SaveSecurity, ScopeList, SwitchRow, type SecuritySaver } from './security-switches.tsx';

type Topics = Partial<Record<SecurityTopic, TopicText>>;

/**
 * The shown mode's topic texts (null: none could be read – `error` says why; one read before stays when a later read fails:
 * the fields hold words being typed); again after a text changed – on
 * another device, in a second window, in its file (22.12.2026, task 2.1.91: an open page kept the old text until it was
 * loaded anew) –, a settings change (the name and device use are part of the defaults) or a reconnect.
 */
function useTopics(mode: SecurityMode): [Topics | null | undefined, (text: TopicText) => void, string | null] {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const again = () => setTick((n) => n + 1); // a reconnect: useAsync reads again itself
    const off = [rpc.on('settings.updated', again), rpc.on('securityTexts.changed', again)];
    return () => off.forEach((stop) => stop());
  }, []);
  // A device agreement can also arrive in a settings read or save reply when the event itself was missed.
  const current = settings.value;
  const deviceUse = mode === 'trust' ? current?.profile.deviceUse : undefined;
  const deviceSetup = mode === 'trust' ? current?.onboarding?.deviceSetup : undefined;
  const loaded = useAsync(() => rpc.call('security.topics', { mode })
    .then((list) => ({ mode, topics: Object.fromEntries(list.map((text) => [text.topic, text])) as Topics })), [mode, tick, deviceUse, deviceSetup]);
  const now = loaded.data?.mode === mode ? loaded.data : undefined; // another mode's texts never show under this one
  const latest = useRef(now);
  latest.current = now; // a save's answer joins the texts of now, not those of when it was sent
  const saved = (text: TopicText) => {
    const at = latest.current;
    if (at?.mode === mode) loaded.set({ mode, topics: { ...at.topics, [text.topic]: text } });
  };
  const kept = can('security.topics') ? now?.topics : undefined;
  return [loaded.error ? kept ?? null : now?.topics, saved, loaded.error];
}

/**
 * `editable`: the texts; `switches`: the switches (on a member's PC a CEO's word, 2.1.83); `texts` false: none shown (another
 * PC's); `failed`: why the texts could not be read – one plain line in their place and no field, or above the texts read before.
 */
interface Shown {
  mode: SecurityMode; security: SecuritySettings; topics: Topics | undefined; editable: boolean; switches: boolean; saved: (text: TopicText) => void;
  texts?: false; failed?: string | null;
}

/** The line where the texts should be, or above them, when they could not be read; a session that may not read them (a member) hears why. */
const failedLine = (props: Shown) => (!props.failed ? null : can('security.topics')
  ? <Note tone="error">{`Could not read the security texts${props.topics ? ' again' : ''}: ${props.failed}`}</Note>
  : <Note tone="muted">Only the owner of the organisation sees and changes these texts.</Note>);

/** A text field of the shown mode; `under` = it sits under its switch. A text with a default is an agreement in both modes. */
function Topic(props: Shown & { topic: SecurityTopic; under?: boolean }) {
  const { mode, topic } = props;
  if (props.failed && !props.topics) return null; // no empty grey fields that read as "nothing agreed" (review of PR 920)
  const text = props.topics?.[topic];
  const ruled = text?.hasDefault === true;
  const plain = props.under && plainNote(mode, topic, ruled);
  const label = !props.under ? SECURITY_LABELS[topic] : mode === 'trust' || ruled ? 'Agreement' : 'Note for the team';
  const placeholder = ruled ? 'Empty – "Reset to default" brings the default text back'
    : props.under ? 'Note for the team (optional)' : topic === 'general' ? 'Describe when agents should ask you first (optional)' : 'What holds here, in your words (optional)';
  return (
    <TopicField mode={mode} topic={topic} text={text} label={plain ? undefined : label} sub={props.under} plain={plain}
      rows={props.under ? (plain ? 2 : ruled ? 5 : 3) : topic === 'general' ? 10 : 5} placeholder={placeholder}
      editable={props.editable} onSaved={props.saved} />
  );
}

/**
 * Trust AI: the agreements alone – no switch rows (CEO 21.12.2026: "Da gibt's kein Allow Once, da gibt's immer erlauben";
 * the app holds nothing in Trust AI, only the report switch in the head counts). Another PC's texts are its own: nothing here.
 */
function TrustGroups(props: Shown) {
  if (props.texts === false) return null;
  return (
    <Group title="Agreements" hint="These are written agreements, not access controls. In Trust AI the app holds none of the team's steps for you, so these texts are what guides them. Your team changes a text only when you clearly want it.">
      {failedLine(props)}
      {TRUST_TOPICS.map((topic) => <div key={topic} class="sec-block"><Topic {...props} topic={topic} /></div>)}
    </Group>
  );
}

function SecureGroups(props: Shown) {
  return (
    <>
      <Group title="What the team does on its own" hint={props.texts === false ? OWN_TEXTS : 'Its own folders are always open. For what you set to Ask, the app asks you first – once, always for that setting, or always for that place.'}>
        {props.texts !== false && failedLine(props)}
        {SECURITY_SWITCHES.map((name) => (
          <div key={name} class="sec-block">
            <SwitchRow mode="secure" name={name} settings={props.security} editable={props.switches} />
            <ScopeList name={name} settings={props.security} editable={props.switches} />
            {props.texts !== false && <Topic {...props} topic={name} under />}
          </div>
        ))}
      </Group>
      {props.texts !== false && (props.topics || !props.failed) && <Group title="Agreements" hint="These are written agreements, not access controls. They do not override the switches above. Agents can suggest a change, but a person must apply it here.">
        {SECURE_EXTRA_TOPICS.map((topic) => <div key={topic} class="sec-block"><Topic {...props} topic={topic} /></div>)}
      </Group>}
    </>
  );
}

/** The hint over another PC's switches: its texts are its own. */
const OWN_TEXTS = 'Its agreements and notes are written on that PC itself';
const THIS_PC = '';

/**
 * The PC a CEO's device shows here: THIS_PC, or a member's PC's id (Devices › its row › Security… sets it). Back to this
 * PC when the page closes; a PC that left the list shows this one.
 */
export const shownPc = signal<string>(THIS_PC);

/** "Shown PC": this one or a member's – on a CEO's device in a company with members' PCs. */
function PcChoice(props: { pc: string | undefined; others: readonly Device[]; value: string }) {
  const options = [
    { value: THIS_PC, label: props.pc ? `${props.pc} (this PC)` : 'This PC' },
    ...props.others.map((device) => ({ value: device.id, label: device.userName ? `${device.name} – ${device.userName}` : device.name })),
  ];
  return (
    <Group>
      <Row label="Shown PC" hint="You set the mode and switches of your members' PCs here; each takes them when it is online">
        <Select label="Shown PC" value={props.value} options={options} onChange={(id) => { shownPc.value = id; }} />
      </Row>
    </Group>
  );
}

/**
 * A member's PC on a CEO's device: its mode and switches as its row in the devices list says them, each change written on
 * that row (devices.setSecurity) – the PC takes it in when it is online (runtime/security/pc-security.ts). Its texts, who
 * uses it, Full Autark, changes and requests stay on that PC.
 */
function MemberPcBody(props: { device: Device; company: string }) {
  const { device } = props;
  const security = rowSection(device);
  const editable = canEditOwnerSettings() && can('devices.setSecurity');
  const saver = useMemo<SecuritySaver>(() => ({
    remote: true,
    save: (current, change) => act(() => rpc.call('devices.setSecurity', { id: device.id, security: rowChange(current, change) }), 'Could not change the security setting'),
  }), [device.id]);
  const title = `${props.company} on ${device.name}`;
  if (!security) return <Group title={title}><Note tone="muted">{NOT_SAID}</Note></Group>;
  const shown: Shown = { mode: security.mode, security, topics: undefined, editable: false, switches: editable, saved: () => undefined, texts: false };
  return (
    <SaveSecurity.Provider value={saver}>
      <Group title={title} hint={device.status === 'online' ? 'It takes a change at once' : 'It takes a change when it is online again'}>
        <ModeRow mode={security.mode} editable={editable} lockNote={settingsLockNote()} onChoose={(to) => saver.save(security, switchMode(security, to))} />
        {security.mode === 'trust' && <SwitchRow mode="trust" name="feedback" settings={security} editable={editable} />}
      </Group>
      {security.mode === 'trust' ? <TrustGroups {...shown} /> : <SecureGroups {...shown} />}
    </SaveSecurity.Provider>
  );
}

function SecurityBody(props: { settings: Settings }) {
  const security = securityOf(props.settings);
  const list = useDevices();
  const memberPc = list.find((device) => device.self)?.member === true; // a CEO sets this PC's mode and switches (2.1.83)
  const seat = list.find((device) => device.self)?.seat === true; // and writes its note for the whole company
  const editable = canEditOwnerSettings();
  const switches = editable && !memberPc;
  const note = memberPc ? MEMBER_PC_NOTE : settingsLockNote();
  const [topics, saved, failed] = useTopics(security.mode);
  const share = props.settings.library?.publish !== false;
  const shown: Shown = { mode: security.mode, security, topics: topics ?? undefined, editable, switches, saved, failed };
  const pc = useThisPc();
  const company = props.settings.profile.company || 'This company';
  const others = memberPc ? [] : memberPcs(list);
  const other = others.find((device) => device.id === shownPc.value);
  return (
    <>
      {others.length > 0 && <PcChoice pc={pc} others={others} value={other?.id ?? THIS_PC} />}
      {other ? <MemberPcBody key={other.id} device={other} company={company} /> : <>
        {(PLACE === 'pc' || security.mode === 'secure') && <Group title={pcTitle(pc)} hint={`These count for every company on ${thePc}`}>
          {PLACE === 'pc' && <AgentsHere />}
          {security.mode === 'secure' && <SwitchRow mode="secure" name="pcUse" settings={security} editable={editable} />}
          {PLACE === 'pc' && <ClipboardHere />}
        </Group>}
        <Group title={`${company} on ${thePc}`} hint={memberPc ? MEMBER_PC_HINT : 'Each company keeps its own security mode and switches on each PC'}>
          <ModeRow mode={security.mode} editable={switches} lockNote={note} />
          {security.mode === 'trust' && <FullAutarkRow editable={switches} />}
          {security.mode === 'trust' && <SwitchRow mode={security.mode} name="feedback" settings={security} editable={switches} />}
        </Group>
        {security.mode === 'trust' && <DeviceUseGroup settings={props.settings} editable={editable} />}
        {security.mode === 'trust' && <CompanyNoteGroup settings={props.settings} editable={editable} ceoSets={seat} />}
        {security.mode === 'trust' ? <TrustGroups {...shown} /> : <SecureGroups {...shown} />}
        <ChangesGroup token={`${JSON.stringify(security)}|${share}`} topics={topics} />
        <RequestsGroup /> {/* last: answering one changes only the page's end, nothing above it moves (review M5) */}
      </>}
    </>
  );
}

export function SecurityPage() {
  const current = settings.value;
  useEffect(() => () => { shownPc.value = THIS_PC; }, []);
  return current ? <SecurityBody settings={current} /> : null;
}
