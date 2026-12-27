package com.teydralab.autark.android.person;

import static com.teydralab.autark.android.person.People.check;
import static com.teydralab.autark.android.person.People.equal;
import static com.teydralab.autark.android.person.People.said;

import com.teydralab.autark.android.person.Phone.When;
import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import java.io.File;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;
import java.util.function.Supplier;

/**
 * What this phone keeps of My ID, and its key: whatever stops the app, fills the disk, spoils the file or shuts the key store, the phone
 * stays the device it was, or says that it does not know. After the desktop's test/unit/person/record.test.ts and states.test.ts.
 */
public final class PersonRecordTest {
    public static void main(String[] args) throws Exception {
        aLookWritesNothing();
        noPrivateKeyOnTheDisk();
        stoppedAtEveryStep();
        aFullDisk();
        aLostRecord();
        aSpoiledFile();
        aFileThatFitsItsSumButNotTheRules();
        aNewerVersion();
        aKeyStoreThatIsShut();
        aCopy();
        aKeyThatCannotBeKept();
        aDiskThatDoesNotAnswer();
        aChangeThatCouldNotBeReadAgain();
        aRealFolder();
        System.out.println("PersonRecordTest: " + People.assertions + " assertions");
    }

    private static void aLookWritesNothing() {
        Phone phone = new Phone();
        equal(Look.Is.NONE, phone.is(), "a new phone");
        phone.speak();
        equal(0, phone.disk.files.size(), "files after a look and a speaker");
        equal(0, phone.chances.size(), "keys made before anybody asked for one");
        phone.speaker.begin(false);
        equal(Look.Is.IN, phone.is(), "after the first press");
        equal(1, phone.store.look().list.entries.size(), "entries of a new My ID");
        byte[] before = phone.record();
        phone.speaker.trusts("x");
        phone.speaker.proof();
        phone.start();
        phone.speak();
        check(Arrays.equals(before, phone.record()), "looking and speaking again write nothing");
    }

    private static void noPrivateKeyOnTheDisk() {
        Phone phone = Phone.begun();
        phone.speaker.newKey();
        equal(3, phone.chances.size(), "the device's key, the person's and the next one");
        for (Map.Entry<String, byte[]> file : phone.disk.files.entrySet()) {
            String text = new String(file.getValue(), StandardCharsets.ISO_8859_1);
            for (byte[] secret : phone.chances) {
                for (String how : new String[] { new String(secret, StandardCharsets.ISO_8859_1), Crypto.hex(secret), Crypto.b64url(secret).substring(0, 14), Base64.getEncoder().encodeToString(secret).substring(0, 14) }) {
                    check(!text.contains(how), file.getKey() + " holds a private key that is not sealed");
                }
            }
        }
    }

    // ------------------------------------------------------------------ the app is stopped

    /** One change of a phone that `ready` makes; it is stopped before, in the middle of and after each step on the disk. */
    private static void stopped(String what, Supplier<Phone> ready, Consumer<Phone> change) {
        int stops = 0;
        for (int at = 0; ; at++) {
            boolean ran = false;
            for (When when : When.values()) {
                Phone phone = ready.get();
                Look old = phone.store.look();
                phone.killAt(at, when);
                boolean through = false;
                try { change.accept(phone); through = true; } catch (Phone.Killed stopped) { stops++; }
                String where = what + ", step " + at + " " + when;
                phone.start();
                Look now = phone.store.look();
                check(now.is != Look.Is.LOST && now.is != Look.Is.DAMAGED, where + ": the record is " + now.is);
                boolean isOld = same(old, now);
                if (through) { check(!isOld, where + ": it was through and is not there"); ran = true; break; }
                if (!isOld) continue; // the new state, whole
                phone.speak();
                change.accept(phone); // the next try goes through
                phone.start();
                check(!same(old, phone.store.look()), where + ": the next try changed nothing");
            }
            if (ran) break;
        }
        check(stops >= 6, what + ": stopped only " + stops + " times");
    }

    private static boolean same(Look a, Look b) {
        return a.is == b.is && String.valueOf(a.me).equals(String.valueOf(b.me)) && String.valueOf(a.joins).equals(String.valueOf(b.joins)) && String.valueOf(a.joinsBy).equals(String.valueOf(b.joinsBy))
                && (a.list == null ? b.list == null : b.list != null && a.list.entries.size() == b.list.entries.size());
    }

    private static void stoppedAtEveryStep() {
        stopped("the first press", () -> { Phone phone = new Phone(); phone.speak(); return phone; }, phone -> speaking(phone).begin(false));
        stopped("a new key", Phone::begun, phone -> speaking(phone).newKey());
        Phone other = Phone.begun();
        stopped("on the way to another device", () -> { Phone phone = new Phone(); phone.speak().newKey(); return phone; },
                phone -> speaking(phone).joinBy(other.root(), other.me(), People.joinOf("x")));
        stopped("a device is let in", Phone::begun, phone -> phone.speaker.letIn(People.pub("B"), People.joinOf("B"),
                People.sign("B", Entry.joinText(phone.root(), phone.me(), People.pub("B"), People.joinOf("B")))));
        stopped("a device is removed", () -> withB(), phone -> speaking(phone).remove(People.pub("B"), new ArrayList<>(), new ArrayList<>()));
        stopped("this one leaves", Phone::begun, phone -> speaking(phone).leave());
        // The other one let it in and answered; the app stops while it takes that in.
        List<List<Object>> lists = new ArrayList<>();
        stopped("this one comes in", () -> {
            Phone host = Phone.begun();
            Phone phone = new Phone();
            String key = phone.speak().newKey();
            host.speaker.letIn(key, People.joinOf("in"), phone.speaker.joinBy(host.root(), host.me(), People.joinOf("in")).sig);
            lists.clear();
            lists.add(Phone.values(host.store.look().list.entries));
            return phone;
        }, phone -> equal(Speaker.Joined.IN, speaking(phone).joined(lists.get(0), new ArrayList<>()), "in"));
        // A damaged record is put aside: at no step does the phone look as if there never was one, but at the end.
        for (int at = 0; at < 2; at++) for (When when : When.values()) {
            Phone phone = Phone.begun();
            phone.record()[90] ^= 1;
            phone.start();
            phone.speak();
            phone.killAt(at, when);
            try { phone.speaker.startOver(); } catch (Phone.Killed stopped) { /* the point */ }
            phone.start();
            boolean done = at == 1 && when == When.AFTER;
            equal(done ? Look.Is.NONE : at == 1 || when == When.AFTER ? Look.Is.LOST : Look.Is.DAMAGED, phone.is(), "putting it aside, step " + at + " " + when);
        }
    }

    private static Speaker speaking(Phone phone) { return phone.speaker; }

    private static Phone withB() {
        Phone phone = Phone.begun();
        String join = People.joinOf("B");
        phone.speaker.letIn(People.pub("B"), join, People.sign("B", Entry.joinText(phone.root(), phone.me(), People.pub("B"), join)));
        return phone;
    }

    private static void aFullDisk() {
        Phone phone = withB();
        byte[] before = phone.record();
        phone.disk.full = true;
        fails(() -> phone.speaker.leave(), "a leave that is not on the disk");
        fails(() -> phone.speaker.remove(People.pub("B"), new ArrayList<>(), new ArrayList<>()), "a removal that is not on the disk");
        fails(() -> phone.speaker.newKey(), "a key that is not on the disk");
        check(Arrays.equals(before, phone.record()), "the old state stands");
        equal(Look.Is.IN, phone.is(), "with a full disk");
        check(phone.speaker.trusts(People.pub("B")), "and it goes on speaking");
        phone.disk.full = false;
        phone.speaker.leave();
        equal(Look.Is.LEFT, phone.is(), "with room again");
        Phone first = new Phone();
        first.speak();
        first.disk.full = true;
        fails(() -> first.speaker.begin(false), "a My ID that is not on the disk");
        fails(() -> first.speaker.sign(new byte[1], Speaker.As.NOW), "and nothing is signed with its key");
        equal(Look.Is.NONE, first.is(), "nothing began");
    }

    private static void fails(Runnable step, String what) {
        boolean failed = false;
        try { step.run(); } catch (UncheckedIOException | PersonError wanted) { failed = true; }
        check(failed, what + ": went through");
    }

    // ------------------------------------------------------------------ the file is not what it was

    private static void aLostRecord() {
        for (byte[] left : new byte[][] { null, new byte[0] }) {
            Phone phone = Phone.begun();
            if (left == null) phone.disk.files.remove(PersonRecord.FILE); else phone.disk.files.put(PersonRecord.FILE, left);
            phone.start();
            equal(Look.Is.LOST, phone.is(), "the file is gone");
            phone.speak();
            check(Phone.refusal(() -> phone.speaker.begin(false)).contains("conflict"), "nothing begins by itself");
            check(Phone.refusal(() -> phone.speaker.newKey()).contains("conflict"), "nor does a join");
            equal(Look.Is.LOST, phone.is(), "still");
            phone.speaker.startOver();
            equal(Look.Is.NONE, phone.is(), "the person said so");
            phone.speaker.begin(false);
            equal(Look.Is.IN, phone.is(), "and begins anew");
            check(Phone.refusal(() -> phone.speaker.startOver()).contains("is fine"), "a good record is not put aside");
        }
        Phone phone = Phone.begun();
        phone.disk.files.remove(PersonRecord.MARKER);
        phone.start();
        phone.speak().newKey();
        check(phone.disk.files.containsKey(PersonRecord.MARKER), "a marker that was removed comes back");
    }

    private static void aSpoiledFile() {
        Phone phone = Phone.begun();
        byte[] good = phone.record();
        for (int at = 0; at < good.length; at++) for (int bit = 1; bit < 256; bit <<= 1) {
            byte[] bad = good.clone();
            bad[at] ^= (byte) bit;
            phone.disk.files.put(PersonRecord.FILE, bad);
            Look.Is is = phone.is();
            if (is != Look.Is.DAMAGED && is != Look.Is.NEWER) throw new AssertionError("byte " + at + " wrong: " + is);
        }
        for (int length = 1; length < good.length; length++) {
            phone.disk.files.put(PersonRecord.FILE, Arrays.copyOf(good, length));
            if (phone.is() != Look.Is.DAMAGED) throw new AssertionError("cut to " + length + ": " + phone.is());
        }
        check(true, "each byte and each length");
        byte[] bad = Arrays.copyOf(good, good.length - 1);
        phone.disk.files.put(PersonRecord.FILE, bad);
        phone.start();
        phone.speak();
        check(Phone.refusal(() -> phone.speaker.begin(false)).contains("conflict"), "a damaged record is not written over");
        check(Arrays.equals(bad, phone.record()), "it is left as it is");
        phone.clock = 77;
        phone.speaker.startOver();
        check(Arrays.equals(bad, phone.disk.files.get(PersonRecord.FILE + ".77")), "the person's word puts it aside, whole");
        phone.disk.files.put(PersonRecord.FILE, good);
        equal(Look.Is.IN, phone.is(), "the good one is good");
    }

    /** The same file with other words in it and the right sum. */
    @SuppressWarnings("unchecked")
    private static Look.Is with(Phone phone, Consumer<Map<String, Object>> edit) {
        byte[] good = phone.record();
        String text = new String(good, StandardCharsets.UTF_8);
        Map<String, Object> body = (Map<String, Object>) Json.parse(text.substring(text.indexOf('\n') + 1));
        edit.accept(body);
        String after = Json.write(body);
        phone.disk.files.put(PersonRecord.FILE, Crypto.utf8("autark-my-id 1 " + Crypto.hex(Crypto.sha256(Crypto.utf8(after))) + "\n" + after));
        phone.start();
        Look.Is is = phone.is();
        phone.disk.files.put(PersonRecord.FILE, good);
        return is;
    }

    @SuppressWarnings("unchecked") private static List<Object> entries(Map<String, Object> body) { return (List<Object>) body.get("entries"); }
    @SuppressWarnings("unchecked") private static Map<String, Object> map(Object value) { return (Map<String, Object>) value; }

    private static void aFileThatFitsItsSumButNotTheRules() {
        Phone phone = withB();
        equal(Look.Is.IN, with(phone, body -> {}), "nothing changed");
        equal(Look.Is.DAMAGED, with(phone, body -> map(map(entries(body).get(1)).get("entry")).put("sig", People.sign("B", "x"))), "an entry nobody signed");
        equal(Look.Is.DAMAGED, with(phone, body -> entries(body).remove(0)), "a list without its beginning");
        equal(Look.Is.DAMAGED, with(phone, body -> map(entries(body).get(0)).remove("seen")), "an entry without its day");
        equal(Look.Is.DAMAGED, with(phone, body -> map(entries(body).get(0)).put("before", "no")), "nor with half of it");
        equal(Look.Is.DAMAGED, with(phone, body -> body.remove("entries")), "no entries at all");
        equal(Look.Is.DAMAGED, with(phone, body -> entries(body).clear()), "a key in a list that is gone");
        equal(Look.Is.DAMAGED, with(phone, body -> body.remove("now")), "a list without this phone's key");
        equal(Look.Is.DAMAGED, with(phone, body -> { body.remove("now"); body.remove("entries"); body.put("entries", new ArrayList<>()); }), "nothing at all is not `none`");
        equal(Look.Is.DAMAGED, with(phone, body -> map(body.get("now")).put("key", People.pub("X"))), "a key that the list does not have");
        equal(Look.Is.DAMAGED, with(phone, body -> map(body.get("now")).remove("root")), "a key of no list");
        equal(Look.Is.DAMAGED, with(phone, body -> map(body.get("now")).put("sealed", "?")), "a key that is none");
        phone.speak().newKey();
        equal(Look.Is.DAMAGED, with(phone, body -> map(body.get("next")).put("by", People.pub("B"))), "a join that is only half on its way");
        // A second My ID beside the own one is what this phone was in before; it changes nothing about the own one.
        equal(Look.Is.IN, with(phone, body -> { for (Object entry : said("R:A A+B")) entries(body).add(Json.map("entry", entry, "seen", 1, "before", true)); }), "one it was in before");
    }

    private static void aNewerVersion() {
        for (String version : new String[] { "2", "10", "99999999999" }) {
            Phone phone = Phone.begun();
            byte[] newer = Crypto.utf8("autark-my-id " + version + " something else\nthat this app does not know");
            phone.disk.files.put(PersonRecord.FILE, newer);
            phone.start();
            equal(Look.Is.NEWER, phone.is(), "version " + version);
            phone.speak();
            check(Phone.refusal(() -> phone.speaker.begin(false)).contains("conflict"), "nothing begins over it");
            check(Phone.refusal(() -> phone.speaker.startOver()).contains("conflict"), "nor is it put aside");
            check(Phone.refusal(() -> phone.speaker.newKey()).contains("conflict"), "nor does a join write");
            check(Arrays.equals(newer, phone.record()), "it is left as it is");
        }
    }

    // ------------------------------------------------------------------ the key store

    private static void aKeyStoreThatIsShut() {
        Phone phone = withB();
        String me = phone.me();
        byte[] before = phone.record();
        phone.start();
        phone.seal.busy = true;
        for (int tries = 0; tries < 3; tries++) {
            PersonStore.Speaking speaking = phone.store.speak(false);
            equal(PersonStore.Silent.SEALED, speaking.why, "it does not open right now");
            check(speaking.speaker == null, "and nobody speaks");
            equal(Look.Is.IN, phone.is(), "but the list is there to be seen");
        }
        check(Arrays.equals(before, phone.record()), "nothing was written");
        phone.clock += 60_000;
        phone.seal.busy = false;
        phone.speak();
        equal(me, phone.me(), "a minute later: the same key");
        check(phone.speaker.trusts(People.pub("B")), "still in");
        check(Keys.signedBy(Signatures::fits, me, "hello", phone.speaker.sign(Crypto.utf8("hello"), Speaker.As.NOW)), "and it speaks with it");
        // Sealed another way, or not the key that the record names: never spoken for either.
        phone.start();
        phone.seal.id = "another";
        equal(PersonStore.Silent.SEALED, phone.store.speak(false).why, "another way of sealing");
        phone.seal.id = "test";
        Phone foreign = Phone.begun();
        byte[] seed = foreign.chances.get(0);
        byte[] row;
        try { row = phone.seal.seal(seed); } catch (Exception never) { throw new AssertionError(never); }
        byte[] good = phone.record();
        rewrite(phone, body -> map(body.get("now")).put("sealed", Crypto.b64url(row)));
        equal(PersonStore.Silent.SEALED, phone.store.speak(false).why, "somebody else's key in its place");
        phone.disk.files.put(PersonRecord.FILE, good);
        phone.speak();
        equal(me, phone.me(), "the same key after all of it");
    }

    private static void rewrite(Phone phone, Consumer<Map<String, Object>> edit) {
        String text = new String(phone.record(), StandardCharsets.UTF_8);
        Map<String, Object> body = map(Json.parse(text.substring(text.indexOf('\n') + 1)));
        edit.accept(body);
        String after = Json.write(body);
        phone.disk.files.put(PersonRecord.FILE, Crypto.utf8("autark-my-id 1 " + Crypto.hex(Crypto.sha256(Crypto.utf8(after))) + "\n" + after));
    }

    private static void aCopy() {
        Phone phone = Phone.begun();
        String old = phone.me();
        phone.start();
        phone.seal.forget();
        equal(PersonStore.Silent.SEALED, phone.store.speak(false).why, "the key store has no such key: asked again");
        phone.clock += PersonStore.SECOND_LOOK_MS;
        equal(PersonStore.Silent.COPIED, phone.store.speak(false).why, "and it still has none");
        equal(PersonStore.Silent.COPIED, phone.store.speak(false).why, "and nobody was left speaking");
        phone.speaker = phone.store.speak(true).speaker;
        check(Phone.refusal(() -> phone.speaker.sign(new byte[1], Speaker.As.NOW)).contains("no key"), "the person's word opens no key");
        check(Phone.refusal(() -> phone.speaker.leave()).contains("speak for"), "nor does it leave for the other one");
        check(Phone.refusal(() -> phone.speaker.give(old)).contains("speak for"), "nor give its list");
        phone.speaker.begin(false);
        check(!old.equals(phone.me()), "it begins as a device of its own");
        phone.start();
        phone.speak();
        equal(Look.Is.IN, phone.is(), "after the next start");
    }

    private static void aKeyThatCannotBeKept() {
        for (boolean opens : new boolean[] { false, true }) {
            Phone phone = new Phone();
            phone.speak();
            if (opens) phone.seal.broken = true; else phone.seal.busy = true;
            check(Phone.refusal(() -> phone.speaker.begin(false)).startsWith("unavailable"), "a key that would not open is found out now");
            check(Phone.refusal(() -> phone.speaker.newKey()).startsWith("unavailable"), "also one to join with");
            equal(0, phone.disk.files.size(), "files then");
            phone.seal.broken = phone.seal.busy = false;
            phone.speaker.begin(false);
            equal(Look.Is.IN, phone.is(), "the next press works");
        }
    }

    private static void aDiskThatDoesNotAnswer() {
        Phone phone = Phone.begun();
        phone.disk.silent = true;
        for (Runnable step : new Runnable[] { () -> phone.store.look(), () -> phone.speaker.begin(false), () -> phone.speaker.proof(), () -> phone.speaker.newKey(), () -> { phone.start(); phone.store.speak(false); } }) {
            boolean said = false;
            try { step.run(); } catch (UncheckedIOException right) { said = true; }
            check(said, "a disk that does not answer is no empty disk");
        }
        phone.disk.silent = false;
        phone.speak();
        equal(Look.Is.IN, phone.is(), "and when it answers");
    }

    private static void aChangeThatCouldNotBeReadAgain() {
        Phone phone = Phone.begun();
        byte[] before = phone.record();
        PersonRecord record = new PersonRecord(phone.disk, Signatures::fits);
        boolean refused = false;
        try {
            record.change((here, write) -> { write.now(new KeyRow(People.pub("X"), new byte[40], "test", here.now.root, null, null)); return null; });
        } catch (IllegalStateException wanted) { refused = true; }
        check(refused, "a key that is not in the list is not written");
        check(Arrays.equals(before, phone.record()), "and the old state stands");
        equal(1, record.look().here.mine().list.entries.size(), "as it says itself");
    }

    // ------------------------------------------------------------------ a real folder

    private static void aRealFolder() throws IOException {
        File folder = Files.createTempDirectory("autark-my-id-test").toFile();
        try {
            Phone phone = new Phone();
            FolderDisk disk = new FolderDisk(new File(folder, "new/" + FolderDisk.FOLDER));
            PersonStore store = new PersonStore(disk, phone.seal, () -> phone.clock, Crypto::random);
            equal(Look.Is.NONE, store.look().is, "a folder that is not there yet");
            Speaker speaker = store.speak(false).speaker;
            speaker.begin(false);
            speaker.newKey();
            PersonStore again = new PersonStore(disk, phone.seal, () -> phone.clock, Crypto::random);
            equal(store.look().me, again.look().me, "the next start");
            check(again.look().is == Look.Is.IN && again.look().joins != null, "with all of it");
            check(disk.read(PersonRecord.NEXT) == null && disk.read(PersonRecord.MARKER) != null, "nothing half is left");
            Files.write(new File(folder, "new/my-id/" + PersonRecord.FILE).toPath(), new byte[] { 1 });
            again.speak(false).speaker.startOver();
            equal(Look.Is.NONE, again.look().is, "put aside");
        } finally {
            File inner = new File(folder, "new/my-id");
            File[] files = inner.listFiles();
            if (files != null) for (File file : files) Files.delete(file.toPath());
            for (File each : new File[] { inner, inner.getParentFile(), folder }) Files.deleteIfExists(each.toPath());
        }
    }
}
