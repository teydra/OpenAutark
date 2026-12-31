// Settings › General (B-078, D17 – owner 06.11.2026: only what is really worth it), under the device it is opened on:
// only what belongs to that device. The theme, the sound and the notifications are the person's (PersonPrefs.tsx, Settings ›
// Preferences); one row leads there, because they stood here until 30.12.2026. Here:
// appearance (21.11.2026 the Labels and Text sizes in px, kept on this device – lib/text-size.ts) and what the Android app
// keeps itself, not settings.json: "Include phone audio" (28.11.2026, lib/phone-audio.ts), "Hey Autark" (16.12.2026,
// lib/hotword.ts; the way to its switches in the bubble; an app from before 23.12.2026 has them here; the iPhone app: the way to its setup page) and "Count my use anonymously" (21.12.2026, lib/phone-usage.ts: the phone's own signal only). In the
// PC's own window Settings.tsx puts that PC's rows under it (PcBehavior.tsx, the Audio Port, the speech models); on a phone or in a browser those are the page "PC settings" under "Your PC" (19.12.2026, place.ts).
// The app is English only (CEO 14.12.2026) and sets no language for the AI (CEO 20.12.2026); the time zone comes from the PC;
// agents answer in the language the person writes in and keep anything special in profile.notes (skill page autark/settings).
// Owns: these rows. Never: a value of settings.json – each is the PC's or the company's –, or options without effect.

import { setPhoneAudio, usePhoneAudio } from '../lib/phone-audio.ts';
import { openBubbleGear, setHotword, setHotwordAlways, setHotwordLocked, useBubbleHey, useHotword } from '../lib/hotword.ts';
import { setPhoneUsage, usePhoneUsage } from '../lib/phone-usage.ts';
import { bridge, os } from '../lib/platform.ts';
import { navigate } from '../lib/router.ts';
import { can } from '../lib/session.ts';
import { phoneStatus } from '../pwa/phone-companies.ts';
import { nativeCan, sendNative } from '../pwa/native-port.ts';
import { LABELS, labelPx, setSize, TEXT, textPx } from '../lib/text-size.ts';
import { Group, PxField, Row, Toggle } from './controls.tsx';

export function GeneralPage() {
  const phoneAudio = usePhoneAudio();
  const wake = useHotword();
  const hey = useBubbleHey();
  const usage = usePhoneUsage();
  const heySetup = phoneStatus.value !== null && nativeCan('heyAutark'); // the iPhone app: iOS listens for the name (Vocal Shortcuts), the app shows how to set it up
  return (
    <>
      <Group title="Appearance">
        {/* owner 21.11.2026: two text sizes in px, kept on this device (lib/text-size.ts) */}
        <Row label="Labels size" hint="Headings and names">
          <PxField label="Labels size" value={labelPx.value} min={LABELS.min} max={LABELS.max} onCommit={(px) => setSize(LABELS, px)} />
        </Row>
        <Row label="Text size" hint={`Chats and long texts${bridge ? ` – also ${os === 'mac' ? '⌘' : 'Ctrl'} + and −` : ''}`}>
          <PxField label="Text size" value={textPx.value} min={TEXT.min} max={TEXT.max} onCommit={(px) => setSize(TEXT, px)} />
        </Row>
        {can('settings.update') && (
          <Row label={bridge ? 'Theme, sound and notifications' : 'Sound and notifications'} hint="The same on all your devices">
            <button type="button" class="button ghost small" onClick={() => navigate({ view: 'settings', section: 'preferences' }, { replace: true })}>Preferences</button>
          </Row>
        )}
      </Group>
      {(phoneAudio || wake || hey !== undefined || heySetup || usage) && (
        <Group title="Behavior">
          {phoneAudio && ( // 28.11.2026 (task_ce8270pp): this phone's own switch, kept by the Android app (lib/phone-audio.ts)
            <Row label={phoneAudio.title} hint={phoneAudio.text} disabled={!phoneAudio.available}>
              <Toggle label={phoneAudio.title} checked={phoneAudio.on && phoneAudio.available} disabled={!phoneAudio.available} onChange={(on) => { setPhoneAudio(on); }} />
            </Row>
          )}
          {wake && ( // only an older app still says it, and this is its one switch (23.12.2026). 16.12.2026: "Hey Autark" opens the bubble listening, kept by the Android app (lib/hotword.ts)
            <Row label={wake.title} hint={wake.text} disabled={!wake.available}>
              <Toggle label={wake.title} checked={wake.on && wake.available} disabled={!wake.available} onChange={(on) => { setHotword(on); }} />
            </Row>
          )}
          {wake?.on && wake.available && wake.always && ( // gap b1 G2: any voice starts listening, the app decides if it was meant for it
            <Row label={wake.always.title} hint={wake.always.text}>
              <Toggle label={wake.always.title} checked={wake.always.on} onChange={(on) => { setHotwordAlways(on); }} />
            </Row>
          )}
          {wake?.on && wake.available && wake.locked && ( // owner 22.12.2026: also locked and with the screen off; the row says who else can use it then
            <Row label={wake.locked.title} hint={wake.locked.text}>
              <Toggle label={wake.locked.title} checked={wake.locked.on} onChange={(on) => { setHotwordLocked(on); }} />
            </Row>
          )}
          {!wake && hey !== undefined && (
            <Row label="Hey Autark" hint={hey ? 'Say it and speak, from any app. Its switches are in the floating bubble.' : 'Say it and speak, from any app. You turn it on in the floating bubble.'}>
              <button type="button" class="button ghost small" onClick={openBubbleGear}>{hey ? 'Change' : 'Set up'}</button>
            </Row>
          )}
          {heySetup && (
            <Row label="Hey Autark" hint="Say it and speak, without touching your iPhone">
              <button type="button" class="button ghost small" onClick={() => { sendNative({ t: 'hey.setup' }); }}>Set up</button>
            </Row>
          )}
          {usage && ( // 21.12.2026: the phone's own anonymous count, kept by the Android app – reachable after pairing (lib/phone-usage.ts)
            <Row label={usage.title} hint={usage.text}>
              <Toggle label={usage.title} checked={usage.on} onChange={(on) => { setPhoneUsage(on); }} />
            </Row>
          )}
        </Group>
      )}
    </>
  );
}
