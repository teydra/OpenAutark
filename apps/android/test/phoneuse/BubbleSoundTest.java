// Owns: host checks of BubbleSound, the recordings of the bubble's draft on the disk (owner 19.12.2026: after a crash, a
// close or a failed transcription the sound is still there): the folder is the list, also for the next start; a start
// clears only what was half written; what nobody heard of a take becomes recordings of at most 19 minutes with a right WAV
// head, in order, and a piece leaves the take only once its recording stands; a take a crash left comes back with both.
// Never: a phone, a recognizer or the PC (the desktop's limit is read from its source).
package com.teydralab.autark.android.phoneuse;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public final class BubbleSoundTest {
    private static int assertions;
    private static File temp;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    public static void main(String[] args) throws Exception {
        temp = Files.createTempDirectory("bubble-sound-test").toFile();
        try {
            folder();
            deleted();
            names();
            parts();
            pack();
            noRoom();
            recover();
            wholeTake();
        } finally { deleteAll(temp); }
        System.out.println("BubbleSoundTest: " + assertions + " assertions passed");
    }

    private static void deleteAll(File file) {
        File[] files = file.listFiles();
        if (files != null) for (File child : files) deleteAll(child);
        file.delete();
    }

    /** Deleted is deleted (2.1.263): the folder does not list it, its sound is gone at once, and its name stays until the draft on the disk forgot it. */
    private static void deleted() throws Exception {
        File folder = new File(temp, "deleted");
        BubbleSound sound = new BubbleSound(folder);
        BubbleSound.Kept one = sound.keep(recorded(sound), true, 100, 1_766_100_000_001L), two = sound.keep(recorded(sound), true, 100, 1_766_100_000_002L);
        sound.drop(one.file);
        BubbleSound again = new BubbleSound(folder); // Android ended the app
        again.clean();
        check(again.list().size() == 1 && again.list().get(0).file.equals(two.file) && !one.file.exists(), "only the other one stands");
        check(again.gone().equals(Arrays.asList(one.file.getName())), "its name is known: " + again.gone());
        long bytes = 0;
        for (File file : folder.listFiles()) if (!file.equals(two.file)) bytes += file.length();
        check(bytes == 0, "nothing of its sound is left");
        again.forgotten(Arrays.asList(one.file.getName(), "../" + two.file.getName(), two.file.getName()));
        check(again.gone().isEmpty() && two.file.exists() && folder.listFiles().length == 1, "once the draft forgot it, its name goes, and nothing else");
        File other = new File(temp, "photo.jpg");
        Files.write(other.toPath(), new byte[] { 1 });
        again.drop(other);
        check(!other.exists() && again.gone().isEmpty(), "a file of another place just goes");
        again.drop(new File(folder, "1766100000009-0001-audio-5.m4a"));
        check(again.gone().isEmpty(), "one that was gone before leaves nothing");
    }

    private static File recorded(BubbleSound sound) throws IOException {
        File part = sound.fresh();
        Files.write(part.toPath(), new byte[] { 1, 2, 3 });
        return part;
    }

    /** 2.1.114: a take whose words were all heard gives its whole sound as one recording – no recording of the draft, gone with a start. */
    private static void wholeTake() throws Exception {
        BubbleSound sound = new BubbleSound(new File(temp, "whole"));
        File takes = new File(temp, "whole-takes");
        HeldAudio take = HeldAudio.take(takes, 1);
        take.add(wav(1000, 1));
        take.hear((bytes, before) -> "schreib dem", "");
        take.add(wav(500, 2));
        check(sound.whole(take) == null, "a piece still waits: it becomes a recording of the draft, as before");
        boolean[] works = { false };
        take.hear((bytes, before) -> { if (!works[0]) throw new HeldAudio.Unheard("no link"); return "Tomasz"; }, take.words());
        check(sound.whole(take) == null, "nor while nobody heard it");
        works[0] = true;
        take.hear((bytes, before) -> "Tomasz", take.words());
        BubbleSound.Kept spoken = sound.whole(take);
        check(spoken != null && spoken.ms == 1500 && spoken.dictated && "audio/wav".equals(spoken.mime()), "both pieces, one recording");
        check(Arrays.equals(Files.readAllBytes(spoken.file.toPath()), whole(tone(1000, 1), tone(500, 2))), "their sound in the order it was spoken");
        check(sound.list().isEmpty(), "the draft shows no recording: its words stand there");
        take.taken();
        check(!new File(takes, "t1").exists(), "the take leaves nothing behind once its owner has the words");
        sound.clean();
        check(!spoken.file.exists(), "a start clears one whose words never went out");

        // a crash between two pieces: the words are found again, the heard sound is no piece that waits
        HeldAudio cut = HeldAudio.take(takes, 2);
        cut.add(wav(1000, 1));
        cut.hear((bytes, before) -> "halb", "");
        cut.leave();
        List<HeldAudio> left = HeldAudio.left(takes);
        check(left.size() == 1 && "halb".equals(left.get(0).words()) && left.get(0).isEmpty() && left.get(0).heard().isEmpty(), "its words, once");
        left.get(0).taken();

        // longer than one recording: the words go without it
        HeldAudio hours = HeldAudio.take(takes, 3);
        byte[] minutes = wav(BubbleSound.PART_MS / 2 + 1000, 3);
        for (int i = 0; i < 3; i++) { hours.add(minutes); hours.hear((bytes, before) -> "wort", hours.words()); }
        check(sound.whole(hours) == null && hours.words().contains("wort"), "too long for one: words alone");
        File[] stay = new File(takes, "t3").listFiles((dir, name) -> name.startsWith("h"));
        check(stay != null && stay.length == 0, "and its sound does not fill the phone");
        hours.taken();
        check(sound.whole(new HeldAudio()) == null, "a take without a folder keeps none");
    }

    /** `ms` of sound whose samples all say `value`. */
    private static short[] tone(int ms, int value) {
        short[] pcm = new short[SpokenAudio.samples(ms)];
        Arrays.fill(pcm, (short) value);
        return pcm;
    }

    private static byte[] wav(int ms, int value) { short[] pcm = tone(ms, value); return SpokenAudio.wav(pcm, 0, pcm.length); }

    /** The sounds as one WAV, the way SpokenAudio writes it. */
    private static byte[] whole(short[]... sounds) {
        int length = 0;
        for (short[] sound : sounds) length += sound.length;
        short[] all = new short[length];
        int at = 0;
        for (short[] sound : sounds) { System.arraycopy(sound, 0, all, at, sound.length); at += sound.length; }
        return SpokenAudio.wav(all, 0, all.length);
    }

    private static File record(BubbleSound sound, int value) throws Exception {
        File part = sound.fresh();
        Files.write(part.toPath(), new byte[] { (byte) value });
        return part;
    }

    private static void folder() throws Exception {
        File folder = new File(temp, "folder");
        BubbleSound sound = new BubbleSound(folder);
        check(sound.list().isEmpty() && !folder.exists(), "nothing recorded: no list, no folder");
        File running = record(sound, 9);
        check(sound.list().isEmpty() && sound.holds(running), "what still records is not in the draft yet");
        BubbleSound.Kept late = sound.keep(record(sound, 2), false, 61_000, 2_000);
        BubbleSound.Kept first = sound.keep(record(sound, 1), true, 5_000, 1_000);
        BubbleSound.Kept second = sound.keep(record(sound, 3), false, 7, 2_000);
        check("audio/mp4".equals(late.mime()) && "audio/wav".equals(first.mime()), "a recording is m4a, a dictation wav");

        List<BubbleSound.Kept> next = new BubbleSound(folder).list(); // the next start, over the same folder
        check(next.size() == 3 && next.get(0).file.equals(first.file) && next.get(1).file.equals(late.file) && next.get(2).file.equals(second.file), "the next start finds them, oldest first");
        check(next.get(0).dictated && next.get(0).ms == 5_000 && !next.get(1).dictated && next.get(1).ms == 61_000, "with what each is and how long");
        check(sound.holds(first.file) && !sound.holds(new File(temp, first.file.getName())), "holds() is for this folder only");
        TodoPost post = new TodoPost();
        post.keep(new TodoPost.Item(TodoPost.Item.AUDIO, first.file.getPath(), "a.wav", "audio/wav", 1, 5_000));
        check(!post.unsaved(sound) && !post.bare(), "a draft with recordings loses nothing in a restart");
        post.keep(new TodoPost.Item(TodoPost.Item.FILE, new File(temp, "cache.pdf").getPath(), "cache.pdf", "application/pdf", 1, 0));
        check(post.unsaved(sound), "one with a file from the cache does");
        post.clear();
        post.add(new byte[] { 1 });
        check(post.unsaved(sound), "and one with a shot");
        for (int i = 0; i < 2 * BubbleChat.FILES_MAX; i++) post.keep(new TodoPost.Item(TodoPost.Item.AUDIO, "r" + i, "r" + i, "audio/wav", 1, 1));
        check(post.files().size() == 2 * BubbleChat.FILES_MAX, "a recording always finds its place in the draft");

        new BubbleSound(folder).clean();
        check(!running.exists() && sound.list().size() == 3, "a start clears only what was half written");
        first.file.delete(); // removed, or moved away by the outbox
        check(sound.list().size() == 2, "a recording that left is out of the draft");
        sound.wipe();
        check(!folder.exists() && sound.list().isEmpty(), "Forget: all go");
        check(sound.keep(record(sound, 1), true, 1, 1).file.exists(), "and the next recording makes the folder again");
    }

    /** A recording that gets no name at first is not lost at the next start (clean). */
    private static void names() throws Exception {
        File folder = new File(temp, "names");
        BubbleSound sound = new BubbleSound(folder);
        File half = record(sound, 9);
        File[] taken = new File[4];
        for (int i = 0; i < taken.length; i++) {
            taken[i] = new File(folder, "0000000005000-000" + (i + 1) + "-audio-70.m4a");
            check(i == 1 || taken[i].mkdir(), "a name is taken");
        }
        BubbleSound.Kept kept = sound.keep(record(sound, 1), false, 70, 5_000);
        check(kept.file.equals(taken[1]), "a taken name makes way for the next one");

        BubbleSound restarted = new BubbleSound(folder); // counts from the first name again: all it tries are taken
        File part = record(restarted, 2);
        boolean unnamed = false;
        try { restarted.keep(part, false, 70, 5_000); } catch (IOException none) { unnamed = true; }
        check(unnamed && part.exists(), "no name: it fails, and the sound is still there");
        List<BubbleSound.Kept> take = restarted.named(List.of(kept, new BubbleSound.Kept(part, false, 70)), 5_000);
        check(take.size() == 2 && take.get(0) == kept && !part.exists(), "the end of the take names it, and leaves the named one");
        new BubbleSound(folder).clean();
        check(!half.exists() && kept.file.exists() && Arrays.equals(Files.readAllBytes(take.get(1).file.toPath()), new byte[] { 2 }), "the next start keeps both and clears what was half written");
    }

    private static void parts() throws Exception {
        HeldAudio take = new HeldAudio();
        for (int ms : new int[] { 400, 600, 1, 1_500, 300 }) take.add(wav(ms, 1));
        List<Integer> sizes = new ArrayList<>();
        for (List<HeldAudio.Piece> part : BubbleSound.parts(take.pieces(), 1_000)) sizes.add(part.size());
        check(sizes.equals(List.of(2, 1, 1, 1)), "as many together as fit, a longer one alone, in order: " + sizes);
        check(BubbleSound.parts(List.of(), 1_000).isEmpty(), "nothing unheard, no recording");
        String desktop = new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"), "../desktop/src/shared/api/host-bridge.ts").normalize()), StandardCharsets.UTF_8);
        Matcher limit = Pattern.compile("AUDIO_DECODE_LIMITS = \\{[^}]*maxMs: ([0-9_]+) \\* ([0-9_]+)").matcher(desktop);
        check(limit.find(), "the desktop names how long one file may play");
        long most = Long.parseLong(limit.group(1).replace("_", "")) * Long.parseLong(limit.group(2).replace("_", ""));
        check(BubbleSound.PART_MS + 30_000L <= most, "one recording is never longer than the PC hears: " + most + " ms");
    }

    private static void pack() throws Exception {
        File takes = new File(temp, "pack-takes");
        BubbleSound sound = new BubbleSound(new File(temp, "pack"));
        HeldAudio take = HeldAudio.take(takes, 1);
        take.add(wav(400, 11)); take.add(wav(250, 22)); take.add(wav(90, 33));
        take.hear((bytes, before) -> { if (bytes[SpokenAudio.WAV_HEAD] != 11) throw new HeldAudio.Unheard("down"); return "one"; }, "");
        List<BubbleSound.Kept> made = sound.pack(take, 50);
        check(made.size() == 1 && made.get(0).dictated && made.get(0).ms == 340, "what nobody heard is one recording");
        check(Arrays.equals(Files.readAllBytes(made.get(0).file.toPath()), whole(tone(250, 22), tone(90, 33))), "a right WAV with the sound in order, without what was heard");
        String[] stays = new File(takes, "t1").list();
        Arrays.sort(stays);
        check(take.isEmpty() && Arrays.equals(stays, new String[] { "h000001.wav", "words.txt" }), "its pieces are gone, the words and their sound are not");
        check(sound.whole(take).ms == 400, "2.1.114: the heard words' sound goes with them, beside the recording of the rest");
        check(sound.list().size() == 1 && sound.list().get(0).file.equals(made.get(0).file), "it is in the draft");
        check(sound.pack(take, 51).isEmpty(), "packing again makes nothing twice");
        take.taken();

        // twenty-five minutes nobody heard: two recordings, each one the PC can hear
        HeldAudio hours = HeldAudio.take(takes, 2);
        byte[] minute = wav(60_000, 5);
        for (int i = 0; i < 25; i++) hours.add(minute);
        List<BubbleSound.Kept> two = sound.pack(hours, 60);
        check(two.size() == 2 && two.get(0).ms == BubbleSound.PART_MS && two.get(1).ms == 6 * 60_000, "25 minutes go in 19 and 6");
        check(two.get(0).file.getName().compareTo(two.get(1).file.getName()) < 0, "in this order also after a restart");
        hours.taken();
        check(new File(takes, "t2").exists() == false, "nothing stays twice on the disk");
    }

    private static void noRoom() throws Exception {
        File folder = new File(temp, "full"), takes = new File(temp, "full-takes");
        Files.write(folder.toPath(), new byte[] { 1 }); // no recording can be written
        BubbleSound sound = new BubbleSound(folder);
        HeldAudio take = HeldAudio.take(takes, 1);
        take.add(wav(10, 1)); take.add(wav(10, 2));
        try { sound.pack(take, 1); check(false, "no room is said"); }
        catch (IOException expected) { check(take.size() == 2, "no recording, no piece lost"); }
        take.leave();
        List<HeldAudio> found = sound.recover(takes, 2);
        check(found.size() == 1 && found.get(0).size() == 2, "a start without room keeps the sound in the take");
        found.get(0).taken();
        folder.delete();
        check(sound.recover(takes, 3).size() == 1 && sound.list().size() == 1 && sound.list().get(0).ms == 20, "the next one with room brings it");
        // the disk fails in the middle of a recording: its half file goes, the take keeps every piece
        File half = new File(temp, "half");
        HeldAudio broken = HeldAudio.take(takes, 9);
        broken.add(wav(10, 1)); broken.add(wav(10, 2));
        File second = new File(new File(takes, "t9"), "p000002.wav");
        check(second.delete() && second.mkdir(), "the second piece cannot be read");
        try { new BubbleSound(half).pack(broken, 9); check(false, "a piece that cannot be read is said"); }
        catch (IOException expected) { check(broken.size() == 2 && half.list().length == 0, "no half recording stays"); }
        broken.drop();
    }

    private static void recover() throws Exception {
        File takes = new File(temp, "recover-takes");
        BubbleSound sound = new BubbleSound(new File(temp, "recover"));
        check(sound.recover(takes, 1).isEmpty() && sound.list().isEmpty(), "nothing left, nothing recovered");
        HeldAudio take = HeldAudio.take(takes, 1);
        take.add(wav(100, 1)); take.add(wav(200, 2));
        take.hear((bytes, before) -> { if (bytes[SpokenAudio.WAV_HEAD] == 2) throw new HeldAudio.Unheard("down"); return "Ruf Anna an"; }, "");
        HeldAudio runs = HeldAudio.take(takes, 2);
        runs.add(wav(100, 3));
        take.leave();
        List<HeldAudio> found = sound.recover(takes, 2);
        check(found.size() == 1 && "Ruf Anna an".equals(found.get(0).words()), "the words of the lost take");
        check(sound.list().size() == 1 && sound.list().get(0).ms == 200, "its sound is a recording of the draft");
        check(runs.size() == 1, "a running take is left alone");
        check(new File(takes, "t1").exists(), "until the draft has its words the take stays");
        found.get(0).taken();
        check(!new File(takes, "t1").exists() && sound.recover(takes, 3).isEmpty() && sound.list().size() == 1, "then it goes and comes back no second time");
        runs.drop();
    }
}
