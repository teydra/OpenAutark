// Owns: executable checks of the companies a PC offers this phone and the one tap that adds one (relay/Offers) on real channels
// (PeerChannel over a pipe that answers with link-v1.json's welcome): the question goes to one PC at a time, the next one after
// an answer, a closed channel or WAIT_MS; an answer from a channel not asked is taken off it and never kept; offers add nothing
// by themselves; a tap sends one signed `add` with a fresh key and counts only a grant for that company and that key; ask, off,
// and TAP_MS end it, and so does nobody in reach for GONE_MS; a closed channel and a PC that cannot now are asked again by
// itself; a second company waits for the first; a grant after the end still counts and the next tap has the same key. Also the
// grant's `alone` mark: kept in the stored company. Never: a network test, or the company list (OfferRowsTest).
package com.teydralab.autark.android.relay;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import org.bouncycastle.math.ec.rfc7748.X25519;

public final class OffersTest {
    private static final byte[] SEED = Crypto.random(32), FIRST = Crypto.random(32), SECOND = Crypto.random(32), THIRD = Crypto.random(32);
    private static final PhoneConnection.Paired LINK = new PhoneConnection.Paired("wss://relay.test", Crypto.b64url(SEED), "dev_aaaaaaaaaaaa", Collections.emptyList());
    private static int assertions;
    private static Map<String, Object> link;

    public static void main(String[] args) throws Exception {
        link = cast(Json.object(new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"), "../desktop/test/link-vectors/link-v1.json")), StandardCharsets.UTF_8)).get("handshake"));
        question();
        rows();
        tap();
        wrongGrants();
        otherEnds();
        aLineThatDropped();
        nobodyInReach();
        notNow();
        late();
        aloneMark();
        System.out.println(assertions + " offered-company assertions passed.");
    }

    private static void question() throws Exception {
        Phone phone = new Phone("mark_1");
        Rig a = new Rig(), b = new Rig(), closed = new Rig(), c = new Rig();
        closed.channel.close();
        phone.offers.due(Arrays.asList(a.channel, b.channel, closed.channel, c.channel));
        phone.offers.turn(1);
        equal("[{\"t\":\"companies\",\"offers\":{\"mark\":\"mark_1\"}}]", a.sent().toString());
        phone.offers.turn(2);
        check(b.sent().isEmpty(), "one PC at a time");
        check(phone.hears(b, answer(offer(SECOND, "Second Lab"))) && phone.offers.list().isEmpty(), "an answer from a channel not asked is taken off it, never kept");
        check(!phone.hears(a, Json.map("t", "enrolled")), "other messages are not taken");
        check(phone.hears(a, answer(offer(SECOND, "Second Lab"))), "the asked channel's answer");
        equal("[offered]", phone.told.toString());
        equal(1, phone.offers.list().size());
        phone.offers.turn(3);
        check(b.sent().size() == 1 && a.sent().size() == 1, "then the next PC; nothing was added and nobody asked for anything");
        phone.offers.turn(2 + Offers.WAIT_MS);
        check(c.sent().isEmpty(), "a PC without this answer has its time");
        phone.offers.turn(3 + Offers.WAIT_MS);
        check(closed.sent().isEmpty() && c.sent().size() == 1, "then the next open one");
        phone.hears(c, Json.map("t", "companies", "companies", Collections.emptyList()));
        equal(1, phone.offers.list().size()); // a PC from before offers nothing
        a.channel.close();
        check(phone.offers.list().isEmpty(), "what a closed channel offered is gone");

        Phone plain = new Phone(null);
        Rig d = new Rig();
        plain.offers.due(Arrays.asList(d.channel));
        plain.offers.turn(1);
        equal("[{\"t\":\"companies\",\"offers\":{}}]", d.sent().toString());
        // A company began on the PC after the first question (28.12.2026: the menu stayed empty until the app was opened again).
        plain.hears(d, answer());
        check(plain.offers.list().isEmpty(), "the PC has no other company yet");
        plain.asks(d, offer(THIRD, "Third Lab"));
        equal(1, plain.offers.list().size());
        // The same PC over the same channel, asked again: what it offered before goes when its answer no longer names it.
        for (Map<String, Object> without : Arrays.asList(answer(), Json.map("t", "companies", "companies", Collections.emptyList()))) {
            plain.asks(d, offer(SECOND, "Second Lab"));
            equal(1, plain.offers.list().size());
            plain.offers.due(Arrays.asList(d.channel));
            plain.offers.turn(1);
            plain.hears(d, without);
            check(plain.offers.list().isEmpty(), "a PC that has none now, or does not know them, leaves none of its old ones: " + without);
        }
    }

    private static void rows() throws Exception {
        Phone phone = new Phone(null);
        Map<String, Object> offline = offer(SECOND, "Second Lab"), bad = offer(THIRD, "Third"), empty = offer(THIRD, " \n "), full = offer(THIRD, " Third\n Lab ");
        offline.put("off", true);
        offline.put("on", "Laptop");
        bad.put("key", "not a key");
        full.put("icon", "https://example.org/a.png");
        full.put("on", "Büro-PC");
        full.put("ask", true);
        full.put("code", "K7Q2-M4TZ-9VXB");
        phone.asks(new Rig(), offline, bad, empty, full);
        List<Offers.Offer> list = phone.offers.list();
        equal(2, list.size());
        check(list.get(0).off && "Laptop".equals(list.get(0).on), "its device is offline");
        check("Third Lab".equals(list.get(1).name) && list.get(1).icon == null && list.get(1).ask, "a clean name, and no picture from elsewhere");
        phone.asks(new Rig(), offer(SECOND, "Second Lab"));
        check(phone.offers.list().size() == 2 && !phone.offers.list().get(0).off, "each company once: the PC that can add it now wins");
    }

    private static void tap() throws Exception {
        Phone phone = new Phone("mark_1");
        Rig pc = new Rig();
        phone.asks(pc, offer(SECOND, "Second Lab"), offer(THIRD, "Third Lab"));
        phone.told.clear();
        phone.offers.tap(pub(SECOND));
        phone.offers.tap(pub(SECOND));
        phone.offers.turn(10);
        phone.offers.tap(pub(SECOND));
        phone.offers.turn(11);
        equal(1, pc.adds().size());
        Map<String, Object> add = pc.adds().get(0), device = cast(add.get("device"));
        String fresh = Json.str(device, "pub");
        check(add.get("company").equals(pub(SECOND)) && "mark_1".equals(add.get("mark")) && "Pixel".equals(device.get("name")), "two taps, one question: " + add.keySet());
        check(!fresh.equals(pub(SEED)) && Crypto.verify(Crypto.ed25519Public(SEED), Crypto.utf8("wf-add-v1|" + pub(SECOND) + "|" + fresh), Crypto.fromB64url(Json.str(add, "sig"))), "a fresh key, signed by this link's");
        phone.offers.tap(pub(THIRD));
        phone.offers.turn(11);
        check(pc.adds().size() == 1 && phone.told.isEmpty(), "the second company waits for the first");
        check(phone.offers.waitMs(10) == Offers.TAP_MS && phone.told.isEmpty(), "the connection wakes when its time is over");
        Map<String, Object> grant = granted(SECOND, grant(SECOND, fresh, "dev_bbbbbbbbbbbb"));
        check(phone.hears(new Rig(), grant) && phone.told.isEmpty(), "a grant from another channel counts for nothing");
        phone.hears(pc, grant);
        phone.hears(pc, grant);
        equal("[added " + pub(SECOND) + "]", phone.told.toString());
        PhoneConnection.Paired added = phone.added;
        check(pub(Crypto.fromB64url(added.seed)).equals(fresh) && "dev_bbbbbbbbbbbb".equals(added.deviceId) && added.relay.equals(LINK.relay) && added.company.companyPub.equals(pub(SECOND)) && added.pcs.size() == 1, "its own key, id, company and PCs, once");
        check(phone.offers.waitMs(12) == 1, "the second one is next");
        phone.offers.turn(12);
        equal(pub(THIRD), pc.adds().get(1).get("company"));
        phone.hears(pc, granted(THIRD, grant(THIRD, Json.str(cast(pc.adds().get(1).get("device")), "pub"), "dev_cccccccccccc")));
        phone.offers.turn(13 + Offers.TAP_MS);
        check(phone.told.size() == 2 && phone.offers.waitMs(12) == Long.MAX_VALUE, "both are over");
        phone.offers.tap(pub(FIRST));
        equal("failed " + pub(FIRST), phone.told.get(2)); // nobody ever offered it
    }

    private static void wrongGrants() throws Exception {
        for (int i = 0; i < 5; i++) {
            Phone phone = new Phone(null);
            Rig pc = new Rig();
            String fresh = phone.taps(pc);
            Map<String, Object> grant = i == 0 ? grant(THIRD, fresh, "dev_bbbbbbbbbbbb") // another company
                    : i == 1 ? grant(SECOND, pub(Crypto.random(32)), "dev_bbbbbbbbbbbb") // another key
                    : i == 2 ? grant(SECOND, pub(SEED), "dev_bbbbbbbbbbbb") // this link's key
                    : grant(SECOND, fresh, i == 3 ? "../x" : "dev_bbbbbbbbbbbb");
            if (i == 4) grant.put("devices", new ArrayList<Object>()); // no PC to reach
            phone.hears(pc, granted(SECOND, grant));
            equal("[failed " + pub(SECOND) + "]", phone.told.toString());
        }
    }

    private static void otherEnds() throws Exception {
        String key = pub(SECOND);
        Object[][] ends = {
                {Json.map("ask", true, "code", Crypto.companyId(key)), "ask " + key + " " + Crypto.companyId(key)},
                {Json.map("ask", true, "code", "nonsense"), "failed " + key},
                {Json.map("off", true, "on", "Laptop"), "off " + key + " Laptop"},
        };
        for (Object[] end : ends) {
            Phone phone = new Phone(null);
            Rig pc = new Rig();
            phone.taps(pc);
            Map<String, Object> answer = cast(end[0]);
            answer.put("t", "added");
            answer.put("company", key);
            phone.hears(pc, answer);
            equal("[" + end[1] + "]", phone.told.toString());
        }
    }

    /** The channel is gone before or after the question went out: the tap goes on over the next one, with the same key. */
    private static void aLineThatDropped() throws Exception {
        String key = pub(SECOND);
        for (boolean sent : new boolean[] {true, false}) {
            Phone phone = new Phone(null);
            Rig pc = new Rig(), next = new Rig();
            phone.asks(pc, offer(SECOND, "Second Lab"));
            phone.told.clear();
            if (sent) { phone.offers.tap(key); phone.offers.turn(10); }
            pc.channel.close();
            if (!sent) phone.offers.tap(key);
            phone.offers.turn(11);
            check(phone.told.isEmpty() && phone.offers.waitMs(11) == Offers.GONE_MS, "a line that dropped is no answer");
            phone.asks(next, offer(SECOND, "Second Lab"));
            phone.offers.turn(20);
            equal(1, next.adds().size());
            String fresh = Json.str(cast(next.adds().get(0).get("device")), "pub");
            if (sent) equal(Json.str(cast(pc.adds().get(0).get("device")), "pub"), fresh);
            phone.told.clear();
            phone.hears(next, granted(SECOND, grant(SECOND, fresh, "dev_bbbbbbbbbbbb")));
            equal("[added " + key + "]", phone.told.toString());
        }
    }

    private static void nobodyInReach() throws Exception {
        Phone phone = new Phone(null);
        Rig pc = new Rig();
        phone.taps(pc);
        pc.channel.close();
        phone.offers.turn(11);
        phone.offers.turn(10 + Offers.GONE_MS);
        check(phone.told.isEmpty(), "a PC has its time to come back");
        phone.offers.turn(11 + Offers.GONE_MS);
        equal("[failed " + pub(SECOND) + "]", phone.told.toString());
    }

    /** A company that is just starting: its PC says it cannot now, and is asked again. */
    private static void notNow() throws Exception {
        String key = pub(SECOND);
        Map<String, Object> no = Json.map("t", "added", "company", key, "error", "no");
        Phone phone = new Phone(null);
        Rig pc = new Rig();
        String fresh = phone.taps(pc);
        phone.hears(pc, no);
        phone.hears(pc, no);
        phone.offers.turn(100);
        check(phone.told.isEmpty() && pc.adds().size() == 1 && phone.offers.waitMs(100) == Offers.AGAIN_MS, "not at once");
        phone.offers.turn(100 + Offers.AGAIN_MS);
        check(pc.adds().size() == 2 && fresh.equals(cast(pc.adds().get(1).get("device")).get("pub")), "the same question again");
        phone.hears(pc, granted(SECOND, grant(SECOND, fresh, "dev_bbbbbbbbbbbb")));
        equal("[added " + key + "]", phone.told.toString());

        Phone never = new Phone(null);
        Rig other = new Rig();
        never.taps(other);
        for (int i = 1; i <= Offers.AGAIN; i++) {
            never.hears(other, no);
            check(never.told.isEmpty(), "again " + i);
            never.offers.turn(i * 100_000);
            never.offers.turn(i * 100_000 + Offers.AGAIN_MS);
        }
        equal(1 + Offers.AGAIN, other.adds().size());
        never.hears(other, no);
        equal("[failed " + key + "]", never.told.toString());
    }

    private static void late() throws Exception {
        Phone phone = new Phone(null);
        Rig pc = new Rig();
        String fresh = phone.taps(pc), key = pub(SECOND);
        phone.offers.turn(9 + Offers.TAP_MS);
        check(phone.told.isEmpty(), "it has its whole time");
        phone.offers.turn(10 + Offers.TAP_MS);
        equal("[failed " + key + "]", phone.told.toString());
        phone.offers.tap(key);
        phone.offers.turn(100 + Offers.TAP_MS);
        check(pc.adds().size() == 2 && fresh.equals(cast(pc.adds().get(1).get("device")).get("pub")), "the next tap has the same key: no PC keeps an entry nobody uses");
        phone.offers.turn(100 + 2 * Offers.TAP_MS);
        phone.told.clear();
        phone.hears(pc, granted(SECOND, grant(SECOND, fresh, "dev_bbbbbbbbbbbb")));
        equal("[added " + key + "]", phone.told.toString());

        Phone other = new Phone(null);
        Rig slow = new Rig();
        other.taps(slow);
        other.offers.turn(10 + Offers.TAP_MS);
        other.hears(slow, Json.map("t", "added", "company", key, "off", true, "on", "Laptop"));
        equal("[failed " + key + "]", other.told.toString()); // the person heard an end already
    }

    /** "This company only". */
    private static void aloneMark() {
        String me = pub(SEED);
        Map<String, Object> only = grant(FIRST, me, "dev_aaaaaaaaaaaa");
        check(!Membership.of(only, me).alone && !Membership.of(only, me).json().containsKey("alone"), "no mark without it");
        only.put("alone", true);
        Membership alone = Membership.of(only, me);
        check(alone.alone && Membership.read(Json.parse(Json.write(alone.json())), null).alone, "the mark reads back");
    }

    // ------------------------------------------------------------------ helpers

    private static Map<String, Object> offer(byte[] companySeed, String name) { return Json.map("key", pub(companySeed), "name", name, "on", "Laptop"); }
    private static Map<String, Object> answer(Object... offers) { return Json.object(Json.write(Json.map("t", "companies", "companies", new ArrayList<Object>(), "offers", Arrays.asList(offers)))); }
    private static Map<String, Object> granted(byte[] companySeed, Map<String, Object> grant) { return Json.object(Json.write(Json.map("t", "added", "company", pub(companySeed), "grant", grant))); }

    /** The class under test and what it told, as "<word> <company> <rest>". */
    private static final class Phone implements Offers.Listener {
        final List<String> told = new ArrayList<>();
        final Offers offers;
        PhoneConnection.Paired added;
        Phone(String mark) { offers = new Offers(SEED, "Pixel", mark, this); }
        boolean hears(Rig pc, Map<String, Object> message) { return offers.heard(pc.channel, message, LINK); }
        void asks(Rig pc, Object... rows) {
            offers.due(Arrays.asList(pc.channel));
            offers.turn(1);
            hears(pc, answer(rows));
        }
        /** Taps the second company, sent at 10; its fresh key. */
        String taps(Rig pc) {
            asks(pc, offer(SECOND, "Second Lab"));
            told.clear();
            offers.tap(pub(SECOND));
            offers.turn(10);
            return Json.str(cast(pc.adds().get(0).get("device")), "pub");
        }
        @Override public void offered() { told.add("offered"); }
        @Override public void added(String key, PhoneConnection.Paired paired) { added = paired; told.add("added " + key); }
        @Override public void ask(String key, String code) { told.add("ask " + key + " " + code); }
        @Override public void off(String key, String on) { told.add("off " + key + " " + on); }
        @Override public void failed(String key) { told.add("failed " + key); }
    }

    /** What a PC of a company gives the phone with key `phone`. */
    private static Map<String, Object> grant(byte[] companySeed, String phone, String deviceId) {
        String company = pub(companySeed);
        Map<String, Object> cert = Json.map("company", company, "device", 3, "user", 2, "key", phone, "sig", Crypto.b64url(Crypto.sign(companySeed, Crypto.utf8(Proofs.certText(company, 3, 2, phone)))));
        Map<String, Object> row = Json.map("user", Json.map("name", "Ana"), "device", Json.map("n", 3, "user", 2, "kind", "phone", "name", "Pixel", "key", phone, "ref", deviceId, "addedAt", 1), "by", "x", "sig", "y");
        return Json.object(Json.write(Json.map("company", Json.map("key", Json.map("pub", company, "pkcs8", "secret"), "name", "Second Lab"), "cert", cert, "row", row, "me", Json.map("user", 2, "device", 3),
                "devices", Arrays.asList(Json.map("n", 1, "user", 2, "kind", "pc", "name", "PC", "key", pub(Crypto.random(32)), "ref", "dev_pc", "addedAt", 1)), "phone", Json.map("deviceId", deviceId))));
    }

    /** A real PeerChannel over a pipe that answers the hello with link-v1.json's welcome; sent() opens what the phone sent. */
    private static final class Rig {
        final List<byte[]> frames = new ArrayList<>();
        final PeerChannel channel;
        Rig() throws Exception {
            byte[] ephPrivate = hex(Json.str(link, "ephPrivate"));
            byte[] ephPublic = new byte[32];
            X25519.generatePublicKey(ephPrivate, 0, ephPublic, 0);
            Pipe pipe = new Pipe() {
                Listener listener;
                boolean closed;
                int texts;
                @Override public void listen(Listener listener) { this.listener = listener; }
                @Override public boolean isClosed() { return closed; }
                @Override public void sendText(String text) { if (++texts == 1) listener.message(Json.str(link, "welcome").getBytes(StandardCharsets.UTF_8), true); }
                @Override public void sendBinary(byte[] data) { frames.add(data); }
                @Override public void close() { closed = true; }
            };
            channel = PeerChannel.connect(pipe, hex(Json.str(link, "phoneSeed")), Json.str(link, "phoneDeviceId"), hex(Json.str(link, "pcPublic")), new PeerChannel.Listener() {
                @Override public void message(Map<String, Object> message) {}
                @Override public void closed() {}
            }, new byte[][] {ephPrivate, ephPublic}, hex(Json.str(link, "nonce")));
        }
        List<String> sent() {
            List<String> out = new ArrayList<>();
            byte[] key = hex(Json.str(link, "clientToServerKey"));
            for (int i = 0; i < frames.size(); i++) out.add(new String(Crypto.open(key, i, frames.get(i), 8, frames.get(i).length - 8), StandardCharsets.UTF_8));
            return out;
        }
        List<Map<String, Object>> adds() {
            List<Map<String, Object>> out = new ArrayList<>();
            for (String text : sent()) if ("add".equals(Json.object(text).get("t"))) out.add(Json.object(text));
            return out;
        }
    }

    private static String pub(byte[] seed) { return Crypto.b64url(Crypto.ed25519Public(seed)); }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> cast(Object value) { return (Map<String, Object>) value; }

    private static byte[] hex(String text) {
        byte[] out = new byte[text.length() / 2];
        for (int i = 0; i < out.length; i++) out[i] = (byte) Integer.parseInt(text.substring(2 * i, 2 * i + 2), 16);
        return out;
    }

    private static void check(boolean value, String what) { assertions++; if (!value) throw new AssertionError(what); }
    private static void equal(Object expected, Object actual) { assertions++; if (!expected.equals(actual)) throw new AssertionError("Expected " + expected + ", got " + actual); }
}
