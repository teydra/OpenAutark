package com.teydralab.autark.android.person;

import static com.teydralab.autark.android.person.People.check;
import static com.teydralab.autark.android.person.People.equal;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

/** What stands beside the list and what is said on the own network: names never decide anything, and a word of a stranger is none. */
public final class PersonNotesTest {
    public static void main(String[] args) {
        notesThatCannotBeRead();
        aFullDisk();
        moreThanTheFileHolds();
        namesArePlain();
        wordsOfTheNetwork();
        System.out.println("person notes: " + People.assertions + " checks");
    }

    private static void notesThatCannotBeRead() {
        Phone phone = Phone.begun();
        Notes notes = new Notes(phone.disk);
        for (String text : Arrays.asList("", "x", "7", "[]", "{}", "{\"v\":2,\"number\":\"x\"}", "{\"v\":1,\"cards\":7,\"agents\":[],\"heard\":{\"a\":\"b\"},\"knows\":{\"a\":7},\"told\":null,\"taken\":{\"count\":1.5}}")) {
            phone.disk.files.put(Notes.FILE, text.getBytes(StandardCharsets.UTF_8));
            Notes.Kept kept = notes.read();
            check(kept.number == null && kept.taken == null && kept.cards.isEmpty() && kept.agents.isEmpty() && kept.heard.isEmpty() && kept.told.isEmpty(), "no notes: " + text);
            if (text.startsWith("{\"v\":1,")) continue;
            check(!notes.change(one -> one.number = "x"), "they are not changed: " + text);
            equal(text, new String(phone.disk.files.get(Notes.FILE), StandardCharsets.UTF_8), "and not written over");
        }
        equal(Look.Is.IN, phone.is(), "and the phone is in all the same");
        check(notes.change(kept -> kept.cards.put("k", new Notes.Card("Home PC", Notes.Card.PC).itsOwn())), "notes with rows that are none are notes, and the next word is written");
        check(!notes.change(kept -> kept.cards.put("k", new Notes.Card("Home PC", Notes.Card.PC).itsOwn())), "the same again is no change");
        Notes.Card card = new Notes(phone.disk).read().cards.get("k");
        check(card.name.equals("Home PC") && card.kind.equals("pc") && card.own, "and it is there after a start");
    }

    private static void aFullDisk() {
        Phone phone = Phone.begun();
        Notes notes = new Notes(phone.disk);
        notes.change(kept -> kept.told.put("k", 7L));
        phone.disk.full = true;
        check(!notes.change(kept -> kept.told.put("l", 8L)), "a full disk: nothing is noted");
        equal(Collections.singletonMap("k", 7L), notes.read().told, "and nothing is lost");
        phone.disk.full = false;
        for (Phone.When when : Phone.When.values()) for (int step = 0; step < 2; step++) {
            phone.killAt(step, when);
            try { notes.change(kept -> kept.told.merge("k", 1L, Long::sum)); throw new AssertionError("not killed"); } catch (Phone.Killed end) { phone.start(); }
            long told = new Notes(phone.disk).read().told.getOrDefault("k", 0L);
            check(told >= 7, "killed while it notes: the old or the new state, not none: " + told);
        }
    }

    /** Who knows of a removal takes the room here: 23.5 KB each. */
    private static void removals(Notes.Kept kept, int count) {
        for (int i = 0; i < count; i++) kept.knows.put("removal " + (10 + i), new java.util.ArrayList<>(Collections.nCopies(512, People.pub("A"))));
    }

    private static void moreThanTheFileHolds() {
        Phone phone = Phone.begun();
        Notes notes = new Notes(phone.disk);
        String name = String.join("", Collections.nCopies(60, "\ud83d\ude00"));
        check(notes.change(kept -> {
            kept.number = "the number";
            removals(kept, 20);
            for (int i = 0; i < 300; i++) kept.agents.put("entry " + i, name);
            kept.heard.put("k", 7L);
            kept.cards.put("k", new Notes.Card("Home PC", Notes.Card.PC).itsOwn());
        }), "it is written");
        check(phone.disk.files.get(Notes.FILE).length <= 512 * 1024, "never more than is read again");
        Notes.Kept then = notes.read();
        check(then.agents.size() > 100 && then.agents.size() < 300, "names of agents went: " + then.agents.size() + " are left");
        check(!then.agents.containsKey("entry 0") && then.agents.containsKey("entry 299"), "the oldest ones");
        check(then.heard.containsKey("k") && then.cards.containsKey("k") && then.knows.size() == 20 && "the number".equals(then.number), "and nothing else");
        check(notes.change(kept -> {
            removals(kept, 22);
            for (int i = 0; i < 50; i++) { kept.heard.put("device " + i, 7L); kept.cards.put("device " + i, new Notes.Card(name, Notes.Card.PHONE)); }
        }), "still more");
        check(phone.disk.files.get(Notes.FILE).length <= 512 * 1024, "still within it");
        then = notes.read();
        check(then.agents.isEmpty() && then.heard.isEmpty(), "first the agents, then when a device was heard");
        check(!then.cards.isEmpty() && !then.cards.containsKey("k") && then.cards.containsKey("device 49"), "then the oldest names of devices");
        check(then.knows.size() == 22 && "the number".equals(then.number), "what counts stays");
        byte[] before = phone.disk.files.get(Notes.FILE);
        check(!notes.change(kept -> removals(kept, 30)), "where even that is too much, nothing is noted");
        check(Arrays.equals(before, phone.disk.files.get(Notes.FILE)), "and the old file stays");
        equal(Look.Is.IN, phone.is(), "the phone is in all the same");
    }

    private static void namesArePlain() {
        equal("Home PC", Notes.plain("  Home\u0000\n\t PC \u202e"), "one short line");
        equal(null, Notes.plain(" \n\u200f "), "nothing left");
        equal(null, Notes.plain(7), "no text");
        String longName = Notes.plain(String.join("", Collections.nCopies(5000, "\ud83d\ude00")));
        check(longName != null && longName.codePointCount(0, longName.length()) <= 60 && !Character.isHighSurrogate(longName.charAt(longName.length() - 1)), "cut, and not through a sign");
        equal(null, Notes.Card.of(Json.map("name", "x", "kind", "server")), "a kind nobody knows");
        equal(null, Notes.Card.of("x"), "no card");
    }

    private static void wordsOfTheNetwork() {
        String longForm = PersonProof.longOf(People.pub("R"));
        String fp = Whom.fingerprintOf(People.pub("A"));
        List<String> known = Arrays.asList(Whom.fingerprintOf(People.pub("B")), fp);
        String nonce = NearWords.newNonce(Crypto::random);
        byte[] said = NearWords.say(false, nonce, 50_123, longForm, fp);
        NearWords words = NearWords.in(said, said.length);
        check(!words.answers && words.nonce.equals(nonce) && words.port == 50_123, "a question");
        equal(fp, words.from(longForm, known), "of a device that is in");
        equal(null, words.from(longForm, Collections.singletonList(known.get(0))), "not of one this phone does not know");
        equal(null, words.from(PersonProof.longOf(People.pub("S")), known), "not of another person");
        String text = new String(said, StandardCharsets.UTF_8);
        check(!text.contains(fp) && !text.contains(longForm), "neither the device nor the My ID stands in it");
        for (String other : Arrays.asList(text.replace("50123", "50124"), text.replace("\"q\"", "\"a\""), text.replace(nonce, NearWords.newNonce(Crypto::random)))) {
            byte[] bytes = Crypto.utf8(other);
            NearWords changed = NearWords.in(bytes, bytes.length);
            equal(null, changed == null ? null : changed.from(longForm, known), "one word changed on the way: nobody's");
        }
        for (String other : Arrays.asList("", "x", "[]", "{}", text.replace("50123", "80"), text.replace("50123", "65536"), text.replace("50123", "50123.5"), text.replace("50123", "\"50123\""), text.replace("\"v\":1", "\"v\":2"),
                text.replace(nonce, nonce.substring(1)), text.substring(0, text.length() - 1) + ",\"x\":\"" + String.join("", Collections.nCopies(500, "x")) + "\"}")) {
            byte[] bytes = Crypto.utf8(other);
            equal(null, NearWords.in(bytes, bytes.length), "no word of ours: " + other.length());
        }
    }
}
