// The live line (task 3.1.71): the words of a sentence while it is spoken, straight from this phone to OpenAI's realtime transcription with
// the plan login the phone hears with anyway (PlanHearing.line), so also without the PC. OpenAI documents it for API keys only and may
// close it any day: the ear reads the sentence itself then (MoonEar). The PC's twin: runtime/voice/live-hearing.ts and main/moon-line.ts.
// 18.1.15: a line at Deepgram (Flux) comes first where the PC gives a pass for one; when it ends, the next dial takes the plan's.
// Owns: the connection of one open ear, dialling again, and which words belong to which piece. Pure Java.
// Never: sees the login, keeps or logs sound or words, or blocks the microphone's thread.
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.WebSocketClient;
import java.io.IOException;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

final class MoonLine implements MoonEar.Line {
    /** Dials Deepgram, or with the phone's login and says hello(); blocks. */
    interface Dial { Open dial(WebSocketClient.Listener listener) throws PlanHearing.Missed, InterruptedException; }

    /** A dialled line. `lost`: it is Flux, and this is called when it ended by itself; null: the plan's. */
    static final class Open {
        final WebSocketClient socket;
        final Runnable lost;
        Open(WebSocketClient socket, Runnable lost) { this.socket = socket; this.lost = lost; }
    }

    static final String URL = "wss://api.openai.com/v1/realtime?intent=transcription";
    private static final String MODEL = "gpt-live-transcribe";
    private static final long READY_MS = 8000, AGAIN_MS = 10_000;
    /** While nobody speaks a ping goes out this often; a line that answered none of them this long is dead (a phone changes its network). */
    private static final long PING_MS = 15_000, SILENT_MS = 40_000;
    /** In the queue: a piece ends here. */
    private static final short[] END = new short[0];
    /** 40 ms at 16 kHz: Flux ends a line that gets no sound. */
    private static final List<short[]> SILENCE = List.of(new short[640]);

    private final Dial dial;
    private final Object lock = new Object();
    private final Thread worker = new Thread(this::work, "autark-moon-line");
    private MoonEar ear;
    // ---- under lock ----
    private final ArrayDeque<short[]> out = new ArrayDeque<>();
    private One one;
    private boolean closed;

    MoonLine(Dial dial) {
        this.dial = dial;
        worker.setDaemon(true);
    }

    /** The first message: what is sent, who hears it, and that the ear decides where a piece ends. */
    static String hello(String language) {
        Map<String, Object> hears = Json.map("model", MODEL, "delay", "minimal");
        if (language != null && !language.isEmpty()) hears.put("language", language);
        Map<String, Object> input = Json.map("format", Json.map("type", "audio/pcm", "rate", 24_000), "transcription", hears, "turn_detection", null);
        return Json.write(Json.map("type", "session.update", "session", Json.map("type", "transcription", "audio", Json.map("input", input))));
    }

    // ---- MoonEar.Line: none of these blocks ----

    @Override public void open(MoonEar ear) {
        this.ear = ear;
        worker.start();
    }

    @Override public boolean up() { synchronized (lock) { return one != null && one.up && !one.gone; } }

    @Override public void sound(short[] samples) { put(samples); }

    @Override public void end() { put(END); }

    @Override public void dead() { synchronized (lock) { if (one != null) one.gone = true; lock.notifyAll(); } }

    @Override public void close() {
        WebSocketClient socket;
        synchronized (lock) {
            closed = true;
            socket = one == null ? null : one.socket;
            lock.notifyAll();
        }
        if (socket != null) socket.close(); // a send that hangs on a dead network ends with it
    }

    private void put(short[] samples) {
        synchronized (lock) {
            if (!up()) return;
            out.add(samples);
            lock.notifyAll();
        }
    }

    // ---- the line's own thread ----

    private void work() {
        try {
            while (true) {
                One now = new One();
                long began = clock();
                synchronized (lock) {
                    if (closed) return;
                    one = now;
                }
                try { talk(now); } catch (PlanHearing.Missed | IOException | RuntimeException lost) { /* the ear reads the sentence itself, and the next one is dialled below */ }
                WebSocketClient socket;
                boolean itself;
                synchronized (lock) {
                    now.gone = true;
                    out.clear();
                    socket = now.socket;
                    itself = !closed;
                }
                if (socket != null) socket.close();
                if (itself && now.lost != null) now.lost.run();
                ear.lost();
                synchronized (lock) {
                    for (long left; !closed && (left = began + AGAIN_MS - clock()) > 0;) lock.wait(left);
                }
            }
        } catch (InterruptedException over) { /* nobody listens any more */ }
    }

    /** Dials and sends what the ear gives, until the line is over. */
    private void talk(One now) throws PlanHearing.Missed, IOException, InterruptedException {
        Open open = dial.dial(now);
        WebSocketClient socket = open.socket;
        boolean flux = open.lost != null;
        synchronized (lock) {
            now.socket = socket;
            now.lost = open.lost;
            for (long until = clock() + READY_MS, left; !closed && !now.gone && !now.up && (left = until - clock()) > 0;) lock.wait(left);
            if (!now.up) return;
        }
        while (true) {
            List<short[]> sounds = new ArrayList<>();
            boolean ends = false;
            synchronized (lock) {
                if (out.isEmpty() && !closed && !now.gone) lock.wait(PING_MS);
                if (closed || now.gone) return;
                while (!out.isEmpty() && !ends) {
                    short[] next = out.remove();
                    if (next == END) ends = true; else sounds.add(next);
                }
            }
            if (flux) {
                if (sounds.isEmpty() && !ends) sounds = SILENCE;
                if (!sounds.isEmpty()) {
                    byte[] bytes = pcm(sounds);
                    now.pieces.sound(bytes.length / 2); // before it goes out: its words may be back at once
                    socket.sendBinary(bytes);
                }
                if (ends) now.pieces.end();
                if (ends || sounds != SILENCE) continue;
            }
            else if (!sounds.isEmpty()) socket.sendText(Json.write(Json.map("type", "input_audio_buffer.append", "audio", Crypto.b64urlStd(pcm(sounds)))));
            if (ends) socket.sendText("{\"type\":\"input_audio_buffer.commit\"}");
            if (ends || !sounds.isEmpty() && sounds != SILENCE) continue;
            if (System.currentTimeMillis() - socket.lastFrameAt() > SILENT_MS) return;
            socket.ping();
        }
    }

    /** 16 kHz to PCM16 at 24 kHz, what the line hears. */
    static byte[] pcm(List<short[]> sounds) {
        int length = 0, at = 0;
        for (short[] from : sounds) length += from.length * 3 / 2;
        byte[] bytes = new byte[length * 2];
        for (short[] from : sounds) {
            for (int i = 0, n = from.length * 3 / 2; i < n; i++) { // the samples lie at 0, 2/3, 4/3, 2 ... of the old ones
                int k = i * 2 / 3, rest = i * 2 % 3, next = k + 1 < from.length ? from[k + 1] : from[k];
                int value = (from[k] * (3 - rest) + next * rest) / 3;
                bytes[at++] = (byte) value;
                bytes[at++] = (byte) (value >> 8);
            }
        }
        return bytes;
    }

    private static long clock() { return System.nanoTime() / 1_000_000; }

    /** One connection. Its messages come on the socket's reader thread. */
    private final class One implements WebSocketClient.Listener {
        // ---- under lock ----
        WebSocketClient socket;
        Runnable lost;
        boolean up, gone;
        /** Flux's words; the plan's line names its pieces itself. */
        final FluxPieces pieces = new FluxPieces();
        // ---- the reader's ----
        private final List<String> items = new ArrayList<>();
        private final List<String> words = new ArrayList<>();
        private int committed;

        @Override public void text(String text) {
            Map<String, Object> message;
            try { message = Json.object(text); } catch (IllegalArgumentException notJson) { return; }
            String type = Json.str(message, "type"), item = Json.str(message, "item_id");
            if (type == null) return;
            if ("session.updated".equals(type) || "Connected".equals(type)) synchronized (lock) { up = true; lock.notifyAll(); }
            else if ("error".equals(type)) end();
            else if ("TurnInfo".equals(type) || type.contains("Error")) {
                List<Integer> fresh = pieces.heard(message);
                if (fresh == null) { end(); return; }
                synchronized (lock) { if (gone || closed) return; }
                for (int n : fresh) ear.heard(n, pieces.words(n));
            }
            else if ("input_audio_buffer.committed".equals(type)) { if (place(item) != committed++) end(); } // the pieces keep the order they were sent in
            else if (type.endsWith("input_audio_transcription.delta")) {
                String delta = Json.str(message, "delta");
                if (delta == null) return;
                int n = place(item);
                words.set(n, words.get(n) + delta);
                synchronized (lock) { if (gone || closed) return; }
                ear.heard(n, words.get(n));
            }
        }

        @Override public void binary(byte[] data) { /* it sends none */ }

        @Override public void closed(String reason) { end(); }

        private int place(String item) {
            int at = items.indexOf(item);
            if (at >= 0) return at;
            items.add(item);
            words.add("");
            return items.size() - 1;
        }

        private void end() { synchronized (lock) { gone = true; lock.notifyAll(); } }
    }
}
