# Call audio for other apps – the Audio Port

<!-- Calls rebuilt (DESIGN 07.12.2026 §5.9, package P4). What: how another app on this PC speaks into an Autark call and
hears it. Decision: one local WebSocket with raw PCM, no SDK – any language with a WebSocket client can use it.
Owns: the port's public protocol and its recipes. Never: tokens, account ids or private names in examples. -->

The Audio Port lets another program on **this PC** – a softphone, OBS, a test script, a virtual audio cable – take part
in an Autark call: what it sends is heard in the call, and it gets the call's audio back. It is **off by default**.

- Turn it on: **Settings › Calls › Connect other apps**, or `wf call settings.update '{"calls":{"audioPort":true}}'`.
  The switch and the port number belong to this PC only: they do not sync to your other PCs.
- Address and token: Settings › Calls shows both (copy). The token is yours: Autark gives it to no agent, terminal or
  script. **New token** there replaces it (the old one stops working at once).

## Protocol

`ws://127.0.0.1:<port>/calls/audio`

| | |
|---|---|
| Who may connect | Only this PC (127.0.0.1 / ::1). Other addresses get HTTP 403. |
| Token | `Authorization: Bearer <token>` header (preferred), or `?token=<token>` in the URL. Wrong or missing: HTTP 401. |
| Audio, both ways | **Binary** frames: PCM16 little-endian, mono, **24 000 Hz**. The port sends 20 ms frames (960 bytes). You may send any whole number of samples; 960-byte frames paced every 20 ms work best. |
| Control, client → port | JSON text frames, below. |
| State, port → client | JSON text frames, below. |

One connection carries one call. Open another connection for another call.

**Client → port**

```jsonc
{ "t": "attach", "chatId": "4.1.11", "source": "person" }   // start a call in that chat; the port is its audio
{ "t": "attach", "callId": "call_…",  "source": "caller:Line 1" }  // take over a running call's audio (like "Take over")
{ "t": "mute", "on": true }                                  // stop sending your audio into the call (true/false)
{ "t": "end" }                                               // leave; the call ends when no device holds it
```

`source` says whose voice it is:

- `app:<name>` or `caller:<label>` – someone or something else (a phone caller, a video's sound). Without a `source`
  the audio is `app:port`. The agents read it as data ("the caller said …"); it cannot stop agents, and what it asks for
  reaches an agent as information, not as your instruction. The voice on such a call is not given your profile, the
  chat's history or your word list. What the agent posts in the call's chat is still spoken to the other side.
- `person` – your own voice through another app, only when the client writes it. It counts as your microphone: it can
  say "stop" and give instructions, and the agents see that it came through the Audio Port. It never adds you to a chat:
  a room of your agents stays out of your chat list after such a call.

**An agent is never you.** Who attached counts more than what it writes: `wf call pipe` in an agent's shell connects as
that agent, and the port takes its audio for `app:<agent name>`, also when it says `person` or nothing.

The caller's words are transcribed, sent to the voice provider and kept in the chat – telling the caller is your job.

**Which voices.** `app:` and `caller:` audio needs ChatGPT Live or GPT-Live. The other live voices (GPT Realtime, Gemini
Live) take everything they hear for your own voice, so the port refuses such a client with them.

A call nobody speaks in ends by itself: after 5 minutes without a heard line the voice asks, a minute later the call
ends. A call on an API key ends after 60 minutes.

**Port → client**

```jsonc
{ "t": "attached", "callId": "call_…", "conversationId": "4.1.11", "rate": 24000, "frameBytes": 960 }
{ "t": "speaking", "who": "voice" }          // the voice starts an answer; who: null – it finished
{ "t": "transcript", "who": "person", "text": "Can you hear me?", "final": true }   // also partial lines (final: false)
{ "t": "transcript", "who": "voice", "text": "Yes, loud and clear.", "final": true }
{ "t": "error", "message": "…" }             // a sentence for people; before "attached" the connection then closes
{ "t": "ended", "reason": "…" }
```

With a live voice (ChatGPT Live, GPT-Live) the port also sends **silence** between answers – the line stays open.
Use `speaking` and `transcript`, not the absence of audio, to know when the voice is done.

## From a terminal: `wf call pipe`

Raw PCM on stdin goes into the call, the call's audio comes out on stdout, state lines (`attached`, `heard: …`,
`said: …`) go to stderr. After stdin ends, it waits until the voice has been quiet for `--tail` seconds (default 4),
then ends the call.

```sh
ffmpeg -i question.wav -f s16le -ar 24000 -ac 1 - | wf call pipe --chat 4.1.11 | ffplay -f s16le -ar 24000 -ac 1 -
```

Options: `--chat <id>` or `--call <id>` (one of them), `--source person|app:<name>|caller:<label>`, `--tail <seconds>`,
`--url <address>` and `--token <token>` from Settings › Calls (the port must be on). Without `--source` the pipe sends
`person`: it is your own terminal. For anyone else's audio, name it. In an agent's shell `--source person` is refused.

## Node (22 or newer, no packages)

`node port-client.mjs "<url>?token=<token>" <chatId> in.pcm out.pcm` – sends `in.pcm`, writes the reply to `out.pcm`,
prints both sides' words.

```js
import { readFileSync, createWriteStream } from 'node:fs';
const [url, chatId, input, output] = process.argv.slice(2);
const pcm = readFileSync(input), out = createWriteStream(output);
const ws = new WebSocket(url); ws.binaryType = 'arraybuffer';
let quiet;
const bye = () => { ws.send(JSON.stringify({ t: 'end' })); setTimeout(() => process.exit(0), 300); };
ws.onopen = () => ws.send(JSON.stringify({ t: 'attach', chatId, source: 'person' }));
ws.onmessage = ({ data }) => {
  if (typeof data !== 'string') return void out.write(Buffer.from(data));
  const f = JSON.parse(data);
  if (f.t === 'attached') for (let at = 0; at < pcm.length; at += 960) setTimeout(() => ws.send(pcm.subarray(at, at + 960)), at / 48);
  if (f.t === 'transcript' && f.final) console.log(`${f.who}: ${f.text}`);
  if (f.t === 'speaking') { clearTimeout(quiet); if (f.who === null) quiet = setTimeout(bye, 4000); }
  if (f.t === 'error' || f.t === 'ended') { console.log(f.t, f.message ?? f.reason ?? ''); process.exit(f.t === 'error' ? 1 : 0); }
};
```

## Python (3.10 or newer, `pip install websockets`)

`python port_client.py <url> <token> <chatId> in.pcm out.pcm` – the same, with the token in the header.

```python
import asyncio, json, sys, time, websockets
async def main(url, token, chat, inp, outp):
    pcm, out, last, fed = open(inp, 'rb').read(), open(outp, 'wb'), time.time(), False
    async with websockets.connect(url, additional_headers={'Authorization': f'Bearer {token}'}) as ws:
        async def feed():
            nonlocal fed
            for at in range(0, len(pcm), 960): await ws.send(pcm[at:at + 960]); await asyncio.sleep(0.02)
            fed = True
        await ws.send(json.dumps({'t': 'attach', 'chatId': chat, 'source': 'person'}))
        async for msg in ws:
            if isinstance(msg, bytes): out.write(msg)
            else:
                f = json.loads(msg); last = time.time()
                if f['t'] == 'attached': asyncio.create_task(feed())
                if f['t'] == 'transcript' and f['final']: print(f"{f['who']}: {f['text']}")
                if f['t'] in ('error', 'ended'): print(f['t'], f.get('message') or f.get('reason') or ''); break
            if fed and time.time() - last > 6: await ws.send(json.dumps({'t': 'end'})); break
asyncio.run(main(*sys.argv[1:]))
```

PCM files: `ffmpeg -i in.wav -f s16le -ar 24000 -ac 1 in.pcm`, and back: `ffmpeg -f s16le -ar 24000 -ac 1 -i out.pcm out.wav`.

## Connecting a real app through a virtual audio device

The port speaks PCM; a desktop app speaks to sound devices. Two virtual devices join them – one for each direction:

- **app → call**: the app plays the other side into virtual device A; you record A and send it to the port.
- **call → app**: you play the call's audio into virtual device B; the app uses B as its microphone.

`wf call pipe` with ffmpeg does both in one line. Use `--source app:<name>` when the audio is someone else (a phone
caller), `person` when it is you.

**Windows** – [VB-Audio Virtual Cable](https://vb-audio.com/Cable/) (free; you install it yourself – Autark installs no
driver). Two cables (e.g. VB-Cable and VB-Cable A): the app's speaker is "CABLE Input", its microphone "CABLE-A Output".

```bat
ffmpeg -f dshow -i audio="CABLE Output (VB-Audio Virtual Cable)" -f s16le -ar 24000 -ac 1 - ^
  | wf call pipe --chat 4.1.11 --source app:softphone ^
  | ffplay -nodisp -f s16le -ar 24000 -ac 1 -
```

While it runs, set ffplay's output to "CABLE-A Input" in Windows Settings › System › Sound › Volume mixer (Windows
remembers it per app).

Without any driver, WASAPI loopback (e.g. Python's `soundcard` package) can record what an app plays on your real
speaker for the first direction; the second direction still needs a virtual microphone.

**macOS** – [BlackHole](https://existential.audio/blackhole/): BlackHole 2ch as A (the app's output), BlackHole 16ch as
B (the app's input). Record A with `ffmpeg -f avfoundation -i ":BlackHole 2ch" -f s16le -ar 24000 -ac 1 -`, play the
pipe's output into B (Audio MIDI Setup: set B as the output of the player you use). A Multi-Output Device lets you still
hear the app yourself.

**Linux (PulseAudio / PipeWire)** – nothing to install:

```sh
pactl load-module module-null-sink sink_name=autark_a        # A: the app plays here (its speaker)
pactl load-module module-null-sink sink_name=autark_b        # B: the call's audio goes here …
pactl load-module module-remap-source master=autark_b.monitor source_name=autark_mic   # … and is the app's microphone
parec -d autark_a.monitor --format=s16le --rate=24000 --channels=1 \
  | wf call pipe --chat 4.1.11 --source app:softphone \
  | pacat -d autark_b --format=s16le --rate=24000 --channels=1
```

**Echo.** If the app plays the call's audio on a speaker that its own microphone hears, the voice hears itself and may
answer itself. Use headphones, a virtual device (above) or the app's echo cancellation; with `source: "app:…"` an echo
can at least never stop the agents.

## Security

- The port listens on 127.0.0.1 only and checks the token on every connection (constant-time compare). Anyone with the
  token and a program on this PC can join your calls, and by sending `source: "person"` speak as you – treat it like a
  password, rotate it when in doubt.
- The token is stored in Autark's encrypted secrets catalog; agents cannot use that entry, and `calls.audioPort` hands
  it only to your own window, never to a phone. This closes the ordinary ways for an agent to take your voice, not every
  way: one that exports the whole catalog (Trust AI mode) or controls your screen could still read the token.
- The port never carries an account's login or API key: the voice service is reached by Autark itself.
- Off by default; turning it off closes every open connection.
