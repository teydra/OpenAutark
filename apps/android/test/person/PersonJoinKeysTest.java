// What two devices say before the digits are proved goes out under keys of that one talk, the longest words arrive whole, and a talk that a
// listener ended says nothing more to it.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;

public final class PersonJoinKeysTest {
    /** The longest text the meeting server passes on in one frame. */
    private static final int A_FRAME = 15_000;

    public static void main(String[] args) {
        everyTalk();
        everyRequest();
        onlyOnce();
        longest();
        endsOnAWord();
        System.out.println("person join keys: 5 tests, " + People.assertions + " checks ok");
    }

    /** Two words waited, and the first one is enough for whoever listens: neither the second nor an end reaches it. */
    private static void endsOnAWord() {
        for (boolean ended : new boolean[] { false, true }) {
            List<String> out = new ArrayList<>(), heard = new ArrayList<>();
            JoinTalk talk = new JoinTalk(new JoinTalk.Wire() {
                @Override public void say(String word) { out.add(word); }
                @Override public void end(String code) { out.add("end " + code); }
            });
            talk.came("1");
            talk.came("2");
            if (ended) talk.ended("gone");
            talk.hear(new JoinTalk.Ear() {
                @Override public void word(String word) { heard.add(word); talk.end("done"); }
                @Override public void end(String code) { heard.add("end " + code); }
            });
            People.equal(Collections.singletonList("1"), heard, "what the listener heard" + (ended ? ", the other side had ended it" : ""));
            People.equal(ended ? "[]" : "[end done]", out.toString(), "what went out");
            People.check(talk.over(), "it is over");
        }
    }

    /** One device asks by both ways with the same `e`: what comes back is sealed with another key each time. */
    private static void everyTalk() {
        byte[][] box = Crypto.x25519Pair(), own = Crypto.x25519Pair();
        Map<String, Object> word = Json.map("t", "gone", "list", new ArrayList<>());
        byte[] plain = Crypto.utf8(Json.write(word));
        String e = null, before = null;
        for (int way = 0; way < 2; way++) {
            JoinSeal.Opened mine = JoinSeal.open(Crypto.b64url(box[1]), same(own));
            if (way > 0) People.equal(e, mine.e, "the same first half");
            e = mine.e;
            JoinSeal.Cipher theirs = JoinSeal.answer(box, mine.e);
            byte[] frame = theirs.seal(plain);
            byte[] sealed = Arrays.copyOfRange(frame, JoinSeal.DRAWN, frame.length);
            byte[] stream = new byte[16];
            for (int at = 0; at < stream.length; at++) stream[at] = (byte) (sealed[at] ^ plain[at]);
            People.check(!Crypto.b64url(stream).equals(before), "the way " + way + " has a key of its own");
            before = Crypto.b64url(stream);
            People.equal(Json.write(word), new String(mine.cipher.open(frame), java.nio.charset.StandardCharsets.UTF_8), "it opens at the one who asked");
        }
    }

    private static void everyRequest() {
        String box = Crypto.b64url(Crypto.x25519Pair()[1]);
        People.check(!JoinSeal.open(box).e.equals(JoinSeal.open(box).e), "a new talk has an `e` of its own");
    }

    /** What the drawn bytes in front stand for is settled by the first frame; the same frame again opens nothing. */
    private static void onlyOnce() {
        byte[][] box = Crypto.x25519Pair();
        JoinSeal.Opened mine = JoinSeal.open(Crypto.b64url(box[1]));
        byte[] first = JoinSeal.answer(box, mine.e).seal(Crypto.utf8("{}"));
        byte[] other = JoinSeal.answer(box, mine.e).seal(Crypto.utf8("{}"));
        People.check(mine.cipher.open(first) != null, "the first frame opens");
        People.check(mine.cipher.open(other) == null, "a second one with drawn bytes in front does not");
        People.check(JoinSeal.open(Crypto.b64url(box[1])).cipher.open(first) == null, "nor the first one in another talk");
    }

    /** The longest list, the longest notice and the longest way out: each frame fits, and the word is the same at the other end. */
    private static void longest() {
        List<String> row = new ArrayList<>();
        for (int i = 0; i < PersonProof.MAX_LINKS; i++) row.add("row " + i);
        List<Object> chain = new ArrayList<>();
        chain.add(People.open("R", row.get(0)));
        for (int i = 1; i < row.size(); i++) chain.add(People.add("R", row.get(i - 1), row.get(i)));
        List<Object> full = new ArrayList<>(chain);
        for (int i = 0; full.size() <= Entry.MAX_ADDS; i++) full.add(People.add("R", row.get(0), "one more " + i));
        String last = row.get(row.size() - 1);
        List<Object> out = new ArrayList<>(chain);
        out.add(People.remove("R", row.get(row.size() - 2), Collections.singletonList(last), Collections.emptyList()));
        DeviceList without = People.listOf(out);
        String key = People.pub(last);
        StringBuilder name = new StringBuilder();
        for (int i = 0; i < 60; i++) name.append("\uD83D\uDCBB");
        arrives(Json.map("t", "list", "list", Phone.values(People.listOf(full).entries), "card", Json.map("name", name.toString(), "kind", "pc")), JoinWords.LIST);
        arrives(Json.map("t", "notice", "notice", Phone.notice(Taking.noticeFor(without, key))), JoinWords.LIST);
        arrives(Json.map("t", "gone", "list", Phone.values(JoinTold.goneOf(without, key))), JoinWords.TOLD);
    }

    private static void arrives(Map<String, Object> word, int most) {
        String what = String.valueOf(word.get("t"));
        List<Integer> frames = new ArrayList<>();
        JoinTalk[] ends = new JoinTalk[2];
        for (int side = 0; side < 2; side++) {
            int other = 1 - side;
            ends[side] = new JoinTalk(new JoinTalk.Wire() {
                @Override public void say(String sealed) { frames.add(sealed.length()); ends[other].came(sealed); }
                @Override public void end(String code) { ends[other].ended(code); }
            });
        }
        byte[][] box = Crypto.x25519Pair();
        JoinSeal.Opened mine = JoinSeal.open(Crypto.b64url(box[1]));
        SealedTalk asks = new SealedTalk(ends[0], mine.cipher);
        asks.expect(most);
        List<String> came = new ArrayList<>();
        asks.hear(new SealedTalk.Ear() {
            @Override public void word(Map<String, Object> one) { came.add(Json.write(one)); }
            @Override public void end(String code) { came.add("end " + code); }
        });
        new SealedTalk(ends[1], JoinSeal.answer(box, mine.e)).say(word);
        People.equal(1, came.size(), what + " is one word");
        People.check(Json.write(Json.object(Json.write(word))).equals(came.get(0)), what + " arrives whole");
        People.check(frames.size() > 1, what + " goes in parts, or this shows nothing");
        People.check(Collections.max(frames) <= A_FRAME, what + " fits: " + Collections.max(frames));
    }

    private static JoinSeal.Fresh same(byte[][] pair) {
        return new JoinSeal.Fresh() {
            @Override public byte[][] pair() { return pair; }
            @Override public byte[] bytes(int length) { return Crypto.random(length); }
        };
    }

    private PersonJoinKeysTest() {}
}
