import type React from 'react';
import {Jump, JUMP_SECONDS} from './Jump';
import {Lockup, LOCKUP_SECONDS} from './Lockup';
import {Pulse, PULSE_SECONDS} from './Pulse';
import type {LogoProps} from './Stage';
import {Trace, TRACE_SECONDS} from './Trace';
import {TraceLockup, TRACE_LOCKUP_SECONDS} from './TraceLockup';
import {Wipe, WIPE_SECONDS} from './Wipe';

export {LOGO_FPS} from './motion';
export type {LogoProps, LogoTheme} from './Stage';

export type LogoAnimation = {id: string; seconds: number; component: React.FC<LogoProps>};

/**
 * The logo animations, in the order they are shown. Owner 03.12.2026: Trace is the loader in the app and the logo's
 * standard motion, Trace and Lockup (and both joined) go into films; the others now and then.
 */
export const logoAnimations: LogoAnimation[] = [
  {id: 'Jump', seconds: JUMP_SECONDS, component: Jump},
  {id: 'Trace', seconds: TRACE_SECONDS, component: Trace},
  {id: 'Pulse', seconds: PULSE_SECONDS, component: Pulse},
  {id: 'Lockup', seconds: LOCKUP_SECONDS, component: Lockup},
  {id: 'Wipe', seconds: WIPE_SECONDS, component: Wipe},
  {id: 'TraceLockup', seconds: TRACE_LOCKUP_SECONDS, component: TraceLockup},
];
