// Owns: the recordings of the to-do bubble's draft on the phone's disk (owner 19.12.2026: after a crash, a close or a failed
// transcription the sound is still there, like the words) – one folder under the app's files (<files>/bubble-sound, never
// the cache, which Android empties), and the folder is the list: a recording in it belongs to the draft, its name says when
// it was made, what it is and how long, and it leaves by being sent (the outbox moves the file), removed or forgotten. One he
// removed (drop) leaves its empty name behind, .gone, until the draft on the disk no longer names it: the PC may still have it,
// and an app that ends in between must not take it back from there (2.1.263). What is still being written is a .part, which only a start clears (clean). pack() turns what nobody heard of a take (HeldAudio)
// into recordings of at most PART_MS – the PC hears at most 20 minutes of one file – copied file to file, so hours of sound
// never sit in memory, and takes each piece away only once its recording stands; recover() does the same for the takes a
// crash or a lost window left behind. Pure Java, pinned by test/phoneuse/BubbleSoundTest.java.
// Never: the words (Outbox.draft, HeldAudio), a recognizer, or deletes a recording nobody removed.
package com.teydralab.autark.android.phoneuse;

import java.io.BufferedOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class BubbleSound {
    /** One recording of the draft: dictated (a WAV nobody heard) or recorded as sound (the attach menu's audio). */
    static final class Kept {
        final File file;
        final boolean dictated;
        final long ms;
        Kept(File file, boolean dictated, long ms) { this.file = file; this.dictated = dictated; this.ms = ms; }
        String origin() { return HeldAudio.ownerOf(file.getName().substring(0, file.getName().lastIndexOf('.'))); }
        String mime() { return dictated ? "audio/wav" : "audio/mp4"; }
    }

    static final String FOLDER = "bubble-sound";
    /** One recording's longest: the PC hears at most 20 minutes of one file (desktop AUDIO_DECODE_LIMITS), like its own bubble's take. */
    static final int PART_MS = 19 * 60_000;
    private static final Pattern NAME = Pattern.compile("([0-9]{13,})-([0-9]{4})-(dictation|audio)-([0-9]+)(@[0-9]+)?\\.(wav|m4a)");

    /** How many names one recording tries: under a .part name it would go with the next start (clean). */
    private static final int NAMES = 3;

    private final File folder;
    private int made;

    BubbleSound(File folder) { this.folder = folder; }

    /** Whether `file` is one of the draft's recordings: it stays on the disk through a restart. */
    boolean holds(File file) { return folder.equals(file.getParentFile()); }

    /** A file to record into; it is in the draft only once keep() named it. */
    synchronized File fresh() throws IOException {
        if (!folder.isDirectory() && !folder.mkdirs()) throw new IOException("no sound folder");
        return File.createTempFile("sound-", ".part", folder);
    }

    /** The finished `part` is a recording of the draft now; a name that is taken or fails makes way for the next one. */
    synchronized Kept keep(File part, boolean dictated, long ms, long now) throws IOException {
        return keep(part, dictated, ms, now, null);
    }

    private synchronized Kept keep(File part, boolean dictated, long ms, long now, String origin) throws IOException {
        for (int name = 0; name < NAMES; name++) {
            made = (made + 1) % 10_000;
            File file = new File(folder, String.format(Locale.ROOT, "%013d-%04d-%s-%d%s.%s", now, made, dictated ? "dictation" : "audio", ms, HeldAudio.ownerSuffix(origin), dictated ? "wav" : "m4a"));
            if (!file.exists() && part.renameTo(file)) return new Kept(file, dictated, ms);
        }
        throw new IOException("recording not kept");
    }

    /** The take's recordings, each one that found no name when it ended tried once more; one that finds none again stays as it is. */
    synchronized List<Kept> named(List<Kept> take, long now) {
        List<Kept> out = new ArrayList<>();
        for (Kept one : take) {
            Kept named = one;
            if (one.file.getName().endsWith(".part")) {
                try { named = keep(one.file, one.dictated, one.ms, now); } catch (IOException again) { /* it still goes with this draft */ }
            }
            out.add(named);
        }
        return out;
    }

    /** The draft's recordings, oldest first. */
    synchronized List<Kept> list() {
        List<Kept> out = new ArrayList<>();
        File[] files = folder.listFiles();
        if (files == null) return out;
        Arrays.sort(files);
        for (File file : files) {
            Matcher name = NAME.matcher(file.getName());
            if (name.matches()) out.add(new Kept(file, "dictation".equals(name.group(3)), Long.parseLong(name.group(4))));
        }
        return out;
    }

    private static final String GONE = ".gone";

    /** He deleted it: its sound goes at once, its name stays until forgotten(). */
    synchronized void drop(File file) {
        File gone = new File(folder, file.getName() + GONE);
        if (!holds(file) || !file.isFile() || !NAME.matcher(file.getName()).matches() || !file.renameTo(gone)) { file.delete(); return; }
        try { new FileOutputStream(gone).close(); } catch (IOException kept) { /* forgotten() deletes it whole */ }
    }

    /** The names of deleted recordings that the draft on the disk may still name. */
    synchronized List<String> gone() {
        List<String> out = new ArrayList<>();
        String[] names = folder.list();
        if (names != null) for (String name : names) if (name.endsWith(GONE)) out.add(name.substring(0, name.length() - GONE.length()));
        return out;
    }

    /** The draft on the disk names none of `names` any more. */
    synchronized void forgotten(List<String> names) {
        for (String name : gone()) if (names.contains(name)) new File(folder, name + GONE).delete();
    }

    /** The bubble starts (nothing records yet): what a crash left half written goes. */
    synchronized void clean() {
        File[] files = folder.listFiles();
        if (files != null) for (File file : files) if (file.getName().endsWith(".part")) file.delete();
    }

    /** Forget: every recording goes. */
    synchronized void wipe() {
        File[] files = folder.listFiles();
        if (files != null) for (File file : files) file.delete();
        folder.delete();
    }

    /** What nobody heard of `take` as recordings of the draft; the pieces go as each recording stands. A failure keeps the rest in the take. */
    synchronized List<Kept> pack(HeldAudio take, long now) throws IOException {
        List<Kept> out = new ArrayList<>();
        for (List<HeldAudio.Piece> part : parts(take.pieces(), PART_MS)) {
            File file = fresh();
            try { out.add(keep(file, true, join(part, file), now, take.origin())); }
            catch (IOException | RuntimeException error) {
                file.delete();
                throw error;
            }
            take.packed(part);
        }
        return out;
    }

    /**
     * 2.1.114: the sound of a take whose words were all heard, as one recording that goes with those words (null: none). It is no
     * recording of the draft – the words stand there –, so it keeps its .part name: list() never shows it, and a start clears one
     * whose words never went out.
     */
    synchronized Kept whole(HeldAudio take) {
        List<HeldAudio.Piece> heard = take.heard();
        if (heard.isEmpty()) return null;
        File file = null;
        try {
            file = fresh();
            return new Kept(file, true, join(heard, file));
        } catch (IOException | RuntimeException noRoom) { // the words go without it
            if (file != null) file.delete();
            return null;
        }
    }

    /** The pieces as one WAV in `file`; its length in ms. */
    private static long join(List<HeldAudio.Piece> pieces, File file) throws IOException {
        long sound = 0;
        for (HeldAudio.Piece piece : pieces) sound += Math.max(0, piece.bytes - SpokenAudio.WAV_HEAD);
        try (OutputStream to = new BufferedOutputStream(new FileOutputStream(file))) {
            to.write(SpokenAudio.wavHead(sound));
            for (HeldAudio.Piece piece : pieces) {
                byte[] wav = piece.read();
                if (wav.length > SpokenAudio.WAV_HEAD) to.write(wav, SpokenAudio.WAV_HEAD, wav.length - SpokenAudio.WAV_HEAD);
            }
        }
        return SpokenAudio.soundMs(sound);
    }

    /** The pieces in order, as many together as play at most `maxMs` (a longer piece stands alone). */
    static List<List<HeldAudio.Piece>> parts(List<HeldAudio.Piece> pieces, int maxMs) {
        List<List<HeldAudio.Piece>> out = new ArrayList<>();
        long most = SpokenAudio.samples(maxMs) * 2L;
        long sound = 0;
        for (HeldAudio.Piece piece : pieces) {
            long bytes = Math.max(0, piece.bytes - SpokenAudio.WAV_HEAD);
            if (out.isEmpty() || sound + bytes > most) { out.add(new ArrayList<>()); sound = 0; }
            out.get(out.size() - 1).add(piece);
            sound += bytes;
        }
        return out;
    }

    /** The takes under `takes` that nobody runs any more, their sound packed into the draft's recordings (list() has it
     *  now); the caller adds their words to the draft and then says taken(). */
    synchronized List<HeldAudio> recover(File takes, long now) {
        return recover(takes, now, null);
    }

    synchronized List<HeldAudio> recover(File takes, long now, String origin) {
        List<HeldAudio> out = new ArrayList<>();
        for (HeldAudio take : HeldAudio.left(takes)) {
            if (origin != null && !origin.equals(take.origin())) { take.leave(); continue; }
            out.add(take);
            try { pack(take, now); }
            catch (IOException | RuntimeException noRoom) { /* the pieces stay in the take for the next start */ }
        }
        return out;
    }
}
