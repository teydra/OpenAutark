// A voice message's player (wish 20.12.2026, WhatsApp style: "the player has a waveform and seeking"; the same web UI on the
// desktop and the phone): play/pause, the recording's bars (voice-peaks.ts; even bars while they load or when this page
// cannot decode the file), the played part darker, and the time. A tap or drag on the bars seeks there; the bars are a
// slider for the keyboard too (arrows ±5 s, Home, End). One voice message plays at a time. The <audio> underneath has no
// controls of its own and takes the same guard as every player (lib/media-stream.ts playerGuard). Other recordings
// (meetings, files) keep the plain player (Attachments.tsx AudioPlayer). 24.12.2026: in a phone app the player stands there
// before its file does (`ask`, PhoneFiles.tsx): the first tap asks for it, and it plays once it is here.
// Owns: this player's markup, its playback state and seeking. Never: the levels (voice-peaks.ts) or the file's URL.

import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Attachment } from '../../shared/model/chat.ts';
import { IconButton, Spinner } from '../lib/ui.tsx';
import { playerGuard } from '../lib/media-stream.ts';
import { PEAK_BARS, clock, keySeek, loadPeaks, seekShare } from './voice-peaks.ts';

/** The voice message playing now: another one that starts pauses it. */
let current: HTMLAudioElement | null = null;
const EVEN = new Array<number>(PEAK_BARS).fill(0.3);
const PITCH = 3;
const HEIGHT = 24;

/** A recording that is not here yet: how to get it (true: play when it arrives), whether it is on its way, why it does not come, its size where no length is known, how far a large one is, and how to stop it. */
export interface AskForSound { load(): boolean; busy: boolean; why?: string; size: string; share?: string; stop?: () => void }

/** `onError`: its audio's own, for whoever shows something else in place of a player that cannot play (shown-url.ts usePlayed). */
export function VoicePlayer(props: { attachment: Attachment; url?: string; bytes?: Blob; length?: number; ask?: AskForSound; onError?: (event: { currentTarget: HTMLAudioElement }) => void }) {
  const { attachment, url, bytes, ask } = props;
  const audio = useRef<HTMLAudioElement>(null);
  const [levels, setLevels] = useState<number[] | null>(null);
  const [on, setOn] = useState(false);
  const [at, setAt] = useState(0);
  const [measured, setLength] = useState(0);
  const length = measured || (props.length ?? attachment.durationMs ?? 0) / 1000; // the player's own measure replaces what was named
  const wanted = useRef(false); // tapped before the file was here
  const dragging = useRef(false);

  useEffect(() => {
    let live = true;
    void loadPeaks(attachment.fileId, bytes, attachment.size).then((found) => { if (live) setLevels(found); });
    return () => { live = false; };
  }, [attachment.fileId, bytes]);
  // While it plays the playhead follows each frame (timeupdate alone moves it four times a second).
  useEffect(() => {
    if (!on) return;
    let frame = requestAnimationFrame(function follow() {
      if (audio.current && !dragging.current) setAt(audio.current.currentTime);
      frame = requestAnimationFrame(follow);
    });
    return () => cancelAnimationFrame(frame);
  }, [on]);
  useEffect(() => () => { const el = audio.current; if (el) { el.pause(); if (current === el) current = null; } }, []);

  const known = (el: HTMLAudioElement) => {
    // A recording written without its length in the header (a MediaRecorder webm) learns it by a seek to the end.
    if (el.duration === Infinity) { el.currentTime = 1e9; return; }
    if (Number.isFinite(el.duration)) setLength(el.duration);
  };
  const play = (el: HTMLAudioElement) => {
    if (current && current !== el) current.pause();
    current = el;
    if (length && el.currentTime >= length - 0.05) el.currentTime = 0;
    void el.play().catch(() => setOn(false));
  };
  const toggle = () => {
    const el = audio.current;
    if (!el) return;
    if (!url && ask) { el.load(); wanted.current = ask.load(); return; } // load() inside the tap: an iPhone then lets this player sound later
    if (!el.paused) { el.pause(); return; }
    play(el);
  };
  useLayoutEffect(() => { if (ask && !ask.busy && !url) wanted.current = false; }, [ask?.busy, ask?.why]); // stopped, or not to be had; before the next tap: a late effect would silence the retry too
  useEffect(() => {
    if (!url || !wanted.current) return;
    wanted.current = false;
    if (audio.current) play(audio.current);
  }, [url]);
  const seekTo = (seconds: number) => {
    const el = audio.current;
    if (!el || !(length > 0)) return;
    el.currentTime = seconds;
    setAt(seconds);
  };
  const seekAt = (event: PointerEvent) => {
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    seekTo(seekShare(event.clientX, box.left, box.width) * length);
  };

  const share = length > 0 ? Math.min(1, at / length) : 0;
  const bars = levels ?? EVEN;
  return (
    <div class={`voice-player${on ? ' is-playing' : ''}`}>
      {!url && ask?.busy
        ? <span class="icon-button voice-player-toggle"><Spinner size={14} label="Loading voice message" /></span>
        : <IconButton icon={on ? 'pause' : 'play'} label={on ? 'Pause voice message' : 'Play voice message'} class="voice-player-toggle" onClick={toggle} />}
      {!url && ask?.why ? <span class="voice-player-why" role="status">{ask.why}</span> : <div class="voice-player-bars" role="slider" tabIndex={0} aria-label="Position in the voice message"
        aria-valuemin={0} aria-valuemax={Math.round(length)} aria-valuenow={Math.round(at)} aria-valuetext={`${clock(at)} of ${clock(length)}`}
        onPointerDown={(event) => { dragging.current = true; (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId); seekAt(event); }}
        onPointerMove={(event) => { if (dragging.current) seekAt(event); }}
        onPointerUp={() => { dragging.current = false; }} onPointerCancel={() => { dragging.current = false; }}
        onKeyDown={(event) => {
          const to = keySeek(event.key, at, length);
          if (to === undefined) return;
          event.preventDefault();
          seekTo(to);
        }}>
        <svg viewBox={`0 0 ${bars.length * PITCH} ${HEIGHT}`} preserveAspectRatio="none" aria-hidden="true">
          {bars.map((level, index) => {
            const tall = Math.max(2, level * HEIGHT);
            return <rect key={index} class={(index + 0.5) / bars.length <= share ? 'played' : undefined} x={index * PITCH} y={(HEIGHT - tall) / 2} width={PITCH - 1} height={tall} rx={1} />;
          })}
        </svg>
      </div>}
      <span class="voice-player-time tabular">{!url && ask?.busy && ask.share ? ask.share : ask && !url && !length ? ask.size : clock(on || at > 0 ? at : length)}</span>
      {!url && ask?.busy && ask.stop && <IconButton icon="x" label="Stop loading" size="small" iconSize={14} onClick={ask.stop} />}
      <audio ref={audio} class="voice-player-audio" src={url} preload="metadata" onError={props.onError} {...playerGuard(url ?? null)}
        onLoadedMetadata={(event) => known(event.currentTarget)}
        onDurationChange={(event) => { const el = event.currentTarget; if (Number.isFinite(el.duration)) { setLength(el.duration); if (el.currentTime >= 1e8) el.currentTime = 0; } }}
        onPlay={() => setOn(true)} onPause={() => setOn(false)}
        onEnded={(event) => { setOn(false); setAt(event.currentTarget.duration || 0); }}
        onTimeUpdate={(event) => { if (!on && !dragging.current) setAt(event.currentTarget.currentTime >= 1e8 ? 0 : event.currentTarget.currentTime); }} />
    </div>
  );
}
