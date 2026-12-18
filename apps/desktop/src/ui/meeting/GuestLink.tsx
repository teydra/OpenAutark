// Owns: hosting controls. Never: access to the internal chat.
// The link and its messages live only as long as this meeting screen. Nothing is posted as the host.
import { useEffect, useRef, useState } from 'preact/hooks';
import { callMuted } from '../chat/call/mute.ts';
import { openMicrophone, type Microphone } from '../lib/microphone.ts';
import { settings } from '../lib/store.ts';
import { guestLink, type GuestLine, type GuestSession } from './guest-link.ts';
import { canInvite, inviteTo } from './open-meeting.ts';

export function GuestLink({ conversationId, joined }: { conversationId: string; joined: boolean }) {
  const devices = settings.value?.devices;
  if (!devices || !canInvite()) return null;
  return <GuestPanel key={String(devices.rtc !== false)} conversationId={conversationId} joined={joined} audio={devices.rtc !== false} />;
}

function GuestPanel({ conversationId, joined, audio }: { conversationId: string; joined: boolean; audio: boolean }) {
  const wasJoined = useRef(joined);
  const [link, setLink] = useState('');
  const [status, setStatus] = useState('');
  const [count, setCount] = useState(0);
  const [lines, setLines] = useState<GuestLine[]>([]);
  const [busy, setBusy] = useState(false);
  const [voice, setVoice] = useState(false);
  const [opening, setOpening] = useState(false);
  const log = useRef<HTMLDivElement>(null);
  const session = useRef<GuestSession>();
  const microphone = useRef<Microphone>();
  const gone = useRef(false);
  const muted = callMuted.value;
  useEffect(() => { session.current?.mute(muted); }, [muted]);
  useEffect(() => {
    gone.current = false;
    return () => { gone.current = true; session.current?.close(); microphone.current?.close(); };
  }, []);
  useEffect(() => { if (log.current) log.current.scrollTop = log.current.scrollHeight; }, [lines]);
  useEffect(() => {
    if (wasJoined.current && !joined) session.current?.close();
    wasJoined.current = joined;
  }, [joined]);

  const wanted = inviteTo.value === conversationId; // Invite on the Meetings page
  useEffect(() => {
    if (!wanted) return;
    inviteTo.value = undefined;
    if (!session.current && !busy) void start();
  }, [wanted]);

  async function copy(url: string) {
    try { await navigator.clipboard.writeText(url); setStatus('Link copied'); }
    catch { setStatus('Select and copy the link'); }
  }
  async function start() {
    setBusy(true);
    setStatus('');
    try {
      const room = await guestLink({
        ready(url) { if (url && !gone.current) { setBusy(false); setLink(url); void copy(url); } },
        line(line) { setLines((old) => [...old.slice(-99), line]); },
        count: setCount,
        ended() {
          microphone.current?.close();
          session.current = undefined;
          setVoice(false); setCount(0); setLines([]); setLink(''); setBusy(false); setStatus('Guest link closed');
        },
      });
      if (gone.current) room.close(); else session.current = room;
    } catch { setBusy(false); setStatus('Guest link unavailable'); }
  }
  async function talk() {
    const room = session.current;
    if (!room) return;
    if (voice) { room.voice(); microphone.current?.close(); setVoice(false); return; }
    setOpening(true);
    try {
      const mic = await openMicrophone();
      if (room !== session.current || gone.current) return mic.close();
      microphone.current = mic;
      room.voice(mic.stream, callMuted.peek(), settings.peek()?.devices.stun);
      setVoice(true);
    } catch { setStatus('Microphone unavailable'); }
    finally { setOpening(false); }
  }
  return <section class="guest-link" aria-label="Guest chat">
    <div>
      {link ? <>
        <strong>Guests · {count}</strong>
        <button onClick={() => void copy(link)}>Copy link</button>
        {audio && <button disabled={opening} onClick={talk} aria-pressed={voice}>
          {voice ? (muted ? 'Stop guest audio (muted)' : 'Stop guest audio') : 'Talk to guests'}
        </button>}
        <button onClick={() => session.current?.close()}>End link</button>
      </> : <button disabled={busy} onClick={start}>{busy ? 'Connecting…' : 'Invite guests'}</button>}
      <small role="status">{status || (link || busy ? '' : 'In their browser, no app or account needed')}</small>
    </div>
    {link && <>
      <input aria-label="Guest link" readOnly value={link} onFocus={(e) => e.currentTarget.select()} />
      <small>Anyone with the link can join this separate chat until you leave. {audio && 'Direct audio connects guests only to you and shares IP addresses.'}</small>
      <div role="log" ref={log}>{lines.map((l) => <p><b>{l.name}:</b> {l.text}</p>)}</div>
      <form onSubmit={(e) => {
        e.preventDefault();
        const field = e.currentTarget.querySelector('input')!;
        if (session.current?.send(field.value)) field.value = '';
      }}>
        <input aria-label="Message guests" maxLength={1000} placeholder={count ? 'Message guests' : 'Waiting for guests…'} disabled={!count} />
        <button disabled={!count}>Send</button>
      </form>
    </>}
  </section>;
}
