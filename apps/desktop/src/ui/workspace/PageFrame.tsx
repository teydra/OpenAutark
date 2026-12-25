// The frame of a view somebody built: a page of <data>/pages in a pane tab (PageView.tsx) or a plugin's dashboard
// (ui/plugins/DashboardView.tsx). The document has an opaque origin and speaks the mini-tools' bridge (shared/blocks/app-bridge.ts)
// with the same helper wf.js, plus the app's RPC (wf.rpc) and events (wf.listen), both over the pages' own connection (rpc.page):
// the PC decides what it may call. The theme follows. What differs comes in: the address, where its state is kept, what a link does,
// and for a dashboard the way to its plugin's own code (wf.call) and to what the person set for it (wf.settings).
// Owns: that frame and its bridge. Never: reads the document itself, decides what a view may call (runtime/security/page-calls.ts)
// or calls for it as the window.

import { useEffect, useRef } from 'preact/hooks';
import { APP_BRIDGE_PROTOCOL, APP_METHODS, APP_TOOLS } from '../../shared/blocks/app-bridge.ts';
import { parseFrame, toolError, toolResult, type BridgeFrame, type BridgeResult } from '../blocks/app-host.ts';
import { hostContext } from '../blocks/app-tools.ts';
import { theme } from '../blocks/host.ts';
import { errorText, rpc } from '../lib/rpc.ts';
import { watchFrameClicks } from './frame-click.ts';

export interface PageFrameProps {
  src: string;
  /** What a screen reader calls it. */
  title: string;
  /** `on`: wf.on('state', fn) in the view, for a value that somebody else wrote; the answer ends it. Absent: the view hears of none. */
  state: { get(): unknown; set(state: unknown): unknown; on?(tell: (state: unknown) => void): () => void };
  /** What carries its calls and events; absent: the pages' own connection. A look brings its own (ui/plugins/look-page.tsx). */
  line?: Pick<typeof rpc.page, 'call' | 'on'>;
  /** wf.call: a method of the plugin's own code. The view names the method, never the plugin. Absent: a page, which has no code. */
  call?(name: string, input: unknown): Promise<unknown>;
  /** wf.settings: what the person set for the plugin, without its keys. Absent: a page, which has no settings. */
  settings?(): Promise<unknown>;
  /** `clicked`: the person has just clicked in the view. Rejects with why it could not; the view gets that text. */
  openLink(url: string, clicked: boolean): Promise<void>;
  /** The first script error of a load. Without it the view keeps its errors to itself. */
  onError?(error: string): void;
  /** The view's helper is up: its document runs. */
  onReady?(): void;
  /** Each load of the frame, also one the view started itself. */
  onLoad?(): void;
}

const NO_CODE = 'wf.call runs a method of a plugin\'s own code, and a page has none. A plugin with a dashboard and a plugin.ts has both.';
const NO_SETTINGS = 'wf.settings gives what "settings" in a plugin.json asks the person for, and a page has none. A plugin with a dashboard has both.';

export function PageFrame(props: PageFrameProps) {
  const ref = useRef<HTMLIFrameElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const currentTheme = theme.value;

  useEffect(() => {
    const frame = ref.current;
    if (!frame) return undefined;
    const offs = new Map<string, () => void>();
    const clicks = watchFrameClicks();
    let reported = false;
    const post = (message: Record<string, unknown>) => frame.contentWindow?.postMessage({ jsonrpc: '2.0', ...message }, '*');
    const line = latest.current.line ?? rpc.page;
    const tool = async (tool: unknown, args: Record<string, unknown>): Promise<BridgeResult> => {
      switch (tool) {
        case APP_TOOLS.rpc: return toolResult({ result: await line.call(String(args.method), args.params ?? undefined) });
        case APP_TOOLS.listen: {
          const event = String(args.event);
          if (!offs.has(event)) offs.set(event, line.on(event, (data) => post({ method: `event/${event}`, params: data })));
          return toolResult({ ok: true });
        }
        case APP_TOOLS.call: {
          const { call } = latest.current;
          if (!call) return toolError(NO_CODE);
          return toolResult({ result: await call(String(args.name), args.input ?? undefined) });
        }
        case APP_TOOLS.settings: {
          const { settings } = latest.current;
          return settings ? toolResult({ settings: await settings() }) : toolError(NO_SETTINGS);
        }
        case APP_TOOLS.stateGet: return toolResult({ state: await latest.current.state.get() });
        case APP_TOOLS.stateSet: await latest.current.state.set(args.state ?? null); return toolResult({ ok: true });
        default: return toolError(`${String(tool)} belongs to mini-tools in a chat.`);
      }
    };
    const handle = async (msg: BridgeFrame, clicked: boolean): Promise<BridgeResult | undefined> => {
      switch (msg.method) {
        case APP_METHODS.initialize: return {
          protocolVersion: APP_BRIDGE_PROTOCOL,
          hostContext: hostContext('fullscreen', frame),
          hostCapabilities: { openLinks: {}, serverTools: {}, ...(latest.current.onError ? { errors: {} } : {}) },
        };
        case APP_METHODS.initialized: latest.current.onReady?.(); return undefined;
        case APP_METHODS.scriptError:
          if (!reported) { reported = true; latest.current.onError?.(String(msg.params.error)); }
          return undefined;
        case APP_METHODS.toolsCall: return tool(msg.params.name, (msg.params.arguments ?? {}) as Record<string, unknown>);
        case 'ui/open-link': await latest.current.openLink(String(msg.params.url), clicked); return {};
        case APP_METHODS.displayMode: return { mode: 'fullscreen' };
        default: return msg.id === undefined ? undefined : toolError(`${msg.method} is not available in a page.`);
      }
    };
    const onMessage = (event: MessageEvent) => {
      if (!frame.contentWindow || event.source !== frame.contentWindow) return; // only our frame
      const msg = parseFrame(event.data);
      if (!msg) return;
      handle(msg, clicks.clicked(event)).then(
        (result) => { if (msg.id !== undefined) post({ id: msg.id, result: result ?? {} }); },
        (error: unknown) => { if (msg.id !== undefined) post({ id: msg.id, result: toolError(errorText(error)) }); },
      );
    };
    window.addEventListener('message', onMessage);
    const still = latest.current.state.on?.((state) => post({ method: 'state', params: state }));
    return () => { window.removeEventListener('message', onMessage); still?.(); clicks.stop(); for (const off of offs.values()) off(); };
  }, [props.src]);

  useEffect(() => {
    ref.current?.contentWindow?.postMessage({ jsonrpc: '2.0', method: APP_METHODS.hostContextChanged, params: hostContext('fullscreen', ref.current) }, '*');
  }, [currentTheme]);

  return (
    <iframe
      ref={ref}
      class="pane-page-frame"
      src={props.src}
      title={props.title}
      sandbox="allow-scripts allow-forms"
      referrerpolicy="no-referrer"
      onLoad={() => latest.current.onLoad?.()}
    />
  );
}
