// Owns: which words of a Deepgram Flux line belong to which piece of the ear. Flux cuts turns of its own and tells a turn's words again
// with each message, each with the time its sound ended; the ear cuts pieces. The PC's twin: DeepgramPieces in runtime/voice/live-deepgram.ts.
// Never: the connection (MoonLine), or keeps words longer than the open piece needs them.
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.relay.Json;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TreeMap;
import java.util.TreeSet;

final class FluxPieces {
    /** The line hears 24 kHz. */
    private static final int PER_MS = 24;
    /** A turn this long over is told no more. */
    private static final double KEEP_MS = 60_000;

    private static final class Word {
        final String text;
        final double end;
        Word(String text, double end) { this.text = text; this.end = end; }
    }

    // ---- all under this: the sound is sent on one thread, the words come on another ----
    private final List<String> words = new ArrayList<>();
    /** The ms of sound sent, and where on that clock each piece ended. */
    private double sent;
    private final List<Double> ends = new ArrayList<>();
    private final TreeMap<Long, List<Word>> turns = new TreeMap<>();

    synchronized void sound(int samples) { sent += (double) samples / PER_MS; }

    synchronized void end() { ends.add(sent); }

    /** All words of piece n so far. */
    synchronized String words(int n) { return n < words.size() ? words.get(n) : ""; }

    /** One message of Flux: the pieces whose words changed; null when the line cannot be trusted any more. */
    synchronized List<Integer> heard(Map<String, Object> message) {
        List<Integer> fresh = new ArrayList<>();
        String type = Json.str(message, "type");
        if (type != null && type.toLowerCase(Locale.ROOT).contains("error")) return null;
        long turn = Json.num(message, "turn_index", -1);
        if (!"TurnInfo".equals(type) || turn < 0 || !(message.get("words") instanceof List)) return fresh;
        double until = seconds(message.get("audio_window_end"), sent / 1000);
        List<Word> now = new ArrayList<>();
        for (Object one : (List<?>) message.get("words")) {
            Object text = one instanceof Map ? ((Map<?, ?>) one).get("word") : null;
            if (text instanceof String) now.add(new Word((String) text, seconds(((Map<?, ?>) one).get("end"), until) * 1000));
        }
        TreeSet<Integer> touched = new TreeSet<>();
        List<Word> before = turns.put(turn, now);
        if (before != null) for (Word word : before) touched.add(piece(word));
        for (Word word : now) touched.add(piece(word));
        for (int n : touched) {
            StringBuilder all = new StringBuilder();
            for (List<Word> told : turns.values()) for (Word word : told) if (piece(word) == n) all.append(all.length() == 0 ? "" : " ").append(word.text);
            while (words.size() <= n) words.add("");
            if (all.toString().equals(words.get(n))) continue;
            words.set(n, all.toString());
            fresh.add(n);
        }
        double done = Math.min(sent - KEEP_MS, ends.isEmpty() ? 0 : ends.get(ends.size() - 1)); // a piece still open is told again whole, however long it gets
        turns.entrySet().removeIf(one -> one.getKey() != turn && (one.getValue().isEmpty() ? 0 : one.getValue().get(one.getValue().size() - 1).end) < done);
        return fresh;
    }

    private int piece(Word word) {
        for (int i = 0; i < ends.size(); i++) if (word.end <= ends.get(i)) return i;
        return ends.size();
    }

    private static double seconds(Object value, double otherwise) { return value instanceof Number ? ((Number) value).doubleValue() : otherwise; }
}
