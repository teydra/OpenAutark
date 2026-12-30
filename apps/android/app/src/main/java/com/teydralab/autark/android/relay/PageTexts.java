// A company's chat lines without a link (29.12.2026): what the page wrote goes sealed over the public relays to one PC of the company
// (Texts), and what a PC says there of its chats waits here, on the disk, until a page has taken it (runtime/devices/rendezvous/
// text-chats.ts is the PC's side, ui/chat/relay-sends.ts the page's).
//   send   to the PC: {params}, the call 'messages.send' the page would have made over the link; the line's clientId is its name.
//   row    from a PC: {rows}, lines and their chats as the sync sends them. The page's own line comes back so: then it is delivered.
//   no     from a PC: {id, code, message, details?}, that line was not written.
//   note   from a PC: {data}, the notice of a line; shown at once and not kept.
// Owns: which PC a line goes to, and what waits for the page. Never: who may write what (the PC decides), or what a line looks like.
package com.teydralab.autark.android.relay;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;
import java.util.function.Predicate;
import java.util.function.Supplier;
import java.util.regex.Pattern;

public final class PageTexts {
    /** As many go to the page at once; the next ones once it took these. */
    static final int AT_ONCE = 20;
    /** More than this waits for a link, which brings all of it: a page that never opens must not fill the phone. */
    static final int MOST = 500;
    private static final String PART = ".part";
    /** A PC's key, and after it the text. */
    private static final int KEY = 43;
    private static final Pattern NAME = Pattern.compile("[0-9]{15}");

    /** The page's words one after another, away from the main thread: each touches the disk. */
    private static final ExecutorService PAGE = Executors.newSingleThreadExecutor(work -> {
        Thread thread = new Thread(work, "autark-page-texts");
        thread.setDaemon(true);
        return thread;
    });

    private final Texts box;
    private final File in, last;
    /** The PCs of the company now, by device key: the one to write to first. */
    private volatile Supplier<List<String>> pcs = Collections::emptyList;
    private volatile Predicate<String> heard = key -> false;
    private volatile Consumer<Map<String, Object>> page = said -> {};
    private volatile Consumer<Map<String, Object>> notes = data -> {};

    /** `folder`: this company's own; it goes with the company. */
    public PageTexts(File folder) {
        box = new Texts(new File(folder, "out"));
        in = new File(folder, "in");
        last = new File(folder, "pc");
        for (String kind : Arrays.asList("row", "no")) box.reads(kind, this::came);
        box.reads("note", this::noted);
    }

    /** The company left this phone: nothing of it stays. */
    public static void wipe(File folder) { PAGE.execute(() -> delete(folder)); }

    private static void delete(File file) {
        File[] inside = file.listFiles();
        if (inside != null) for (File one : inside) delete(one);
        file.delete();
    }

    // ------------------------------------------------------------------ what the connection and the app say

    Texts box() { return box; }

    /** Whose PCs these are; `heard`: whether one was heard over the relays in this run. */
    void between(Supplier<List<String>> pcs, Predicate<String> heard) { this.pcs = pcs; this.heard = heard; }

    /** The page is on this PC now (its key): a line without a link goes there, unless only another one is heard. */
    public void rode(String key) {
        PAGE.execute(() -> {
            try { if (!key.equals(rode())) Files.write(last.toPath(), Crypto.utf8(key)); } catch (IOException full) { /* the first of the list then */ }
        });
    }

    private String rode() {
        try { return last.isFile() ? new String(Files.readAllBytes(last.toPath()), StandardCharsets.UTF_8) : ""; } catch (IOException none) { return ""; }
    }

    /** The page that is open now hears what waits for it: {t: 'texts', items}. */
    public void page(Consumer<Map<String, Object>> to) { page = to; }

    /** One word of the page: {t: 'texts', do: 'send' (id, params) | 'forget' (ids) | 'taken' (names) | 'next'}. */
    public void said(Map<String, Object> word) {
        String what = Json.str(word, "do");
        if (what != null) PAGE.execute(() -> {
            switch (what) {
                case "send": if (map(word.get("params")) != null) send(Json.str(word, "id"), map(word.get("params"))); break;
                case "forget": forget(names(word.get("ids"))); break;
                case "taken": taken(names(word.get("names"))); break;
                case "next": tell(); break;
                default: // a newer page
            }
        });
    }

    private void tell() {
        List<Object> items = unread();
        if (!items.isEmpty()) page.accept(Json.map("t", "texts", "items", items));
    }

    private static List<String> names(Object value) {
        List<String> out = new ArrayList<>();
        if (value instanceof List) for (Object one : (List<?>) value) if (one instanceof String) out.add((String) one);
        return out;
    }

    /** The notice of a line that came this way (AppNotices.event). */
    public void onNote(Consumer<Map<String, Object>> run) { notes = run; }

    // ------------------------------------------------------------------ what the page says

    /** Takes the line `id`; false: it waits for a link (too long, no PC, no room). The same line again changes nothing. */
    boolean send(String id, Map<String, Object> params) {
        if (id == null || !id.equals(params.get("clientId"))) return false;
        List<String> all = pcs.get();
        if (all.isEmpty()) return false;
        // One PC only: two that both have it would let the agents of both answer.
        for (String key : all) if (box.waiting(key).contains(id)) return true;
        String used = rode(), to = all.contains(used) ? used : all.get(0);
        if (!heard.test(to)) for (String key : all) if (heard.test(key)) { to = key; break; }
        return box.send(to, id, Json.map("kind", "send", "params", params), null);
    }

    /** These lines are settled another way. */
    void forget(Collection<String> ids) {
        for (String key : pcs.get()) if (!Collections.disjoint(box.waiting(key), ids)) box.forget(key, (msg, id) -> ids.contains(id));
    }

    /** What the page has not taken yet, the oldest first: {n, msg} each. The same again until taken() names it. */
    synchronized List<Object> unread() {
        List<Object> out = new ArrayList<>();
        List<String> all = pcs.get();
        for (File file : files()) {
            Map<String, Object> msg = null;
            try {
                String text = new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8);
                if (all.contains(text.substring(0, KEY))) msg = Json.object(text.substring(KEY)); // removed since: no word of it counts
            } catch (IOException later) { continue; } catch (RuntimeException broken) { /* it goes */ }
            if (msg == null) { file.delete(); continue; }
            out.add(Json.map("n", file.getName(), "msg", msg));
            if (out.size() >= AT_ONCE) break;
        }
        return out;
    }

    /** The page has these (their `n`). */
    void taken(Collection<String> names) {
        boolean more;
        synchronized (this) {
            for (String name : names) if (NAME.matcher(name).matches()) new File(in, name).delete();
            more = !files().isEmpty();
        }
        if (more) tell();
    }

    // ------------------------------------------------------------------ what the PCs say

    private Texts.Read came(String from, Map<String, Object> msg) {
        if (!pcs.get().contains(from)) return Texts.Read.REFUSED;
        synchronized (this) {
            List<File> all = files();
            if (all.size() >= MOST) return Texts.Read.REFUSED;
            long last = all.isEmpty() ? 0 : Long.parseLong(all.get(all.size() - 1).getName());
            String name = String.format(Locale.ROOT, "%015d", Math.max(System.currentTimeMillis(), last + 1));
            File part = new File(in, name + PART);
            if (!in.isDirectory() && !in.mkdirs()) return Texts.Read.LATER;
            try (FileOutputStream out = new FileOutputStream(part)) {
                out.write(Crypto.utf8(from + Json.write(msg)));
                out.getFD().sync();
            } catch (IOException full) { part.delete(); return Texts.Read.LATER; }
            try { Files.move(part.toPath(), new File(in, name).toPath(), StandardCopyOption.ATOMIC_MOVE); }
            catch (IOException full) { part.delete(); return Texts.Read.LATER; }
        }
        PAGE.execute(this::tell);
        return Texts.Read.KEPT;
    }

    private Texts.Read noted(String from, Map<String, Object> msg) {
        Map<String, Object> data = map(msg.get("data"));
        if (data == null || !pcs.get().contains(from)) return Texts.Read.REFUSED;
        notes.accept(data);
        return Texts.Read.KEPT;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> map(Object value) { return value instanceof Map ? (Map<String, Object>) value : null; }

    private List<File> files() {
        List<File> out = new ArrayList<>();
        File[] all = in.listFiles();
        if (all != null) for (File file : all) if (NAME.matcher(file.getName()).matches()) out.add(file);
        Collections.sort(out);
        return out;
    }
}
