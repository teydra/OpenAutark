import { BrowserConsent } from '../../../src/runtime/security/browser-consent.ts';
import type { CommitBinding } from '../../../src/shared/model/browser-pending-commit.ts';
export function consentFixture(answer: (binding: Readonly<CommitBinding>) => Promise<boolean>) {
 const broker = new BrowserConsent();
 return { request(binding: Readonly<CommitBinding>, expires: number, signal?: AbortSignal) {
  const result = broker.request(binding, expires, signal); const card = broker.pending().at(-1);
  if (card) void answer(card.binding).then(v => broker.answer(card.id, v), () => broker.answer(card.id, false));
  return result;
 }};
}
