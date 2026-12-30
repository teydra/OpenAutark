// Owns: the proof that the bytes of "Autark without our server" (PR 0) can be written from the design's text and the vectors alone: Java
// computes every value of apps/desktop/test/link-vectors/find-v1.json, proof-v2.json and row-v1.json itself, builds the words and
// messages in our order and compares; then single bytes are changed, and nothing changed may pass. The app's own classes (PR 4) get
// checked here in place of FindBytes, FindSdp, FindPair and FindRows. Never: the network, relays or WebRTC.
package com.teydralab.autark.android.relay;

import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.stream.Collectors;

public final class FindVectorsTest {
    private static int assertions;
    private static final List<String> WRONG = new ArrayList<>();

    public static void main(String[] args) throws Exception {
        Map<String, Object> find = vectors("find-v1.json"), proof = vectors("proof-v2.json"), row = vectors("row-v1.json");
        devices(at(find, "devices"));
        for (Object value : list(find, "roots")) root(of(value), at(find, "devices"));
        topicsAndOrder(at(find, "topics"), at(find, "order"));
        seal(at(find, "seal"));
        messages(at(find, "messages"), (Long) find.get("now"), FindBytes.unhex(text(at(find, "topics"), "root")));
        words(at(find, "words"));
        addresses(at(find, "places"), at(find, "qr"), at(find, "link"));
        for (Object value : list(find, "sdp")) {
            Map<String, Object> one = of(value);
            same("sdp: " + one.get("why"), one.get("out"), FindSdp.checked(text(one, "op"), (Long) one.get("try"), text(one, "in")));
        }
        for (Object value : list(proof, "ceremonies")) ceremony(of(value), proof);
        rows(row);
        for (String wrong : WRONG) System.out.println(wrong);
        if (!WRONG.isEmpty()) throw new AssertionError(WRONG.size() + " of " + assertions + " are wrong");
        System.out.println("Finding each other without a server, against the desktop's vectors: " + assertions + " assertions");
    }

    // ------------------------------------------------------------------ find-v1.json

    private static void devices(Map<String, Object> devices) {
        for (Object value : list(devices, "each")) {
            Map<String, Object> one = of(value);
            byte[] seed = bytes(one, "seed"), key = Crypto.ed25519Public(seed), secret = FindBytes.findSecret(seed);
            same("device key", one.get("key"), Crypto.hex(key));
            same("device key in letters", one.get("keyB64url"), Crypto.b64url(key));
            same("fingerprint", one.get("fingerprint"), Crypto.fingerprint(key));
            same("find secret", one.get("findSecret"), Crypto.hex(secret));
            same("find public", one.get("findPublic"), Crypto.hex(FindBytes.findPublic(key)));
            same("find public from the secret", one.get("findPublic"), Crypto.hex(Crypto.x25519(secret, FindPair.BASE)));
        }
        for (Object value : list(devices, "odd")) same("odd key: " + of(value).get("why"), of(value).get("findPublic"), Crypto.hex(FindBytes.findPublic(bytes(of(value), "key"))));
        for (Object key : list(devices, "noRoot")) {
            boolean refused = false;
            try { FindBytes.pairRoot(bytes(of(list(devices, "each").get(0)), "seed"), FindBytes.unhex((String) key)); } catch (RuntimeException error) { refused = true; }
            same("no root for " + key, true, refused);
        }
    }

    private static void root(Map<String, Object> one, Map<String, Object> devices) {
        Map<String, Object> from = at(one, "from"), steps = at(one, "steps");
        String kind = text(one, "kind");
        byte[] root = null, place = null;
        switch (kind) {
            case "pair": {
                Map<String, Object> mine = of(list(devices, "each").get(((Long) list(from, "devices").get(0)).intValue()));
                Map<String, Object> theirs = of(list(devices, "each").get(((Long) list(from, "devices").get(1)).intValue()));
                byte[] key = bytes(mine, "key"), other = bytes(theirs, "key");
                same("pair: x25519", steps.get("x25519"), Crypto.hex(Crypto.x25519(FindBytes.findSecret(bytes(mine, "seed")), FindBytes.findPublic(other))));
                same("pair: salt", steps.get("salt"), Crypto.hex(FindBytes.pairSalt(key, other)));
                root = FindBytes.pairRoot(bytes(mine, "seed"), other);
                same("pair: from the other side", Crypto.hex(root), Crypto.hex(FindBytes.pairRoot(bytes(theirs, "seed"), key)));
                place = Crypto.sha256(from.get("listener").equals(0L) ? key : other);
                break;
            }
            case "door": {
                String fingerprint = Crypto.fingerprint(bytes(of(list(devices, "each").get(((Long) from.get("listener")).intValue())), "key"));
                same("door: text", steps.get("text"), "wf-root-door-v1|" + fingerprint);
                root = FindBytes.hashed("wf-root-door-v1", Crypto.utf8(fingerprint));
                place = FindBytes.unhex(fingerprint);
                break;
            }
            case "number": {
                String label = "wf-root-" + from.get("whose") + "-v1";
                same("number: text", steps.get("text"), label + "|" + from.get("digits"));
                root = place = FindBytes.hashed(label, Crypto.utf8(text(from, "digits")));
                break;
            }
            case "qr": root = place = FindBytes.hashed("wf-root-qr-v1", bytes(from, "value")); break;
            case "code": root = place = FindBytes.hashed("wf-root-code-v1", Crypto.utf8(text(from, "last43"))); break;
            case "link": {
                root = FindBytes.linkRoot(text(from, "last33"));
                place = Arrays.copyOf(FindBytes.readLast33(text(from, "last33")), 8);
                same("link: host", steps.get("host"), Crypto.hex(place));
                break;
            }
            case "talk": {
                byte[] reply = bytes(from, "replySeed"), answer = bytes(from, "answerSeed"), q = bytes(from, "q");
                same("talk: reply key", from.get("replyKey"), Crypto.hex(Crypto.x25519(reply, FindPair.BASE)));
                same("talk: answer key", from.get("answerKey"), Crypto.hex(Crypto.x25519(answer, FindPair.BASE)));
                same("talk: x25519", steps.get("x25519"), Crypto.hex(Crypto.x25519(reply, bytes(from, "answerKey"))));
                root = FindBytes.talkRoot(reply, bytes(from, "answerKey"), q);
                same("talk: from the other side", Crypto.hex(root), Crypto.hex(FindBytes.talkRoot(answer, bytes(from, "replyKey"), q)));
                place = bytes(one, "place"); // the root the talk began on: the QR's, compared above
                break;
            }
            default: same("a kind of root", "known", kind);
        }
        same(kind + ": root", one.get("root"), Crypto.hex(root));
        same(kind + ": place", one.get("place"), Crypto.hex(place));
        same(kind + ": topic key", at(one, "keys").get("topic"), Crypto.hex(FindBytes.derive(root, "topic")));
        same(kind + ": seal key", at(one, "keys").get("seal"), Crypto.hex(FindBytes.derive(root, "seal")));
        same(kind + ": rank key", at(one, "keys").get("rank"), Crypto.hex(FindBytes.derive(place, "rank")));
        same(kind + ": topic", one.get("topic"), FindBytes.topic(root, 499583));
        List<Object> hosts = new ArrayList<>(list(one, "order"));
        Collections.sort(hosts, (a, b) -> ((String) a).compareTo((String) b));
        same(kind + ": order", one.get("order"), FindBytes.order(place, hosts));
    }

    private static void topicsAndOrder(Map<String, Object> topics, Map<String, Object> order) {
        byte[] root = bytes(topics, "root"), place = bytes(order, "place");
        for (Object value : list(topics, "at")) {
            Map<String, Object> one = of(value);
            long hour = Math.floorDiv((Long) one.get("ts"), 3600L);
            same("hour", one.get("hour"), hour);
            same("hour as text", one.get("text"), "t" + hour);
            same("topic", one.get("topic"), FindBytes.topic(root, hour));
            same("listener's topics", one.get("listener"), Arrays.asList(FindBytes.topic(root, hour - 1), FindBytes.topic(root, hour), FindBytes.topic(root, hour + 1)));
        }
        List<Object> hosts = new ArrayList<>();
        for (Object value : list(order, "values")) {
            same("order value of " + of(value).get("relay"), of(value).get("value"), FindBytes.orderValue(place, text(of(value), "relay")));
            hosts.add(of(value).get("relay"));
        }
        same("order", order.get("order"), FindBytes.order(place, hosts));
    }

    private static void seal(Map<String, Object> seal) {
        byte[] root = FindBytes.pairRoot(seedOf(1), Crypto.ed25519Public(seedOf(2))), iv = bytes(seal, "iv");
        same("seal key", seal.get("key"), Crypto.hex(FindBytes.derive(root, "seal")));
        same("most JSON", seal.get("mostJson"), (long) FindBytes.MOST_JSON);
        same("sizes", list(seal, "sizes").stream().map(size -> of(size).get("size")).collect(Collectors.toList()), Arrays.stream(FindBytes.SIZES).mapToObj(size -> (Object) (long) size).collect(Collectors.toList()));
        for (Object value : list(seal, "lengths")) {
            Map<String, Object> one = of(value);
            byte[] json = new byte[((Long) one.get("length")).intValue()];
            Arrays.fill(json, (byte) text(seal, "fill").charAt(0));
            String content = FindBytes.seal(root, iv, json);
            same("size of " + json.length, one.get("size"), (long) FindBytes.padded(json).length);
            same("letters of " + json.length, one.get("characters"), (long) content.length());
            same("hash of " + json.length, one.get("sha256"), Crypto.hex(Crypto.sha256(Crypto.utf8(content))));
            same("opened " + json.length, Crypto.hex(json), Crypto.hex(FindBytes.open(root, content)));
        }
        Map<String, Object> whole = at(seal, "whole");
        byte[] json = Crypto.utf8(text(whole, "json"));
        String content = text(whole, "content");
        same("plain text", whole.get("plain"), Crypto.hex(FindBytes.padded(json)));
        same("sealed", content, FindBytes.seal(root, iv, json));
        same("opened", whole.get("json"), new String(FindBytes.open(root, content), java.nio.charset.StandardCharsets.UTF_8));
        for (Object value : list(seal, "closed")) same("closed: " + of(value).get("why"), null, FindBytes.open(root, text(of(value), "content")));
        byte[] raw = java.util.Base64.getDecoder().decode(content);
        for (int i = 0; i < raw.length; i++) {
            raw[i] ^= 1;
            same("sealed, byte " + i + " changed", null, FindBytes.open(root, java.util.Base64.getEncoder().encodeToString(raw)));
            raw[i] ^= 1;
        }
    }


    private static byte[] seedOf(int number) {
        byte[] seed = new byte[32];
        Arrays.fill(seed, (byte) number);
        return seed;
    }

    private static void messages(Map<String, Object> messages, long now, byte[] root) {
        for (Object value : list(messages, "largest")) {
            Map<String, Object> one = of(value);
            String json = text(one, "json");
            byte[] raw = Crypto.utf8(json);
            same("largest, bytes: " + one.get("name"), one.get("bytes"), (long) raw.length);
            same("largest, read: " + one.get("name"), null, FindBytes.refused(raw, now));
            same("largest, written: " + one.get("name"), json, FindBytes.written(mixed(of(FindJson.read(json)))));
            String content = FindBytes.seal(root, bytes(one, "iv"), raw);
            same("largest, letters: " + one.get("name"), one.get("characters"), (long) content.length());
            same("largest, sealed: " + one.get("name"), one.get("content"), content);
            same("largest, opened: " + one.get("name"), Crypto.hex(raw), Crypto.hex(FindBytes.open(root, text(one, "content"))));
        }
        for (Object value : list(messages, "ways")) {
            Map<String, Object> one = of(value);
            same("read: " + one.get("why"), null, FindBytes.refused(Crypto.utf8(text(one, "json")), (Long) one.get("now")));
            if (one.get("written") != null) same("written: " + one.get("why"), one.get("written"), FindBytes.written(mixed(of(FindJson.read(text(one, "json"))))));
        }
        for (Object value : list(messages, "refused")) {
            Map<String, Object> one = of(value);
            same("refused: " + one.get("why"), one.get("refused"), FindBytes.refused(Crypto.utf8(text(one, "json")), (Long) one.get("now")));
        }
    }

    private static void words(Map<String, Object> words) {
        for (Object value : list(words, "good")) {
            byte[] json = Crypto.utf8(text(of(value), "json"));
            same("word, bytes", of(value).get("bytes"), (long) json.length);
            same("word: " + of(value).get("json"), true, FindBytes.isWord(json));
        }
        for (Object value : list(words, "bad")) same("bad word: " + of(value).get("why"), false, FindBytes.isWord(Crypto.utf8(text(of(value), "json"))));
        for (Object value : list(words, "ways")) same("word, written: " + of(value).get("why"), of(value).get("written"), written(text(of(value), "json")));
        Map<String, Object> cut = at(words, "cut");
        byte[] json = Crypto.utf8(text(cut, "json"));
        same("cut word, bytes", cut.get("bytes"), (long) json.length);
        same("pieces", FindJson.write(cut.get("pieces")), FindJson.write(FindBytes.cut(json, text(cut, "doc"))));
    }

    private static String written(String json) {
        Map<String, Object> word = FindBytes.word(Crypto.utf8(json));
        return word == null ? null : FindJson.write(word);
    }

    private static void addresses(Map<String, Object> places, Map<String, Object> qr, Map<String, Object> link) {
        for (Object value : list(places, "good")) same("place " + value, true, FindBytes.isPlace(value));
        for (Object value : list(places, "bad")) same("bad place " + value, false, FindBytes.isPlace(value));
        for (Object value : list(at(places, "turn"), "good")) same("turn " + value, true, FindBytes.isTurn(value));
        for (Object value : list(at(places, "turn"), "bad")) same("bad turn " + value, false, FindBytes.isTurn(value));
        for (Object value : list(qr, "good")) {
            Map<String, Object> one = of(value);
            byte[] raw = FindBytes.qrBytes(text(one, "want"), bytes(one, "fingerprint"), bytes(one, "value"), list(one, "at"));
            same("QR bytes", one.get("bytes"), Crypto.hex(raw));
            same("QR text", one.get("text"), FindBytes.qrText(raw));
            Map<String, Object> read = FindBytes.readQr(text(one, "text"));
            for (String field : new String[] {"want", "fingerprint", "value", "at"}) same("QR read: " + field, one.get(field), read.get(field));
        }
        for (Object value : list(qr, "also")) {
            Map<String, Object> one = of(value), read = FindBytes.readQr(text(one, "text"));
            same("QR: " + one.get("why"), one.get("as"), FindBytes.qrText(FindBytes.qrBytes(text(read, "want"), bytes(read, "fingerprint"), bytes(read, "value"), list(read, "at"))));
        }
        for (Object value : list(qr, "bad")) same("bad QR: " + of(value).get("why"), null, FindBytes.readQr(text(of(value), "text")));
        byte[] hostKey = bytes(link, "hostKey");
        same("host text", link.get("hostText"), "autark-meet-v3|" + Crypto.b64url(hostKey));
        same("host", of(list(link, "good").get(0)).get("host"), Crypto.hex(FindBytes.hostOf(hostKey)));
        for (Object value : list(link, "good")) {
            Map<String, Object> one = of(value);
            String last33 = FindBytes.last33(bytes(one, "host"), bytes(one, "secret"));
            same("last 33", one.get("last33"), last33);
            same("link", one.get("link"), FindBytes.link(last33));
            same("link read", text(one, "host") + one.get("secret"), Crypto.hex(FindBytes.readLast33(last33)));
        }
        for (Object value : list(link, "bad")) same("bad link: " + of(value).get("why"), null, FindBytes.readLast33(text(of(value), "last33")));
    }

    // ------------------------------------------------------------------ proof-v2.json

    private static void ceremony(Map<String, Object> one, Map<String, Object> all) {
        String want = text(one, "want"), name = want + ": ";
        Map<String, Object> began = at(one, "began"), asks = at(one, "asks"), takes = at(one, "takes"), steps = at(one, "steps"), signed = at(one, "signed");
        // The request, and the talk it leads to.
        String place = text(began, "place");
        byte[] secret, root;
        if (place.equals("qr")) {
            secret = bytes(began, "value");
            root = FindBytes.hashed("wf-root-qr-v1", secret);
        } else if (place.equals("code")) {
            secret = Arrays.copyOfRange(FindBytes.b64u(began.get("last43")), 16, 32);
            root = FindBytes.hashed("wf-root-code-v1", Crypto.utf8(text(began, "last43")));
        } else {
            secret = Crypto.utf8(text(began, "digits"));
            root = FindBytes.hashed("wf-root-" + (want.equals("company") ? "company" : "person") + "-v1", Crypto.utf8(place));
        }
        same(name + "root", began.get("root"), Crypto.hex(root));
        same(name + "relay place", began.get("relayPlace"), Crypto.hex(root));
        byte[] reply = bytes(at(one, "reply"), "asker"), answer = bytes(at(one, "reply"), "taker");
        same(name + "rk", asks.get("rk"), Crypto.b64url(Crypto.x25519(reply, FindPair.BASE)));
        same(name + "ak", takes.get("ak"), Crypto.b64url(Crypto.x25519(answer, FindPair.BASE)));
        same(name + "talk", at(one, "talk").get("root"), Crypto.hex(FindBytes.talkRoot(reply, FindBytes.b64u(takes.get("ak")), bytes(asks, "q"))));
        same(name + "talk's relay place", at(one, "talk").get("relayPlace"), Crypto.hex(root));

        // The numbers.
        FindPair pair = new FindPair(want, text(one, "kind"), place, text(asks, "q"), text(asks, "rk"), text(takes, "ak"));
        byte[] scalar = bytes(steps, "askerScalar"), other = bytes(steps, "takerScalar"), generator = pair.generator(secret);
        byte[] askerY = Crypto.x25519(scalar, generator), takerY = Crypto.x25519(other, generator);
        String key = keyOf(all, text(one, "taker")), own = keyOf(all, text(one, "asker"));
        String id = want.equals("company") ? keyOf(all, "company") : keyOf(all, "root");
        byte[] data = FindPair.takerData(id, key), session = pair.session(scalar, takerY, askerY, takerY, data);
        same(name + "secret", steps.get("secret"), Crypto.hex(secret));
        same(name + "channel", steps.get("channel"), Crypto.hex(pair.channel));
        same(name + "generator string", steps.get("generatorString"), Crypto.hex(Cpace.generatorString(secret, pair.channel, pair.sid)));
        same(name + "generator hash", steps.get("generatorHash"), Crypto.hex(Arrays.copyOf(Crypto.sha512(Cpace.generatorString(secret, pair.channel, pair.sid)), 32)));
        same(name + "generator", steps.get("generator"), Crypto.hex(generator));
        same(name + "asker's y", steps.get("askerY"), Crypto.hex(askerY));
        same(name + "taker's y", steps.get("takerY"), Crypto.hex(takerY));
        same(name + "shared", steps.get("shared"), Crypto.hex(Crypto.x25519(scalar, takerY)));
        same(name + "taker's data", steps.get("takerData"), Crypto.hex(data));
        same(name + "session key", steps.get("session"), Crypto.hex(session));
        same(name + "session key of the taker", steps.get("session"), Crypto.hex(pair.session(other, askerY, askerY, takerY, data)));
        same(name + "mac key", steps.get("macKey"), Crypto.hex(Crypto.sha512(Crypto.concat(Crypto.utf8("CPaceMac"), pair.sid, session))));
        byte[] askerProof = pair.proof(session, askerY, FindBytes.NONE), takerProof = pair.proof(session, takerY, data);
        same(name + "asker's proof", steps.get("askerProof"), Crypto.hex(askerProof));
        same(name + "taker's proof", steps.get("takerProof"), Crypto.hex(takerProof));
        String join = FindPair.join(session);
        same(name + "join", steps.get("join"), join);

        // The words, each built here and compared with its whole text.
        String y1 = Crypto.b64url(askerY), y2 = Crypto.b64url(takerY);
        List<Object> words = new ArrayList<>();
        for (Object value : list(one, "words")) words.add(of(value).get("word"));
        Map<String, Object> theirMine = of(words.get(2)), theirDone = of(words.get(3));
        List<Object> chain, taken = new ArrayList<>();
        if (want.equals("company")) {
            String text = Proofs.certText(id, 1, 1, key);
            chain = Collections.singletonList(FindJson.map("company", id, "device", 1L, "user", 1L, "key", key, "sig", sign(all, "company", text)));
            checkSigned(name, signed, "certificate", "company", text, of(chain.get(0)).get("sig"));
        } else {
            // The person's list: the root, the first device, and for `device` the PC with its fixed join.
            chain = new ArrayList<>(Collections.singletonList(opened(all, "root", "first")));
            if (key.equals(keyOf(all, "pc"))) chain.add(added(all, "root", "first", "pc", text(of(list(of(words.get(1)), "chain").get(1)), "join")));
        }
        String whoText = pair.whoText(y2), mineText = pair.mineText(y1), whoSig = sign(all, text(one, "taker"), whoText), mineSig = sign(all, text(one, "asker"), mineText);
        checkSigned(name, signed, "who", text(one, "taker"), whoText, whoSig);
        checkSigned(name, signed, "mine", text(one, "asker"), mineText, mineSig);
        Map<String, Object> who = FindJson.map("w", "who", "y", y2, "proof", Crypto.b64url(takerProof), "id", id, "key", key, "sig", whoSig, "chain", chain);
        Map<String, Object> mine = FindJson.map("w", "mine", "proof", Crypto.b64url(askerProof), "key", own, "sig", mineSig, "name", theirMine.get("name"));
        Map<String, Object> done = FindJson.map("w", "done", "name", theirDone.get("name"), "dev", theirDone.get("dev"));
        String person = null;
        if (want.equals("device")) {
            Map<String, Object> add = added(all, "root", "pc", "phone", join);
            checkSigned(name, signed, "join", "phone", com.teydralab.autark.android.person.Entry.joinText(id, key, own, join), add.get("sig"));
            checkSigned(name, signed, "add", "pc", com.teydralab.autark.android.person.Entry.addText(id, key, own, join), add.get("yes"));
            mine.put("joinSig", add.get("sig"));
            taken.addAll(chain);
            taken.add(add);
            done.put("list", taken);
        } else if (want.equals("person")) {
            person = keyOf(all, "friend root");
            mine.put("id", person);
            mine.put("chain", Collections.singletonList(opened(all, "friend root", "friend")));
            done.put("note", note(all, id, person, "first"));
            checkSigned(name, signed, "note", "first", FindPair.noteText(id, person, key), of(done.get("note")).get("signed"));
        } else {
            Map<String, Object> grant = at(one, "grant");
            done.put("grant", Proofs.sealGrant(session, pair.sid, text(grant, "plain")));
            same(name + "grant key", grant.get("key"), Crypto.hex(Proofs.grantKey(session, pair.sid)));
            same(name + "grant opened", grant.get("plain"), Proofs.openGrantText(session, pair.sid, theirDone.get("grant")));
        }
        if (theirMine.containsKey("dev")) mine.put("dev", theirMine.get("dev"));
        same(name + "word point", FindJson.write(words.get(0)), FindJson.write(FindJson.map("w", "point", "y", y1)));
        same(name + "word who", FindJson.write(words.get(1)), FindJson.write(who));
        same(name + "word mine", FindJson.write(theirMine), FindJson.write(mine));
        same(name + "word done", FindJson.write(theirDone), FindJson.write(done));
        for (Object word : words) same(name + "a word in its right form", true, FindBytes.isWord(Crypto.utf8(FindJson.write(word))));

        // The checks: the right words pass, every wrong one of the vectors is refused for its reason.
        Map<String, Object> sought = at(began, "sought");
        String me = person == null ? own : person;
        same(name + "who is right", null, pair.refusedWho(who, sought, scalar, secret));
        if (sought.containsKey("olderNumber")) {
            same(name + "number", sought.get("number"), Crypto.companyId(id, true));
            same(name + "older number", sought.get("olderNumber"), Crypto.companyId(id));
            same(name + "bind", sought.get("bind"), Crypto.hex(FindPair.bindOf(FindBytes.b64u(id), FindBytes.b64u(key))));
        }
        same(name + "mine is right", null, pair.refusedMine(mine, session, y1, id, key));
        same(name + "done is right", null, pair.refusedDone(done, session, id, key, me));
        if (person != null) {
            Map<String, Object> back = FindJson.map("w", "done", "note", note(all, person, id, "friend"));
            checkSigned(name, signed, "noteBack", "friend", FindPair.noteText(person, id, own), of(back.get("note")).get("signed"));
            same(name + "word done, back", FindJson.write(words.get(4)), FindJson.write(back));
            same(name + "done, back, is right", null, pair.refusedDone(back, session, person, own, id));
        }
        for (Object value : list(all, "wrong")) {
            Map<String, Object> wrong = of(value), word = at(wrong, "word");
            if (!wrong.get("in").equals(want)) continue;
            Map<String, Object> to = wrong.containsKey("sought") ? at(wrong, "sought") : sought;
            String no = word.get("w").equals("who") ? pair.refusedWho(word, to, scalar, secret)
                : word.get("w").equals("mine") ? pair.refusedMine(word, session, y1, id, key) : pair.refusedDone(word, session, id, key, me);
            same(name + wrong.get("why"), wrong.get("no"), no);
        }
        for (Object value : list(all, "digits")) {
            Map<String, Object> wrong = of(value);
            if (!wrong.get("in").equals(want)) continue;
            byte[] shown = Crypto.utf8(text(wrong, "digits")), y = Crypto.x25519(scalar, pair.generator(shown)), theirs = bytes(wrong, "takerY");
            same(name + "y for other digits", wrong.get("askerY"), Crypto.hex(y));
            byte[] expected = pair.session(scalar, theirs, y, theirs, data), sent = pair.session(other, y, y, takerY, data);
            Map<String, Object> word = FindJson.map("w", "who", "y", Crypto.b64url(theirs), "proof", Crypto.b64url(pair.proof(sent, takerY, data)), "id", id, "key", key,
                "sig", sign(all, text(one, "taker"), pair.whoText(Crypto.b64url(theirs))), "chain", chain);
            same(name + "other digits", wrong.get("no"), pair.refusedWho(word, sought, scalar, shown));
            if (!wrong.containsKey("takerProofSent")) continue;
            same(name + "other digits, proof sent", wrong.get("takerProofSent"), Crypto.hex(pair.proof(sent, takerY, data)));
            same(name + "other digits, proof expected", wrong.get("takerProofExpected"), Crypto.hex(pair.proof(expected, theirs, data)));
        }
        // One bit changed in any of the texts that carry bytes, and the word is refused.
        for (Map<String, Object> changed : bitsChanged(who, false)) same(name + "who, one bit changed", true, pair.refusedWho(changed, sought, scalar, secret) != null);
        for (Map<String, Object> changed : bitsChanged(mine, want.equals("company"))) same(name + "mine, one bit changed", true, pair.refusedMine(changed, session, y1, id, key) != null);
        // `dev` only informs, but for the guest of a company; the grant is sealed, so each of its bytes counts.
        for (Map<String, Object> changed : bitsChanged(done, false)) same(name + "done, one bit changed", true, pair.refusedDone(changed, session, id, key, me) != null);
        if (!done.containsKey("grant")) return;
        byte[] sealed = FindBytes.b64u(done.get("grant"));
        for (int i = 0; i < sealed.length; i++) {
            byte[] broken = sealed.clone();
            broken[i] ^= 1 << i % 8;
            done.put("grant", Crypto.b64url(broken));
            same(name + "grant, byte " + i, "grant", pair.refusedDone(done, session, id, key, me));
        }
    }

    private static Map<String, Object> opened(Map<String, Object> all, String root, String first) {
        String r = keyOf(all, root), key = keyOf(all, first);
        return FindJson.map("t", "open", "root", r, "key", key, "yes", sign(all, root, com.teydralab.autark.android.person.Entry.openText(r, key)),
            "sig", sign(all, first, com.teydralab.autark.android.person.Entry.firstText(r, key)));
    }

    private static Map<String, Object> added(Map<String, Object> all, String root, String by, String device, String join) {
        String r = keyOf(all, root), b = keyOf(all, by), key = keyOf(all, device);
        return FindJson.map("t", "add", "root", r, "by", b, "key", key, "join", join, "yes", sign(all, by, com.teydralab.autark.android.person.Entry.addText(r, b, key, join)),
            "sig", sign(all, device, com.teydralab.autark.android.person.Entry.joinText(r, b, key, join)));
    }

    private static Map<String, Object> note(Map<String, Object> all, String me, String them, String by) {
        return FindJson.map("me", me, "them", them, "by", keyOf(all, by), "signed", sign(all, by, FindPair.noteText(me, them, keyOf(all, by))));
    }

    private static void checkSigned(String name, Map<String, Object> signed, String what, String by, String text, Object signature) {
        Map<String, Object> one = at(signed, what);
        same(name + what + " signed by", one.get("by"), by);
        same(name + what + " text", one.get("text"), text);
        same(name + what + " signature", one.get("signature"), signature);
    }

    private static byte[] seed(Map<String, Object> all, String name) {
        return list(all, "keys").stream().filter(key -> of(key).get("name").equals(name)).map(key -> bytes(of(key), "seed")).findFirst().get();
    }

    private static String keyOf(Map<String, Object> all, String name) { return Crypto.b64url(Crypto.ed25519Public(seed(all, name))); }

    private static String sign(Map<String, Object> all, String name, String text) { return Crypto.b64url(Crypto.sign(seed(all, name), Crypto.utf8(text))); }

    // ------------------------------------------------------------------ row-v1.json

    private static void rows(Map<String, Object> row) {
        for (Object value : list(row, "keys")) same("row key", of(value).get("pub"), Crypto.b64url(Crypto.ed25519Public(bytes(of(value), "seed"))));
        Map<String, Object> company = at(row, "company"), own = at(row, "own"), friend = at(row, "friend");
        for (Object value : list(company, "cases")) {
            Map<String, Object> one = of(value);
            verdict("company row: ", one, one.get("takes"), rows -> FindRows.company(at(company, "list"), one.get("key"), rows));
        }
        for (Object value : list(own, "cases")) {
            Map<String, Object> one = of(value);
            verdict("own row: ", one, one.get("in"), rows -> FindRows.own(list(own, "held"), text(one, "key"), rows));
        }
        for (Object value : list(friend, "cases")) {
            Map<String, Object> one = of(value);
            verdict("friend's row: ", one, one.containsKey("friend") ? Collections.singletonList(one.get("friend")) : null, rows -> FindRows.friend(list(friend, "held"), text(one, "key"), rows));
        }
    }

    private static void verdict(String name, Map<String, Object> one, Object keys, java.util.function.Function<List<Object>, FindRows.Verdict> rule) {
        FindRows.Verdict verdict = rule.apply(list(one, "rows"));
        same(name + one.get("why") + ", the no", one.get("no"), verdict.no);
        same(name + one.get("why") + ", what it brings", keys, verdict.keys);
        if (verdict.no != null) return;
        Map<String, Object> whole = FindJson.map("rows", list(one, "rows"));
        List<Map<String, Object>> changes = bitsChanged(whole, true);
        // A row in front of the one the reader starts from may be anybody's, but it is still well formed and rightly signed.
        for (Map<String, Object> changed : changes) same(name + one.get("why") + ", one bit changed", true, rule.apply(list(changed, "rows")).no != null);
    }

    // ------------------------------------------------------------------ helpers

    /** Copies of `whole`, each with one bit changed in one of its texts that carry bytes (keys, signatures, proofs, ids, joins). */
    private static List<Map<String, Object>> bitsChanged(Map<String, Object> whole, boolean dev) {
        List<Map<String, Object>> out = new ArrayList<>();
        int texts = carried(whole, -1, new int[1], dev);
        for (int i = 0; i < texts; i++) {
            Map<String, Object> copy = of(FindJson.read(FindJson.write(whole)));
            carried(copy, i, new int[1], dev);
            out.add(copy);
        }
        return out;
    }

    /** Counts those texts and changes the one with this number; `dev` says whether that field counts too. */
    private static int carried(Object value, int change, int[] count, boolean dev) {
        if (value instanceof List) for (Object item : (List<?>) value) carried(item, change, count, dev);
        if (!(value instanceof Map)) return count[0];
        for (Map.Entry<String, Object> field : of(value).entrySet()) {
            if (field.getKey().equals("dev") && !dev) continue;
            byte[] raw = FindBytes.b64u(field.getValue());
            if (raw != null && (raw.length == 16 || raw.length == 32 || raw.length == 64)) {
                if (count[0]++ != change) continue;
                raw[change % raw.length] ^= 1;
                field.setValue(Crypto.b64url(raw));
            } else carried(field.getValue(), change, count, dev);
        }
        return count[0];
    }

    /** The same fields the other way round, so that the order in a written text comes from us. */
    private static Map<String, Object> mixed(Map<String, Object> message) {
        List<String> names = new ArrayList<>(message.keySet());
        Collections.reverse(names);
        Map<String, Object> out = new java.util.LinkedHashMap<>();
        for (String name : names) out.put(name, message.get(name) instanceof Map ? mixed(of(message.get(name))) : message.get(name));
        return out;
    }

    private static Map<String, Object> vectors(String name) throws Exception {
        Path file = Paths.get(System.getProperty("autark.android"), "../desktop/test/link-vectors", name);
        return of(FindJson.read(Files.readAllBytes(file)));
    }

    private static Map<String, Object> of(Object value) { return Objects.requireNonNull(FindJson.object(value), "no object"); }

    private static Map<String, Object> at(Map<String, Object> value, String name) { return Objects.requireNonNull(FindJson.object(value.get(name)), name); }

    private static List<Object> list(Map<String, Object> value, String name) { return Objects.requireNonNull(FindJson.list(value.get(name)), name); }

    private static String text(Map<String, Object> value, String name) { return Objects.requireNonNull((String) value.get(name), name); }

    private static byte[] bytes(Map<String, Object> value, String name) { return FindBytes.unhex(text(value, name)); }

    private static void same(String what, Object expected, Object actual) {
        assertions++;
        if (!Objects.equals(expected, actual)) WRONG.add("WRONG " + what + ": expected " + brief(expected) + ", got " + brief(actual));
    }

    private static String brief(Object value) {
        String text = String.valueOf(value);
        return text.length() > 300 ? text.substring(0, 300) + "… (" + text.length() + ")" : text;
    }
}
