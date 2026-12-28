// Icon component: Phosphor "regular" SVGs copied to assets/icons (served at icons/<name>.svg).
// Rendered as a CSS mask so icons take `currentColor` and follow the theme without inlining SVG.
// Owns: the icon name list and the <Icon> element. Never: fetches or inlines SVG markup.
// To add an icon: copy node_modules/@phosphor-icons/core/assets/regular/<name>.svg into
// apps/desktop/assets/icons and add the name below.

import type { ProviderId } from '../../shared/model/providers.ts';
import { ENGINE_LOGOS } from './engine-logos.ts';

export type IconName =
  | 'house' | 'chat-circle' | 'chat-circle-dots' | 'check-circle' | 'list-checks' | 'users-three' | 'users' | 'user' | 'user-plus'
  | 'sidebar-simple' | 'magnifying-glass' | 'plus' | 'x' | 'copy' | 'check' | 'caret-down' | 'caret-right' | 'caret-left' | 'caret-up'
  | 'microphone' | 'stop' | 'waveform' | 'arrow-up' | 'arrow-down' | 'arrow-left' | 'paperclip' | 'image' | 'calendar-blank'
  | 'squares-four' | 'magic-wand' | 'chat-text' | 'megaphone' | 'gear-six' | 'chart-bar' | 'shield' | 'shield-check'
  | 'arrow-clockwise' | 'arrow-counter-clockwise' | 'download-simple' | 'push-pin' | 'bell' | 'bell-slash' | 'archive' | 'trash'
  | 'pencil-simple' | 'dots-three' | 'info' | 'warning-circle' | 'exclamation-mark' | 'folder' | 'file' | 'crown' | 'lightning'
  | 'at' | 'smiley' | 'app-window' | 'sparkle' | 'clock' | 'camera' | 'monitor' | 'command'
  | 'paperclip' | 'plugs' | 'speaker-high' | 'sun' | 'arrow-bend-up-left'
  | 'git-branch' | 'git-merge' | 'arrow-right' | 'globe' | 'key'
  | 'lightbulb'
  | 'phone' | 'phone-disconnect' // live calls in chats
  | 'phone-plus' | 'phone-outgoing' | 'phone-incoming' // 3.1.91: the Calls page's New call and each call's direction
  | 'arrows-out-simple' | 'arrows-in-simple' | 'share' // B-044: workspace full view, Give to agent
  | 'list-plus' | 'stop-circle' // B-044: the palette's New task, the emergency stop (not a checkbox square)
  | 'play' | 'hourglass-simple' // playing a video or the tour, a split's waiting step
  | 'pause' // 20.12.2026: a voice message's player (chat/VoicePlayer.tsx)
  | 'terminal-window' | 'brain' | 'file-text' | 'wrench' | 'eye-slash' // D5: run step lines (command, thought, read, tool, kept internal)
  | 'lock-simple' | 'speaker-slash' | 'dots-three-vertical' | 'clock-counter-clockwise' | 'browsers' // B-055: the browser's connection, a muted tab, its menu, history, the chat's browser
  | 'sign-out' // F-52: Leave chat (a person's app)
  | 'cursor-click' // B-081: the browser's Pin button
  | 'microphone-slash' | 'video-camera' | 'video-camera-slash' | 'monitor-arrow-up' | 'camera-rotate' | 'record' // 3.1.184: the meeting screen's controls
  | 'device-mobile' // 2.1.163: a phone in the devices list
  | 'moon'; // 2.1.343: Moonwalk, the browser's button for a job in this tab

/** An engine's brand mark (engine-logos.ts), inline so it keeps its own colour; the terminal icon for an engine without one. */
export function EngineIcon(props: { provider: string; size?: number }) {
  const logo = ENGINE_LOGOS[props.provider as ProviderId];
  const size = props.size ?? 18;
  if (!logo) return <Icon name="terminal-window" size={size} />;
  return (
    <svg class="engine-logo" viewBox="0 0 24 24" width={size} height={size} fill={logo.color ?? 'currentColor'} aria-hidden="true">
      <path d={logo.path} />
    </svg>
  );
}

export function Icon(props: { name: IconName; size?: number; class?: string; title?: string }) {
  const size = props.size ?? 18;
  return (
    <span
      class={`icon${props.class ? ` ${props.class}` : ''}`}
      style={{ '--icon': `url("icons/${props.name}.svg")`, width: `${size}px`, height: `${size}px` }}
      aria-hidden={props.title ? undefined : 'true'}
      role={props.title ? 'img' : undefined}
      aria-label={props.title}
    />
  );
}
