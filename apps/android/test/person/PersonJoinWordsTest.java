// The words of a join in person-join-v1.json, the file every device answers alike: how they are sealed, and how a device that joins finds
// the others in its own network. The codes to scan stand in PersonScanCodeTest, whole joins in PersonJoinCasesTest.
package com.teydralab.autark.android.person;

import static com.teydralab.autark.android.person.PersonLineTest.cast;
import static com.teydralab.autark.android.person.PersonLineTest.known;
import static com.teydralab.autark.android.person.PersonLineTest.number;
import static com.teydralab.autark.android.person.PersonLineTest.rows;
import static com.teydralab.autark.android.person.PersonLineTest.text;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.Pipe;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;

public final class PersonJoinWordsTest {
    /** From this length on a text stands in the file by its length and its SHA-256. */
    private static final int LONG = 700;

    public static void main(String[] args) throws Exception {
        Map<String, Object> file = PersonJoinCasesTest.read();
        PersonLineTest.all("keys", named(cast(file.get("keys"))), PersonJoinWordsTest::keys);
        Map<String, Object> sealing = cast(file.get("sealing"));
        known(sealing, "box", "x25519", "e", "r", "toOld", "toNew");
        Map<String, Object> box = cast(cast(file.get("boxes")).get(text(sealing, "box")));
        PersonLineTest.all("sealed", rows(file, "sealed"), one -> new Sealing(sealing, box).run(one));
        PersonLineTest.all("near", rows(file, "near"), PersonJoinWordsTest::near);
        PersonLineTest.all("answers", rows(file, "answers"), PersonJoinWordsTest::answers);
        PersonLineTest.all("calls", rows(file, "calls"), PersonJoinWordsTest::calls);
        PersonLineTest.all("talk", Arrays.asList(Json.map("name", "what waited comes first; a side that ends on the way hears nothing more")), one -> talk());
        PersonLineTest.ended("person join words");
    }

    private static List<Map<String, Object>> named(Map<String, Object> all) {
        List<Map<String, Object>> rows = new ArrayList<>();
        for (Map.Entry<String, Object> one : all.entrySet()) {
            Map<String, Object> row = Json.map("name", "the key " + one.getKey());
            row.putAll(cast(one.getValue()));
            rows.add(row);
        }
        return rows;
    }

    private static void talk() {
        for (boolean ends : new boolean[] { false, true }) {
            List<String> heard = new ArrayList<>(), out = new ArrayList<>();
            JoinTalk talk = new JoinTalk(new JoinTalk.Wire() {
                @Override public void say(String word) { out.add(word); }
                @Override public void end(String code) { out.add("end " + code); }
            });
            talk.came("a");
            talk.came("b");
            if (!ends) talk.ended("gone");
            talk.hear(new JoinTalk.Ear() {
                @Override public void word(String word) { heard.add(word); if (ends) talk.end("done"); }
                @Override public void end(String code) { heard.add("end " + code); }
            });
            talk.came("c");
            People.equal(ends ? "[a]" : "[a, b, end gone]", heard.toString(), "what the listener hears");
            People.equal(ends ? "[end done]" : "[]", out.toString(), "what goes out");
        }
    }

    private static void keys(Map<String, Object> one) {
        known(one, "name", "seed", "pub", "fp");
        String pub = Crypto.b64url(Crypto.ed25519Public(JoinSteps.bytes(text(one, "seed"))));
        People.equal(text(one, "pub"), pub, "its public half");
        People.equal(text(one, "fp"), Whom.fingerprintOf(pub), "its fingerprint");
    }

    // ------------------------------------------------------------------ sealed

    /** One side of a talk with the drawn values of the file, and the other side's cipher to answer it with. */
    private static final class Sealing {
        private final byte[] r;
        private final byte[] secret;
        private final byte[] owner;
        private final Map<String, Object> sealing;
        private final Map<String, Object> box;
        private final List<Object> out = new ArrayList<>();
        private JoinSeal.Cipher theirs;
        private String last;

        Sealing(Map<String, Object> sealing, Map<String, Object> box) {
            this.sealing = sealing;
            this.box = box;
            r = JoinSteps.bytes(text(sealing, "r"));
            secret = JoinSteps.bytes(text(sealing, "x25519"));
            owner = Crypto.fromB64url(text(box, "pub"));
        }

        void run(Map<String, Object> one) {
            known(one, "name", "side", "steps", "guards");
            boolean newer = "new".equals(text(one, "side"));
            JoinSeal.Fresh drawn = new JoinSeal.Fresh() {
                @Override public byte[][] pair() { return new byte[][] { secret, publicOf(secret) }; }
                @Override public byte[] bytes(int length) {
                    People.equal(r.length, length, "so much is drawn for a talk");
                    return r.clone();
                }
            };
            JoinSeal.Opened opened = JoinSeal.open(text(box, "pub"), drawn);
            People.equal(text(sealing, "e"), opened.e, "the key a talk begins with");
            JoinSeal.Cipher old = JoinSeal.answer(new byte[][] { JoinSteps.bytes(text(box, "seed")), owner }, opened.e, drawn);
            theirs = newer ? old : opened.cipher;
            JoinTalk talk = new JoinTalk(new JoinTalk.Wire() {
                @Override public void say(String c) { out.add(Json.map("c", shortly(c))); }
                @Override public void end(String code) { out.add(Json.map("ends", code)); }
            });
            SealedTalk sealed = new SealedTalk(talk, newer ? opened.cipher : old);
            sealed.hear(new SealedTalk.Ear() {
                @Override public void word(Map<String, Object> word) {
                    String text = Json.write(word);
                    out.add(Json.map("hears", text.length() > LONG ? shortly(text) : word));
                }
                @Override public void end(String code) {}
            });
            int at = 0;
            for (Map<String, Object> step : rows(one, "steps")) {
                step(step, talk, sealed, newer, "step " + at);
                Object wanted = step.containsKey("out") ? step.get("out") : new ArrayList<>();
                People.equal(Json.write(wanted), Json.write(out), "step " + at++ + " " + shown(step));
                out.clear();
            }
        }

        private void step(Map<String, Object> step, JoinTalk talk, SealedTalk sealed, boolean newer, String which) {
            known(step, "says", "gets", "how", "c", "repeats", "comes", "changes", "only", "most", "out");
            if (step.containsKey("most")) sealed.expect((int) number(step, "most"));
            else if (step.containsKey("changes")) changes(sealed, newer, Boolean.TRUE.equals(step.get("only")));
            else if (step.containsKey("says")) sealed.say(cast(whole(step.get("says"))));
            else if (step.containsKey("gets")) gets(step, talk, which);
            else if (step.containsKey("repeats")) came(step, talk, last, which);
            else if (step.containsKey("comes")) came(step, talk, (String) whole(step.get("comes")), which);
            else throw new AssertionError("a step nobody plays: " + shown(step));
        }

        private void changes(SealedTalk sealed, boolean newer, boolean only) {
            byte[] toOld = JoinSteps.bytes(text(sealing, "toOld"));
            byte[] toNew = JoinSteps.bytes(text(sealing, "toNew"));
            sealed.next(newer ? new JoinSeal.Counter(toOld, toNew) : new JoinSeal.Counter(toNew, toOld));
            if (!only) theirs = newer ? new JoinSeal.Counter(toNew, toOld) : new JoinSeal.Counter(toOld, toNew);
        }

        /** The other side's next word, with what the case does to it on the way. */
        private void gets(Map<String, Object> step, JoinTalk talk, String which) {
            byte[] plain = Crypto.utf8(Json.write(whole(step.get("gets"))));
            String how = (String) step.get("how");
            byte[] frame = "without r".equals(how) ? bare().seal(plain) : theirs.seal(plain);
            if ("left out".equals(how)) return;
            if ("a changed byte".equals(how)) frame[5] ^= 1;
            else if ("r is a byte short".equals(how)) frame = Arrays.copyOfRange(frame, 1, frame.length);
            else if ("r in front of it".equals(how)) frame = Crypto.concat(r, frame);
            else if (how != null && !"without r".equals(how)) throw new AssertionError("nobody does this to a word: " + how);
            came(step, talk, Crypto.b64url(frame), which);
        }

        private void came(Map<String, Object> step, JoinTalk talk, String c, String which) {
            if (step.containsKey("c")) People.equal(Json.write(step.get("c")), Json.write(shortly(c)), which + ": the sealed word itself");
            last = c;
            talk.came(c);
        }

        /** A device that draws nothing of its own for a talk. */
        private JoinSeal.Cipher bare() {
            byte[] mine = publicOf(secret);
            byte[] both = Crypto.hkdf(Crypto.x25519(secret, owner), Crypto.concat(mine, owner), "wf-my-id-ask-v1", 64);
            return new JoinSeal.Counter(Arrays.copyOfRange(both, 32, 64), Arrays.copyOfRange(both, 0, 32));
        }
    }

    private static byte[] publicOf(byte[] secret) {
        byte[] nine = new byte[32];
        nine[0] = 9;
        return Crypto.x25519(secret, nine);
    }

    private static Object shortly(String text) {
        return text.length() <= LONG ? text : Json.map("length", text.length(), "sha256", Crypto.hex(Crypto.sha256(Crypto.utf8(text))));
    }

    /** `{ times, of }` stands for that letter so many times, wherever it is. */
    private static Object whole(Object value) {
        if (!(value instanceof Map)) return value;
        Map<String, Object> map = cast(value);
        if (map.get("times") instanceof Number && map.get("of") instanceof String) {
            StringBuilder all = new StringBuilder();
            for (long i = number(map, "times"); i > 0; i--) all.append(map.get("of"));
            return all.toString();
        }
        Map<String, Object> out = Json.map();
        for (Map.Entry<String, Object> one : map.entrySet()) out.put(one.getKey(), whole(one.getValue()));
        return out;
    }

    private static String shown(Map<String, Object> step) {
        String text = Json.write(step);
        return text.length() > 160 ? text.substring(0, 160) + "..." : text;
    }

    // ------------------------------------------------------------------ the own network

    private static void near(Map<String, Object> one) {
        known(one, "name", "steps");
        List<Map<String, Object>> steps = rows(one, "steps");
        Map<String, Object> begin = steps.get(0);
        ArrayDeque<byte[]> drawn = new ArrayDeque<>();
        for (Map<String, Object> step : steps) for (String text : wanted(step, true)) drawn.add(Crypto.fromB64url(nonceOf(text)));
        Time time = new Time(0);
        Lan lan = new Lan();
        List<String> places = new ArrayList<>();
        for (Object place : (List<?>) begin.get("places")) places.add((String) place);
        NearAsk ask = new NearAsk(text(begin, "number"), places, () -> lan, time, length -> {
            byte[] next = drawn.remove();
            People.equal(next.length, length, "so much is drawn for a question");
            return next;
        });
        ask.look((found, by, way) -> { throw new AssertionError("nobody has said who it is"); }, () -> {});
        for (Map<String, Object> step : steps) {
            known(step, "at", "number", "places", "hears", "from", "out");
            time.until(number(step, "at"));
            if (step.containsKey("hears")) {
                Map<String, Object> from = cast(step.get("from"));
                lan.hears.message(Crypto.utf8(text(step, "hears")), text(from, "address"), (int) number(from, "port"));
            }
            People.equal(wanted(step, false), lan.said, "what goes out at " + number(step, "at"));
            lan.said.clear();
        }
        time.until(NearAsk.LISTEN_MS + NearAsk.DIAL_MS + 1);
        People.equal(0, time.waiting(), "nothing waits after a look");
    }

    /** What the step sends: the question once, however many addresses it goes to, then the calls. */
    private static List<String> wanted(Map<String, Object> step, boolean toDraw) {
        List<String> all = new ArrayList<>();
        if (!step.containsKey("out")) return all;
        Map<String, Object> out = cast(step.get("out"));
        known(out, "says", "calls");
        if (out.containsKey("says")) for (Map<String, Object> row : rows(out, "says")) {
            if (!toDraw) People.equal((long) NearWords.PORT, number(cast(row.get("to")), "port"), "the port everybody listens on");
            if (!all.contains(text(row, "says"))) all.add(text(row, "says"));
        }
        if (out.containsKey("calls")) for (Object call : (List<?>) out.get("calls")) all.add((String) call);
        return all;
    }

    private static String nonceOf(String text) {
        if (text.startsWith("{")) return text(Json.object(text), "n");
        int at = text.indexOf("?n=") + 3;
        return text.substring(at, at + 22);
    }

    /** An own network that only writes down what goes out. */
    private static final class Lan implements Net {
        final List<String> said = new ArrayList<>();
        Hears hears;

        @Override public void start(Hears hears) { throw new AssertionError("whoever joins opens no door"); }
        @Override public void ask(byte[] message) { said.add(new String(message, StandardCharsets.UTF_8)); }
        @Override public void answer(byte[] message, String address, int port) { throw new AssertionError("whoever joins answers nobody"); }
        @Override public void dial(String address, int port, Consumer<Pipe> then, Runnable over) { throw new AssertionError("the line of devices that know each other"); }
        @Override public List<String> own() { throw new AssertionError("whoever joins shows no code"); }
        @Override public void look() { throw new AssertionError("whoever joins shows no code"); }
        @Override public void search(Hears given) {
            hears = given;
            given.listens(50_000);
        }
        @Override public void dial(String address, int port, String path, int most, Consumer<Pipe> then) { said.add("ws://" + address + ":" + port + path); }
        @Override public void stop() {}
    }

    private static void answers(Map<String, Object> one) {
        known(one, "name", "guards", "number", "port", "hears", "answers");
        String number = (String) one.get("number");
        String nonce = number == null ? null : NearAskWords.whoIn(Crypto.utf8(text(one, "hears")), number);
        String answer = nonce == null ? null : new String(NearAskWords.here(number, nonce, (int) number(one, "port")), StandardCharsets.UTF_8);
        People.equal(one.get("answers"), answer, "the answer");
    }

    private static void calls(Map<String, Object> one) {
        known(one, "name", "guards", "number", "call", "opens");
        String number = (String) one.get("number");
        String call = text(one, "call");
        People.equal(one.get("opens"), number != null && NearAskWords.mayAsk(call, number), "whether it opens");
        if (Boolean.TRUE.equals(one.get("opens")) && call.length() + 3 <= NearAskWords.MAX_PATH) {
            People.equal(false, NearAskWords.mayAsk(call.replace("/ask?", "/ask?n=&"), number), "the first nonce counts");
            People.equal(false, NearAskWords.mayAsk(call.replace("/ask?", "/ask?m=&"), number), "the first proof counts");
            People.equal(false, NearAskWords.mayAsk(call.replace("/ask?", "/else?"), number), "only at the join door");
        }
    }

    private PersonJoinWordsTest() {}
}
