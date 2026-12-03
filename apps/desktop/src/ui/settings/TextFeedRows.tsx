// Settings › Models, "AI texts": read-only – whether the app's prompts and skill texts follow GitHub, when it last looked, why a
// look failed, and which newer texts (path, version) are in force. Nothing here changes anything: no switch, no button, no editor;
// the company's and agents' own texts stay where they are.
// Owns: these rows. Never: shows a text's content, or writes (rpc texts.status only reads).

import type { TextFeedStatus } from '../../shared/model/text-feed.ts';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { Group, Note, Row, useAsync } from './controls.tsx';

const when = (at: number | undefined): string => (at === undefined ? 'not yet' : new Date(at).toLocaleString());

/** One short line about the last look, from what the runtime reports. */
export function feedLine(status: TextFeedStatus): string {
  if (!status.active) return 'Not checking – this app uses the texts it ships';
  if (status.running) return 'Checking now…';
  if (status.error) return `Last check ${when(status.checkedAt)} did not work: ${status.error}. The texts in use stay as they are.`;
  return status.checkedAt === undefined ? 'Checks soon after start' : `Last check ${when(status.checkedAt)}, up to date`;
}

export function TextFeedRows() {
  const status = useAsync<TextFeedStatus | undefined>(() => (can('texts.status') ? rpc.call('texts.status') : Promise.resolve(undefined)), []);
  const data = status.data;
  if (!data) return null;
  return (
    <Group title="AI texts" id="settings-ai-texts">
      <Row label="Updates from GitHub" hint="The app's built-in prompts and skill texts follow the project on GitHub; only checked, newer texts are taken. Your own and your agents' texts always come first.">
        <Note tone={data.error ? 'error' : 'muted'}>{feedLine(data)}</Note>
      </Row>
      <Row label="Newer texts in use" hint={`${data.shipped} texts ship with this app.`} stack={data.feed.length > 0}>
        {data.feed.length === 0
          ? <Note>None – the built-in ones are current.</Note>
          : <div>{data.feed.map((item) => <div key={item.path}><Note>{item.path} · version {item.v}</Note></div>)}</div>}
      </Row>
    </Group>
  );
}
