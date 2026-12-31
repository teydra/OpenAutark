# Open API – read, control and extend Autark from any program

Autark has no special connector API. The app's own window talks to its runtime over one RPC
interface; that same interface is open to you. Everything the window can do, your script,
add-on app or another AI can do – with the same method names, the same params and the same
live events.

## The door

| What | Where |
| --- | --- |
| Port and token | `<data>/runtime.json` – `{"port": 47811, "token": "…", "pid": …}` |
| One call | `POST http://127.0.0.1:<port>/rpc` with `Authorization: Bearer <token>` |
| Live events | WebSocket `ws://127.0.0.1:<port>/ws` |
| All methods | the method `rpc.methods` |

`<data>` is the company's data folder: the app's own folder for the first company, `Autark
Companies/<id>` beside it for the others (`companies.list` names them). The runtime writes
`runtime.json` each time it starts, readable by your user only; the token and possibly the port
change with every start, so read the file each time rather than copying the token. Without a
valid token every call answers `401`.

The owner token works from this computer only. Phones and other PCs reach the app over their
own pairing (a join code), never with this token. The only things kept for the person's own
hands are the security setup and answering its requests (and, in Secure mode, what its
switches keep closed).

## Call a method

```sh
TOKEN=$(jq -r .token "$AUTARK_DATA/runtime.json"); PORT=$(jq -r .port "$AUTARK_DATA/runtime.json")
curl -s http://127.0.0.1:$PORT/rpc -H "Authorization: Bearer $TOKEN" \
  -d '{"id":1,"method":"chats.list"}'
# → {"id":1,"result":[{"id":"ch_…","title":"…", …}]}
```

PowerShell:

```powershell
$rt = Get-Content "$env:AUTARK_DATA\runtime.json" | ConvertFrom-Json   # or the data folder's path
Invoke-RestMethod "http://127.0.0.1:$($rt.port)/rpc" -Method Post -Headers @{ Authorization = "Bearer $($rt.token)" } `
  -Body '{"id":1,"method":"messages.send","params":{"conversationId":"ch_…","body":"Hello from my script"}}'
```

An error comes back as `{"id":1,"error":{"code":"…","message":"…"}}`.

## List what you can call

```sh
curl -s http://127.0.0.1:$PORT/rpc -H "Authorization: Bearer $TOKEN" \
  -d '{"id":1,"method":"rpc.methods","params":{"match":"tasks"}}'
```

Each entry has the method `name` and its `params` as JSON Schema – the same schema the app
checks every call against. `page: true` marks the calls a dashboard (see Plugins) and a view in `<data>/pages` have too,
`plugin: true` those a plugin's own code has (`autark.rpc`). Leave out `match` for all of them.

## Subscribe to events

Open the WebSocket, send the hello frame first, then subscribe to topics: `chats`, `tasks`,
`org`, `providers`, `system`, `chat:<chatId>`, `runs:<agentId>`.

```js
const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
ws.onopen = () => {
  ws.send(JSON.stringify({ protocol: 1, token, client: 'cli' }));
  ws.send(JSON.stringify({ id: 1, method: 'events.subscribe', params: { topics: ['chats', 'tasks'] } }));
};
ws.onmessage = (m) => console.log(JSON.parse(m.data)); // {"event":"message.created","data":{…}}
```

Calls work on the same socket: `{"id":2,"method":"…","params":{…}}` answers with `{"id":2,"result":…}`.

## From a shell: `wf`

Agents have the `wf` client on their PATH (`<data>/bin/wf`); it finds port and token itself.
`wf call chats.list`, `wf events chats tasks` (one JSON line per event), `wf help`.

## Plugins

A folder in `<data>/plugins` with an HTML file in it is a plugin, and its page is a dashboard in Autark on the PC, the phone
and in the browser. There is nothing to register; a saved change shows at once. Settings › Plugins lists them.

- The page is `dashboard.html`, else `index.html`. Autark builds it and the style sheets, scripts, fonts and pictures it
  names into one document of at most 8 MB. A script has to be one file, so a project with a build step names its result.
- `icon.svg` or `icon.png` (up to 64 KB) is its icon.
- `plugin.json` is optional, and so is each field; unknown ones are ignored:

| Field | Meaning |
| --- | --- |
| `title` | its name; else the page's `<title>`, else the folder's name |
| `about` | one line about it |
| `icon` | the name of one of the app's icons, or an SVG or PNG file in the folder |
| `dashboard` | the HTML file, when it is another one, such as `dist/index.html` |
| `internet` | `true`: the page may load from the web (not in Secure mode) |
| `devices` | `"pc"`: the dashboard is not for phones; `"phone"`: not for PCs. Without it, it shows on both |

In the page, `wf.rpc(method, params)` makes the calls marked `page: true` and `wf.listen(event, fn)` hears their changes. A
dashboard can read what is in Autark: every chat with its messages and files, tasks, calendar, team and notes. It changes none of
it and does not write as the person; one with `internet` could also send out what it reads. `wf.openChat(id)` and
`wf.openTask(id)` lead there, and `wf.state` keeps up to 256 KB. `plugins.list` tells in `problem` what is wrong with a plugin. A whole example and every call with its answer:
`apps/desktop/resources/skills/autark/plugins.md`.

## Change the app itself

Autark is open source: <https://github.com/teydra/OpenAutark>. The RPC methods live in
`apps/desktop/src/runtime/rpc/handlers/` (one file per area), their params in
`apps/desktop/src/shared/api/methods-*.ts`, the door in `apps/desktop/src/runtime/http/rpc.ts`
and `http/ws.ts`. `docs/map-areas/` maps the rest.

## Chat bridges

There is no built-in Telegram or other chat bridge. Build one on this API: read events from /ws and send messages with POST /rpc using the runtime.json token.

