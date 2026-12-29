// Texts for a device that no link reaches (29.12.2026): they wait here, on this phone, and go out sealed over the public relays as the
// word `text`, the oldest first and one at a time per device, until that device confirmed it. The same as the PC's
// runtime/devices/rendezvous/texts.ts; `msg.kind` says who reads it there:
//   Texts texts = new Texts(new File(dir, "texts"));   // a company's and a person's stand in folders of their own
//   texts.reads("friend", (from, msg) -> Texts.Read.KEPT);
//   found.carries(texts);                              // Found says what is due and gives what comes
//   texts.send(key, id, msg, null);                    // false: too long for the relays, or the disk took nothing
//   texts.send(key, id, msg, until);                   // seconds since 1970: worth nothing later, so neither sent nor read after that
// A reader may get the same text twice (its confirmation was lost), so it stores by the id in `msg`. REFUSED: this one never counts
// here, it is not offered again. LATER, or if it throws: it comes again, and those after it wait behind it. Texts with `until` have a
// row of their own, so that a ring does not wait behind older lines; `until` travels in `msg`.
// On the disk: <folder>/<device key>/<place>, its first line the id, then the word as it is said.
// Owns: the order of the texts that wait, how long they count, who reads which kind. Any thread may call it.
// Never: which devices have a way, when a word is said again (find/Words), whether a sender may write (the reader's), or Android.
package com.teydralab.autark.android.relay;

import com.teydralab.autark.android.relay.find.TextWord;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArraySet;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.BiConsumer;
import java.util.function.BiPredicate;
import java.util.regex.Pattern;

public final class Texts {
    /** LATER: it cannot be kept now. REFUSED: it does not count here and never will. */
    public enum Read { KEPT, LATER, REFUSED }

    /** Asked on a thread of its own, one text after the other; it may use the disk. */
    public interface Reader { Read read(String from, Map<String, Object> msg) throws Exception; }

    /** One text to say now. */
    static final class Out {
        final String doc;
        final Map<String, Object> word;
        final Runnable told;
        Out(String doc, Map<String, Object> word, Runnable told) { this.doc = doc; this.word = word; this.told = told; }
    }

    private static final class Waiting {
        final String id;
        final Map<String, Object> word;
        Waiting(String id, Map<String, Object> word) { this.id = id; this.word = word; }
        Map<String, Object> msg() { return TextWord.msg(word); }
    }

    /** A device key is also the name of a folder. */
    private static final Pattern KEY = Pattern.compile("[A-Za-z0-9_-]{43}"), PLACE = Pattern.compile("[0-9]{15}");
    private static final String PART = ".part";
    private static final ExecutorService READING = Executors.newSingleThreadExecutor(work -> {
        Thread thread = new Thread(work, "autark-texts");
        thread.setDaemon(true);
        return thread;
    });

    private final File folder;
    /** By device key, then by place; a device is read from the disk when it is first asked for. */
    private final Map<String, TreeMap<String, Waiting>> held = new HashMap<>();
    private final Map<String, Reader> readers = new ConcurrentHashMap<>();
    private final Set<Runnable> changed = new CopyOnWriteArraySet<>();
    private final Set<BiConsumer<String, String>> sent = new CopyOnWriteArraySet<>();

    public Texts(File folder) { this.folder = folder; }

    // ------------------------------------------------------------------ what its owner says

    /** Keeps a text until the device with this key has it. The same `id` again, while it waits, changes nothing. */
    public boolean send(String to, String id, Map<String, Object> said, Long until) {
        if (!KEY.matcher(to).matches() || id.isEmpty() || id.indexOf('\n') >= 0) return false;
        Map<String, Object> msg = new LinkedHashMap<>(said);
        if (until != null) msg.put("until", until);
        byte[] bytes = TextWord.write(msg);
        if (bytes == null) return false;
        synchronized (this) {
            TreeMap<String, Waiting> all = of(to);
            for (Waiting one : all.values()) if (one.id.equals(id)) return true;
            long last = all.isEmpty() ? 0 : Long.parseLong(all.lastKey());
            String place = String.format(Locale.ROOT, "%015d", Math.max(System.currentTimeMillis(), last + 1));
            try { write(new File(folder, to), place, id, bytes); } catch (IOException full) { return false; }
            all.put(place, new Waiting(id, TextWord.read(bytes)));
        }
        tell();
        return true;
    }

    /** The ids that wait for this device, the oldest first. */
    public synchronized List<String> waiting(String to) {
        List<String> ids = new ArrayList<>();
        for (Waiting one : of(to).values()) ids.add(one.id);
        return ids;
    }

    public void forget(String to) { forget(to, (msg, id) -> true); }

    /** What waits for this device goes nowhere; `which`: only those. */
    public void forget(String to, BiPredicate<Map<String, Object>, String> which) {
        synchronized (this) {
            for (Map.Entry<String, Waiting> one : new TreeMap<>(of(to)).entrySet()) if (which.test(one.getValue().msg(), one.getValue().id)) remove(to, one.getKey());
        }
        tell(); // the next one may be due now
    }

    /** That device has it: its key and the text's id. Run on the relays' thread, so it must not wait. */
    public void onSent(BiConsumer<String, String> run) { sent.add(run); }
    /** Something else may be due now. */
    void onChange(Runnable run) { changed.add(run); }
    void offChange(Runnable run) { changed.remove(run); }
    /** Who reads this kind; it has to stand before Found carries these texts. */
    public void reads(String kind, Reader reader) { readers.put(kind, reader); }

    // ------------------------------------------------------------------ what Found asks

    /** The oldest text for this device, and the oldest that counts only for a while: the next one is due once this one was confirmed. */
    synchronized List<Out> due(String to, long seconds) {
        Map.Entry<String, Waiting> lasting = null, passing = null;
        for (Map.Entry<String, Waiting> one : new TreeMap<>(of(to)).entrySet()) {
            Map<String, Object> msg = one.getValue().msg();
            if (over(msg, seconds)) { remove(to, one.getKey()); continue; }
            if (msg.containsKey("until")) passing = passing == null ? one : passing;
            else lasting = lasting == null ? one : lasting;
        }
        List<Out> out = new ArrayList<>();
        for (Map.Entry<String, Waiting> one : Arrays.asList(passing, lasting)) if (one != null) {
            String place = one.getKey(), id = one.getValue().id;
            out.add(new Out(doc(id), one.getValue().word, () -> told(to, place, id)));
        }
        return out;
    }

    private void told(String to, String place, String id) {
        synchronized (this) { if (!remove(to, place)) return; }
        for (BiConsumer<String, String> run : sent) run.accept(to, id);
        tell();
    }

    /** A text came from the device with this key. `stored` is not run when it is not kept now: then it comes again. */
    void take(String from, Map<String, Object> word, long seconds, Runnable stored) {
        Map<String, Object> msg = TextWord.msg(word);
        Object kind = msg == null ? null : msg.get("kind");
        Reader reader = kind instanceof String ? readers.get(kind) : null;
        // A newer app may say what this one cannot read: sending it again would not help.
        if (reader == null || over(msg, seconds)) { stored.run(); return; }
        READING.execute(() -> {
            try { if (reader.read(from, msg) != Read.LATER) stored.run(); } catch (Exception notNow) { /* it comes again */ }
        });
    }

    /** The same however often one text is said, also after a restart. */
    private static String doc(String id) { return Crypto.hex(Crypto.sha256(Crypto.utf8("text|" + id))).substring(0, 16); }

    private static boolean over(Map<String, Object> msg, long seconds) {
        if (!msg.containsKey("until")) return false;
        Object until = msg.get("until");
        return !(until instanceof Number) || ((Number) until).doubleValue() < seconds;
    }

    private void tell() { for (Runnable run : changed) run.run(); }

    // ------------------------------------------------------------------ the disk

    private TreeMap<String, Waiting> of(String to) {
        TreeMap<String, Waiting> all = held.get(to);
        if (all != null) return all;
        all = new TreeMap<>();
        File[] files = KEY.matcher(to).matches() ? new File(folder, to).listFiles() : null;
        if (files != null) for (File file : files) {
            if (file.getName().endsWith(PART)) { file.delete(); continue; } // the app ended while it was written, so send() never said yes
            Waiting one = PLACE.matcher(file.getName()).matches() ? read(file) : null;
            if (one != null) all.put(file.getName(), one);
        }
        held.put(to, all);
        return all;
    }

    private static Waiting read(File file) {
        try {
            byte[] bytes = Files.readAllBytes(file.toPath());
            int end = 0;
            while (end < bytes.length && bytes[end] != '\n') end++;
            Map<String, Object> word = end < bytes.length ? TextWord.read(Arrays.copyOfRange(bytes, end + 1, bytes.length)) : null;
            return word == null ? null : new Waiting(new String(bytes, 0, end, StandardCharsets.UTF_8), word);
        } catch (IOException unreadable) { return null; } // the file stays
    }

    private static void write(File dir, String place, String id, byte[] word) throws IOException {
        Files.createDirectories(dir.toPath());
        File part = new File(dir, place + PART);
        try (FileOutputStream out = new FileOutputStream(part)) {
            out.write(Crypto.utf8(id + "\n"));
            out.write(word);
            out.getFD().sync();
        }
        Files.move(part.toPath(), new File(dir, place).toPath(), StandardCopyOption.ATOMIC_MOVE);
    }

    private boolean remove(String to, String place) {
        if (of(to).remove(place) == null) return false;
        new File(new File(folder, to), place).delete();
        return true;
    }
}
