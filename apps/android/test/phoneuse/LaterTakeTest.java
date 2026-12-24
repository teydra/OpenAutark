// Owns: host checks of LaterTake (task 8.1.28): what the locked phone took down without a PC is heard once the PC is there, oldest first
// and only for its own company, also after a restart; its words stand there without the name, with the name missing too; what nobody hears
// waits and becomes a recording after TRIES; and what was asked for is nothing but words. Never: the network or a real hearer (fakes).
package com.teydralab.autark.android.phoneuse;

import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;

public final class LaterTakeTest {
    private static final String HOME = "https://home.example", OTHER = "https://other.example";
    private static int assertions;
    private static File temp;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static byte[] wav(int id) { return new byte[] { 'R', 'I', 'F', 'F', (byte) id }; }

    /** A take of the locked phone that ended with nobody to hear it. */
    private static void said(File root, long at, String company, int... ids) {
        HeldAudio take = HeldAudio.take(root, at);
        take.later(company);
        for (int id : ids) take.add(wav(id));
        check(take.waits(), "it waits: " + at);
    }

    private static HeldAudio.Hearer words(String... byId) {
        return (bytes, before) -> {
            String text = byId[bytes[4]];
            if (text == null) throw new HeldAudio.Unheard("nobody hears it");
            return text;
        };
    }

    private static int folders(File root) {
        File[] all = root.listFiles(File::isDirectory);
        return all == null ? 0 : all.length;
    }

    public static void main(String[] args) throws Exception {
        temp = Files.createTempDirectory("later-take-test").toFile();
        try { said(); order(); unheard(); recording(); company(); due(); } finally { deleteAll(temp); }
        System.out.println("LaterTakeTest: " + assertions + " assertions passed");
    }

    private static void said() {
        check(LaterTake.words("Hey Autark, call Thomas.").equals("Call Thomas."), "the words without the name: " + LaterTake.words("Hey Autark, call Thomas."));
        check(LaterTake.words(" Buy milk tomorrow. ").equals("Buy milk tomorrow."), "a hearing that left the name out: the words are his all the same");
        check(LaterTake.words("Hey Autark.").isEmpty() && LaterTake.words("").isEmpty() && LaterTake.words("  ").isEmpty(), "the name alone says nothing");
        check(LaterTake.pause(0) == 30_000 && LaterTake.pause(1) == 120_000 && LaterTake.pause(2) == 300_000 && LaterTake.pause(9) == 300_000, "a PC that is there and does not hear is asked less and less");
    }

    /** When the next round is due (TodoButton.hearLater). */
    private static void due() {
        LaterTake.Due due = new LaterTake.Due();
        check(due.waits() && !due.heard(), "after a start the disk is looked at once");
        due.begins();
        check(!due.waits(), "the round has all that waits");
        due.ended(false, true);
        check(due.waits() && due.heard(), "heard, and the phone is locked: only the line is missing");
        due.begins();
        due.ended(false, false);
        check(!due.waits(), "in the line: nothing is due");
        due.more();
        due.begins();
        due.more(); // another sentence ends while the PC hears the first
        due.ended(false, true);
        check(due.waits() && !due.heard(), "it was not in that round: it is heard, too, on the locked phone as well");
        due.begins();
        due.more();
        due.ended(false, false);
        check(due.waits() && !due.heard(), "also when the first ones are in the line already");
        due.begins();
        due.ended(true, false);
        check(due.waits() && !due.heard(), "one was not heard: again");
        due.begins();
        due.more();
        check(due.waits() && !due.heard(), "a round that was lost: again");
    }

    private static void order() {
        File root = new File(temp, "order");
        said(root, 1_001, HOME, 1, 2);
        said(root, 1_002, HOME, 3);
        said(root, 1_003, HOME, 4);
        LaterTake.Round round = LaterTake.hear(root, HOME, words("", "Hey Autark, buy milk", "and bread.", "Hey Autark.", "Hey Autark, call Thomas."), null);
        check(round.words.equals(SpokenAudio.join("Buy milk", "and bread.") + "\nCall Thomas."), "each take on its line, in the order they were said: " + round.words);
        check(!round.waits && !round.packed && round.takes.size() == 2, "all heard: " + round.takes.size());
        check(folders(root) == 2, "the name alone is gone at once, the others go when their words stand in the line");
        round.leave(); // the phone is still locked
        List<Integer> again = new ArrayList<>();
        LaterTake.Round second = LaterTake.hear(root, HOME, (bytes, before) -> { again.add((int) bytes[4]); return "twice"; }, null);
        check(second.words.equals(round.words) && again.isEmpty(), "heard once: they wait with their words");
        for (HeldAudio take : second.takes) take.taken();
        LaterTake.Round none = LaterTake.hear(root, HOME, words("", "x", "x", "x", "x"), null);
        check(none.takes.isEmpty() && none.words.isEmpty() && !none.waits && folders(root) == 0, "taken: never there twice");
        check(LaterTake.hear(new File(temp, "never"), HOME, words(), null).takes.isEmpty(), "nothing was said");
    }

    private static void unheard() {
        File root = new File(temp, "unheard");
        said(root, 1_001, HOME, 1);
        said(root, 1_002, HOME, 2, 3);
        said(root, 1_003, HOME, 4);
        List<Integer> asked = new ArrayList<>();
        LaterTake.Round round = LaterTake.hear(root, HOME, (bytes, before) -> {
            asked.add((int) bytes[4]);
            if (bytes[4] == 3) throw new HeldAudio.Unheard("the link went away");
            return "w" + bytes[4];
        }, null);
        check(round.waits && round.words.equals("w1") && asked.equals(List.of(1, 2, 3)), "it stops where nobody hears, and what came before is there: " + asked);
        for (HeldAudio take : round.takes) take.taken();
        asked.clear();
        round = LaterTake.hear(root, HOME, (bytes, before) -> { asked.add((int) bytes[4]); return "w" + bytes[4]; }, null);
        check(asked.equals(List.of(3, 4)) && round.words.equals(SpokenAudio.join("w2", "w3") + "\nw4") && !round.waits, "the link is back: it goes on there, no piece twice, no word lost: " + round.words);
        for (HeldAudio take : round.takes) take.taken();
    }

    private static void recording() {
        File root = new File(temp, "recording");
        said(root, 1_001, HOME, 1);
        said(root, 1_002, HOME, 2);
        List<Integer> given = new ArrayList<>();
        LaterTake.Pack pack = take -> { given.add(take.size()); take.packed(take.pieces()); };
        LaterTake.Round round = LaterTake.hear(root, HOME, words("", null, null), pack);
        check(round.packed && given.size() == 1 && round.takes.size() == 1 && round.words.isEmpty(), "the first nobody hears is a recording now: " + given);
        check(round.waits, "the next waits for its own tries");
        for (HeldAudio take : round.takes) take.taken();
        round = LaterTake.hear(root, HOME, words("", null, null), take -> { throw new IOException("no room"); });
        check(round.waits && !round.packed && round.takes.isEmpty() && folders(root) == 1, "no room for the recording: it stays as it was");
        round = LaterTake.hear(root, HOME, words("", "x", "buy milk and bread"), pack);
        check(round.words.equals("buy milk and bread") && !round.packed && given.size() == 1, "one that is heard needs no recording");
        for (HeldAudio take : round.takes) take.taken();
    }

    private static void company() {
        File root = new File(temp, "company");
        said(root, 1_001, HOME, 1);
        said(root, 1_002, OTHER, 2);
        LaterTake.Round round = LaterTake.hear(root, OTHER, words("", "for home", "for the other"), null);
        check(round.words.equals("for the other") && !round.waits, "only what was said to this company: " + round.words);
        for (HeldAudio take : round.takes) take.taken();
        round = LaterTake.hear(root, HOME, words("", "for home", "for the other"), null);
        check(round.words.equals("for home"), "the other's waits until that one is open: " + round.words);
        for (HeldAudio take : round.takes) take.taken();
    }

    private static void deleteAll(File file) {
        File[] files = file.listFiles();
        if (files != null) for (File child : files) deleteAll(child);
        file.delete();
    }
}
