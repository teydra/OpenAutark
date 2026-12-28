// Owns: host checks of the bubble's durable outbox (Outbox, Einfach-Runde 2 point 26, 30.11.2026) with a fake link: the
// walk-through of VORSCHLAEGE.md (40 s of dictation in a lift without a network, Send: the entry is on the phone, the round
// waits; the link is back: the next round sends it), a resend after a lost answer goes with the same client id, a file goes
// up once (its id kept in entry.json, also for a new Outbox over the same folder – the service was ended meanwhile), a
// refusal for good ends the entry while a passing one waits, the order is oldest first and the first that waits ends the
// round, a put cut off midway leaves no entry, a failed put gives the draft its files back, and the files.uploadChunk
// answer's FileRef is read. Also the TodoButton wiring read from its source: Send puts, one loop sends, no ping.
// Never: a phone or a PC.
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.relay.Json;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.List;
import java.util.Map;

public final class OutboxTest {
    private static int assertions;
    /** The company the entries are for (its link's place, UseLink.origin). */
    private static final String HERE = "http://127.0.0.1:47920";

    private static void callFailure(File root) throws Exception {
        Outbox outbox = new Outbox(root);
        Outbox.Entry saved = outbox.putLog(HERE, 123L, "call.failed", Json.map("reason", "unreachable", "chatId", "head"));
        Outbox restarted = new Outbox(root);
        Outbox.Entry loaded = restarted.entries().get(0);
        check("log".equals(loaded.kind) && saved.clientId.equals(loaded.clientId), "failure survives restart with id");
        Outbox.Round waiting = restarted.round((method, params) -> { throw new Outbox.Waiting(); }, HERE);
        check(waiting.waiting && restarted.size() == 1, "offline failure remains queued");
        Outbox.Round sent = new Outbox(root).round((method, params) -> {
            check("phone.log".equals(method), "failure RPC");
            check(saved.clientId.equals(params.get("id")) && "1970-01-01T00:00:00.123Z".equals(params.get("at")), "stable id and timestamp");
            check("call.failed".equals(params.get("event")) && Json.map("reason", "unreachable", "chatId", "head").equals(params.get("fields")), "failure details");
            return null;
        }, HERE);
        check(sent.sent.size() == 1 && restarted.isEmpty(), "delivered failure removed");
    }

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    /** A fake link: `up` says whether a call gets through; it records each call and answers like the PC. */
    private static final class Link implements Outbox.Wire {
        boolean up = true;
        /** The answer to tasks.addLine is lost once (the PC took it, the phone heard nothing). */
        boolean loseAnswer;
        String refuseCode;
        final List<String> calls = new ArrayList<>();
        final List<String> clientIds = new ArrayList<>();
        final List<Object> attachments = new ArrayList<>();
        final List<Map<String, Object>> lines = new ArrayList<>();
        int stored;
        int tasks;

        @Override public Object call(String method, Map<String, Object> params) throws Outbox.Waiting, Outbox.Refused {
            if (!up) throw new Outbox.Waiting();
            if ("session.info".equals(method)) return Json.map("kind", "device", "chatRefs", true);
            calls.add(method);
            if (refuseCode != null) {
                if (Outbox.forGood(refuseCode)) throw new Outbox.Refused("This device adds the person's own to-dos.");
                throw new Outbox.Waiting();
            }
            if (method.equals("files.uploadChunk")) {
                if (!Boolean.TRUE.equals(params.get("final"))) return java.util.Map.of("received", 1);
                stored++;
                return java.util.Map.of("received", 3, "file", java.util.Map.of("id", "fi_" + stored, "name", params.get("name")));
            }
            if (method.equals("tasks.addLine")) {
                String clientId = (String) params.get("clientId");
                if (!clientIds.contains(clientId)) tasks++; // the PC answers a repeat with the first to-dos
                clientIds.add(clientId);
                attachments.add(params.get("attachments"));
                if (loseAnswer) { loseAnswer = false; throw new Outbox.Waiting(); }
                return java.util.Map.of("tasks", List.of(java.util.Map.of("id", "ta_1")), "failed", List.of(), "assistantId", "ag_ada");
            }
            if (method.equals("messages.send")) {
                lines.add(params);
                if (loseAnswer) { loseAnswer = false; throw new Outbox.Waiting(); }
                return java.util.Map.of("id", "me_1");
            }
            return null;
        }
    }

    /** What the panel and the Tasks page list: all he wrote that Autark has not taken. */
    private static void unsent(File folder) throws Exception {
        Outbox outbox = new Outbox(folder);
        outbox.putAll(HERE, "Water the plants", List.of(), 1, Json.map(Outbox.WAIT, true));
        outbox.putAll(HERE, "Sweep the yard", List.of(), 2, null);
        outbox.putAll("http://127.0.0.1:1", "Another company", List.of(), 3, null);
        outbox.putAll(HERE, "Oil the hinge", List.of(new Outbox.Part("a.wav", "audio/wav", new byte[] {2})), 4, null);
        outbox.putLog(HERE, 5, "not.his", Json.map("n", 1));
        outbox.putLine(HERE, "job1", "to a run", 6);
        List<String> shown = new ArrayList<>();
        for (Outbox.Entry entry : new Outbox(folder).unsent(HERE)) shown.add(entry.text);
        check(shown.equals(List.of("Water the plants", "Sweep the yard", "Oil the hinge")), "each for itself, oldest first, after a restart, too: " + shown);
        check(outbox.waiting(HERE).size() == 1, "only the marked one waits for his tap");
    }

    public static void main(String[] args) throws Exception {
        File root = Files.createTempDirectory("outbox-test").toFile();
        try {
            callFailure(new File(root, "failure"));
            holdRecovery(new File(root, "hold"));
            lift(new File(root, "lift"));
            lostAnswer(new File(root, "lost"));
            offlineTask(new File(root, "offline"));
            offlinePick(new File(root, "pick"));
            refusals(new File(root, "refused"));
            refusedAfterUpload(new File(root, "refused-upload"));
            order(new File(root, "order"));
            companies(new File(root, "companies"));
            brokenPut(new File(root, "broken"));
            manyFiles(new File(root, "many"));
            knownFiles(new File(root, "known"));
            givenBack(new File(root, "back"));
            agreement(new File(root, "agreement"));
            identity(new File(root, "identity"));
            movedChat(new File(root, "moved-chat"));
            audience(new File(root, "audience"));
            toChat(new File(root, "chat"));
            toChatFiles(new File(root, "chat-files"));
        spokenInChat(new File(root, "chat-spoken"));
        spokenInTask(new File(root, "task-spoken"));
            saidTime(new File(root, "task-time"));
            fromLockedPhone(new File(root, "locked-phone"));
            alone(new File(root, "alone"));
            onItsWay(new File(root, "way"));
            killed(new File(root, "killed"));
            agreedLine(new File(root, "line"));
            apart(new File(root, "apart"));
            failedRows(new File(root, "rows"));
            unsent(new File(root, "unsent"));
            pieces();
            wiring(source("app/src/main/java/com/teydralab/autark/android/phoneuse/TodoButton.java"),
                    source("app/src/main/java/com/teydralab/autark/android/phoneuse/UseLink.java"));
        } finally {
            deleteAll(root);
        }
        System.out.println("OutboxTest: " + assertions + " assertions passed");
    }

    private static void holdRecovery(File root) throws Exception {
        Outbox outbox = new Outbox(root);
        TodoPost post = new TodoPost();
        post.add(new byte[]{8});
        post.attach(new TodoPost.Item(TodoPost.Item.AUDIO, "voice", "voice.wav", "audio/wav", 7, 42));
        String old = post.clientId();
        check(TodoHold.blocked(false) == null && post.shots().size() == 1
                && post.files().size() == 1 && old.equals(post.clientId()), "a filled draft does not block a hold, and keeps its files");
        post.clear();
        outbox.put(HERE, "earlier", List.of(), 1);
        check(TodoHold.blocked(false) == null, "an older queued task never comes back into the draft: three holds without a connection are three entries");
        Link link = new Link();
        link.refuseCode = "forbidden";
        Outbox.Round late = outbox.round(link, HERE);
        check(outbox.waiting(HERE).size() == 1 && late.held.size() == 1 && late.refused.isEmpty() && TodoHold.blocked(true) != null,
                "refused, it waits as an entry of its own; none starts while a send is being put");
        outbox.putLog(HERE, 2, "call.failed", Json.map());
        outbox.put("other", "unrelated", List.of(), 3);
        TodoHold hold = new TodoHold();
        check(TodoHold.blocked(false) == null && hold.begin(() -> {}),
                "settled draft allows a new hold; a diagnostic or another company cannot restore into it");
    }

    private static byte[] wav(int ms) { return SpokenAudio.wav(new short[SpokenAudio.samples(ms)], 0, SpokenAudio.samples(ms)); }

    /** T123: what the shared line already has on the PC goes along by its id; an id the PC no longer takes is replaced once. */
    private static void knownFiles(File folder) throws Exception {
        File sound = new File(folder, "voice.wav");
        check(folder.mkdirs(), "the folder");
        Files.write(sound.toPath(), new byte[] {1, 2, 3});
        Outbox outbox = new Outbox(new File(folder, "box"));
        List<Outbox.Part> parts = List.of(new Outbox.Part("voice.wav", "audio/wav", sound, "fi_up"), new Outbox.Part("page.wav", "audio/wav", null, "fi_page"));
        Link link = new Link();
        outbox.put(HERE, "with both", parts, 1L);
        Outbox.Round round = new Outbox(new File(folder, "box")).round(link, HERE); // after a restart
        check(round.sent.size() == 1 && link.stored == 0, "what is on the PC goes up no second time");
        String sent = String.valueOf(link.attachments.get(0));
        check(sent.contains("fi_up") && sent.contains("fi_page"), "both go along by their ids: " + sent);

        Files.write(sound.toPath(), new byte[] {1, 2, 3});
        outbox = new Outbox(new File(folder, "box"));
        outbox.put(HERE, "ids of before", parts, 2L);
        List<String> seen = new ArrayList<>();
        Link behind = new Link();
        Outbox.Wire wire = (method, params) -> {
            if (method.equals("tasks.addLine")) {
                seen.add(String.valueOf(params.get("attachments")));
                if (seen.get(seen.size() - 1).contains("fi_up")) throw new Outbox.Refused("File not found", "bad_request");
            }
            return behind.call(method, params);
        };
        round = outbox.round(wire, HERE);
        check(round.sent.size() == 1 && behind.stored == 1 && seen.size() == 2, "an id the PC does not take any more: the recording goes up again, once: " + seen);
        check(seen.get(1).contains("fi_1") && !seen.get(1).contains("fi_page"), "what stood on the PC only is gone with it: " + seen);

        outbox.put(HERE, "refused all the same", List.of(new Outbox.Part("page.wav", "audio/wav", null, "fi_page")), 3L);
        int[] calls = { 0 };
        round = outbox.round((method, params) -> { calls[0]++; throw new Outbox.Refused("No", "bad_request"); }, HERE);
        check(round.held.size() == 1 && calls[0] == 2 && outbox.waiting(HERE).size() == 1, "a refusal that was not about the ids stands after one more try: " + calls[0]);
        outbox.put(HERE, "no right", List.of(new Outbox.Part("page.wav", "audio/wav", null, "fi_page")), 4L);
        calls[0] = 0;
        outbox.round((method, params) -> { calls[0]++; throw new Outbox.Refused("No", "forbidden"); }, HERE);
        equal(1, calls[0], "another refusal is not tried twice");
        check(Outbox.forGood("tasks.draft", "not_found") && Outbox.forGood("tasks.saveDraft", "not_found") && !Outbox.forGood("tasks.addLine", "not_found"), "a PC without the shared line says so for good");
    }

    /** A refused entry was deleted with its recordings (seen 19.12.2026). Since 2.1.263 it stays an entry of its own with them: in the draft they came back after he had deleted them. */
    private static void givenBack(File folder) throws Exception {
        File home = new File(folder, BubbleSound.FOLDER), voice = new File(home, "voice.wav"), picked = new File(folder, "picked.pdf");
        check(home.mkdirs(), "the folder");
        Files.write(voice.toPath(), new byte[] {7, 7, 7});
        Files.write(picked.toPath(), new byte[] {8});
        Outbox outbox = new Outbox(new File(folder, "box"));
        outbox.put(HERE, "with a voice", List.of(new Outbox.Part("voice.wav", "audio/wav", voice), new Outbox.Part("picked.pdf", "application/pdf", picked)), 1L);
        check(!voice.exists(), "the entry holds it now");
        Link link = new Link();
        link.refuseCode = "forbidden";
        Outbox.Round round = new Outbox(new File(folder, "box")).round(link, HERE);
        Outbox after = new Outbox(new File(folder, "box"));
        Outbox.Entry held = after.waiting(HERE).get(0);
        check(round.refused.isEmpty() && round.held.size() == 1 && !after.has(HERE) && "with a voice".equals(held.text) && held.files.size() == 2, "refused: the entry waits for him, whole");
        check("This device adds the person's own to-dos.".equals(held.why()), "and says why: " + held.why());
        check(!voice.exists() && new BubbleSound(home).list().isEmpty() && !picked.exists(), "nothing of it flows back to the draft");
        check(Arrays.equals(new byte[] {7, 7, 7}, Files.readAllBytes(new File(new File(new File(folder, "box"), held.id), held.files.get(0).stored).toPath())), "its recording is whole");
        after.release(held);
        check(after.waiting(HERE).isEmpty() && after.entries().get(0).why() == null, "his tap sends it again");
        Link good = new Link();
        check(after.round(good, HERE).sent.size() == 1 && good.stored == 2 && good.clientIds.equals(List.of(held.clientId)) && after.isEmpty(), "with both files, under the same client id");
    }

    /** What the line agreed on with the PC's stands in the same file as the words, also when the words are sent. */
    private static void agreement(File folder) throws Exception {
        Outbox outbox = new Outbox(folder);
        outbox.keepDraft(new Outbox.Draft("", -1, null, null, Json.map("place", HERE)));
        Outbox.Draft back = new Outbox(folder).draft();
        check(back != null && back.text.isEmpty() && HERE.equals(back.sync.get("place")), "an empty line keeps what the PC still has to hear");
        outbox.keepDraft(new Outbox.Draft("", -1, null, null, null));
        check(new Outbox(folder).draft() == null && !new File(folder, Outbox.DRAFT).exists(), "nothing left: the file goes");
    }

    private static void equal(Object want, Object is, String what) { check(want.equals(is), what + ": " + is); }

    /** VORSCHLAEGE.md point 26: 40 s of dictation in a lift without a network, Send. */
    private static void lift(File folder) throws Exception {
        Outbox outbox = new Outbox(folder);
        HeldAudio take = new HeldAudio();
        take.add(wav(25_000)); take.add(wav(15_000));
        BubbleSound sound = new BubbleSound(new File(folder.getParentFile(), "lift-sound"));
        BubbleSound.Kept dictation = sound.pack(take, 900).get(0);
        check(dictation.ms == 40_000 && dictation.file.length() == wav(40_000).length, "two pieces join into one 40 s recording: " + dictation.ms);
        File photo = new File(folder.getParentFile(), "photo-1.jpg");
        Files.write(photo.toPath(), new byte[] {1, 2, 3});
        Outbox.Entry entry = outbox.put(HERE, "Ruf den Steuerberater an", List.of(
                new Outbox.Part(BubbleChat.shotName(1), "image/jpeg", new byte[] {9, 9}),
                new Outbox.Part(BubbleChat.photoName(1), "image/jpeg", photo),
                new Outbox.Part(BubbleChat.dictationName(dictation.ms, 1), dictation.mime(), dictation.file)), 1_000);
        check(!photo.exists() && sound.list().isEmpty() && outbox.size() == 1 && !outbox.isEmpty(), "the entry holds the files; the draft's photo and recording moved in");
        check(new File(new File(folder, entry.id), "entry.json").isFile() && entry.clientId.length() == 36, "one folder per entry, a fixed client id");
        String json = new String(Files.readAllBytes(new File(new File(folder, entry.id), "entry.json").toPath()), StandardCharsets.UTF_8);
        check(json.contains("Ruf den Steuerberater an") && json.contains("Dictation, 40 s.wav"), "entry.json names the words and the files");

        Link link = new Link();
        link.up = false; // the lift
        Outbox.Round waits = outbox.round(link, HERE);
        check(waits.waiting && waits.sent.isEmpty() && outbox.size() == 1, "no link: the round waits, the entry stays");
        check(Again.againIn(1, Again.SEND) == 5_000 && Again.againIn(5, Again.SEND) == 60_000, "the next round after 5 s, doubling to 60 s");

        Outbox later = new Outbox(folder); // Android ended the accessibility service meanwhile: a new outbox over the same folder
        link.up = true;
        Outbox.Round round = later.round(link, HERE);
        check(!round.waiting && round.sent.size() == 1 && later.isEmpty(), "the link is back: the entry went and its folder is gone");
        // the shot and the photo in one piece each, the 40 s recording (1.28 MB) in two of TodoPost.CHUNK, then one tasks.addLine
        check(link.calls.equals(List.of("files.uploadChunk", "files.uploadChunk", "files.uploadChunk", "files.uploadChunk", "tasks.addLine")), "three files up, then one tasks.addLine: " + link.calls);
        check(link.clientIds.equals(List.of(entry.clientId)) && link.tasks == 1, "with the entry's client id");
        @SuppressWarnings("unchecked") List<Map<String, Object>> files = (List<Map<String, Object>>) link.attachments.get(0);
        check(files.size() == 3 && "fi_1".equals(files.get(0).get("fileId")) && "Dictation, 40 s.wav".equals(files.get(2).get("name")), "the files as {fileId, name}, in order");
        check("ag_ada".equals(BubbleChat.assistantId(round.results.get(0))), "the answer comes back for the toast");
    }

    /** 19.12.2026: more files than one line takes (hours of sound nobody heard) go in entries right behind it, all or none. */
    private static void manyFiles(File folder) throws Exception {
        File draft = new File(folder.getParentFile(), "many-draft");
        draft.mkdirs();
        List<Outbox.Part> parts = new ArrayList<>();
        for (int i = 0; i < 2 * BubbleChat.FILES_MAX + 3; i++) {
            File file = new File(draft, "r" + i + ".wav");
            Files.write(file.toPath(), new byte[] { (byte) i });
            parts.add(new Outbox.Part("r" + i + ".wav", "audio/wav", file));
        }
        Outbox outbox = new Outbox(folder);
        List<Outbox.Part> broken = new ArrayList<>(parts);
        broken.add(new Outbox.Part("gone.wav", "audio/wav", new File(draft, "gone.wav")));
        try { outbox.putAll(HERE, "Long talk", broken, 10); check(false, "a missing file fails the send"); }
        catch (java.io.IOException expected) { check(outbox.isEmpty(), "none of the entries stands"); }
        for (int i = 0; i < parts.size(); i++) check(Files.readAllBytes(parts.get(i).file.toPath())[0] == i, "the draft has file " + i + " back");

        List<Outbox.Entry> entries = outbox.putAll(HERE, "Long talk", parts, 10);
        check(entries.size() == 3 && outbox.size() == 3 && draft.list().length == 0, "43 files go in three entries");
        check("Long talk".equals(entries.get(0).text) && BubbleChat.MORE.equals(entries.get(1).text) && BubbleChat.MORE.equals(entries.get(2).text), "the words once, then where the rest belongs");
        Link link = new Link();
        Outbox.Round round = outbox.round(link, HERE);
        check(round.sent.size() == 3 && outbox.isEmpty() && link.tasks == 3, "all three went");
        List<Object> names = new ArrayList<>();
        for (Object sent : link.attachments) {
            check(((List<?>) sent).size() <= BubbleChat.FILES_MAX, "no line has more files than Autark takes");
            for (Object file : (List<?>) sent) names.add(((Map<?, ?>) file).get("name"));
        }
        for (int i = 0; i < parts.size(); i++) check(parts.get(i).name.equals(names.get(i)), "every file once, in order: " + names.get(i));
        check(outbox.putAll(HERE, "Short", List.of(), 20).size() == 1 && "Short".equals(outbox.entries().get(0).text), "without files it is one plain entry");
    }

    /** A queued recording keeps its destination across restarts and manual retries. */
    private static void identity(File folder) throws Exception {
        Outbox box = new Outbox(folder);
        BubbleNow.Row row = BubbleNow.rows(Json.map("rows", List.of(Json.map("kind", "chat", "id", "1.2.3",
                "chatRef", "original", "title", "Mia")))).get(0);
        Outbox.Entry saved = box.put(HERE, "My note", List.of(new Outbox.Part("sound.wav", "audio/wav", new byte[]{1})),
                123, BubbleNow.to(row));
        check(box.round((m, p) -> { throw new Outbox.Waiting(); }, HERE).waiting, "offline");
        Outbox restarted = new Outbox(folder);
        Outbox.Wire replacement = (m, p) -> {
            if ("session.info".equals(m)) return Json.map("chatRefs", true);
            if ("chats.list".equals(m)) return List.of();
            check("original".equals(p.get("chatRef")), "only the captured chat, including on upload");
            throw new Outbox.Refused("Refresh the chat.", "unavailable");
        };
        check(restarted.round((m, p) -> { throw new AssertionError(m); }, "other").sent.isEmpty(), "same number in another company");
        check(restarted.round(replacement, HERE).held.size() == 1, "changed chat held for review");
        Outbox.Entry kept = restarted.waiting(HERE).get(0);
        check("My note".equals(kept.text) && kept.files.size() == 1, "recording and text kept");
        restarted.release(kept);
        check(new Outbox(folder).round((m, p) -> {
            if ("session.info".equals(m)) return Json.map("chatRefs", true);
            check("original".equals(p.get("chatRef")) && "1.2.3".equals(p.get("conversationId")), "original chat on retry");
            if ("files.uploadChunk".equals(m)) return Json.map("file", Json.map("id", "sound"));
            check(saved.clientId.equals(p.get("clientId")) && saved.clientId.matches("msg_[0-9a-hjkmnp-tv-z]{17}"), "stable message id");
            return Json.map();
        }, HERE).sent.size() == 1, "delivered to the original");
        Outbox.Entry first = box.put(HERE, "On older PC", List.of(new Outbox.Part("sound.wav", "audio/wav", new byte[]{1})), 124, BubbleNow.to(row));
        Outbox.Entry next = box.put(HERE, "And another", List.of(), 125, BubbleNow.to(row));
        Outbox.Entry task = box.put(HERE, "Buy milk", List.of(), 126);
        List<String> calls = new ArrayList<>();
        List<SpokenTurn.Delivery> heard = new ArrayList<>();
        box.watch(first, heard::add);
        box.watch(task, heard::add);
        Outbox.Round older = box.round((m, p) -> {
            calls.add(m);
            if ("session.info".equals(m)) return Json.map("kind", "device");
            check("tasks.addLine".equals(m) && task.clientId.equals(p.get("clientId")), "neither words nor files to an older PC");
            return Json.map();
        }, HERE);
        check(older.held.isEmpty() && box.waiting(HERE).isEmpty() && box.has(HERE), "no tap required on an older PC");
        check(older.retry() && !older.waiting && older.update.equals(java.util.Set.of(first.id, next.id)), "show the reason on just the chats and run again");
        box.report(first, SpokenTurn.Delivery.QUEUED);
        check(heard.equals(List.of(SpokenTurn.Delivery.UPDATE, SpokenTurn.Delivery.SENT)), "one receipt each, old PC does not mean sent");
        check(calls.equals(List.of("session.info", "tasks.addLine")) && older.sent.size() == 1, "one check on the old link; a task behind two messages goes");
        Outbox after = new Outbox(folder);
        check(after.round((m, p) -> {
            check("session.info".equals(m), "no downgrade on restart");
            return Json.map("chatRefs", "true");
        }, HERE).sent.isEmpty() && after.unsent(HERE).size() == 2, "only true is enough");
        List<String> sent = new ArrayList<>();
        Outbox.Wire updated = (m, p) -> {
            if ("session.info".equals(m)) return Json.map("chatRefs", true);
            check("original".equals(p.get("chatRef")) && "1.2.3".equals(p.get("conversationId")), "still bound on update");
            if ("files.uploadChunk".equals(m)) return Json.map("file", Json.map("id", "sound"));
            check("messages.send".equals(m), "only the lines remain");
            sent.add((String) p.get("clientId"));
            return Json.map();
        };
        check(after.round(updated, HERE).sent.size() == 2 && after.round(updated, HERE).sent.isEmpty()
                && sent.equals(List.of(first.clientId, next.clientId)) && after.isEmpty(), "after the update: both once, in order, same ids, no tap");
        Outbox.Entry missing = box.put(HERE, "On newer PC", List.of(), 125, BubbleNow.to(BubbleNow.Row.chat("1.2.3", "Mia", "", 0)));
        box.watch(missing, heard::add);
        check(box.round((m, p) -> {
            check("session.info".equals(m), "legacy destination never rebound");
            return Json.map("chatRefs", true);
        }, HERE).held.size() == 1, "wait after PC upgrade");
        check(heard.get(2) == SpokenTurn.Delivery.HELD, "no receipt for a room without a reference");
        box.put(HERE, "Earlier", List.of(), 126, Json.map("chat", "1.2.3"));
        check(new Outbox(folder).round((m, p) -> { throw new AssertionError(m); }, HERE).held.size() == 1, "unmarked entry stays here");
    }

    /** The chat moves once before the upload and again after the PC took the line but lost the reply. */
    private static void movedChat(File folder) throws Exception {
        Outbox box = new Outbox(folder);
        Outbox.Entry saved = box.put(HERE, "My note", List.of(new Outbox.Part("sound.wav", "audio/wav",
                new byte[TodoPost.CHUNK + 1])), 123, Json.map("chat", "1.2.3", "chatRef", "original", "name", "Mia"));
        class Pc implements Outbox.Wire {
            final Map<String, Object> replacement = Json.map("id", "1.2.3", "chatRef", "other", "title", "Mia");
            final Map<String, Object> first = Json.map("id", "1.2.4", "chatRef", "original");
            final Map<String, Object> second = Json.map("id", "1.2.5", "chatRef", "original");
            List<?> visible = List.of(replacement);
            String current;
            int chunks, sends;
            @Override public Object call(String method, Map<String, Object> params) throws Outbox.Refused, Outbox.Waiting {
                if ("session.info".equals(method)) return Json.map("chatRefs", true);
                if ("chats.list".equals(method)) {
                    check("original".equals(params.get("chatRef")), "look up even a room outside the sidebar by its own reference");
                    return visible;
                }
                check("original".equals(params.get("chatRef")), "all writes carry the captured reference");
                Object address = params.get("conversationId");
                if ("1.2.3".equals(address) || ("1.2.4".equals(address) && sends > 0))
                    throw new Outbox.Refused("Refresh the chat.", "unavailable");
                check(current != null && current.equals(address), "write only to the unique current chat");
                if ("files.uploadChunk".equals(method)) {
                    check(sends == 0 && Integer.valueOf(chunks++).equals(params.get("index")), "upload once in order");
                    return Json.map("file", Json.map("id", "sound"));
                }
                check("messages.send".equals(method) && chunks == 2 && saved.clientId.equals(params.get("clientId"))
                        && List.of(Json.map("fileId", "sound", "name", "sound.wav")).equals(params.get("attachments")), "same line and file on both tries");
                if (++sends == 1) throw new Outbox.Waiting();
                return Json.map("id", saved.clientId);
            }
        }
        Pc pc = new Pc();
        Outbox reopened = new Outbox(folder);
        check(reopened.round(pc, HERE).held.size() == 1, "same title and number, original absent");
        reopened.release(reopened.waiting(HERE).get(0));
        pc.visible = List.of(pc.replacement, pc.first, pc.second);
        check(reopened.round(pc, HERE).held.size() == 1, "two matches, neither chosen");
        reopened.release(reopened.waiting(HERE).get(0));
        pc.visible = List.of(pc.replacement, pc.first);
        pc.current = "1.2.4";
        check(new Outbox(folder).round(pc, HERE).waiting && pc.sends == 1, "moved recording sent, reply lost");
        pc.visible = List.of(pc.replacement, pc.second);
        pc.current = "1.2.5";
        check(new Outbox(folder).round(pc, HERE).sent.size() == 1 && pc.sends == 2 && box.isEmpty(),
                "the receipt settles the same line at its new address");
    }

    private static void audience(File folder) throws Exception {
        for (boolean published : new boolean[] { false, true }) {
            File dir = new File(folder, published ? "shared" : "private");
            Map<String, Object> selected = Json.map("kind", "chat", "id", "1.2.3", "chatRef", "room", "title", "Review");
            if (published) selected.put("roomPublished", "shown");
            BubbleNow.Row row = BubbleNow.rows(Json.map("rows", List.of(selected))).get(0);
            new Outbox(dir).put(HERE, "My note", List.of(new Outbox.Part("plan.pdf", "application/pdf", new byte[]{1})),
                    123, BubbleNow.to(row));
            int[] tries = { 0 };
            Outbox.Round result = new Outbox(dir).round((method, params) -> {
                if ("session.info".equals(method)) return Json.map("chatRefs", true);
                if ("files.uploadChunk".equals(method)) return Json.map("file", Json.map("id", "plan"));
                if ("chats.list".equals(method)) return List.of(Json.map("id", "1.2.4", "chatRef", "room",
                        "settings", Json.map("roomPublished", "shown")));
                check("messages.send".equals(method) && params.containsKey("attachments"), "send the queued file");
                check(published ? "shown".equals(params.get("roomPublished")) : !params.containsKey("roomPublished"),
                        "the new address never supplies the original audience");
                if (++tries[0] == 1) throw new Outbox.Refused("Moved", "unavailable");
                if (!published) throw new Outbox.Refused("Audience changed", "conflict");
                return Json.map("id", "sent");
            }, HERE);
            check(tries[0] == 2 && (published ? result.sent.size() == 1 : result.held.size() == 1),
                    "only an entry written for the company can arrive after sharing");
        }
    }

    private static void toChat(File folder) throws Exception {
        Outbox outbox = new Outbox(folder);
        Map<String, Object> todo = BubbleNow.to(new BubbleNow.Row(true, "ta_1", "Call Anna", "", 0, false, 0, false, true, false, false, "ref-anna", 0));
        Outbox.Entry entry = outbox.put(HERE, "Tomorrow is fine", List.of(new Outbox.Part(BubbleChat.shotName(1), "image/jpeg", new byte[] {1})), 1, todo);
        check("chat".equals(entry.kind) && entry.written() && new Outbox.Entry("e", HERE, "c", "t", 1, List.of()).written() && !outbox.putLog(HERE, 5, "x", Json.map()).written(), "what the person wrote, and what not");
        Outbox again = new Outbox(folder); // the app ended meanwhile
        Outbox.Entry kept = again.entries().get(0);
        check("chat".equals(kept.kind) && "ta_1".equals(kept.fields.get("chat")) && "Call Anna".equals(kept.fields.get("name")) && Boolean.TRUE.equals(kept.fields.get("task")), "where it goes survives a restart");
        Link link = new Link();
        link.loseAnswer = true;
        check(again.round(link, HERE).waiting && again.size() == 2, "no answer: it waits");
        Outbox.Round round = again.round(link, HERE);
        check(round.sent.size() == 2 && round.sent.get(0).id.equals(entry.id) && again.isEmpty(), "the resend went");
        check(link.calls.equals(List.of("files.uploadChunk", "messages.send", "messages.send", "phone.log")), "the room, the file once, the line: " + link.calls);
        Map<String, Object> sent = link.lines.get(0);
        check("ta_1".equals(sent.get("conversationId")) && "Tomorrow is fine".equals(sent.get("body")) && "phone".equals(sent.get("via")) && entry.clientId.equals(sent.get("clientId"))
                && sent.equals(link.lines.get(1)) && "ref-anna".equals(sent.get("chatRef")) && sent.keySet().equals(java.util.Set.of("conversationId", "chatRef", "body", "clientId", "attachments", "via")), "the line, twice the same: " + sent);
        check("fi_1".equals(((Map<?, ?>) ((List<?>) sent.get("attachments")).get(0)).get("fileId")), "its picture");

        Outbox.Entry plain = outbox.put(HERE, "Yes", List.of(), 2, BubbleNow.to(BubbleNow.Row.chat("ch_1", "Mia", "", 1, "ref-mia")));
        Link second = new Link();
        check(outbox.round(second, HERE).sent.size() == 1 && second.calls.equals(List.of("messages.send")) && !second.lines.get(0).containsKey("attachments"), "a chat needs no room made, no files no list");
        check(plain.clientId.length() <= 100 && ((String) BubbleChat.chatLine("ch_1", null, "x".repeat(200), List.of()).get("clientId")).length() == BubbleChat.CLIENT_ID_MAX, "a client id Autark takes");

        outbox.put(HERE, "Anyone?", List.of(), 3, BubbleNow.to(BubbleNow.Row.chat("ch_gone", "Old chat", "", 1, "ref-gone")));
        Outbox.Round gone = outbox.round((method, params) -> { throw new Outbox.Refused("This chat is gone.", "not_found"); }, HERE);
        check(!gone.waiting && gone.held.size() == 1 && "Anyone?".equals(outbox.waiting(HERE).get(0).text) && "Not sent · to Old chat".equals(outbox.waiting(HERE).get(0).title()), "a line to a chat that is gone waits for him, never in another chat");
        outbox.drop(outbox.waiting(HERE).get(0).id);
        outbox.putLine(HERE, "job_1", "faster", 4);
        gone = outbox.round((method, params) -> { throw new Outbox.Refused("That run is over.", "not_found"); }, HERE);
        check(gone.refused.size() == 1 && gone.held.isEmpty() && outbox.isEmpty(), "only a line for a run that is over ends with it");

        File older = new File(folder, "e8-x");
        check(older.mkdirs(), "old chat line folder");
        Files.write(new File(older, "0.bin").toPath(), new byte[] { 1 });
        Files.write(new File(older, "entry.json").toPath(), Json.write(Json.map("place", HERE, "clientId", "old",
                "text", "Call back", "at", 8, "kind", "line", "fields", Json.map("chat", "ch_1"),
                "files", List.of(Json.map("stored", "0.bin", "name", "clip.wav", "mime", "audio/wav")))).getBytes(StandardCharsets.UTF_8));
        for (int attempt = 0; attempt < 2; attempt++) {
            Outbox restored = new Outbox(folder);
            Outbox.Round held = restored.round((m, p) -> { throw new AssertionError(m); }, HERE);
            check(held.held.size() == 1 && held.refused.isEmpty(), "an old chat line stays for review, also after Send");
            Outbox.Entry old = new Outbox(folder).waiting(HERE).get(0);
            check("old".equals(old.clientId) && "Call back".equals(old.text) && old.files.size() == 1
                    && new File(older, "0.bin").isFile(), "old text and recording stay together");
            if (attempt == 0) restored.release(old);
            else restored.drop(old.id);
        }
        check(Outbox.forGood("messages.send", "conflict") && !Outbox.forGood("tasks.addLine", "conflict"),
                "an archived chat waits for the person, not the next round");

        File broken = new File(folder, "e9-x");
        broken.mkdirs();
        Files.write(new File(broken, "entry.json").toPath(), Json.write(Json.map("place", HERE, "clientId", "c", "text", "t", "at", 9, "kind", "chat", "fields", Json.map("name", "x"), "files", List.of())).getBytes(java.nio.charset.StandardCharsets.UTF_8));
        check(outbox.entries().isEmpty(), "a line without its chat never goes anywhere else");
    }

    /** 2.1.114: spoken words in a chat line name the recording they were heard from, whatever id it gets; words a person changed name none. */
    private static void spokenInChat(File folder) throws Exception {
        Outbox outbox = new Outbox(folder);
        String name = BubbleChat.dictationName(2000, 1), line = "Bitte schreib dem thomas, danke";
        Map<String, Object> mia = BubbleNow.to(BubbleNow.Row.chat("ch_1", "Mia", "", 1, "ref-mia"));
        mia.put("spoken", List.of(BubbleChat.spokenAt(line, "schreib dem thomas", name)));
        check(BubbleChat.spokenAt("Schreib dem Tommy", "schreib dem thomas", name) == null, "changed words are the person's");
        outbox.put(HERE, line, List.of(new Outbox.Part("Plan.pdf", "application/pdf", new byte[] {1}), new Outbox.Part(name, "audio/wav", new byte[] {2})), 1, mia);
        List<Map<String, Object>> sent = new ArrayList<>();
        int[] ids = { 0 };
        Outbox.Round round = new Outbox(folder).round((method, params) -> { // a new process: the takes are in the entry on the disk
            if ("session.info".equals(method)) return Json.map("kind", "device", "chatRefs", true);
            if (method.equals("messages.send")) { sent.add(params); return Json.map("id", "m1"); }
            return Json.map("received", 1, "file", Json.map("id", "file_" + ++ids[0]));
        }, HERE);
        check(round.sent.size() == 1, "it went out");
        Map<?, ?> marks = (Map<?, ?>) sent.get(0).get("marks");
        Map<?, ?> take = (Map<?, ?>) ((List<?>) marks.get("dictated")).get(0);
        check("file_2".equals(take.get("file")), "the recording, not the other file");
        check(line.substring(((Number) take.get("start")).intValue(), ((Number) take.get("end")).intValue()).equals("schreib dem thomas"), "exactly the spoken words");
        check("phone".equals(sent.get(0).get("via")), "still said to come from the phone");
        check(!BubbleChat.chatLine("ch_1", "typed", "c", List.<String[]>of(new String[] { "f", "a.pdf" })).containsKey("marks"), "a typed line has none");
    }

    /** 2.1.114: a spoken to-do names its recording, too – it stays a task, also read again from the disk; an Autark that takes no such words gets the line without them. */
    private static void spokenInTask(File folder) throws Exception {
        String name = BubbleChat.dictationName(2000, 1), line = "fahr nach Verona";
        for (boolean older : new boolean[] { false, true }) {
            File place = new File(folder, older ? "older" : "now");
            Outbox.Entry entry = new Outbox(place).putAll(HERE, line, List.of(new Outbox.Part(name, "audio/wav", new byte[] {2})), 1,
                    Json.map("spoken", List.of(BubbleChat.spokenAt(line, line, name)))).get(0);
            check("task".equals(entry.kind), "a task: " + entry.kind);
            List<Map<String, Object>> sent = new ArrayList<>();
            Outbox.Round round = new Outbox(place).round((method, params) -> { // a new process
                if (!method.equals("tasks.addLine")) return Json.map("received", 1, "file", Json.map("id", "file_1"));
                sent.add(params);
                if (older && params.containsKey("marks")) throw new Outbox.Refused("Unknown parameter marks.", "bad_request");
                return Json.map("tasks", List.of(Json.map("id", "task_1")), "failed", List.of());
            }, HERE);
            check(round.sent.size() == 1 && sent.size() == (older ? 2 : 1), "it went out: " + sent);
            Map<?, ?> take = (Map<?, ?>) ((List<?>) ((Map<?, ?>) sent.get(0).get("marks")).get("dictated")).get(0);
            check("file_1".equals(take.get("file")) && ((Number) take.get("end")).intValue() == line.length(), "the recording and its words: " + take);
            Map<String, Object> last = sent.get(sent.size() - 1);
            check(last.containsKey("marks") != older && last.containsKey("attachments") && line.equals(last.get("text")) && "phone".equals(last.get("from")), "the words and the sound either way: " + last);
        }
    }

    /** "Remind me tomorrow at nine to call Mum" (2.1.169): the time is kept with the words and goes with the task; an Autark that takes none gets the words. */
    private static void saidTime(File folder) throws Exception {
        long nine = 1_798_012_800_000L;
        for (boolean older : new boolean[] { false, true }) {
            File place = new File(folder, older ? "older" : "now");
            Outbox.Entry entry = new Outbox(place).putAll(HERE, "Call Mum", List.of(), 1, Json.map("slotAt", nine)).get(0);
            check("task".equals(entry.kind), "a task: " + entry.kind);
            List<Map<String, Object>> sent = new ArrayList<>();
            Outbox.Round round = new Outbox(place).round((method, params) -> { // a new process
                sent.add(params);
                if (older && params.containsKey("slotAt")) throw new Outbox.Refused("Unknown parameter slotAt.", "bad_request");
                return Json.map("tasks", List.of(Json.map("id", "task_1")), "failed", List.of());
            }, HERE);
            check(round.sent.size() == 1 && sent.size() == (older ? 2 : 1), "it went out: " + sent);
            check(((Number) sent.get(0).get("slotAt")).longValue() == nine, "with its time: " + sent);
            Map<String, Object> last = sent.get(sent.size() - 1);
            check(last.containsKey("slotAt") != older && "Call Mum".equals(last.get("text")) && sent.get(0).get("clientId").equals(last.get("clientId")), "the words either way, once: " + last);
        }
    }

    /** From the locked phone (23.12.2026): the PC reads the words first, the note goes in front, and what it holds waits for the owner. */
    private static void fromLockedPhone(File folder) throws Exception {
        String line = "Buy milk", name = BubbleChat.dictationName(2000, 1);
        // second review of 23.12.2026: only words it read whole, as something to send, are checked ones. What it takes for a call it never looks at for a risk
        for (String pc : new String[] { "fine", "commas", "older", "holds", "silent", "calls", "asks", "shorter", "other", "nothing", "null", "text" }) {
            File place = new File(folder, pc);
            Map<String, Object> how = Json.map("spoken", List.of(BubbleChat.spokenAt(line, line, name)));
            for (String mark : Outbox.marks(null, true)) how.put(mark, true);
            new Outbox(place).putAll(HERE, line, List.of(new Outbox.Part(name, "audio/wav", new byte[] {2})), 1, how);
            List<Map<String, Object>> asked = new ArrayList<>(), sent = new ArrayList<>();
            Outbox.Wire wire = (method, params) -> {
                if (method.equals("calls.said")) {
                    asked.add(params);
                    if (pc.equals("silent")) throw new Outbox.Waiting();
                    if (pc.equals("older")) throw new Outbox.Refused("Unknown parameter locked.", "bad_request");
                    if (pc.equals("calls")) return Json.map("kind", "call", "conversationId", "c1", "name", "Thomas", "text", line);
                    if (pc.equals("asks")) return Json.map("kind", "ask", "action", "tell", "among", List.of(), "text", line);
                    if (pc.equals("shorter")) return Json.map("kind", "send", "text", "Buy");
                    if (pc.equals("other")) return Json.map("kind", "request", "text", line);
                    if (pc.equals("nothing")) return null;
                    if (pc.equals("null") || pc.equals("text")) return Json.map("kind", "send", "text", line, "hold", pc.equals("null") ? null : "false"); // no answer to the risk
                    return pc.equals("holds") ? Json.map("kind", "send", "text", line, "hold", true) : Json.map("kind", "send", "text", pc.equals("commas") ? "buy, milk." : line);
                }
                if (!method.equals("tasks.addLine")) return Json.map("received", 1, "file", Json.map("id", "file_1"));
                sent.add(params);
                return Json.map("tasks", List.of(Json.map("id", "task_1")), "failed", List.of());
            };
            Outbox.Round round = new Outbox(place).round(wire, HERE);
            check(asked.size() == 1 && Boolean.TRUE.equals(asked.get(0).get("locked")) && asked.get(0).get("words").equals(line + "\n" + SpokenTurn.END_WORD), "the PC reads the words, without the note: " + asked);
            Outbox outbox = new Outbox(place);
            if (pc.equals("silent")) { check(round.waiting && sent.isEmpty() && outbox.has(HERE), "no answer: it does not go unread, it waits for the next round"); continue; }
            if (pc.equals("holds")) {
                check(sent.isEmpty() && round.held.size() == 1 && !round.waiting && !outbox.has(HERE), "held: nothing goes, and it is on no way");
                check(outbox.round(wire, HERE).sent.isEmpty() && asked.size() == 1, "no later round takes it");
                Outbox.Entry waits = outbox.waiting(HERE).get(0);
                check(waits.text.equals(line) && waits.title().equals("Not sent · 1 file") && outbox.waiting("http://127.0.0.1:1").isEmpty(), "it stands there with its words and its file, in its own company");
                outbox.release(waits);
                check(outbox.has(HERE) && outbox.waiting(HERE).isEmpty(), "his tap sends it");
                round = new Outbox(place).round(wire, HERE);
                check(asked.size() == 1 && sent.size() == 1 && sent.get(0).get("text").equals(line) && sent.get(0).containsKey("attachments"), "his own now: not read again, and without the note");
                continue;
            }
            if (!pc.equals("fine") && !pc.equals("commas")) { check(sent.isEmpty() && round.held.size() == 1 && outbox.waiting(HERE).size() == 1, pc + ": a PC that did not say that it may go: it waits for him: " + sent); continue; }
            check(round.sent.size() == 1 && sent.size() == 1 && sent.get(0).get("text").equals(BubbleLock.NOTE_TEXT + ": " + line), pc + ": it goes with the note in front: " + sent);
            Map<?, ?> take = (Map<?, ?>) ((List<?>) ((Map<?, ?>) sent.get(0).get("marks")).get("dictated")).get(0);
            int from = ((Number) take.get("start")).intValue(), to = ((Number) take.get("end")).intValue();
            check(((String) sent.get(0).get("text")).substring(from, to).equals(line), "and the recording still knows its words: " + take);
        }
        // what nobody could read waits: sound without words, a video, a text that went into a file; a photo beside words does not
        for (String file : new String[] { name + " audio/wav", "Clip.mp4 video/mp4", BubbleChat.WHOLE + " text/plain", "Photo.jpg image/jpeg" }) for (String words : new String[] { "", line }) {
            Outbox one = new Outbox(new File(folder, "unread" + Math.abs((file + words).hashCode())));
            int at = file.lastIndexOf(' ');
            one.putAll(HERE, words, List.of(new Outbox.Part(file.substring(0, at), file.substring(at + 1), new byte[] {1})), 1, Json.map(Outbox.NOTE, true, Outbox.ASK, true));
            List<String> sent = new ArrayList<>();
            Outbox.Round round = one.round((method, params) -> {
                if (method.equals("tasks.addLine")) sent.add(String.valueOf(params.get("text")));
                return method.equals("calls.said") ? Json.map("kind", "send", "text", line) : method.startsWith("files") ? Json.map("received", 1, "file", Json.map("id", "f")) : Json.map("tasks", List.of(Json.map("id", "t")), "failed", List.of());
            }, HERE);
            boolean photo = file.startsWith("Photo");
            check(sent.size() == (photo ? 1 : 0) && round.held.size() == (photo ? 0 : 1), file + " with \"" + words + "\": " + sent);
        }
        // words nobody needs to read, words too long to be read, and several that are kept
        File place = new File(folder, "more");
        Outbox outbox = new Outbox(place);
        Map<String, Object> how = Json.map(Outbox.NOTE, true, Outbox.ASK, true);
        outbox.putAll(HERE, "", List.of(new Outbox.Part("Photo.jpg", "image/jpeg", new byte[] {1})), 1, how);
        outbox.putAll(HERE, "word ".repeat(4_000), List.of(), 2, how);
        outbox.putAll(HERE, "one", List.of(), 3, Json.map(Outbox.WAIT, true));
        outbox.putAll(HERE, "two", List.of(), 4, Json.map("chat", "ch_1", "name", "Clara", Outbox.WAIT, true));
        List<String> calls = new ArrayList<>();
        Outbox.Round round = outbox.round((method, params) -> { calls.add(method); return method.startsWith("files") ? Json.map("file", Json.map("id", "f")) : Json.map("tasks", List.of(Json.map("id", "t")), "failed", List.of()); }, HERE);
        check(!calls.contains("calls.said") && round.sent.size() == 1 && round.held.size() == 1, "a photo alone goes; what is too long to be read waits: " + calls);
        List<Outbox.Entry> waits = new Outbox(place).waiting(HERE);
        check(waits.size() == 3 && waits.get(1).text.equals("one") && waits.get(2).title().equals("Not sent · to Clara"), "kept ones stay entries of their own, in their order, also after a restart");
        outbox.drop(waits.get(1).id);
        check(outbox.waiting(HERE).size() == 2, "deleted, one is gone");
    }

    /** Files of a chat line: an id Autark no longer knows goes up again once; more than one line takes go behind it in the same chat. */
    private static void toChatFiles(File folder) throws Exception {
        Map<String, Object> mia = BubbleNow.to(BubbleNow.Row.chat("ch_1", "Mia", "", 1, "ref-mia"));
        File sound = new File(folder.getParentFile(), "said.wav");
        Files.write(sound.toPath(), new byte[] {7});
        Outbox outbox = new Outbox(folder);
        outbox.put(HERE, "Listen", List.of(new Outbox.Part("said.wav", "audio/wav", sound, "fi_old")), 1, mia);
        Link link = new Link();
        List<Object> ids = new ArrayList<>();
        Outbox.Round round = outbox.round((method, params) -> {
            if (method.equals("messages.send")) {
                Object id = ((Map<?, ?>) ((List<?>) params.get("attachments")).get(0)).get("fileId");
                ids.add(id);
                if ("fi_old".equals(id)) throw new Outbox.Refused("attachments", "bad_request");
            }
            return link.call(method, params);
        }, HERE);
        check(round.sent.size() == 1 && ids.equals(List.of("fi_old", "fi_1")), "the file went up again, once: " + ids);

        List<Outbox.Part> parts = new ArrayList<>();
        for (int i = 0; i < BubbleChat.FILES_MAX + 1; i++) parts.add(new Outbox.Part("r" + i + ".wav", "audio/wav", new byte[] { (byte) i }));
        List<Outbox.Entry> entries = outbox.putAll(HERE, "Long talk", parts, 10, mia);
        check(entries.size() == 2 && "chat".equals(entries.get(1).kind) && mia.equals(entries.get(1).fields) && BubbleChat.MORE_HERE.equals(entries.get(1).text), "the rest goes right behind it, into the same chat");
    }

    /** The PC took it, the answer got lost: the resend goes with the same client id and uploads nothing again. */
    private static void lostAnswer(File folder) throws Exception {
        Outbox outbox = new Outbox(folder);
        Outbox.Entry entry = outbox.put(HERE, "Call Anna", List.of(new Outbox.Part(BubbleChat.shotName(1), "image/jpeg", new byte[] {1})), 1);
        Link link = new Link();
        link.loseAnswer = true;
        check(outbox.round(link, HERE).waiting && outbox.size() == 1, "no answer: it waits");
        Outbox again = new Outbox(folder);
        check("fi_1".equals(again.entries().get(0).files.get(0).fileId), "the file id is kept in entry.json");
        check(!again.round(link, HERE).waiting && again.isEmpty(), "the resend went");
        check(link.calls.equals(List.of("files.uploadChunk", "tasks.addLine", "tasks.addLine")), "the file went up once: " + link.calls);
        check(link.clientIds.equals(List.of(entry.clientId, entry.clientId)) && link.tasks == 1, "the same client id: the PC answers the first task, one task");
    }

    /** 2#19 (#56 "where are the tasks I gave via the bubble?"): a task sent with no link waits on the disk, survives the
     *  process, and becomes exactly one to-do from the phone once the link stands again. */
    private static void offlinePick(File folder) throws Exception {
        Outbox box = new Outbox(folder);
        File cache = new File(folder.getParentFile(), "picked-copy");
        Files.write(cache.toPath(), new byte[] { 7, 4 });
        File file = box.pick(cache);
        Outbox.Part part = new Outbox.Part("photo.png", "image/png", file);
        try {
            box.put("a", "", List.of(part, new Outbox.Part("gone", "text/plain", cache)), 1);
            throw new AssertionError("a missing file must abort the Send");
        } catch (java.io.IOException failed) {
            check(file.isFile() && box.isEmpty(), "a failed handover leaves the private copy");
        }
        Outbox.Draft before = new Outbox.Draft("caption", 7, null, null, Json.map("place", "a",
                "picks", List.of(Json.map("file", file.getName(), "size", 2, "chat", "private"))));
        box.keepDraft(before);
        Outbox.Entry entry = box.put("a", "caption", List.of(part), 2, Json.map("chat", "private", "chatRef", "chat-private"));
        Link link = new Link();
        link.up = false;
        check(!file.exists() && box.round(link, "a").waiting, "offline Send takes ownership");
        // Simulate process death at both sides of unlink, before draftSent() gets its turn.
        for (boolean sourceRemains : List.of(true, false)) {
            if (sourceRemains) Files.write(file.toPath(), new byte[] { 7, 4 });
            new Outbox(folder).keepDraft(before);
            Outbox restart = new Outbox(folder);
            Outbox.Draft clean = restart.draft();
            check(clean.text.isEmpty() && !clean.sync.containsKey("picks") && !file.exists()
                    && restart.picked(file.getName(), 2) == null, "claimed bytes and caption never return to the draft");
            check("caption".equals(restart.entries().get(0).text), "the queue still owns the caption");
        }
        Outbox again = new Outbox(folder);
        link.up = true;
        check(again.round(link, "b").sent.isEmpty() && link.calls.isEmpty(), "not the other company's link");
        link.refuseCode = "forbidden";
        check(again.round(link, "a").held.size() == 1, "a refusal keeps the whole entry for a manual retry");
        Outbox fresh = new Outbox(folder);
        Outbox.Entry held = fresh.waiting("a").get(0);
        check(held.clientId.equals(entry.clientId) && !fresh.has("a"), "same entry, no retry loop");
        fresh.release(held);
        link.refuseCode = null;
        Outbox.Round result = fresh.round((method, params) -> {
            if ("session.info".equals(method)) return Json.map("kind", "device", "chatRefs", true);
            check("private".equals(params.get("conversationId")), "upload and send both scoped to the chat");
            if (method.equals("files.uploadChunk")) check("BwQ=".equals(params.get("dataBase64")), "original bytes");
            return link.call(method, params);
        }, "a");
        check(result.sent.size() == 1 && link.stored == 1 && fresh.isEmpty(), "confirmed delivery clears the private copy");
    }

    private static void offlineTask(File folder) throws Exception {
        Outbox outbox = new Outbox(folder);
        Outbox.Entry entry = outbox.put(HERE, "Book the dentist", List.of(new Outbox.Part(BubbleChat.shotName(1), "image/jpeg", new byte[] {1, 2})), 1);
        Link link = new Link();
        link.up = false;
        check(outbox.round(link, HERE).waiting && outbox.size() == 1 && link.calls.isEmpty(), "offline: the task waits, nothing went");
        check(outbox.round(link, HERE).waiting && outbox.size() == 1, "a second offline round keeps it");
        Outbox restarted = new Outbox(folder); // Android ended the service meanwhile
        check(restarted.size() == 1 && "Book the dentist".equals(restarted.entries().get(0).text), "the task is still on the disk after a restart");
        link.up = true;
        Outbox.Round round = restarted.round(link, HERE);
        check(!round.waiting && round.sent.size() == 1 && restarted.isEmpty(), "reconnected: it went and left the outbox");
        check(link.tasks == 1 && link.clientIds.equals(List.of(entry.clientId)), "one to-do with the entry's client id");
        check(link.calls.equals(List.of("files.uploadChunk", "tasks.addLine")), "the picture first, then the line: " + link.calls);
    }

    /** A refusal for good (bad request, not allowed) ends the entry; a passing one (rate limited, no code) waits. */
    private static void refusals(File folder) throws Exception {
        check(Outbox.forGood("forbidden") && Outbox.forGood("bad_request") && !Outbox.forGood("rate_limited") && !Outbox.forGood("conflict") && !Outbox.forGood(null), "which refusals are for good");
        check(Outbox.forGood("phoneUse.line", "not_found") && !Outbox.forGood("tasks.addLine", "not_found") && Outbox.forGood("messages.send", "not_found") && Outbox.forGood("chats.thread", "not_found") && Outbox.forGood("tasks.addLine", "forbidden"), "not_found is final where what it went to is gone, never for a task");
        Outbox outbox = new Outbox(folder);
        outbox.put(HERE, "one", List.of(), 1);
        Link link = new Link();
        link.refuseCode = "rate_limited";
        check(outbox.round(link, HERE).waiting && outbox.size() == 1, "a passing refusal waits");
        link.refuseCode = "forbidden";
        Outbox.Round round = outbox.round(link, HERE);
        check(!round.waiting && round.held.size() == 1 && "one".equals(round.held.get(0).text) && outbox.waiting(HERE).size() == 1, "a refusal for good: it waits for him");
        check(round.held.get(0).why().contains("own to-dos"), "with why");
        outbox.put(HERE, "two", List.of(), 2);
        outbox.put(HERE, "three", List.of(), 3);
        check(outbox.round(link, HERE).held.size() == 2 && outbox.waiting(HERE).size() == 3, "three refused tasks are three entries");
    }

    /** A file that went up in this very try is not why Autark refused: nothing goes up or is asked a second time. */
    private static void refusedAfterUpload(File folder) throws Exception {
        Outbox outbox = new Outbox(folder);
        outbox.put(HERE, "with a picture", List.of(new Outbox.Part(BubbleChat.shotName(1), "image/jpeg", new byte[] {1})), 1);
        Link link = new Link();
        List<String> calls = new ArrayList<>();
        Outbox.Round round = outbox.round((method, params) -> {
            calls.add(method);
            if (method.equals("tasks.addLine")) throw new Outbox.Refused("Not like this.", "bad_request");
            return link.call(method, params);
        }, HERE);
        check(calls.equals(List.of("files.uploadChunk", "tasks.addLine")), "one upload, one try: " + calls);
        check(round.held.size() == 1 && outbox.waiting(HERE).size() == 1, "the refusal stands");
    }

    /** Oldest first, one at a time; the first that waits ends the round. */
    private static void order(File folder) throws Exception {
        Outbox outbox = new Outbox(folder);
        Outbox.Entry second = outbox.put(HERE, "second", List.of(), 20);
        Outbox.Entry first = outbox.put(HERE, "first", List.of(), 10);
        check(outbox.entries().get(0).id.equals(first.id) && outbox.entries().get(1).id.equals(second.id), "oldest first");
        Link link = new Link();
        link.loseAnswer = true;
        Outbox.Round round = outbox.round(link, HERE);
        check(round.waiting && round.sent.isEmpty() && link.clientIds.equals(List.of(first.clientId)) && outbox.size() == 2, "the first waits: the second is not tried");
        round = outbox.round(link, HERE);
        check(!round.waiting && round.sent.size() == 2 && "first".equals(round.sent.get(0).text), "then both, in order");
    }

    /** An entry is for the company it was sent in: another company's link never takes it, its own does later. */
    private static void companies(File folder) throws Exception {
        Outbox outbox = new Outbox(folder);
        outbox.put("http://127.0.0.1:47921", "for the other company", List.of(), 1);
        check(!outbox.has(HERE) && outbox.has("http://127.0.0.1:47921"), "the clock shows only in its own company");
        Link link = new Link();
        Outbox.Round round = outbox.round(link, HERE);
        check(!round.waiting && round.sent.isEmpty() && link.calls.isEmpty() && outbox.size() == 1, "this company's link leaves it alone");
        round = new Outbox(folder).round(link, "http://127.0.0.1:47921");
        check(round.sent.size() == 1 && outbox.isEmpty(), "its own company's link sends it");
    }

    /** A put cut off midway leaves no entry; a failed put gives the draft its moved files back. */
    private static void brokenPut(File folder) throws Exception {
        Outbox outbox = new Outbox(folder);
        File half = new File(folder, "e5-cut");
        check(half.mkdirs(), "a folder");
        Files.write(new File(half, "0.bin").toPath(), new byte[] {1});
        check(outbox.entries().isEmpty() && !half.exists(), "a folder without entry.json is no entry and goes");
        File audio = new File(folder.getParentFile(), "audio-1.m4a");
        Files.write(audio.toPath(), new byte[] {5});
        try {
            outbox.put(HERE, "x", List.of(new Outbox.Part("a", "audio/mp4", audio), new Outbox.Part("gone", "x", new File(folder, "missing.bin"))), 1);
            check(false, "a missing file fails the put");
        } catch (java.io.IOException expected) {
            check(audio.isFile() && outbox.isEmpty(), "the draft's file is back, no entry stands");
        }
    }

    /** Each waiting entry is his alone (2.1.263): new words are a new message, deleted is deleted with its files, the others stay. */
    private static void alone(File folder) throws Exception {
        Outbox outbox = new Outbox(folder);
        String name = BubbleChat.dictationName(2000, 1), line = "water the plants";
        for (int i = 0; i < 3; i++)
            outbox.putAll(HERE, i == 1 ? line : "task " + i, List.of(new Outbox.Part(name, "audio/wav", new byte[] {(byte) i})), 10 + i,
                    i == 1 ? Json.map(Outbox.WAIT, true, "spoken", List.of(BubbleChat.spokenAt(line, line, name))) : Json.map(Outbox.WAIT, true));
        List<Outbox.Entry> all = outbox.waiting(HERE);
        check(all.size() == 3, "three entries");
        Outbox.Entry edited = outbox.edit(all.get(1).id, "Please water the plants");
        check(edited != null && !edited.clientId.equals(all.get(1).clientId) && edited.waits(), "new words go under a new client id, and still wait");
        Outbox.Entry read = new Outbox(folder).waiting(HERE).get(1);
        check("Please water the plants".equals(read.text) && read.clientId.equals(edited.clientId) && read.files.size() == 1 && read.at == 11, "kept, with its recording and its place in the row");
        check(((Number) ((Map<?, ?>) ((List<?>) read.fields.get("spoken")).get(0)).get("start")).intValue() == 7, "the recording still knows its words: " + read.fields);
        check(outbox.edit(read.id, "Please water the plants").clientId.equals(read.clientId), "the same words are no new message");
        check(outbox.edit(read.id, "Something else").fields.get("spoken") == null, "words nobody said name no recording");
        check(outbox.edit("e0-none", "x") == null && !outbox.drop("e0-none"), "an unknown one changes nothing");
        check(outbox.drop(all.get(0).id) && !new File(folder, all.get(0).id).exists(), "deleted with its recording");
        check(new Outbox(folder).waiting(HERE).size() == 2 && outbox.waits(HERE, "task 2") && !outbox.waits(HERE, "task 0") && !outbox.waits("other", "task 2"), "the others stay");
        outbox.release(all.get(0));
        check(outbox.size() == 2, "a late tap on Send brings no deleted one back");
    }

    /** While Autark is being asked, an entry is neither changed nor deleted; one deleted just before is not sent. */
    private static void onItsWay(File folder) throws Exception {
        Outbox outbox = new Outbox(folder);
        String first = outbox.put(HERE, "first", List.of(), 1).id, second = outbox.put(HERE, "second", List.of(), 2).id, third = outbox.put(HERE, "third", List.of(), 3).id;
        check(outbox.sending() == null, "none on its way");
        List<Object> sent = new ArrayList<>();
        Outbox.Round round = outbox.round((method, params) -> {
            if (sent.isEmpty()) {
                check(first.equals(outbox.sending()) && !outbox.drop(first), "on its way it cannot be deleted");
                try { check(outbox.edit(first, "changed") == null, "nor changed"); check(outbox.drop(second), "the next one can"); check(outbox.edit(third, "new third") != null, "or be changed"); }
                catch (java.io.IOException error) { throw new AssertionError(error); }
            }
            sent.add(params.get("text"));
            return Json.map("tasks", List.of(Json.map("id", "t")), "failed", List.of());
        }, HERE);
        check(round.sent.size() == 2 && sent.equals(List.of("first", "new third")) && outbox.isEmpty() && outbox.sending() == null, "the deleted one was not sent, the changed one as he left it: " + sent);
    }

    /** Android ends the app between two writes of a put: the recording is in exactly one place, and never in none. */
    private static void killed(File folder) throws Exception {
        File home = new File(folder, BubbleSound.FOLDER), box = new File(folder, "box");
        File voice = new File(home, "1700000000000-0000-dictation-1500.wav");
        check(home.mkdirs(), "the folder");
        Files.write(voice.toPath(), new byte[] {4, 5});
        // before entry.json: the file was moved in already
        Outbox outbox = new Outbox(box);
        File half = new File(box, "e7-half");
        check(half.mkdirs(), "a put begun");
        Files.write(new File(half, "put.json").toPath(), Json.write(Json.map("place", HERE, "clientId", "c", "text", "Buy milk", "at", 7,
                "files", List.of(Json.map("name", "voice.wav", "mime", "audio/wav", "stored", "0.bin", "from", voice.getPath())))).getBytes(StandardCharsets.UTF_8));
        check(voice.renameTo(new File(half, "0.bin")), "moved");
        check(outbox.entries().isEmpty() && !half.exists() && Arrays.equals(new byte[] {4, 5}, Files.readAllBytes(voice.toPath())), "the draft has its recording back");
        // after entry.json, before the draft on the disk is empty: the entry owns the words and the recording
        outbox.keepDraft(new Outbox.Draft("Buy milk", 3, "dev", null, Json.map("place", HERE, "up", Json.map(voice.getName(), Json.map("fileId", "fi_1", "name", "voice.wav")))));
        byte[] before = Files.readAllBytes(new File(box, Outbox.DRAFT).toPath());
        outbox.putAll(HERE, "Buy milk", List.of(new Outbox.Part("voice.wav", "audio/wav", voice)), 8);
        check(outbox.draft().text.isEmpty(), "the put itself empties the draft on the disk");
        Files.write(new File(box, Outbox.DRAFT).toPath(), before);
        Outbox.Draft after = new Outbox(box).draft();
        check(after.text.isEmpty() && !after.sync.containsKey("up") && HERE.equals(after.sync.get("place")), "what an entry holds does not stand in the draft as well");
        // words of a draft that has a recording of its own do not belong to the entry
        outbox.keepDraft(new Outbox.Draft("Buy milk", 3, "dev", null, Json.map("place", HERE, "up", Json.map("1700000000001-0000-dictation-9.wav", Json.map("fileId", "fi_2", "name", "b.wav")))));
        check("Buy milk".equals(new Outbox(box).draft().text), "the same words said again stay");
        // a Delete cut off midway: neither its words nor its recording come back
        outbox.dropDraft();
        for (Outbox.Entry entry : outbox.entries()) outbox.drop(entry.id);
        String gone = outbox.putAll(HERE, "Buy bread", List.of(new Outbox.Part("voice.wav", "audio/wav", new byte[] {6})), 9, Json.map(Outbox.WAIT, true)).get(0).id;
        check(new File(new File(box, gone), "entry.json").delete(), "its first step");
        check(new Outbox(box).entries().isEmpty() && !new File(box, gone).exists() && !voice.exists(), "deleted is deleted");
        // an entry that cannot be read is not thrown away
        File odd = new File(box, "e9-odd");
        check(odd.mkdirs(), "an entry");
        Files.write(new File(odd, "entry.json").toPath(), "{".getBytes(StandardCharsets.UTF_8));
        check(outbox.entries().isEmpty() && odd.exists(), "it stays on the disk");
        outbox.forget(HERE);
        check(!odd.exists() && outbox.isEmpty(), "until a Forget");
    }

    /** Sent exactly as agreed with the PC's line, the entry has the client id of that state: the page sends the same one. */
    private static void agreedLine(File folder) throws Exception {
        Outbox outbox = new Outbox(folder);
        Map<String, Object> line = Json.map("store", "s1", "rev", 7L);
        Outbox.Entry entry = outbox.putAll(HERE, "Buy milk", List.of(), 1, null, line, true).get(0);
        check("line-s1-7".equals(entry.clientId) && entry.fields == null && !entry.more(), "its id: " + entry.clientId);
        Outbox.Entry kept = new Outbox(folder).entries().get(0);
        check("s1".equals(kept.line.get("store")) && ((Number) kept.line.get("rev")).longValue() == 7 && kept.clientId.equals("line-s1-7"), "after a restart, too");
        Outbox.Entry edited = outbox.edit(kept.id, "Buy bread");
        check(edited.line == null && edited.clientId.length() == 36 && new Outbox(folder).entries().get(0).line == null, "other words are not that state any more");
        check(outbox.putAll(HERE, "Hi", List.of(), 2, Json.map("chat", "ch_1"), line, true).get(0).clientId.startsWith("msg_"), "a chat message never has it");

        // with a screenshot it is more than the line: marked for the page, but under its own id, or the page's bare copy could be the one Autark keeps
        Map<String, Object> next = Json.map("store", "s1", "rev", 8L);
        String shot = outbox.putAll(HERE, "Call Ben", List.of(new Outbox.Part("shot.jpg", "image/jpeg", new byte[] { 1 })), 3, null, next, false).get(0).id;
        outbox.put(HERE, "Sweep the yard", List.of(), 4);
        Outbox.Entry more = byId(new Outbox(folder), shot);
        check(more.more() && more.clientId.length() == 36 && ((Number) more.line.get("rev")).longValue() == 8 && more.files.size() == 1, "its mark, its own id and its screenshot, after a restart too");
        Outbox.Entry again = outbox.putAll(HERE, "Call Ben", List.of(), 5, null, next, true).get(0);
        check(again.line == null && again.clientId.length() == 36, "the same words once more are another task");
        check(outbox.edit(shot, "Call Bob").line == null && !byId(outbox, shot).more(), "other words are not that line any more");
        List<Outbox.Part> many = new ArrayList<>();
        for (int i = 0; i <= BubbleChat.FILES_MAX; i++) many.add(new Outbox.Part(i + ".jpg", "image/jpeg", new byte[] { 1 }));
        List<Outbox.Entry> two = outbox.putAll(HERE, "All of them", many, 6, null, Json.map("store", "s1", "rev", 9L), true);
        check(two.size() == 2 && two.get(0).more() && two.get(1).line == null, "too many files for one: the first has the mark, none the one id");
    }

    private static Outbox.Entry byId(Outbox outbox, String id) {
        for (Outbox.Entry entry : outbox.entries()) if (entry.id.equals(id)) return entry;
        throw new AssertionError("no entry " + id);
    }

    /** What the shared line has no place for (DraftSync): one waiting entry per row, the files with the first, none twice, all or none. */
    private static void apart(File folder) throws Exception {
        Outbox outbox = new Outbox(folder);
        File sounds = new File(folder.getParentFile(), "apart-sound");
        sounds.mkdirs();
        File take = new File(sounds, "a.wav");
        Files.write(take.toPath(), new byte[] { 1, 2 });
        List<Outbox.Part> parts = List.of(new Outbox.Part("a.wav", "audio/wav", take, "fi_9"));
        outbox.apart(HERE, "water the plants\n\n  call Ben ", parts, 100);
        List<Outbox.Entry> held = new Outbox(folder).waiting(HERE);
        check(held.size() == 2 && held.get(0).text.equals("water the plants") && held.get(1).text.equals("call Ben"), "one entry per row: " + held.size());
        check(held.get(0).files.size() == 1 && held.get(1).files.isEmpty() && !take.exists() && new File(new File(folder, held.get(0).id), "0.bin").length() == 2, "the recording moved to the first");
        check(!outbox.has(HERE), "they wait for him");
        outbox.apart(HERE, "call Ben\nwater the plants\nbuy bread", List.of(), 101); // the app ended before the line was saved: the same merge once more
        check(outbox.waiting(HERE).size() == 3, "a row that waits already is not kept twice");
        outbox.apart(HERE, "call Ben", List.of(new Outbox.Part("b.wav", "audio/wav", null, "fi_10")), 102);
        check(outbox.waiting(HERE).size() == 4, "but a recording is never left out");
        outbox.apart(HERE, "call Ben", List.of(new Outbox.Part("b.wav", "audio/wav", null, "fi_10")), 103);
        check(outbox.waiting(HERE).size() == 4, "nor kept twice");
        outbox.apart(HERE, "", List.of(new Outbox.Part("c.wav", "audio/wav", null, "fi_11")), 104);
        check(outbox.waiting(HERE).size() == 5 && outbox.waits(HERE, ""), "a recording without words, too");
        Files.write(take.toPath(), new byte[] { 3 });
        int before = outbox.waiting(HERE).size();
        try {
            outbox.apart(HERE, "first\nsecond", List.of(new Outbox.Part("a.wav", "audio/wav", take, null), new Outbox.Part("x.wav", "audio/wav", new File(sounds, "missing.wav"), null)), 105);
            check(false, "a file that is not there");
        } catch (java.io.IOException expected) { check(outbox.waiting(HERE).size() == before && take.isFile(), "all or none, and the recording is back"); }
    }

    /** Autark took some rows of a send: each other one is an entry of its own, the files go where Autark says, and a round cut off in between makes none twice. */
    private static void failedRows(File folder) throws Exception {
        Outbox outbox = new Outbox(folder);
        outbox.putAll(HERE, "wash the car\nbuy bread\ncall the bakery", List.of(new Outbox.Part("a.wav", "audio/wav", new byte[] {1})), 5, Json.map(Outbox.NOTE, true));
        String before = outbox.entries().get(0).clientId;
        List<Object> asked = new ArrayList<>();
        Outbox.Wire some = (method, params) -> {
            if ("files.uploadChunk".equals(method)) return Json.map("file", Json.map("id", "fi_1"));
            asked.add(params.get("clientId"));
            return Json.map("tasks", List.of(Json.map("id", "t")), "failed", List.of(BubbleLock.NOTE_TEXT + ": wash the car", BubbleLock.NOTE_TEXT + ": call the bakery"), "keepFiles", true);
        };
        outbox.putAll(HERE, "call the bakery", List.of(), 4, Json.map(Outbox.WAIT, true)); // of a round that was cut off
        Outbox.Round round = outbox.round(some, HERE);
        List<Outbox.Entry> held = outbox.waiting(HERE);
        check(round.sent.size() == 1 && asked.equals(List.of(before)) && !outbox.has(HERE), "sent once");
        check(held.size() == 2 && "call the bakery".equals(held.get(0).text) && "wash the car".equals(held.get(1).text), "one entry per row: " + held.size());
        check(held.get(1).files.size() == 1 && held.get(0).files.isEmpty() && !held.get(1).clientId.equals(before) && held.get(1).why() != null && round.held.size() == 1, "the files stay with the first row");
        outbox.drop(held.get(0).id);
        outbox.drop(held.get(1).id);
        outbox.put(HERE, "one\ntwo", List.of(), 6);
        round = outbox.round((method, params) -> Json.map("tasks", List.of(Json.map("id", "t")), "failed", List.of("two")), HERE);
        check(outbox.size() == 1 && "two".equals(outbox.waiting(HERE).get(0).text) && round.held.size() == 1, "without files only the row waits");
        outbox.drop(outbox.waiting(HERE).get(0).id);
        outbox.put(HERE, "twin\ntwin\nother", List.of(), 7);
        outbox.round((method, params) -> Json.map("tasks", List.of(Json.map("id", "t")), "failed", List.of("twin", "twin")), HERE);
        check(outbox.waiting(HERE).size() == 2, "the same row twice is two entries");
        outbox.put("else", "stays", List.of(), 8);
        outbox.put(HERE, "three\nfour", List.of(), 8);
        for (Outbox.Entry entry : outbox.waiting(HERE)) outbox.drop(entry.id);
        outbox.round((method, params) -> { outbox.forget(HERE); return Json.map("tasks", List.of(Json.map("id", "t")), "failed", List.of("four")); }, HERE);
        check(outbox.size() == 1 && outbox.has("else"), "an answer after a Forget makes no entry");
    }

    /** The upload frames and the FileRef of the final answer. */
    private static void pieces() throws Exception {
        List<Map<String, Object>> frames = new ArrayList<>();
        Outbox.Wire wire = (method, params) -> {
            frames.add(params);
            return Boolean.TRUE.equals(params.get("final")) ? java.util.Map.of("received", 1, "file", java.util.Map.of("id", "fi_9")) : java.util.Map.of("received", 1);
        };
        byte[] big = new byte[TodoPost.CHUNK + 10];
        check("fi_9".equals(Outbox.store(wire, big, "big.bin", "application/octet-stream")), "the final answer's FileRef");
        check(frames.size() == 2 && !frames.get(0).containsKey("final") && Boolean.TRUE.equals(frames.get(1).get("final")), "pieces of TodoPost.CHUNK, the last final");
        check(Base64.getDecoder().decode((String) frames.get(1).get("dataBase64")).length == 10 && frames.get(1).get("uploadId").equals(frames.get(0).get("uploadId")), "one upload id, the rest in the last piece");
        check("fi_1".equals(TodoPost.fileId(java.util.Map.of("received", 3, "file", java.util.Map.of("id", "fi_1")))), "TodoPost.fileId reads {received, file}");
        check("fi_2".equals(TodoPost.fileId(java.util.Map.of("id", "fi_2"))) && TodoPost.fileId(java.util.Map.of("received", 3)) == null, "and a FileRef itself; none without");
    }

    /** TodoButton: Send and the hold put an entry, one loop sends it with the waiting rule, no ping, a late answer reconnects. */
    private static void wiring(String button, String link) throws Exception {
        check(button.contains("entry = put(company, text, post, page, new ArrayList<>(), marks, to, at, state, same);")
                && button.contains("entry = put(company, text, said, page, voice, marks, null, 0);"), "Send and the hold put an entry, the hold always a task");
        check(button.contains("Outbox.Round round = outbox.round(wire(link), link.origin());") && button.contains("main.postDelayed(outboxRound, Again.againIn(outboxTries, Again.SEND));"), "one loop with the waiting rule");
        check(button.contains("sendOutbox(); // the link stands (again)") && link.contains("tellLinked(); // the link stands (again)"), "a link that stands again starts a round");
        check(button.contains("if (refused.late) link.reconnect();") && !button.contains("alive(") && !link.contains("boolean alive(") && !link.contains("todos.speechLanguage"), "no ping; a socket that answered nothing is dropped");
        check(!button.contains("heldRetry") && !button.contains("keepHeld") && !button.contains("waitForPc") && !button.contains("Resend") && !button.contains("Tap send when it is back"), "the old retry pieces are gone");
        check(button.contains("dotClock.setVisibility(outbox.has(company()) || !outbox.waiting(company()).isEmpty() ? View.VISIBLE : View.GONE)"), "the dot shows the clock while something waits");
        check(source("app/src/main/java/com/teydralab/autark/android/relay/PageLink.java").contains("answer.error(text == null || text.isEmpty() ? \"Autark refused it.\" : text, Json.str(failure, \"code\"));") && link.contains("answer.error(message, code)"), "the PC's error code reaches the outbox (identity-sync P8: through PageLink)");
    }

    private static String source(String path) throws Exception {
        String root = System.getProperty("autark.android", ".");
        return new String(Files.readAllBytes(Paths.get(root, path)), StandardCharsets.UTF_8).replace("\r\n", "\n");
    }

    private static void deleteAll(File file) {
        File[] children = file.listFiles();
        if (children != null) for (File child : children) deleteAll(child);
        file.delete();
    }
}
