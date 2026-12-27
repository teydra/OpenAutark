// A device that was let in asks for the list (My ID, joining), as the desktop's runtime/person/join/again.ts: it never got it, or this phone
// was off when it came in. It has proved its key, and no more is needed: what it gets is what a line would bring it. It takes no place and
// rings nowhere. Looked at first, counted then: only a request that holds draws from what its key may ask.
// Owns: who gets an answer here, and how often. Never: the list (Speaker), places and digits (Desk).
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Json;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Map;
import java.util.function.Consumer;
import java.util.function.Supplier;

final class Again {
    /** First words of devices that say they were let in, all of them together. */
    static final int LOOKS_A_MINUTE = 600;
    /** Of one key, and only those it signed itself. */
    static final int AGAIN_A_MINUTE = 30;
    /** Ways that brought nobody in; each costs up to 64 signatures. */
    static final int WAYS_A_MINUTE = 10;

    private final Speaker speaker;
    private final Supplier<Look> store;
    private final Supplier<Notes.Card> card;
    private final Timers timers;
    private final Rate rate;
    /** A device that was let in while this phone was off stands in the list now. */
    private final Consumer<String> met;
    /** Lines waiting for a way, or draining their final list. Their previous owner no longer tracks them. */
    private final Map<SealedTalk, Object> waiting = new HashMap<>();
    private boolean stopped;

    Again(Speaker speaker, Supplier<Look> store, Supplier<Notes.Card> card, Timers timers, Rate rate, Consumer<String> met) {
        this.speaker = speaker;
        this.store = store;
        this.card = card;
        this.timers = timers;
        this.rate = rate;
        this.met = met;
    }

    /** The other side ends it once it has the list; it is not waited for longer than that. */
    void endLater(SealedTalk talk) {
        if (stopped) { talk.end(JoinWords.UNAVAILABLE); return; }
        until(talk, JoinWords.DONE);
        talk.hear(new SealedTalk.Ear() {
            @Override public void word(Map<String, Object> word) { }
            @Override public void end(String code) { clear(talk); }
        });
    }

    private void until(SealedTalk talk, String why) {
        waiting.put(talk, timers.set(() -> {
            waiting.remove(talk);
            talk.end(why);
        }, JoinWords.JOIN_MS));
    }

    private void clear(SealedTalk talk) {
        Object timer = waiting.remove(talk);
        if (timer != null) timers.clear(timer);
    }

    void stop() {
        stopped = true;
        for (SealedTalk talk : new ArrayList<>(waiting.keySet())) {
            clear(talk);
            talk.end(JoinWords.UNAVAILABLE);
        }
    }

    void hear(SealedTalk talk, Object asked, String e) {
        Look look = store.get();
        Map<?, ?> by = asked instanceof Map ? (Map<?, ?>) asked : Json.map();
        Object key = by.get("key"), sig = by.get("sig");
        if (look.me == null || look.root == null || !Keys.isKey(key) || !Keys.isSig(sig) || !rate.take("looks", LOOKS_A_MINUTE)
            || !Keys.signedBy(Signatures::fits, (String) key, JoinWords.againText(look.root, look.me, (String) key, e), (String) sig)
            || !rate.take("again " + key, AGAIN_A_MINUTE)) { talk.end(JoinWords.UNAVAILABLE); return; }
        Taking.Given known = speaker.give((String) key);
        if (known == null) { shows(talk, (String) key); return; }
        say(talk, known);
        endLater(talk);
    }

    /** Sealed also when nothing is known of it: the server cannot say that in this phone's name. */
    private void say(SealedTalk talk, Taking.Given given) {
        if (given == null) talk.say(Json.map("t", "unknown"));
        else if (given.list != null) talk.say(Json.map("t", "list", "list", Line.maps(given.list), "card", card.get().map()));
        else talk.say(Json.map("t", "notice", "notice", Line.map(given.notice)));
    }

    /** It may show the way it was let in, once. */
    private void shows(SealedTalk talk, String key) {
        talk.expect(JoinWords.WAY);
        until(talk, JoinWords.TIMEOUT);
        talk.hear(new SealedTalk.Ear() {
            @Override public void word(Map<String, Object> word) {
                clear(talk);
                if (!"way".equals(word.get("t")) || stopped || !rate.free("way", WAYS_A_MINUTE)) { talk.end(JoinWords.UNAVAILABLE); return; }
                Taking.Given given = speaker.meet(key, word.get("way"));
                boolean in = given != null && given.list != null;
                if (!in) rate.take("way", WAYS_A_MINUTE);
                say(talk, given);
                endLater(talk);
                if (in) met.accept(key);
            }
            @Override public void end(String code) { clear(talk); }
        });
        say(talk, null);
    }
}
