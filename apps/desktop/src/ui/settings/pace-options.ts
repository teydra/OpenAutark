// Settings > General > Pointer speed: the offered speeds, and the stored `pointer.pace` as one more choice when it is
// none of them (0.25–4 is valid – set by hand or by an agent – and must not leave the control with nothing marked).
// Owns: the choices. Never: renders or saves anything (GeneralPage.tsx).

import { t } from '../lib/i18n.ts';

const paceOptions = () => [{ value: 'default', label: t('general.default') }, { value: '0.5', label: t('general.fast') }, { value: '0.7', label: t('general.quick') }, { value: '1', label: t('general.likeYou') }, { value: '1.5', label: t('general.slow') }];

/** The control's choices and the marked one for the stored pace. */
export function paceChoices(pace: number | undefined): { value: string; options: Array<{ value: string; label: string }> } {
  const PACES = paceOptions();
  const value = String(pace ?? 'default');
  return { value, options: PACES.some((option) => option.value === value) ? [...PACES] : [...PACES, { value, label: t('general.customPace', { value }) }] };
}
