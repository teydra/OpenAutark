// An agent's context as its model last got it (CEO 15.12.2026: "Seitenbereich öffnen" on the complete context; 17.12.: the
// same on every device): the one redacted snapshot (agents.context, synced to linked PCs, read by phones from the owner PC),
// its sections in order (shared/text/context-text.ts), about how many tokens, and Copy for the whole raw request. Shown in
// the chat's side panel (chat/ChatContext.tsx) and on the agent's Activity page, never in a pop-up.
// Owns: drawing the snapshot. Never: fetches anything but agents.context, or reads a local file.

import { useMemo } from 'preact/hooks';
import { contextSections, contextTokens } from '../../shared/text/context-text.ts';
import { CopyButton } from '../blocks/CodeBlock.tsx';
import { fullDate } from '../lib/format.ts';
import { Spinner } from '../lib/ui.tsx';
import { useModelRequest } from './use-model-request.ts';

export function ContextView({ agentId }: { agentId: string }) {
  const view = useModelRequest(agentId);
  const part = view?.part;
  const sections = useMemo(() => (part ? contextSections(part.text) : []), [part?.text]);
  if (!view) return <div class="run-loading"><Spinner size={16} /></div>;
  if (!part) return <p class="profile-preview">{view.error ?? 'Nothing sent yet. The context shows here once this agent works.'}</p>;
  return (
    <section class="activity-context profile-text">
      <h3>
        <span>{part.modelName || part.model} · {part.engine} · {fullDate(part.at)}</span>
        <CopyButton key={part.at} text={part.text} />
      </h3>
      <small>
        about {contextTokens(sections).toLocaleString('en')} tokens · {part.boundary === 'http' ? 'the provider request' : 'what the engine got (its own session holds earlier turns)'} · secrets masked{part.cut && ' · end only'}
      </small>
      {sections.map((section, i) => (
        <details key={i} class="context-section" open>
          <summary>{section.title}</summary>
          <pre class="profile-raw">{section.text}</pre>
        </details>
      ))}
    </section>
  );
}
