// Owns: a device that is in a My ID and lets a new one in, as the tests play it: the same keys and the same words as the real one, and each of its
// words can be held back, be another one or come late. PlayedPlaces carries what it says.
// Never: the rules of a device that lets others in: those have tests of their own.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.DigitProof;
import com.teydralab.autark.android.relay.Json;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

final class PlayedOld {
    /** The device itself: `phone.speaker` speaks for it. */
    final Phone phone;
    final String name;
    /** Its place in the own network. */
    final String address;
    static final int PORT = 5000;
    /** Where it can be reached now. */
    boolean atServer = true;
    boolean near;
    /** What the server answers for a request to it, and the wait it names; null: it hands the request on. */
    String refuses;
    long wait;
    /** The value in the code on its screen; null: it shows none. */
    byte[] value;
    /** Holds back that it has a scanned request. */
    boolean mute;
    /** What the person types as soon as a request came; null: nothing yet. */
    String types;
    /** Does not answer who was removed. */
    boolean keepsGone;
    /** Hears word 5 and does nothing with it. */
    boolean holdsJoin;
    /** Has let the new device in, and its list does not leave the device any more. */
    boolean losesList;
    /** Another list in word 6 than its own. */
    List<Object> otherList;
    byte[][] box = Crypto.x25519Pair();
    /** Every request that came, in order. */
    final List<Talk> talks = new ArrayList<>();
    /** The key each talk began with, first questions and those for the list. */
    final List<Object> opened = new ArrayList<>();
    /** How often somebody asked for the list again, and what it was told. */
    final List<String> again = new ArrayList<>();

    PlayedOld(String name, Phone phone, String address) {
        this.name = name;
        this.phone = phone;
        this.address = address;
    }

    String me() { return phone.me(); }
    String root() { return phone.root(); }
    String number() { return PersonProof.numberOf(PersonProof.longOf(root())); }
    String fp() { return Whom.fingerprintOf(me()); }

    /** How the server and it itself name it. */
    Map<String, Object> entry() {
        String text = Crypto.b64url(box[1]);
        return Json.map("pub", me(), "box", text, "boxSig", phone.speaker.sign(Crypto.utf8("wf-relay-v1|box|" + text), Speaker.As.NOW), "links", phone.speaker.proof().map().get("links"));
    }

    Talk last() {
        if (talks.isEmpty()) throw new AssertionError(name + " was not asked");
        return talks.get(talks.size() - 1);
    }

    /** A first word that came, over the server or in the own network. */
    void knock(JoinTalk talk, boolean scanned, Object e, Object c, boolean overThere) {
        opened.add(e);
        JoinSeal.Cipher cipher = JoinSeal.answer(box, e);
        Map<String, Object> first = cipher == null || !(c instanceof String) ? null : SealedTalk.open(cipher, (String) c);
        if (first == null) { talk.end(JoinWords.UNREADABLE); return; }
        SealedTalk sealed = new SealedTalk(talk, cipher);
        if (first.get("again") instanceof Map) { new Again(sealed, (Map<?, ?>) first.get("again"), (String) e).answer(); return; }
        talks.add(new Talk(sealed, first, scanned, overThere));
        last().begin();
    }

    /** One request of a new device. */
    final class Talk implements SealedTalk.Ear {
        final SealedTalk sealed;
        final Map<String, Object> first;
        final boolean scanned;
        /** It came in the own network. */
        final boolean near;
        /** Null: the request says it was scanned and does not prove it. */
        final DigitProof.Heard heard;
        DigitProof.Proven proven;
        /** What it heard after the first word, by kind. */
        final List<String> words = new ArrayList<>();
        /** The code the new device ended it with; "": without one. Null: it stands. */
        String end;
        private Object sig;

        @SuppressWarnings("unchecked")
        Talk(SealedTalk sealed, Map<String, Object> first, boolean scanned, boolean near) {
            this.sealed = sealed;
            this.first = first;
            this.scanned = scanned;
            this.near = near;
            heard = DigitProof.hear((Map<String, Object>) first.get("ask"), root(), me(), value);
        }

        private void begin() {
            sealed.hear(this);
            if (scanned && !mute) here();
            if (types != null) types(types);
        }

        void here() { sealed.say(Json.map("t", "here")); }

        /** The person types two digits. */
        void types(String digits) {
            try { sealed.say(Json.map("t", "answer", "answer", heard.answer(digits))); }
            catch (DigitProof.NoMatch never) { throw new AssertionError(never); }
        }

        void declines() { sealed.say(Json.map("t", "declined")); sealed.end(JoinWords.DECLINED); }

        @Override public void word(Map<String, Object> word) {
            String t = Json.str(word, "t");
            words.add(t);
            if ("end".equals(t)) proves(word.get("end"));
            else if ("gone".equals(t) && !keepsGone) sealed.say(Json.map("t", "gone", "list", Phone.values(JoinTold.goneOf(phone.store.look().list, Json.str(word, "key")))));
            else if ("join".equals(t)) { sig = word.get("sig"); if (!holdsJoin) lets(); }
        }

        @SuppressWarnings("unchecked")
        private void proves(Object proof) {
            try { proven = heard.finish((Map<String, Object>) proof); }
            catch (DigitProof.NoMatch wrong) { sealed.end(JoinWords.NO_MATCH); return; }
            sealed.next(JoinSeal.proven(proven));
        }

        /** Word 5 is written into its list, and the list goes back. */
        void lets() {
            Speaker.LetIn in = phone.speaker.letIn(proven.peer, proven.join, (String) sig);
            if (in.entry == null) { sealed.end(JoinWords.UNAVAILABLE); return; }
            if (!losesList) list();
        }

        void list() {
            List<Object> list = otherList != null ? otherList : Phone.values(phone.store.look().list.entries);
            sealed.say(Json.map("t", "list", "list", list, "card", new Notes.Card(name, "pc").map()));
        }

        @Override public void end(String code) { end = code == null ? "" : code; }
    }

    /** Somebody asks for the list once more. */
    private final class Again implements SealedTalk.Ear {
        private final SealedTalk sealed;
        private final String key;

        Again(SealedTalk sealed, Map<?, ?> asks, String e) {
            this.sealed = sealed;
            key = (String) asks.get("key");
            if (!Keys.signedBy(Signatures::fits, key, JoinWords.againText(root(), me(), key, e), (String) asks.get("sig"))) throw new AssertionError("whoever asks again signs for its key and this talk");
        }

        void answer() {
            sealed.expect(JoinWords.WAY);
            sealed.hear(this);
            says();
        }

        private void says() {
            Taking.Given given = phone.speaker.give(key);
            String t = given == null ? "unknown" : given.notice != null ? "notice" : "list";
            again.add(t);
            if (given == null) sealed.say(Json.map("t", t));
            else if (given.notice != null) sealed.say(Json.map("t", t, "notice", Phone.notice(given.notice)));
            else sealed.say(Json.map("t", t, "list", Phone.values(given.list), "card", new Notes.Card(name, "pc").map()));
        }

        @Override public void word(Map<String, Object> word) {
            if (!"way".equals(word.get("t"))) return;
            phone.speaker.meet(key, (List<?>) word.get("way"));
            says();
        }

        @Override public void end(String code) {}
    }
}
