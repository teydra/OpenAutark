import {Easing} from 'remotion';

/** Brand palette (from the website). `signal` is the ONE accent. */
export const colors = {
  ink: '#0B0B0C',
  ink2: '#34343A',
  ink3: '#6B6A67',
  paper: '#F2F0EB',
  paper2: '#E8E5DE',
  paper3: '#DEDAD1',
  white: '#FBFAF7',
  signal: '#FF4F00',
  signalDeep: '#C43D00',
  signalSoft: 'rgba(255,79,0,.12)',
  night: '#07080B',
  night2: '#0F1117',
  night3: '#181B23',
  moon: '#ECEAE4',
  moon2: '#A9ACB6',
  moon3: '#6E7280',
  ok: '#17A169',
  ask: '#E2A400',
  stop: '#E5484D',
  line: 'rgba(11,11,12,.11)',
  line2: 'rgba(11,11,12,.22)',
  // Darker text shades of ok/ask for small labels on light chips (contrast).
  okText: '#0F7F52',
  askText: '#8A6400',
} as const;

/** Greys of the desktop app UI (light), for recreated app screens. */
export const appGrey = {
  chrome: '#f3f3f3',
  sidebar: '#f5f5f5',
  surface: '#fff',
  text: '#1a1c1f',
  secondary: '#55595e',
  muted: '#72767c',
  line: '#dadcde',
} as const;

/** Agent avatar pastels. Agents are rounded squares, humans are circles. */
export const avatarPalette = [
  {bg: '#ded8ef', fg: '#5b448c'},
  {bg: '#d7e9df', fg: '#315d49'},
  {bg: '#f1dfd2', fg: '#855334'},
  {bg: '#d4e2f2', fg: '#3c5d86'},
  {bg: '#ead9e3', fg: '#7b4967'},
  {bg: '#e3e5d0', fg: '#5f6335'},
] as const;
export const humanAvatar = {bg: '#efb340', fg: '#49330c'} as const;

/** Palette index per agent name (so colours stay stable across scenes). */
export const avatarIndex: Record<string, number> = {
  Mara: 0,
  Ivo: 1,
  Lena: 2,
  Quill: 3,
  Noa: 4,
  Kai: 5,
};

/** ease: default for everything entering. easeIO: moves between positions. */
export const ease = Easing.bezier(0.16, 0.84, 0.24, 1);
export const easeIO = Easing.bezier(0.65, 0, 0.35, 1);
/** Springs are for the dot only. */
export const dotSpring = {damping: 14, mass: 0.6} as const;

export const radii = {card: 14, panel: 22, app: 18, pill: 999} as const;
export const shadows = {
  soft: '0 30px 80px -40px rgba(11,11,12,.35)',
  card: '0 24px 60px -34px rgba(11,11,12,.32), 0 1px 0 rgba(11,11,12,.04)',
} as const;

export const fonts = {
  sans: "'Geist', 'Helvetica Neue', Arial, sans-serif",
  serif: "'Instrument Serif', 'Times New Roman', serif",
  mono: "'Geist Mono', 'Consolas', monospace",
} as const;
