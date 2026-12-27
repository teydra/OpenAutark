// A device that was let in already asks another one of its person for the list (My ID, joining), as the desktop's join/list-ask.ts. Two of
// them do: one that never got it, because the connection broke right after the digits (JoinRun), and one that the other may never have
// heard of, because that one was off when it came in and the device that let it in is gone (Introduce). The second shows its way.
// It proves its key by signing for this one request; the other one's word is sealed to the box that one signed, so the server can neither
// read nor write it, and a bare end says nothing about the list.
// Owns: this exchange as the asking side has it. Never: what is made of the list, when it is asked.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;

final class ListAsk {
    private ListAsk() {}

    /** UNKNOWN: it says itself that the key stands nowhere in its list. SILENT: nothing that could be believed. */
    enum Is { LIST, NOTICE, UNKNOWN, SILENT }

    static final class Answer {
        static final Answer SILENT = new Answer(Is.SILENT, null, null);
        static final Answer UNKNOWN = new Answer(Is.UNKNOWN, null, null);
        final Is is;
        /** The list or the notice, as it came. */
        final Object given;
        /** Null: it sent none. */
        final Notes.Card card;
        private Answer(Is is, Object given, Notes.Card card) { this.is = is; this.given = given; this.card = card; }

        static Answer list(Map<String, Object> word) { return new Answer(Is.LIST, word.get("list"), Notes.Card.of(word.get("card"))); }
        static Answer notice(Map<String, Object> word) { return new Answer(Is.NOTICE, word.get("notice"), null); }
    }

    /** Who asks. */
    static final class Me {
        final String key;
        /** Signs with the private half of `key`; base64url. */
        final java.util.function.Function<byte[], String> sign;
        /** The steps down to `key`. Null: a device that does not know it says so. */
        final List<Entry> way;
        Me(String key, java.util.function.Function<byte[], String> sign, List<Entry> way) { this.key = key; this.sign = sign; this.way = way; }
    }

    /** One outstanding list request, including the time before the line is handed over. */
    static final class Slot {
        private Asked waiting;
        void stop() { if (waiting != null) waiting.done(Answer.SILENT, JoinWords.CANCELLED); }
    }

    /** Asks the device `pub`, one of those that were met. `then` hears once. */
    static void ask(JoinFinds.Met met, String pub, Me me, Timers timers, Consumer<Answer> then) {
        ask(met, pub, me, timers, new Slot(), then);
    }

    static void ask(JoinFinds.Met met, String pub, Me me, Timers timers, Slot slot, Consumer<Answer> then) {
        Found.Device device = null;
        for (Found.Device one : met.found.devices) if (one.pub.equals(pub)) device = one;
        if (device == null) { then.accept(Answer.SILENT); return; }
        Asked asked = new Asked(me, timers, answer -> {
            slot.waiting = null;
            then.accept(answer);
        });
        slot.waiting = asked;
        try {
            JoinSeal.Opened keys = JoinSeal.open(device.box);
            String sig = me.sign.apply(Crypto.utf8(JoinWords.againText(met.found.root, pub, me.key, keys.e)));
            String c = SealedTalk.sealed(keys.cipher, Json.map("v", JoinWords.VERSION, "kind", JoinWords.KIND, "again", Json.map("key", me.key, "sig", sig)));
            met.way.ask(device.fp, new JoinRequest.First(keys.e, c, false), new JoinRequest.Reply() {
                @Override public void talk(JoinTalk talk) { asked.on(new SealedTalk(talk, keys.cipher)); }
                @Override public void no(String code, long wait) { asked.done(Answer.SILENT, JoinWords.UNAVAILABLE); }
            });
        } catch (RuntimeException broken) { // its box is none, or this phone may not sign any more
            asked.done(Answer.SILENT, JoinWords.UNAVAILABLE);
        }
    }

    private static final class Asked implements SealedTalk.Ear {
        private final Me me;
        private final Timers timers;
        private final Consumer<Answer> then;
        private SealedTalk talk;
        private Object timer;
        private boolean shown;
        private boolean done;

        Asked(Me me, Timers timers, Consumer<Answer> then) { this.me = me; this.timers = timers; this.then = then; }

        void on(SealedTalk talk) {
            if (done) { talk.end(JoinWords.CANCELLED); return; }
            this.talk = talk;
            timer = timers.set(() -> done(Answer.SILENT, JoinWords.TIMEOUT), JoinWords.JOIN_MS);
            talk.expect(JoinWords.LIST);
            talk.hear(this);
        }

        @Override public void word(Map<String, Object> word) {
            Object t = word.get("t");
            if ("list".equals(t)) done(Answer.list(word), JoinWords.DONE);
            else if ("notice".equals(t)) done(Answer.notice(word), JoinWords.DONE);
            else if (!"unknown".equals(t)) done(Answer.SILENT, JoinWords.UNAVAILABLE);
            else if (me.way == null || shown) done(Answer.UNKNOWN, JoinWords.DONE);
            else {
                shown = true;
                List<Object> way = new ArrayList<>();
                for (Entry entry : me.way) way.add(entry.map());
                talk.say(Json.map("t", "way", "way", way));
            }
        }

        @Override public void end(String code) { done(Answer.SILENT, JoinWords.DONE); }

        void done(Answer answer, String code) {
            if (done) return;
            done = true;
            if (timer != null) timers.clear(timer);
            if (talk != null) talk.end(code);
            then.accept(answer);
        }
    }
}
