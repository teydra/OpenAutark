// Owns: what carries a pairing (29.12.2026), as the PC's shared/link/typed/paths.ts: the relays and the home network at once, for the
// root it began on and the talks that began under it. Whatever is said goes both ways, and the first `got` counts; what came both ways
// is handed on once. On Due's thread.
// Never: a step of the ceremony, sockets.
package com.teydralab.autark.android.relay.find;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Consumer;

final class Paths implements Rules.Carrier {
    /** Where a pairing can run. */
    interface Ground {
        /** `known`: strangers have this root too. `takes`: the kinds of message `heard` gets, each message once. */
        Way open(Roots.Meeting at, boolean known, Collection<String> takes, Consumer<Map<String, Object>> heard);
    }

    /** One root on one ground. */
    interface Way {
        void send(Map<String, Object> body);
        void close();
    }

    interface Heard { void heard(Map<String, Object> message, boolean home); }

    /** Words of a talk that are remembered, to know the same one from the other side. A whole talk has six. */
    private static final int MOST_WORDS = 16;
    /** How long the other side may take to say `got` after a word went out for the last time. */
    private static final long LAST_MS = 10_000;

    private final Due due;
    private final Ground[] grounds;
    private final Way[] began;
    private final Set<Talk> talks = new LinkedHashSet<>();
    private Runnable over;

    /** `takes`: who lets others in hears `ask`, who wants in hears `take`. `known`: it begins on a number, which strangers have too. */
    Paths(Due due, Ground internet, Ground home, Roots.Meeting at, boolean known, String takes, Heard heard) {
        this.due = due;
        grounds = new Ground[] {internet, home};
        began = new Way[grounds.length];
        for (int i = 0; i < grounds.length; i++) {
            boolean isHome = i == 1;
            began[i] = grounds[i].open(at, known, Collections.singleton(takes), message -> heard.heard(message, isHome));
        }
    }

    @Override public void send(Map<String, Object> body) { for (Way way : began) way.send(body); }

    @Override public Rules.Line talk(Roots.Meeting at, Rules.Ear ear) { return new Talk(at, ear); }

    private final class Talk implements Rules.Line {
        final Way[] ways = new Way[grounds.length];
        final Words[] words = new Words[grounds.length];
        /** Each word's text -> the ways it came by. */
        final Map<String, Set<Integer>> came = new LinkedHashMap<>();
        /** doc -> what hears whether the other side has it. */
        final Map<String, Consumer<Boolean>> saying = new LinkedHashMap<>();
        final Timers timers = new Timers(due);
        boolean closed;

        Talk(Roots.Meeting at, Rules.Ear ear) {
            talks.add(this);
            for (int i = 0; i < ways.length; i++) {
                int lane = i;
                words[i] = new Words(due, body -> { if (!closed) ways[lane].send(body); }, (word, stored) -> {
                    if (isAgain(Strict.write(word), lane)) stored.run();
                    else ear.word(word, stored);
                });
                ways[i] = grounds[i].open(at, false, Arrays.asList("say", "got"), message -> {
                    if (closed) return;
                    if (message.get("t").equals("got")) { words[lane].got((String) message.get("doc")); return; }
                    ear.sign();
                    words[lane].piece(message);
                });
            }
        }

        /** The same word by the other way. By the same way once more it was said again, and that is for the reader. */
        private boolean isAgain(String text, int lane) {
            Set<Integer> lanes = came.get(text);
            if (lanes != null && lanes.add(lane)) return true;
            came.remove(text);
            came.put(text, new HashSet<>(Collections.singleton(lane)));
            if (came.size() > MOST_WORDS) came.remove(came.keySet().iterator().next());
            return false;
        }

        @Override public void say(Map<String, Object> word, Consumer<Boolean> said) {
            if (closed) { if (said != null) said.accept(false); return; }
            String doc = Words.doc();
            saying.put(doc, said != null ? said : yes -> {});
            // Each time it goes out, a relay takes a second for every further piece.
            long pieces = (Messages.writeWord(word).length - 1) / Messages.PIECE, all = LAST_MS + (Words.AGAIN_MS.length + 1) * pieces * Relays.EVERY_MS;
            for (long again : Words.AGAIN_MS) all += again;
            timers.after(all, () -> said(doc, false));
            for (Words one : words) one.say(doc, word, () -> said(doc, true));
        }

        private void said(String doc, boolean yes) {
            Consumer<Boolean> said = saying.remove(doc);
            if (said == null) return;
            for (Words one : words) one.drop(doc);
            said.accept(yes);
        }

        @Override public void close() {
            if (closed) return;
            closed = true;
            talks.remove(this);
            timers.clear();
            for (int i = 0; i < ways.length; i++) {
                words[i].close();
                ways[i].close();
            }
            List<Consumer<Boolean>> left = new ArrayList<>(saying.values());
            saying.clear();
            for (Consumer<Boolean> said : left) said.accept(false);
            if (over != null && talks.isEmpty()) over.run();
        }
    }

    /** Hears nobody new. A talk closes by itself a while after its last word, so that one can be sent again; then `over`. */
    void end(Runnable over) {
        if (this.over != null) return;
        this.over = over;
        for (Way way : began) way.close();
        if (talks.isEmpty()) over.run();
    }
}