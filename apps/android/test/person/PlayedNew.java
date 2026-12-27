// Owns: a device that wants to join a My ID, as the tests of the device that is in play it: one request with its digits, a talk with each device it
// asks, and its words 1, 3, 4, 5 and the question for the list, each at the moment the test wants it, also at a wrong one or with a wrong proof.
// Never: when to stop, who may be asked and what is kept (JoinRequest, JoinRun).
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.DigitProof;
import com.teydralab.autark.android.relay.Json;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;

final class PlayedNew {
    final String name;
    String kind = JoinWords.KIND;
    /** It is in no My ID; `phone.speaker` signs its last word. */
    final Phone phone = new Phone();
    final String key;
    /** What stands on its screen. */
    final String digits;
    private final String root;
    private final DigitProof.Request request;
    private final Consumer<Runnable> post;

    /** `root`: the My ID it asks. `value`: what it read in a code; null: the number was typed. `post`: runs what it gets once the caller is through,
     *  e.g. `world.time::post`. */
    PlayedNew(String name, String root, String digits, byte[] value, Consumer<Runnable> post) {
        this.name = name;
        this.root = root;
        this.digits = digits;
        this.post = post;
        phone.speak();
        key = phone.speaker.newKey();
        request = new DigitProof.Request(digits, root, key, value);
    }

    /** A request for the device `pub` with this box key. Hand `there`, `e` and `c` to whatever takes requests at that device. */
    Asks asks(String pub, String box, boolean scanned) { return new Asks(pub, JoinSeal.open(box), scanned, request.to(pub)); }

    /** The same request by another way: the same first word in a talk with keys of its own. */
    Asks asksAgain(Asks one, String box) { return new Asks(one.pub, JoinSeal.open(box), one.scanned, one.asked); }

    /** Somebody with the key `phone.me` asks for the list once more (after word 5). `signs`: null: this device itself. */
    Asks again(String box, String signs) {
        JoinSeal.Opened keys = JoinSeal.open(box);
        String sig = signs != null ? signs : phone.speaker.sign(com.teydralab.autark.android.relay.Crypto.utf8(JoinWords.againText(root, pubOf(box), key, keys.e)), Speaker.As.NEXT);
        return new Asks(pubOf(box), keys, Json.map("v", JoinWords.VERSION, "kind", kind, "again", Json.map("key", key, "sig", sig)));
    }

    /** Which device a box belongs to; a test names it before it asks again. */
    private final Map<String, Object> boxes = Json.map();
    void knows(String pub, String box) { boxes.put(box, pub); }
    private String pubOf(String box) {
        Object pub = boxes.get(box);
        if (pub == null) throw new AssertionError("say first whose box it is: knows(pub, box)");
        return (String) pub;
    }

    /** One talk with one device that is in. */
    final class Asks implements SealedTalk.Ear {
        final String pub;
        final boolean scanned;
        final DigitProof.Asked asked;
        /** The other end: for the device that is asked. */
        final JoinTalk there;
        final String e, c;
        final SealedTalk sealed;
        /** What the device said, in order, and its kinds. */
        final List<Map<String, Object>> said = new ArrayList<>();
        final List<String> words = new ArrayList<>();
        /** The code the device ended with; "": without one. Null: the talk stands. */
        String end;
        /** Set once the right digits were typed there. */
        DigitProof.Proven proven;
        /** The digits typed there were others. */
        boolean wrong;
        /** Does not answer the right digits with its own proof by itself. */
        boolean waits;
        private DigitProof.Checked checked;

        private Asks(String pub, JoinSeal.Opened keys, boolean scanned, DigitProof.Asked asked) {
            this(pub, keys, scanned, asked, Json.map("v", JoinWords.VERSION, "kind", kind, "ask", asked.ask));
        }
        private Asks(String pub, JoinSeal.Opened keys, Map<String, Object> first) { this(pub, keys, false, null, first); }

        private Asks(String pub, JoinSeal.Opened keys, boolean scanned, DigitProof.Asked asked, Map<String, Object> first) {
            this.pub = pub;
            this.scanned = scanned;
            this.asked = asked;
            e = keys.e;
            c = SealedTalk.sealed(keys.cipher, first);
            JoinTalk[] ends = talk(post);
            there = ends[1];
            sealed = new SealedTalk(ends[0], keys.cipher);
            sealed.expect(JoinWords.LIST);
            sealed.hear(this);
        }

        @Override public void word(Map<String, Object> word) {
            String t = Json.str(word, "t");
            said.add(word);
            words.add(t);
            if (asked == null || !"answer".equals(t)) return;
            try { checked = asked.check(answerOf(word)); } catch (DigitProof.NoMatch no) { wrong = true; return; }
            proven = checked.proven;
            if (!waits) proves();
        }

        @SuppressWarnings("unchecked")
        private Map<String, Object> answerOf(Map<String, Object> word) { return (Map<String, Object>) word.get("answer"); }

        @Override public void end(String code) { end = code == null ? "" : code; }

        /** Word 3: its own proof. From here on both sides use the keys of the proof. */
        void proves() {
            sealed.say(Json.map("t", "end", "end", checked.end));
            sealed.next(JoinSeal.proven(proven));
        }

        /** Word 3 with a proof that is none. */
        void provesNothing(Map<String, Object> proof) { sealed.say(Json.map("t", "end", "end", proof)); }

        /** Word 4, to a device whose digits were not typed: was `of` taken out? */
        void gone(String of) { sealed.say(Json.map("t", "gone", "key", of)); }

        /** Word 5. */
        void joins() {
            Speaker.JoinWord word = phone.speaker.joinBy(root, pub, proven.join);
            if (word.sig == null) throw new AssertionError("no last word: " + word.why);
            joins(word.sig);
        }
        void joins(Object sig) { sealed.say(Json.map("t", "join", "sig", sig, "card", new Notes.Card(name, kind).map())); }

        /** Word 6 as it came; null: none did. */
        List<?> list() { return list("list"); }
        /** The list in its word `of`. Null: that word did not come. */
        List<?> list(String of) {
            for (Map<String, Object> word : said) if (of.equals(word.get("t"))) return (List<?>) word.get("list");
            return null;
        }
        /** It takes the list, as a device does that is in from now on. */
        Speaker.Joined takes() {
            Speaker.Joined joined = phone.speaker.joined(list(), new ArrayList<>());
            sealed.end(JoinWords.DONE);
            return joined;
        }
        void ends(String code) { sealed.end(code); }
    }

    /** Both ends of one talk. */
    static JoinTalk[] talk(Consumer<Runnable> post) {
        JoinTalk[] ends = new JoinTalk[2];
        for (int i = 0; i < 2; i++) {
            int other = 1 - i;
            ends[i] = new JoinTalk(new JoinTalk.Wire() {
                @Override public void say(String word) { post.accept(() -> ends[other].came(word)); }
                @Override public void end(String code) { post.accept(() -> ends[other].ended(code)); }
            });
        }
        return ends;
    }
}
