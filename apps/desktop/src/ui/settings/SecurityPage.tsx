// Settings › Security (owner 19.11.2026: two modes per company – "Trust AI Mode … der Full Access Mode, den wir aktuell
// haben" and the Secure mode, "wie beim alten … man kann einzeln einstellen"), a view on settings.json `security`
// (shared/model/security-settings.ts) and the topic files under <data>/security/<mode>/ (security.topics / saveTopic):
// (1) This PC, then this company on it: its Mode – Trust AI | Secure with two reserved
// lines saying what the mode means; a change needs Edit and then
// "Yes, change it" every time (security-fields.tsx ModeRow), and the Manager hears of it (onboarding/security-mode.ts).
// (6, last so an answer moves nothing above it) Waiting requests – what agents need that is closed now (security-requests.tsx). (3) Trust AI: Agreements – one
// text per topic (each a file, empty until someone writes it), the three switches for the gravest steps (Yes / Ask) with their texts under them.
// Secure: What the team does on its own – one row per switch with its choices, the folder or app list where it has one
// and an optional note under each (security-switches.tsx), money fixed closed; then the two remaining agreements. The
// texts security-model.ts needsDoubleConfirm names are read-only until Edit and "Yes, change it", every time.
// 18.12.2026, device and company apart (shared/model/settings-scope.ts): the first group names this PC and holds what counts
// for every company on it – the device switch "Agents may work on this device" (agents-here.tsx) and, right under it, who uses
// this PC (pcUse: "You too" | "Only the team" – agents read it in their prompt; 02.12.2026); the second is this company's own on this PC – its mode and the report switch.
// (4) Changes, collapsed until "Show history" (security-changes.tsx). The public library switch is the company's: Skills &
// memory (17.12.2026); the anonymous usage count is Profile's. A session that may not change the company's settings sees
// everything read-only (canEditOwnerSettings, as on General).
// Owns: the page's order and the topic texts it shows. Never: holds a switch's value of its own, edits an agent's text,
// or decides what a switch does at run time.

import { useEffect, useState } from 'preact/hooks';
import type { TopicText } from '../../shared/api/methods-security-mode.ts';
import {
  SECURE_EXTRA_TOPICS, SECURITY_LABELS, SECURITY_SWITCHES, TRUST_SWITCHES, TRUST_TOPICS,
  type SecurityMode, type SecuritySettings, type SecurityTopic,
} from '../../shared/model/security-settings.ts';
import { securityOf, type Settings } from '../../shared/model/system.ts';
import { useDevices } from '../lib/devices.ts';
import { rpc } from '../lib/rpc.ts';
import { canEditOwnerSettings, settingsLockNote } from '../lib/session.ts';
import { settings } from '../lib/store.ts';
import { AgentsHere } from './agents-here.tsx';
import { Group, useAsync } from './controls.tsx';
import { FullAutarkRow } from './full-autark-row.tsx';
import { ChangesGroup } from './security-changes.tsx';
import { ModeRow, TopicField } from './security-fields.tsx';
import { plainNote } from './security-model.ts';
import { RequestsGroup } from './security-requests.tsx';
import { ScopeList, SwitchRow } from './security-switches.tsx';

type Topics = Partial<Record<SecurityTopic, TopicText>>;

/** This PC's name (the PC this app's runtime runs on), from the window's one device list (lib/devices.ts): a rename shows here at once. */
function useThisPc(): string | undefined {
  return useDevices().find((device) => device.self)?.name;
}

/** The shown mode's topic texts (null: this session may not read them); again after a settings change or a reconnect. */
function useTopics(mode: SecurityMode): [Topics | null | undefined, (text: TopicText) => void] {
  const [tick, setTick] = useState(0);
  useEffect(() => rpc.on('settings.updated', () => setTick((n) => n + 1)), []); // a reconnect: useAsync reads again itself
  const loaded = useAsync(() => rpc.call('security.topics', { mode })
    .then((list) => ({ mode, topics: Object.fromEntries(list.map((text) => [text.topic, text])) as Topics })), [mode, tick]);
  const now = loaded.data?.mode === mode ? loaded.data : undefined; // another mode's texts never show under this one
  return [loaded.error ? null : now?.topics, (text) => { if (now) loaded.set({ mode, topics: { ...now.topics, [text.topic]: text } }); }];
}

interface Shown { mode: SecurityMode; security: SecuritySettings; topics: Topics | undefined; editable: boolean; saved: (text: TopicText) => void }

/** A text field of the shown mode; `under` = it sits under its switch. */
function Topic(props: Shown & { topic: SecurityTopic; under?: boolean }) {
  const { mode, topic } = props;
  const plain = props.under && plainNote(mode, topic);
  const label = !props.under ? SECURITY_LABELS[topic] : mode === 'trust' ? 'Agreement' : 'Note for the team';
  return (
    <TopicField mode={mode} topic={topic} text={props.topics?.[topic]} label={plain ? undefined : label} sub={props.under} plain={plain}
      rows={props.under ? (plain ? 2 : 3) : topic === 'general' ? 8 : 4} placeholder={props.under ? 'Note for the team (optional)' : topic === 'general' ? 'Describe when agents should ask you first (optional)' : 'What holds here, in your words (optional)'}
      editable={props.editable} onSaved={props.saved} />
  );
}

function TrustGroups(props: Shown) {
  return (
    <Group title="Agreements" hint="Agents work carefully on their own; write here only what you want differently or more exactly. These are written agreements, not access controls. The app enforces the switches separately; written agreements cannot override them. Your team changes a text only when you clearly want it.">
      {TRUST_TOPICS.map((topic) => (TRUST_SWITCHES as readonly string[]).includes(topic)
        ? (
          <div key={topic} class="sec-block">
            <SwitchRow mode="trust" name={topic as typeof TRUST_SWITCHES[number]} settings={props.security} editable={props.editable} />
            <Topic {...props} topic={topic} under />
          </div>
        )
        : <div key={topic} class="sec-block"><Topic {...props} topic={topic} /></div>)}
    </Group>
  );
}

function SecureGroups(props: Shown) {
  return (
    <>
      <Group title="What the team does on its own" hint="Its own folders are always open. For what you set to Ask, the app asks you first – once, always for that setting, or always for that place.">
        {SECURITY_SWITCHES.map((name) => (
          <div key={name} class="sec-block">
            <SwitchRow mode="secure" name={name} settings={props.security} editable={props.editable} />
            <ScopeList name={name} settings={props.security} editable={props.editable} />
            <Topic {...props} topic={name} under />
          </div>
        ))}
      </Group>
      <Group title="Agreements" hint="These are written agreements, not access controls. They do not override the switches above. Agents can suggest a change, but a person must apply it here.">
        {SECURE_EXTRA_TOPICS.map((topic) => <div key={topic} class="sec-block"><Topic {...props} topic={topic} /></div>)}
      </Group>
    </>
  );
}

function SecurityBody(props: { settings: Settings }) {
  const security = securityOf(props.settings);
  const editable = canEditOwnerSettings();
  const note = settingsLockNote();
  const [topics, saved] = useTopics(security.mode);
  const share = props.settings.library?.publish !== false;
  const shown: Shown = { mode: security.mode, security, topics: topics ?? undefined, editable, saved };
  const pc = useThisPc();
  const company = props.settings.profile.company || 'This company';
  return (
    <>
      <Group title={pc ? `This PC – ${pc}` : 'This PC'} hint="These count for every company on this PC">
        <AgentsHere />
        <SwitchRow mode={security.mode} name="pcUse" settings={security} editable={editable} />
      </Group>
      <Group title={`${company} on this PC`} hint="Each company keeps its own security mode and switches on each PC">
        <ModeRow mode={security.mode} editable={editable} lockNote={note} />
        {security.mode === 'trust' && <FullAutarkRow editable={editable} />}
        {security.mode === 'trust' && <SwitchRow mode={security.mode} name="feedback" settings={security} editable={editable} />}
      </Group>
      {security.mode === 'trust' ? <TrustGroups {...shown} /> : <SecureGroups {...shown} />}
      <ChangesGroup token={`${JSON.stringify(security)}|${share}`} topics={topics} />
      <RequestsGroup /> {/* last: answering one changes only the page's end, nothing above it moves (review M5) */}
    </>
  );
}

export function SecurityPage() {
  const current = settings.value;
  return current ? <SecurityBody settings={current} /> : null;
}
