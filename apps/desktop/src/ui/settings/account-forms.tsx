// The one connection form ModelSetup.tsx opens inline under its buttons – "API key" and "Local server" open the same
// small form with their Provider list (endpoint.ts): Provider → Protocol (only "Other" can change it) → API key (with
// "Get a key") → URL (fixed for a named service) → Test → Add, which writes settings.json's providers. Test
// sends one tiny chat message before saving (accounts.test); a failed test makes Test the filled button until a field changes.
// A server the PC scan found fills the local form; "Enter again" on a connection that did not answer fills it with what
// that one had, never its key. "… added" is said once the new connection answered (connection-check.ts). A key whose
// prefix names its maker switches the Provider to it (3.4.66, providers-connect.ts serviceOfKey).
// Owns: this form. Never: keeps a typed key after the form closes or echoes it anywhere.

import { useEffect, useRef, useState } from 'preact/hooks';
import type { ProviderProtocol } from '../../shared/model/provider-entries.ts';
import { serviceOfKey } from '../../shared/model/providers-connect.ts';
import type { ProviderId } from '../../shared/model/providers.ts';
import { DialogActions } from '../lib/dialog.tsx';
import { openExternal } from '../lib/platform.ts';
import { errorText, rpc } from '../lib/rpc.ts';
import { accounts } from '../lib/store.ts';
import { pushToast } from '../lib/toasts.ts';
import { Button } from '../lib/ui.tsx';
import { whenItAnswers, type FormStart } from './connection-check.ts';
import { Select, useBusy } from './controls.tsx';
import { connectionForm, keyStays, modelsText, PROTOCOL_OPTIONS, servicesOf, startUrl, type FormKind } from './endpoint.ts';

const value = (event: Event) => (event.currentTarget as HTMLInputElement).value;

/** `failedTest`: Test could not reach the endpoint – Add is no longer the filled action until a field changes. */
type Status = { text: string; tone?: 'error' | 'ok'; failedTest?: boolean };

/** accounts.test in words: which model answered the test message, or why a chat would fail; a failed one marks Test as the next step. */
/** accounts.test in words: which model answered the test message, or why a chat would fail; a failed one marks Test as the next step. */
async function testText(params: { provider: ProviderId; baseUrl?: string; apiKey?: string }, named?: string): Promise<Status> {
  // 3.4.66: a failed key whose shape names no maker may be on the wrong provider – one line says what to do
  const which = named && params.apiKey && !serviceOfKey(params.apiKey) ? ` Is this key from ${named}? If not, pick its provider.` : '';
  try {
    // the person's own click: it sends one tiny message, also with a key billed per use (the hint below says so)
    const { models, answered } = await rpc.call('accounts.test', { ...params, allowPaid: true });
    return models.length ? { text: answered ? `Works – ${answered} answered. ${modelsText(models)}` : modelsText(models), tone: 'ok' } : { text: modelsText(models) + which, tone: 'error', failedTest: true };
  } catch (error) { return { text: errorText(error) + which, tone: 'error', failedTest: true }; }
}

/** "Get a key" for a service with a key page, else an inert copy of the same size. */
function KeyPageLink(props: { page: string | undefined }) {
  const page = props.page;
  return page
    ? <button type="button" class="first-run-link add-key-link" title={page} onClick={() => openExternal(page)}>Get a key</button>
    : <span class="first-run-link add-key-link inert" aria-hidden="true">Get a key</span>;
}

/** `found`: a server the PC scan saw (its provider and address fill the local form). `again`: a connection entered again. */
export function ConnectionForm(props: { kind: FormKind; onDone: () => void; found?: { provider: ProviderId; baseUrl: string }; again?: FormStart }) {
  const services = servicesOf(props.kind);
  const first = services.find((service) => (props.again ? service.id === props.again.service : service.provider === props.found?.provider)) ?? services[0];
  const [service, setService] = useState(first.id);
  const [url, setUrl] = useState(props.again?.url || (props.found?.baseUrl ?? startUrl(first.id, '')));
  const [key, setKey] = useState('');
  const [protocol, setProtocol] = useState<ProviderProtocol>(props.again?.protocol ?? 'openai-chat');
  const [status, setStatus] = useState<Status>(EMPTY);
  const [testing, test] = useBusy();
  const [busy, run] = useBusy();
  const keyField = useRef<HTMLInputElement>(null);
  useEffect(() => { if (props.again) keyField.current?.focus(); }, []);
  const view = connectionForm({ service, key, url, protocol });
  const target = view.target;
  const pick = (next: string) => {
    if (!keyStays(service, next)) setKey(''); // a key is never saved for, or sent to, another vendor
    setService(next); setUrl(startUrl(next, url)); setStatus(EMPTY);
  };
  // 3.4.66: a key that names its maker picks that provider, keeping the key, before anything is sent ("Other" stays:
  // the person chose that server)
  const typeKey = (typed: string) => {
    setKey(typed);
    const owner = serviceOfKey(typed);
    if (!owner || owner.id === service || service === 'other' || !services.some((entry) => entry.id === owner.id)) { setStatus(EMPTY); return; }
    setService(owner.id); setUrl(startUrl(owner.id, url));
    setStatus({ text: `${owner.name} key – provider set to ${owner.name}`, tone: 'ok' });
  };
  const fields = () => ({ provider: target!.provider, ...(target!.baseUrl ? { baseUrl: target!.baseUrl } : {}), ...(target!.apiKey ? { apiKey: target!.apiKey } : {}) });
  const runTest = () => void test(async () => { setStatus(EMPTY); setStatus(await testText(fields(), view.service?.base ? view.service.name : undefined)); });
  const submit = () => void run(async () => {
    const { label } = target!;
    let added: { id: string };
    try {
      added = await rpc.call('accounts.add', { ...fields(), label: label.slice(0, 80) });
    } catch (failure) { setStatus({ text: errorText(failure), tone: 'error' }); return; }
    setKey('');
    props.onDone();
    whenItAnswers(added.id, accounts, () => pushToast({ title: `${label} added` }));
  });
  const id = `add-${props.kind}`;
  const hint = props.kind === 'api' ? 'Test sends one tiny message, billed to the key. The key is stored encrypted on this PC' : 'A model server on this PC or in your network';
  return (
    <div class="add-account inline-form">
      <span class="field-label">Provider</span>
      <Select label="Provider" value={service} onChange={pick}
        options={services.map((entry) => ({ value: entry.id, label: entry.name, ...(entry.note ? { hint: entry.note } : {}) }))} />
      <span class="field-label">Protocol</span>
      <Select label="Protocol" value={view.protocol} disabled={!view.protocolEditable} onChange={(next) => { setProtocol(next as ProviderProtocol); setStatus(EMPTY); }}
        options={view.protocolEditable ? PROTOCOL_OPTIONS.slice(0, -1) : PROTOCOL_OPTIONS} />
      <span class="field-label add-key-label"><label for={`${id}-key`}>API key</label><KeyPageLink page={view.service?.keyPage} /></span>
      <input ref={keyField} id={`${id}-key`} class="input" type="password" autocomplete="off" placeholder={view.needsKey ? '' : 'Optional'} value={key}
        onInput={(event) => typeKey(value(event))} />
      <label class="field-label" for={`${id}-url`}>URL</label>
      <input id={`${id}-url`} class="input" type="url" placeholder="https://llm.example.com/v1" value={view.url} readOnly={!view.urlEditable}
        onInput={(event) => { setUrl(value(event)); setStatus(EMPTY); }} />
      <DialogActions message={testing ? 'Testing…' : status.text || hint} tone={(!testing && status.text && status.tone) || 'muted'}>
        <Button variant="secondary" onClick={props.onDone}>Cancel</Button>
        <Button variant={status.failedTest ? 'primary' : 'secondary'} busy={testing} disabled={!view.testable || busy} onClick={runTest}>Test</Button>
        <Button variant={status.failedTest ? 'secondary' : 'primary'} busy={busy} disabled={!view.valid || testing} onClick={submit}>Add</Button>
      </DialogActions>
    </div>
  );
}
