// 3.1.184: the tiles of a meeting's stage – the grid, one person's, agent's or screen's tile, the shared screen.
// Owns: their markup. Never: who is here or which layout (meeting-model.ts), the pictures themselves (MeetingView.tsx).

import { useEffect, useRef, useState } from 'preact/hooks';
import { HUMAN_ID } from '../../shared/ids.ts';
import { Face } from '../calls/Roster.tsx';
import { ShareStrip } from '../calls/ShareStrip.tsx';
import { callShare } from '../chat/call/call-view.ts';
import { Avatar, AgentAvatar } from '../lib/avatar.tsx';
import { Icon } from '../lib/ui.tsx';
import { gridLayout, TILE_GAP, type MeetingTile } from './meeting-model.ts';

type Tile = MeetingTile<MediaStream>;

/** The grid: measured, so tiles are as large as the stage lets all of them be (meeting-model.ts gridLayout). */
export function Grid(props: { tiles: Tile[]; phone: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const node = box.current;
    if (!node) return;
    const measure = () => setSize({ width: node.clientWidth, height: node.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const layout = gridLayout(props.tiles.length, size.width, size.height, props.phone);
  const face = Math.round(Math.min(96, Math.max(32, layout.height * 0.42)));
  return (
    <div class="meeting-grid-box" ref={box}>
      {layout.width > 0 && (
        <ul class="meeting-grid" aria-label="In the meeting" data-columns={layout.columns} style={{ width: `${layout.columns * layout.width + (layout.columns - 1) * TILE_GAP}px`, gap: `${TILE_GAP}px`, '--tile-width': `${layout.width}px`, '--tile-height': `${layout.height}px` }}>
          {props.tiles.map((tile) => <TileView key={tile.key} tile={tile} face={face} />)}
        </ul>
      )}
    </div>
  );
}

function Video(props: { stream: MediaStream; mirrored?: boolean }) {
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const node = video.current;
    if (!node) return;
    node.srcObject = props.stream;
    node.muted = true; // the sound comes from the call's audio, never from a picture
    void node.play().catch(() => undefined);
    return () => { node.srcObject = null; };
  }, [props.stream]);
  return <video ref={video} class={props.mirrored ? 'mirrored' : undefined} autoPlay playsInline muted />;
}

/** One person, agent or further shared screen. */
export function TileView(props: { tile: Tile; face: number }) {
  const { tile, face } = props;
  const word = tile.listening ? 'listening' : tile.next ? 'speaks next' : '';
  const classes = ['meeting-tile', tile.kind, tile.speaking && 'speaking', tile.listening && 'listening', tile.stream && 'live', !!tile.doing && 'busy'].filter(Boolean).join(' ');
  return (
    <li class={classes} data-tile={tile.key} aria-label={[tile.name, tile.kind === 'agent' ? 'AI' : '', word, tile.muted ? 'muted' : '', tile.speaking ? 'speaking' : ''].filter(Boolean).join(', ')}>
      {tile.stream ? <Video stream={tile.stream} mirrored={tile.self && tile.kind === 'person'} /> : (
        <span class="meeting-face">
          {tile.kind === 'agent' ? <Face agentId={tile.id} name={tile.name} size={face} />
            : tile.self ? <AgentAvatar agentId={HUMAN_ID} size={face} />
              : <Avatar name={tile.name} seed={tile.id} size={face} />}
        </span>
      )}
      {tile.doing && <span class="meeting-doing">{tile.doing}</span>}
      <span class="meeting-name">
        <span class="meeting-name-text">{tile.name}</span>
        {tile.kind === 'agent' && <span class="meeting-ai">AI</span>}
        {word && <span class="meeting-word">{word}</span>}
      </span>
      {tile.muted && <span class="meeting-muted" title="Muted"><Icon name="microphone-slash" size={14} /></span>}
    </li>
  );
}

/**
 * The shared screen on the stage. Our own is not shown back large: this device shares its screen, so the picture would
 * show this screen showing itself without end – a small preview with Stop instead (calls/ShareStrip.tsx).
 */
export function ScreenTile(props: { tile: Tile; conversationId: string }) {
  const { tile } = props;
  if (tile.self) {
    return (
      <div class="meeting-own-screen" data-tile={tile.key}>
        <p>You are showing your screen</p>
        {callShare.value ? <ShareStrip conversationId={props.conversationId} /> : tile.stream && <Video stream={tile.stream} />}
      </div>
    );
  }
  return (
    <div class="meeting-tile screen live" data-tile={tile.key}>
      {tile.stream && <Video stream={tile.stream} />}
      <span class="meeting-name"><span class="meeting-name-text">{tile.name}</span></span>
    </div>
  );
}
