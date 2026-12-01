// Display identity comes from the authenticated local or mesh caller, never the input payload.
// Owns: the display identity lookup and its view for a pull caller. Never: grants input rights.

import type { BrowserOperator, BrowserPull } from '../../shared/model/browser.ts';
import type { RuntimeServices } from '../contracts.ts';

export function browserOperator(services: Pick<RuntimeServices, 'people'>, id: string): BrowserOperator {
  const name = services.people?.nameOf(id);
  return name ? { id, name } : { id };
}

/** The host compares identities; "human" can mean different people on two linked PCs. */
export function operatorForPull(pull: BrowserPull, viewerId: string): BrowserPull {
  const { state } = pull;
  const { takeover } = state;
  const operator = takeover?.operator;
  return takeover && operator ? { ...pull, state: { ...state, takeover: { ...takeover, operator: { ...operator, you: operator.id === viewerId } } } } : pull;
}
