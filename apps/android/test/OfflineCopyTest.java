// Owns: executable checks of the offline copy's rules (OfflineCopy – FCMX0UP4): 10 chats opened
// last, 20 newest lines, only text/answer lines with the named fields, A (a write replaces a chat whole), V6 (24 h after
// the last confirmed load, a load "in the future" expires, a clock behind the highest time seen), the owner check (C:
// another account's or company's copy is never carried over), and – read from the sources – that OfflineVault keeps the
// copy only with a screen lock, in noBackupFilesDir, with a Keystore key and no biometric prompt, and that Forget, a new
// pairing and every start reach it. Never: claims what the Keystore or the screen lock do on a phone (device proof).
package com.teydralab.autark.android;

import com.teydralab.autark.android.relay.Json;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;

public final class OfflineCopyTest {
    private static int assertions;
    private static final long NOW = 1_800_000_000_000L;
    private static final long H = 60L * 60 * 1000;

    public static void main(String[] args) throws Exception {
        limits();
        fields();
        replacesWhole();
        expiry();
        owner();
        failedRewrite();
        wiring();
        System.out.println(assertions + " offline copy assertions passed.");
    }

    private static void failedRewrite() {
        boolean[] owed = { false };
        boolean[] oldCopy = { true };
        java.util.function.BooleanSupplier mark = () -> { owed[0] = true; return true; };
        java.util.function.BooleanSupplier failRewrite = () -> { check(owed[0]); return false; };
        java.util.function.BooleanSupplier settle = () -> { owed[0] = false; return true; };
        // A filesystem/keystore failure must not yield success from the native drop operation.
        check(!OfflinePurge.rewriteOrErase(mark, failRewrite, settle, () -> false));
        check(owed[0] && oldCopy[0]); // after restart this debt gates the stale copy
        check(OfflinePurge.rewriteOrErase(mark, failRewrite, settle, () -> {
            check(owed[0]);
            oldCopy[0] = false;
            return settle.getAsBoolean();
        }));
        check(!owed[0] && !oldCopy[0]);
        // A failure to journal also tries to erase, but may not acknowledge a durable cleanup.
        check(!OfflinePurge.rewriteOrErase(() -> false, () -> { throw new AssertionError("rewrite before journal"); },
                settle, () -> true));
    }

    /** At most 10 chats (the ones opened last), at most 20 lines each (the newest). */
    private static void limits() {
        List<Object> chats = new ArrayList<>();
        List<Object> keep = new ArrayList<>();
        for (int c = 0; c < 12; c++) {
            List<Object> lines = new ArrayList<>();
            for (int i = 0; i < 25; i++) lines.add(line("m" + c + "-" + i, "k" + c, i, "text", "line " + i));
            chats.add(chat("k" + c, NOW - (12 - c) * 1000, NOW - H, lines));
            keep.add("k" + c);
        }
        Map<String, Object> copy = OfflineCopy.put(null, "c1", "owner", chats, keep, NOW);
        List<Map<String, Object>> kept = OfflineCopy.chats(copy);
        equal(10, kept.size());
        equal("k11", Json.str(kept.get(0), "id")); // opened last first
        check(kept.stream().noneMatch((chat) -> "k0".equals(Json.str(chat, "id")) || "k1".equals(Json.str(chat, "id"))));
        List<?> lines = (List<?>) kept.get(0).get("lines");
        equal(20, lines.size());
        @SuppressWarnings("unchecked") Map<String, Object> first = (Map<String, Object>) lines.get(0);
        equal(5L, Json.num(first, "seq", -1)); // the newest 20 of 25
        // a chat not in keep goes
        Map<String, Object> fewer = OfflineCopy.put(copy, "c1", "owner", Collections.emptyList(), Arrays.asList("k11"), NOW);
        equal(1, OfflineCopy.chats(fewer).size());
    }

    /** Only text and answer lines of this chat; only the named fields; a long body is cut. */
    private static void fields() {
        Map<String, Object> rich = line("a", "k", 1, "text", "hello");
        rich.put("attachments", new ArrayList<Object>(Arrays.asList("file")));
        rich.put("meta", Json.map("tool", "x"));
        rich.put("runId", "r1");
        Map<String, Object> kept = OfflineCopy.line(rich, "k");
        check(kept != null && !kept.containsKey("attachments") && !kept.containsKey("meta") && !kept.containsKey("runId"));
        equal("hello", Json.str(kept, "body"));
        check(OfflineCopy.line(line("b", "k", 2, "tool", "out"), "k") == null);
        check(OfflineCopy.line(line("c", "k", 3, "event", "x"), "k") == null);
        check(OfflineCopy.line(line("d", "other", 4, "text", "x"), "k") == null);
        char[] long_ = new char[OfflineCopy.BODY_CHARS + 50];
        Arrays.fill(long_, 'x');
        equal(OfflineCopy.BODY_CHARS, Json.str(OfflineCopy.line(line("e", "k", 5, "answer", new String(long_)), "k"), "body").length());
    }

    /** A: a write replaces the chat whole – no line of the older copy stays. */
    private static void replacesWhole() {
        Map<String, Object> first = OfflineCopy.put(null, "c1", "owner",
                Arrays.asList(chat("k", NOW - 10, NOW - H, Arrays.asList(line("old", "k", 1, "text", "removed on the PC")))), Arrays.asList("k"), NOW);
        Map<String, Object> second = OfflineCopy.put(first, "c1", "owner",
                Arrays.asList(chat("k", NOW - 5, NOW, Arrays.asList(line("new", "k", 2, "text", "fresh")))), Arrays.asList("k"), NOW);
        List<?> lines = (List<?>) OfflineCopy.chats(second).get(0).get("lines");
        equal(1, lines.size());
        @SuppressWarnings("unchecked") Map<String, Object> only = (Map<String, Object>) lines.get(0);
        equal("new", Json.str(only, "id"));
        equal(0, OfflineCopy.chats(OfflineCopy.without(second, "k")).size());
    }

    /** V6: 24 h after the last confirmed load; a load after now never; a clock behind the highest time seen. */
    private static void expiry() {
        Map<String, Object> copy = OfflineCopy.put(null, "c1", "owner",
                Arrays.asList(chat("k", NOW, NOW - 24 * H, new ArrayList<Object>())), Arrays.asList("k"), NOW);
        equal(1, OfflineCopy.visible(copy, NOW).size());
        equal(0, OfflineCopy.visible(copy, NOW + 1000).size());
        equal(0, OfflineCopy.chats(OfflineCopy.fresh(copy, NOW + 1000)).size());
        check(OfflineCopy.chat(chat("f", NOW, NOW + 1000, new ArrayList<Object>()), NOW) == null);
        Map<String, Object> future = Json.map("company", "c1", "account", "owner", "chats",
                new ArrayList<Object>(Arrays.asList(chat("f", NOW, (double) (NOW + H), new ArrayList<Object>()))));
        equal(0, OfflineCopy.visible(future, NOW).size());
        check(OfflineCopy.clockBack(NOW - 1, NOW));
        check(!OfflineCopy.clockBack(NOW, NOW));
    }

    /** C: another account's or company's copy is not carried over. */
    private static void owner() {
        Map<String, Object> copy = OfflineCopy.put(null, "c1", "owner",
                Arrays.asList(chat("k", NOW, NOW, new ArrayList<Object>())), Arrays.asList("k"), NOW);
        check(OfflineCopy.owns(copy, "c1", "owner"));
        check(!OfflineCopy.owns(copy, "c1", "person:p2"));
        check(!OfflineCopy.owns(copy, "c2", "owner"));
        Map<String, Object> other = OfflineCopy.put(copy, "c1", "person:p2", Collections.emptyList(), Arrays.asList("k"), NOW);
        equal(0, OfflineCopy.chats(other).size());
    }

    /** The vault's and the activity's wiring, read from the sources (a phone proves what they do). */
    private static void wiring() throws Exception {
        String vault = source("OfflineVault.java");
        check(vault.contains("isDeviceSecure()"));
        check(vault.contains("getNoBackupFilesDir()"));
        check(vault.contains("\"AndroidKeyStore\""));
        check(vault.contains("setUnlockedDeviceRequired(true)"));
        check(!vault.contains("setUserAuthenticationRequired(true)")); // V4: no biometric prompt
        check(vault.contains("AES/GCM/NoPadding"));
        check(vault.contains("OfflineCopy.clockBack("));
        String port = source("NativePort.java");
        check(port.contains("case \"offline\": case \"offline.put\": case \"offline.get\": case \"offline.drop\""));
        String main = source("MainActivity.java");
        check(main.contains("OfflinePort.sweep(this)"));
        check(main.contains("OfflinePort.clear(this, company)")); // Forget
        check(main.contains("OfflinePort.clear(this, added)")); // a pairing again
    }

    private static String source(String name) throws Exception {
        String root = System.getProperty("autark.android", ".");
        return new String(Files.readAllBytes(Paths.get(root, "app/src/main/java/com/teydralab/autark/android", name)), StandardCharsets.UTF_8);
    }

    private static Map<String, Object> chat(String id, double openedAt, double loadedAt, List<Object> lines) {
        return Json.map("id", id, "openedAt", openedAt, "loadedAt", loadedAt, "lines", lines);
    }

    private static Map<String, Object> line(String id, String chat, int seq, String kind, String body) {
        return Json.map("id", id, "conversationId", chat, "seq", (double) seq, "authorId", "u1", "authorKind", "human",
                "kind", kind, "body", body, "createdAt", (double) NOW);
    }

    private static void equal(Object expected, Object actual) {
        assertions++;
        if (!expected.equals(actual)) throw new AssertionError("expected " + expected + " but got " + actual);
    }

    private static void check(boolean condition) {
        assertions++;
        if (!condition) throw new AssertionError("check failed");
    }
}
