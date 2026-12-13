// Real field and feedback handlers with a synthetic Android permission prompt.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { adoptPort, resetNativePort } from '../../../src/ui/pwa/native-port.ts';
import { dictationLive } from '../../../src/ui/lib/dictation.ts';
import { beginTalk, dropTalk, endTalk } from '../../../src/ui/feedback/talk.ts';
import { useFieldDictation, type FieldDictation } from '../../../src/ui/tasks/use-dictation.ts';
import { cancelDictation, dictating, dictationStarting } from '../../../src/ui/chat/composer/voice.ts';

for (const source of ['feedback cancel', 'feedback release', 'field unmount', 'feedback reopen']) test(`${source} stops pending permission before a late grant`, async () => {
  const sent: { t: string; id: string }[] = [];
  const port = {
    onmessage: (_event: { data: unknown }) => {},
    postMessage(data: string) { sent.push(JSON.parse(data)); },
    close() {},
  };
  const original = Object.getOwnPropertyDescriptor(navigator, 'userAgent');
  let field!: FieldDictation;
  function Field() {
    field = useFieldDictation('task', () => assert.fail('unexpected words'));
    return null;
  }
  Object.defineProperty(globalThis, 'document', { value: {}, configurable: true });
  const root = { childNodes: [] } as unknown as Element;
  try {
    Object.defineProperty(navigator, 'userAgent', { configurable: true, value: 'AutarkAndroid/1' });
    adoptPort(port as unknown as MessagePort);
    port.onmessage({ data: { t: 'status', dictationMic: true } });
    if (source === 'field unmount') act(() => render(h(Field, {}), root));
    const starting = source === 'field unmount' ? field.toggle() : beginTalk();
    const { t, id } = sent.at(-1)!;
    assert.equal(t, 'mic.start');
    if (source === 'field unmount') act(() => render(null, root));
    else if (source === 'feedback release') void endTalk();
    else void dropTalk();
    const last = sent.at(-1);
    const pending = dictationStarting.peek();
    if (source === 'feedback reopen') beginTalk();
    port.onmessage({ data: { t: 'mix.started', id, phone: false } });
    port.onmessage({ data: { t: 'mix.pcm', id, data: 'AAAAAA==' } });
    await starting;
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(last, { t: 'mix.stop', id });
    assert.equal(pending, null);
    assert.equal(sent.filter(msg => msg.t === 'mix.stop').length, 1);
    assert.equal(dictating.peek(), null);
    if (source === 'feedback reopen') {
      assert.equal(dictationStarting.peek(), 'feedback', 'an old permission result cannot clear the new start');
      assert.notEqual(sent.at(-1)?.id, id);
      await dropTalk();
    }
    assert.equal(dictationStarting.peek(), null);
    assert.equal(dictationLive.peek(), false);
  } finally {
    await cancelDictation();
    Reflect.deleteProperty(globalThis, 'document');
    resetNativePort();
    if (original) Object.defineProperty(navigator, 'userAgent', original);
    else Reflect.deleteProperty(navigator, 'userAgent');
  }
});
