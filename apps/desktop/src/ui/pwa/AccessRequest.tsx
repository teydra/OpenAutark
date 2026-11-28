// The screen of a phone whose access the PC removed (4403): "This phone was removed." with Pair again (native.ts – the
// phone app opens its pairing by Remote ID over this company). A removed person (the page's token was a person's –
// pwa/person-access.ts) sees their own screen: their access was removed, ask the person who added them to accept their
// device again. App.tsx shows it instead of the shell.
// Owns: this screen. Never: the token.

import { Button } from '../lib/ui.tsx';
import { pairAgain } from './native.ts';
import { readPersonMark, removedPersonText } from './person-access.ts';

export function AccessRequest() {
  const person = readPersonMark();
  const text = person ? removedPersonText(person) : { title: 'This phone was removed.', detail: 'Pair it again with the Remote ID from your PC (Settings › Devices).' };
  return (
    <div class="boot boot-note access-request" role="alert">
      <p>{text.title}</p>
      <p class="muted">{text.detail}</p>
      <div class="scan-actions">
        <Button variant="primary" onClick={pairAgain}>Pair again</Button>
      </div>
    </div>
  );
}
