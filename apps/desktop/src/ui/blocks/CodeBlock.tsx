// Code fences: monospace, no syntax highlighting (cheap), language label and a copy button.
// Also used as the collapsed "source" view for blocks that could not be displayed. <CopyButton> is the one copy button of
// a code block: markdown.tsx puts it on the code blocks that stay in Markdown (a file, task notes, quoted code). The draft
// card uses it too, with a word instead of the icon.
// Owns: code/source presentation. Never: executes or renders code as HTML.

import { useState } from 'preact/hooks';
import { toastError } from '../lib/toasts.ts';
import { Button, IconButton } from '../lib/ui.tsx';

/**
 * Copies exactly `text`; a refused clipboard says so instead of doing nothing. The click stays here, not in a row around it.
 * `words`: a button that says "Copy" in this weight (the draft card) instead of the small icon; `label` names the icon.
 */
export function CopyButton(props: { text: string; words?: 'primary' | 'secondary'; label?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async (event: Event) => {
    event.stopPropagation();
    try {
      await navigator.clipboard.writeText(props.text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch (error) { toastError(error, 'Could not copy'); }
  };
  const label = copied ? 'Copied' : props.label ?? 'Copy';
  if (props.words) return <Button variant={props.words} onClick={copy}>{label}</Button>;
  return <IconButton icon={copied ? 'check' : 'copy'} label={label} size="small" onClick={copy} />;
}

export function CodeBlock(props: { code: string; lang?: string }) {
  return (
    <div class="code-block">
      <div class="code-head">
        <span class="code-lang">{props.lang || ''}</span>
        <CopyButton text={props.code} />
      </div>
      <pre><code>{props.code}</code></pre>
    </div>
  );
}

/** A block that could not be displayed: one quiet line, source on demand. */
export function SourceFallback(props: { label: string; source: string; lang?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div class="block-fallback">
      <button type="button" class="text-button" aria-expanded={open} onClick={() => setOpen(!open)}>
        {props.label}
      </button>
      {open && <CodeBlock code={props.source} lang={props.lang} />}
    </div>
  );
}
