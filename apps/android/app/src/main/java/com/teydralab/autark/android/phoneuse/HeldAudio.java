// Owns: one dictation take on its way to words (Einfach-Runde 29.11.2026, owner: the bubble said "PC not connected" and the
// recording was gone) – its voiced WAV pieces nobody has heard yet, oldest first, and the words heard so far. A piece goes
// to a hearer only when no piece before it waits, so the words always join in the order they were spoken; one that could
// not be heard stays, with every later one behind it, and is tried again with the take's next piece. 19.12.2026 (owner: a
// long dictation must not be lost, nor fill the memory): a take with a folder (take(), <files>/bubble-take/<take>/) keeps
// every piece as a file before anybody hears it and the words beside them after each one, so an hour nobody hears costs
// storage, not memory, and a take whose app died, whose window or whose link went is found again (left()) with all that was
// said. words.txt names the last piece its words hold, so a piece is never both words and sound. What still waits at the
// take's end becomes recordings of the bubble's draft (BubbleSound.pack). 2.1.114 (owner 20.12.2026: the sound goes to the AI
// with a task, too): a heard piece's sound stays in the take's folder until its owner has the words, so the whole take can go
// along with them (BubbleSound.whole) – up to BubbleSound.PART_MS; a longer one goes as words alone. A take of the locked phone names the
// company it is for in its folder (later.txt, task 8.1.28): while that stands there it is no recording of the draft, it waits for the PC
// (later(), LaterTake). Pure Java and thread-safe (the microphone's
// thread adds, the take's worker hears); pinned by test/phoneuse/HeldAudioTest.java.
// Never: drops a piece that was not heard, hears two at once, or hands a running take to left() or later().
package com.teydralab.autark.android.phoneuse;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;

final class HeldAudio {
    /** One piece's words ("" when it held none), or Unheard when nobody could hear it now. `before`: the words before it. */
    interface Hearer { String hear(byte[] wav, String before) throws Unheard, InterruptedException; }

    /** Nobody heard the piece now (no plan login, no link): it waits. The message is a short reason for the log, never a value. */
    static final class Unheard extends Exception {
        private static final long serialVersionUID = 1L;
        Unheard(String why) { super(why); }
    }

    /** One waiting piece: a WAV of SpokenAudio.wav in its file, or in memory (no folder, or the phone took no file). */
    static final class Piece {
        private final int number;
        private final byte[] wav;
        private final File file;
        final long bytes;
        private Piece(int number, byte[] wav, File file, long bytes) { this.number = number; this.wav = wav; this.file = file; this.bytes = bytes; }
        byte[] read() throws IOException { return wav != null ? wav : Files.readAllBytes(file.toPath()); }
        private boolean gone() { return file != null && !file.exists(); }
    }

    /** The folder under the app's files the takes live in, one folder each. */
    static final String FOLDER = "bubble-take";
    private static final String WORDS = "words.txt";
    private static final String LATER = "later.txt";
    /** Pieces in memory because the phone takes no file: from here on the take is full (about eight minutes). */
    static final int MEMORY_MAX = 8;
    /** With less room than this left on the phone, a take may hold only WAITING_SMALL of sound nobody has heard. */
    static final long ROOM = 200L * 1024 * 1024;
    static final long WAITING_SMALL = 16L * 1024 * 1024;
    /** The takes of this process that run or are being recovered: left() passes them over. */
    private static final Map<String, HeldAudio> LIVE = new HashMap<>();
    /** One search or Forget at a time: a take found while its folder goes would write it anew. */
    private static final Object FINDS = new Object();

    private final File folder; // null: in memory only
    private final List<Piece> pieces = new ArrayList<>();
    /** The sound of the pieces that were heard, in order; null: more than one recording holds, or a file could not be kept. */
    private List<Piece> heard = new ArrayList<>();
    /** The last piece's number, the last one heard, and the words up to it. */
    private int last;
    private int heardTo;
    private String words = "";
    private boolean closed;
    /** The company whose PC the take waits for when nobody hears it now; null: it comes back into the draft as it is (left). */
    private String company;
    /** One hearing at a time (two calls never hear the same piece twice). */
    private final Object hearing = new Object();

    HeldAudio() { this(null); }

    private HeldAudio(File folder) { this.folder = folder; }

    // The local port identifies the permanent user/company pairing. Name it before
    // the first durable piece so a killed process cannot leave it unowned.
    static String ownerSuffix(String origin) {
        String prefix = "http://127.0.0.1:";
        return origin != null && origin.startsWith(prefix) && origin.substring(prefix.length()).matches("[0-9]+")
                ? "@" + origin.substring(prefix.length()) : "";
    }

    static String ownerOf(String name) {
        int at = name.lastIndexOf('@');
        return at >= 0 ? "http://127.0.0.1:" + name.substring(at + 1) : "";
    }

    String origin() { return folder == null ? "" : ownerOf(folder.getName()); }

    /** A new take under `root`; its folder is made with its first piece (a take without voice leaves nothing behind). */
    static HeldAudio take(File root, long now) { return take(root, now, null); }

    static HeldAudio take(File root, long now, String origin) {
        String owner = ownerSuffix(origin);
        synchronized (LIVE) {
            File folder = new File(root, "t" + now + owner);
            for (int n = 2; folder.exists() || LIVE.containsKey(folder.getPath()); n++) folder = new File(root, "t" + now + "-" + n + owner);
            HeldAudio take = new HeldAudio(folder);
            LIVE.put(folder.getPath(), take);
            return take;
        }
    }

    /** The takes under `root` nobody runs any more, oldest first, each with its words and the pieces they do not hold. */
    static List<HeldAudio> left(File root) { synchronized (FINDS) { return found(root, null); } }

    /** Those that wait for this company's PC (LaterTake), found the same way. */
    static List<HeldAudio> later(File root, String company) { synchronized (FINDS) { return found(root, Objects.requireNonNull(company)); } }

    private static List<HeldAudio> found(File root, String company) {
        List<HeldAudio> out = new ArrayList<>();
        File[] folders = root.listFiles(File::isDirectory);
        if (folders == null) return out;
        Arrays.sort(folders);
        for (File folder : folders) {
            if (!Objects.equals(company, waitsFor(folder))) continue;
            HeldAudio take = new HeldAudio(folder);
            take.company = company;
            synchronized (LIVE) { if (LIVE.putIfAbsent(folder.getPath(), take) != null) continue; }
            take.load();
            if (take.isEmpty() && take.words.isEmpty()) take.drop(); else out.add(take);
        }
        return out;
    }

    /** The company a take's folder names; null: none. Also when the name is empty or cannot be read (the power went as it was written):
     *  then the take is the draft's as any other, else it waited for nobody and its words were never seen again. */
    private static String waitsFor(File folder) {
        File mark = new File(folder, LATER);
        if (!mark.exists()) return null;
        try {
            String company = new String(Files.readAllBytes(mark.toPath()), StandardCharsets.UTF_8);
            return company.isEmpty() ? null : company;
        } catch (IOException | RuntimeException unread) { return null; }
    }

    /** The take is one of the locked phone: its folder says so from its first piece on, so a crash in the middle of it leaves it to
     *  later() as well. null: it is the draft's after all. */
    synchronized void later(String company) {
        if (closed) return;
        this.company = company;
        mark();
    }

    private void mark() {
        if (folder == null) return;
        File mark = new File(folder, LATER);
        if (company == null) { mark.delete(); return; }
        if (!folder.isDirectory() || company.equals(waitsFor(folder))) return;
        try { commit(mark, company.getBytes(StandardCharsets.UTF_8)); } catch (IOException | RuntimeException noRoom) { /* waits() says so */ }
    }

    /** The take is over and waits for the PC (later): all of it is on the disk, and this one lets go of it. False: it is not such a take,
     *  nothing was said in it, or the phone takes no file – then it goes on as any other. */
    synchronized boolean waits() {
        if (closed || folder == null || company == null || pieces.isEmpty() && words.isEmpty()) return false;
        for (int at = 0; at < pieces.size(); at++) {
            Piece piece = pieces.get(at);
            if (piece.wav == null) continue;
            File file = write(piece.number, piece.wav);
            if (file == null) return false;
            pieces.set(at, new Piece(piece.number, null, file, piece.bytes));
        }
        mark();
        if (!company.equals(waitsFor(folder))) return false;
        leave();
        return true;
    }

    /** Every take under `root` goes (Forget), also one that runs or is being left: nothing of it reaches another company. */
    static void wipe(File root) {
        synchronized (FINDS) {
            List<HeldAudio> running = new ArrayList<>();
            synchronized (LIVE) { for (HeldAudio take : LIVE.values()) if (root.equals(take.folder.getParentFile())) running.add(take); }
            for (HeldAudio take : running) take.drop();
            File[] folders = root.listFiles(File::isDirectory);
            if (folders != null) for (File folder : folders) delete(folder);
            root.delete();
        }
    }

    private synchronized void load() {
        try {
            String kept = new String(Files.readAllBytes(new File(folder, WORDS).toPath()), StandardCharsets.UTF_8);
            int line = kept.indexOf('\n');
            heardTo = Integer.parseInt(kept.substring(0, line));
            words = kept.substring(line + 1);
        } catch (IOException | RuntimeException none) { /* nothing heard yet: the pieces are all there is */ }
        File[] files = folder.listFiles();
        if (files == null) return;
        Arrays.sort(files);
        for (File file : files) {
            if (file.getName().matches("h[0-9]{6}\\.wav")) file.delete(); // the heard sound was for this take's own end
            if (!file.getName().matches("p[0-9]{6}\\.wav")) continue;
            int number = Integer.parseInt(file.getName().substring(1, 7));
            last = Math.max(last, number);
            if (number <= heardTo) file.delete(); else pieces.add(new Piece(number, null, file, file.length()));
        }
    }

    /** The take's next piece waits; on the disk before anybody hears it, else (the phone takes no file) in memory. */
    synchronized void add(byte[] wav) {
        if (wav == null || wav.length == 0 || closed) return;
        int number = ++last;
        File file = folder == null ? null : write(number, wav);
        pieces.add(file != null ? new Piece(number, null, file, wav.length) : new Piece(number, wav, null, wav.length));
        if (company != null) mark();
    }

    private File write(int number, byte[] wav) {
        File file = new File(folder, String.format(Locale.ROOT, "p%06d.wav", number));
        try { commit(file, wav); return file; }
        catch (IOException | RuntimeException noRoom) { return null; }
    }

    /** `bytes` whole into `file` or not at all. */
    private void commit(File file, byte[] bytes) throws IOException {
        if (!folder.isDirectory() && !folder.mkdirs()) throw new IOException("no take folder");
        File temp = new File(folder, file.getName() + ".tmp");
        try (OutputStream out = new FileOutputStream(temp)) { out.write(bytes); }
        catch (IOException | RuntimeException error) { temp.delete(); throw error; }
        Files.move(temp.toPath(), file.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
    }

    synchronized boolean isEmpty() { return pieces.isEmpty(); }

    synchronized int size() { return pieces.size(); }

    /** The words heard so far, all of the take's. */
    synchronized String words() { return words; }

    /** The waiting pieces, oldest first (a copy of the list); one whose file is gone would hold up the rest for good. */
    synchronized List<Piece> pieces() {
        pieces.removeIf(Piece::gone);
        return new ArrayList<>(pieces);
    }

    /** Whether the phone can hold no more of what nobody hears: the take ends now, with everything so far kept. */
    synchronized boolean full() {
        if (folder == null) return false;
        long waiting = 0;
        int memory = 0;
        for (Piece piece : pieces) { waiting += piece.bytes; if (piece.wav != null) memory++; }
        return full(memory, waiting, folder.isDirectory() ? folder.getUsableSpace() : Long.MAX_VALUE);
    }

    static boolean full(int memory, long waiting, long room) { return memory >= MEMORY_MAX || (waiting >= WAITING_SMALL && room < ROOM); }

    /** Hears the waiting pieces in order until one is not heard; returns their words, joined after nothing ("" when none). */
    String hear(Hearer hearer, String before) throws InterruptedException {
        synchronized (hearing) {
            String heard = "";
            while (true) {
                Piece next;
                synchronized (this) {
                    pieces.removeIf(Piece::gone);
                    if (closed || pieces.isEmpty()) return heard;
                    next = pieces.get(0);
                }
                String said;
                try { said = hearer.hear(next.read(), SpokenAudio.join(before, heard)); }
                catch (Unheard | IOException unheard) { return heard; }
                synchronized (this) {
                    if (closed) return heard; // the take was left meanwhile: the piece stays sound
                    heard = SpokenAudio.join(heard, said);
                    pieces.remove(next);
                    keepHeard(next);
                    note(next.number, SpokenAudio.join(before, heard), next.file);
                }
            }
        }
    }

    /** The heard piece's sound stays under another name (load() counts only waiting ones), so its own file may go. */
    private void keepHeard(Piece piece) {
        if (heard == null || folder == null) return;
        long sound = piece.bytes;
        for (Piece one : heard) sound += one.bytes;
        File file = new File(folder, String.format(Locale.ROOT, "h%06d.wav", piece.number));
        try {
            if (sound > SpokenAudio.samples(BubbleSound.PART_MS) * 2L) throw new IOException("too long for one recording");
            if (piece.file == null) commit(file, piece.wav); else Files.copy(piece.file.toPath(), file.toPath(), StandardCopyOption.REPLACE_EXISTING);
            heard.add(new Piece(piece.number, null, file, piece.bytes));
        } catch (IOException | RuntimeException none) {
            file.delete();
            for (Piece one : heard) one.file.delete();
            heard = null;
        }
    }

    /** The sound of the whole take when every piece of it was heard; empty: something still waits, or it was not kept. */
    synchronized List<Piece> heard() { return heard == null || !pieces.isEmpty() ? new ArrayList<>() : new ArrayList<>(heard); }

    /** These pieces as one recording, a short silence for each pause that was cut out between them (memory only). */
    static byte[] joined(List<Piece> pieces) throws IOException {
        byte[] pause = new byte[SpokenAudio.samples(PAUSE_MS) * 2];
        java.io.ByteArrayOutputStream sound = new java.io.ByteArrayOutputStream();
        for (Piece piece : pieces) {
            byte[] wav = piece.read();
            if (wav.length <= SpokenAudio.WAV_HEAD) continue;
            if (sound.size() > 0) sound.write(pause);
            sound.write(wav, SpokenAudio.WAV_HEAD, wav.length - SpokenAudio.WAV_HEAD);
        }
        java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream(SpokenAudio.WAV_HEAD + sound.size());
        out.write(SpokenAudio.wavHead(sound.size()));
        sound.writeTo(out);
        return out.toByteArray();
    }

    private static final int PAUSE_MS = 300;

    /** The words now reach up to piece `number`; its file goes only once they are on the disk. */
    private void note(int number, String text, File heard) {
        heardTo = number;
        words = text;
        if (folder == null) return;
        try {
            commit(new File(folder, WORDS), (number + "\n" + text).getBytes(StandardCharsets.UTF_8));
            if (heard != null) heard.delete();
        } catch (IOException | RuntimeException noRoom) { /* the words go on in memory, the file stays as their copy */ }
    }

    /** These pieces are in a recording of the draft now: they go. */
    synchronized void packed(List<Piece> done) {
        pieces.removeAll(done);
        for (Piece piece : done) if (piece.file != null) piece.file.delete();
    }

    /** Nobody waits for the take any more, but it stays: whatever runs adds and takes away nothing more, left() finds it. */
    synchronized void leave() {
        if (closed) return;
        closed = true;
        if (folder == null) return;
        for (Piece piece : pieces) if (piece.wav != null) write(piece.number, piece.wav); // room again? one more try
        synchronized (LIVE) { LIVE.remove(folder.getPath()); }
    }

    /** The owner has the words (and the recordings): the take goes – or, with pieces no recording could take, only its words. */
    synchronized void taken() {
        if (closed) return;
        if (pieces.isEmpty()) { drop(); return; }
        note(heardTo, "", null);
        leave();
    }

    /** Nothing of the take stays. */
    synchronized void drop() {
        closed = true;
        pieces.clear();
        words = "";
        if (folder == null) return;
        delete(folder);
        synchronized (LIVE) { LIVE.remove(folder.getPath()); }
    }

    private static void delete(File folder) {
        File[] files = folder.listFiles();
        if (files != null) for (File file : files) file.delete();
        folder.delete();
    }
}
