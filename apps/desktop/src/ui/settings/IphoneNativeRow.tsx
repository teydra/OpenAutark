// iPhone control from this PC, beneath the iPhone's own device row.
// Owns: one step and its one next button. Never: a second device list or a credential field.
import { useEffect, useState } from 'preact/hooks';
import type { IphoneNativeView, IphoneSetupAction } from '../../shared/api/methods-iphone-native.ts';
import '../../shared/api/methods-iphone-native.ts';
import { rpc } from '../lib/rpc.ts';
import { Row } from './controls.tsx';

const STEPS: Record<'connect' | 'prepare' | 'ready', { title: string; text: string }> = {
  connect: { title: 'Connect your iPhone', text: 'It needs iOS 27 or newer. Install the free app "Apple Devices" from the Microsoft Store, connect the iPhone by USB, unlock it and tap Trust.' },
  prepare: { title: 'Let agents use this iPhone', text: 'Keep it connected and unlocked. Autark checks it, tells you if something is left to do on the phone, and opens its Settings for a moment to test a touch. The first time, Apple’s developer files (about 18 MB) are loaded from a public copy on GitHub and signed by Apple; that can take a few minutes. This is new: Autark has not yet been tried on a real iPhone this way.' },
  ready: { title: 'Agents can use this iPhone', text: 'They see its screen and touch it while this PC reaches it. Hold it upright. Nothing is installed on the phone.' },
};

export function IphoneNativeRow({ device }: { device: string }) {
  const [view, setView] = useState<IphoneNativeView>();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [pick, setPick] = useState('');
  const refresh = () => rpc.call('iphoneNative.state', { device }).then(setView).catch(() => undefined);
  useEffect(() => { void refresh(); }, [device]);
  const act = async (action: IphoneSetupAction, udid?: string) => {
    setBusy(true); setError('');
    try { setView(await rpc.call('iphoneNative.setup', { device, action, ...(udid ? { udid } : {}) })); }
    catch (e) { setError(e instanceof Error ? e.message : 'The setup did not finish.'); }
    finally { setBusy(false); }
  };
  if (!view || view.step === 'missing') return null;
  const words = STEPS[view.step];
  const working = busy || view.busy;
  const said = working ? 'Working… Keep the iPhone connected and unlocked.' : error || view.message;
  return <Row class="device-row under" label="iPhone control" hint={<>
    <span>{view.enabled ? 'On from this PC' : 'Off'}</span>
    {open && <div class="settings-help">
      <strong>{words.title}</strong><p>{words.text}</p>
      {view.phone && <p>{view.phone.name} · iOS {view.phone.version} · …{view.phone.udid.slice(-6)}</p>}
      {view.step === 'connect' && view.candidates.length > 0 && <label>iPhone <select value={pick} onChange={(e) => setPick(e.currentTarget.value)}>
        <option value="">Choose your iPhone</option>
        {view.candidates.map((c) => <option key={c.udid} value={c.udid}>{c.name} · {c.version ? `iOS ${c.version}` : 'not trusted yet'} · …{c.udid.slice(-6)}</option>)}
      </select></label>}
      {said && <p role="status">{said}</p>}
      {view.step === 'connect' && <button class="button secondary small" disabled={working} onClick={() => void act(pick ? 'select' : 'check', pick || undefined)}>{pick ? 'Use this iPhone' : 'Find iPhone'}</button>}
      {view.step === 'prepare' && <button class="button secondary small" disabled={working} onClick={() => void act('enable')}>Turn on control</button>}
      {view.enabled && <>
        <button class="button secondary small" disabled={working} onClick={() => void act('wifi')}>Allow same-network Wi-Fi</button>{' '}
        <button class="button secondary small" onClick={() => void act('disable')}>Turn off control</button>
      </>}
      {view.phone && <>{' '}<button class="button ghost small" onClick={() => { setPick(''); void act('remove'); }}>Forget this iPhone</button></>}
    </div>}
  </>}><button class="button ghost small" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? 'Close' : view.enabled ? 'Manage' : 'Set up'}</button></Row>;
}
