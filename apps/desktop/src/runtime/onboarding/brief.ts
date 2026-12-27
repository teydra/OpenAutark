// The first chat's two opening lines when the first-run layer ends: F07 (owner 15.11.2026) the start line in the person's
// voice, then B-090 the Manager's first message as its own line below it. resources/prompts/onboarding.md (or the
// person's own <data>/prompts/onboarding.md, context/templates.ts) rendered twice – with {{start}} for the start line,
// without for the greeting – with the profile's name, company, the security mode ({{secure}}: "yes" in
// Secure mode – the placeholder keeps the name onboarding.md knows) and whether a live call can start now ({{call}}): the
// greeting offers the tour of Autark (resources/skills/tour), by call only then. App text is English only (CEO 13.12.2026). A prompt without a start part renders the same text twice: then there is
// no start line. Written by the app, so no model runs for either line; the person's answer is the Manager's first turn.
// Owns: these values and the rendering. Never: account labels, e-mails, keys, base URLs or ids.

import type { RuntimeServices } from '../contracts.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { renderTemplate } from '../context/templates.ts';
import { liveCallNow } from '../calls/voice/wiring.ts';
import { securityOf } from '../../shared/model/system.ts';

/** An own prompt far too long for one chat line is cut. */
export const BRIEF_MAX = 3800;

/** Used when neither an own version nor the shipped prompt can be read – then the app is already broken, so one short
 *  line; the greeting's real text lives only in resources/prompts/onboarding.md (Vera 07.12.2026). */
const FALLBACK = "Hi{{#name}} {{name}}{{/name}}, I'm your Manager. What should I do first?";

/** {{call}}: "yes" when a live call can start now; '' too when that cannot be read. */
function callNow(s: RuntimeServices): string {
  try { return liveCallNow(s)?.ready ? 'yes' : ''; } catch { return ''; }
}

/** The first chat's opening lines (each at most BRIEF_MAX characters): `start` in the person's voice ('' when the prompt has
 *  no start part) and `answer`, the Manager's first message below it ('' when the prompt renders to nothing). */
export function setupLines(s: RuntimeServices): { start: string; answer: string } {
  let template = '';
  try { template = s.prompts?.text('onboarding') ?? ''; } catch (error) { s.log.warn('onboarding prompt unreadable', { error: String(error) }); }
  const settings = s.settings.get();
  const profile = settings.profile;
  const values = {
    name: excerpt(profile.name.trim(), 80), company: excerpt(profile.company.trim(), 120),
    devices: profile.deviceUse?.trim() ? 'yes' : '',
    secure: securityOf(settings).mode === 'secure' ? 'yes' : '', // 19.11.2026: Secure mode asks for the team's own area
    call: callNow(s),
  };
  const line = (start: boolean, cards = false) => {
    const text = renderTemplate(template.trim() || FALLBACK, { ...values, start: start ? 'yes' : '', cards: cards ? 'yes' : '' });
    return text.length > BRIEF_MAX ? `${text.slice(0, BRIEF_MAX - 1).trimEnd()}…` : text;
  };
  const answer = line(false);
  const start = line(true);
  return { start: start === answer ? '' : start, answer };
}

/** Model-only instructions for the reply to the greeting: the offered tour, in Trust AI the setup too. Never the person's own chat text. */
export function setupBrief(s: RuntimeServices): string {
  const template = (() => { try { return s.prompts?.text('onboarding') ?? ''; } catch { return ''; } })();
  if (!template.includes('{{#brief}}')) return '';
  const secure = securityOf(s.settings.get()).mode === 'secure' ? 'yes' : '';
  return renderTemplate(template, { brief: 'yes', secure, call: callNow(s) }).slice(0, BRIEF_MAX);
}

/**
 * The question Autark offers later (password import; the GitHub star is a feed task) – the `{{#cards}}` part of the prompt, '' when an
 * own prompt has none; offers/offers.ts shows it, to somebody new only. The greeting renders without them (`cards` empty).
 */
export function cardsText(s: RuntimeServices): string {
  if (s.settings.get().onboarding?.deviceSetup) return ''; // the new Trust greeting already asks about setup access
  const template = (() => { try { return s.prompts?.text('onboarding') ?? ''; } catch { return ''; } })();
  if (!template.includes('{{#cards}}')) return '';
  return renderTemplate(template.trim(), { start: '', cards: 'yes' }).trim().slice(0, BRIEF_MAX);
}
