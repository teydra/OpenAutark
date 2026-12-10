// #504: the line under an Anthropic key that is approved as credit-only: who confirmed it and when. An approval without a
// name is this PC's own from before 0.3.48 – it never travelled.
// Owns: these words. Never: calls the runtime or renders.

import type { Account } from '../../shared/model/providers.ts';
import { resetTime } from '../lib/format.ts';

export function creditApprovedLine(approval: Account['prepaidApproval']): string {
  if (!approval) return 'Credit-only approved on this PC';
  return `Credit-only approved by ${approval.by === 'person' ? 'you' : `${approval.name} (agent)`}, ${resetTime(approval.at)}. Counts on all your PCs.`;
}
