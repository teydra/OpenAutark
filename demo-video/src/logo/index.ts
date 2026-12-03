import type React from 'react';
import {Jump, JUMP_SECONDS} from './Jump';
import {Lockup, LOCKUP_SECONDS} from './Lockup';
import {Pulse, PULSE_SECONDS} from './Pulse';
import type {LogoProps} from './Stage';
import {Trace, TRACE_SECONDS} from './Trace';
import {Wipe, WIPE_SECONDS} from './Wipe';

export {LOGO_FPS} from './motion';
export type {LogoProps, LogoTheme} from './Stage';

export type LogoAnimation = {id: string; seconds: number; component: React.FC<LogoProps>};

/** The five logo animations, in the order they are shown. */
export const logoAnimations: LogoAnimation[] = [
  {id: 'Jump', seconds: JUMP_SECONDS, component: Jump},
  {id: 'Trace', seconds: TRACE_SECONDS, component: Trace},
  {id: 'Pulse', seconds: PULSE_SECONDS, component: Pulse},
  {id: 'Lockup', seconds: LOCKUP_SECONDS, component: Lockup},
  {id: 'Wipe', seconds: WIPE_SECONDS, component: Wipe},
];
