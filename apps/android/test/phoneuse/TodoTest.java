// Owns: executable checks of the to-do button's pure parts without a device – where it sits (TodoPlace: drag or tap,
// whole on the screen, the tab's side, the panel beside the dot and above the keyboard, the screenshot's size), what one
// post sends (TodoPost: at most six shots, one client id per post until it went through, the files.upload frame;
// BubbleChat: tasks.addLine's frame and result, the call's chat and shots line – Einfach-Runde 29.11.2026: a send is a task)
// and the overlay's wiring read from its source (the AI's screenshot leaves
// the button out, the head never takes key focus, the panel uses BubbleTyping, dictation is heard by the PC),
// the composer and its attach menu (task_r0y9wcex; 18.12.2026: the text, under it [screenshot] [photo] [attach] … [mic] [send]; audio sent
// as audio – never heard by a recognizer –, files from the phone within their limits, uploaded in pieces into the same task).
// Never: claims the overlay shows or a task arrives – that
// needs a phone and a PC.
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.relay.Json;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

public final class TodoTest {
    private static int assertions;

    public static void main(String[] args) throws Exception {
        holdAndSend();
        place();
        post();
        chatLine();
        outboxSend();
        speech();
        screenAwake();
        longText();
        noteCalls();
        takesOnDisk(source("app/src/main/java/com/teydralab/autark/android/phoneuse/TodoButton.java"),
                source("app/src/main/java/com/teydralab/autark/android/phoneuse/Dictation.java"),
                source("app/src/main/java/com/teydralab/autark/android/phoneuse/AudioNote.java"));
        wiring(source("app/src/main/java/com/teydralab/autark/android/phoneuse/TodoButton.java"),
                source("app/src/main/java/com/teydralab/autark/android/phoneuse/UseService.java"),
                source("app/src/main/java/com/teydralab/autark/android/phoneuse/UseLink.java"));
        attachments();
        panelWiring(source("app/src/main/java/com/teydralab/autark/android/phoneuse/TodoButton.java"),
                source("app/src/main/java/com/teydralab/autark/android/phoneuse/AudioNote.java"),
                source("app/src/main/java/com/teydralab/autark/android/phoneuse/BubblePick.java"),
                source("app/src/main/AndroidManifest.xml"));
        lockScreen();
        quickArea();
        controlWiring(source("app/src/main/java/com/teydralab/autark/android/phoneuse/TodoButton.java"),
                source("app/src/main/java/com/teydralab/autark/android/phoneuse/BubbleSettings.java"),
                source("app/src/main/AndroidManifest.xml"));
        typingKeyboard(source("app/src/main/java/com/teydralab/autark/android/phoneuse/BubbleTyping.java"));
        wakeWiring(source("app/src/main/java/com/teydralab/autark/android/phoneuse/UseService.java"),
                source("app/src/main/AndroidManifest.xml"));
        System.out.println(assertions + " to-do button place, post and wiring assertions passed.");
    }

    /** A note that was already running follows the call, not a short handover or Android mode alone. */
    private static void noteCalls() {
        NoteCall mic = new NoteCall();
        check(!mic.open(false, false), "plain microphone before the call");
        check(!mic.turn(false, 0, () -> true), "another app alone does not cut a note");
        check(!mic.turn(true, 250, () -> false));
        check(!mic.turn(false, 1_000, () -> false), "aborted start");
        check(!mic.turn(true, 1_250, () -> false));
        check(!mic.turn(true, 2_249, () -> false));
        check(mic.turn(true, 2_250, () -> false) && mic.open(true, false), "one second live: speech source even without Android call mode");
        check(!mic.turn(true, 3_500, () -> false), "no repeated cut");
        check(!mic.turn(false, 4_000, () -> false));
        check(!mic.turn(true, 4_750, () -> false), "a short break between call voices");
        check(!mic.turn(false, 5_000, () -> false));
        check(!mic.turn(false, 5_999, () -> false));
        check(!mic.turn(false, 6_000, () -> true), "Android is still in call mode");
        check(mic.turn(false, 6_250, () -> false) && !mic.open(false, false), "plain microphone again");
        check(!mic.turn(false, 7_500, () -> false));

        check(mic.open(false, true), "a part that opened in call mode");
        check(!mic.turn(false, 8_000, () -> false) && !mic.turn(false, 9_000, () -> false), "no Autark call yet");
        check(!mic.turn(true, 10_000, () -> true) && !mic.turn(true, 11_000, () -> true), "already on the right source");
        check(!mic.turn(false, 12_000, () -> false) && mic.turn(false, 13_000, () -> false), "still follows the end");
    }

    private static void typingKeyboard(String typing) {
        check(typing.contains("WindowInsets.Type.ime()") && typing.contains("owner.keyboard("));
        check(typing.contains("IME_FLAG_NO_EXTRACT_UI") && typing.contains("IME_FLAG_NO_FULLSCREEN"));
        check(typing.contains("FLAG_NOT_TOUCH_MODAL") && !typing.contains("TYPE_ACCESSIBILITY_OVERLAY"));
    }

    private static void holdAndSend() {
        TodoHold hold = new TodoHold();
        List<String> events = new ArrayList<>();
        check(hold.begin(() -> events.add("record")));
        check(hold.active() && !hold.released() && events.equals(Arrays.asList("record")));
        check(!hold.begin(() -> events.add("unexpected second recorder")));
        hold.release(() -> events.add("capture"));
        hold.release(() -> events.add("unexpected second capture"));
        check(hold.released() && events.equals(Arrays.asList("record", "capture")));
        hold.reset();
        check(hold.begin(() -> events.add("record again")));
        hold.reset(); // ACTION_CANCEL, not ACTION_UP
        hold.release(() -> events.add("unexpected capture after cancel"));
        check(!hold.active() && events.equals(Arrays.asList("record", "capture", "record again")));

        TodoPost draft = new TodoPost();
        draft.add(new byte[] {1}); // explicitly tapped the camera before changing pages
        TodoPost.Shot firstTap = new TodoPost.Shot(new byte[] {2});
        TodoPost.Shot retryTap = new TodoPost.Shot(new byte[] {3});
        check(draft.shotsWith(firstTap).get(1) == firstTap);
        check(draft.shotsWith(retryTap).get(1) == retryTap && draft.shots().size() == 1); // the page at Send is not draft state

        // The alternative row is only an invitation. The actual choice belongs to one Send,
        // including the wait for the mic; it never replaces or clears an explicit attachment.
        TodoPost.Page failed = TodoPost.Page.required(new java.util.concurrent.FutureTask<>(() -> null));
        failed.capture.run();
        check(!failed.omitted() && draft.withoutScreenshot() == null);
        draft.missingPage(true);
        TodoPost.Page afterMic = draft.withoutScreenshot();
        check(afterMic != null && afterMic.omitted() && draft.shotsWith(null).equals(draft.shots()));
        afterMic.cancel(); // storage/transcription failed: another explicit tap is required
        check(draft.missingPage() && draft.withoutScreenshot() != afterMic);
        draft.missingPage(false); // ordinary Send retries a real image
        TodoPost.Page retry = TodoPost.Page.required(new java.util.concurrent.FutureTask<>(() -> retryTap));
        check(!retry.omitted() && draft.withoutScreenshot() == null && draft.shots().size() == 1);
        retry.cancel();
        check(retry.capture.isCancelled());
        TodoPost.Page elsewhere = TodoPost.Page.none(); // a chat another person reads: nothing is taken, nothing is missing
        elsewhere.cancel();
        check(elsewhere.omitted() && !draft.missingPage());
        draft.missingPage(true);
        draft.clear(); // sent or forgotten, even if the same words are entered next
        check(!draft.missingPage() && draft.withoutScreenshot() == null);
    }

    private static void speech() {
        // the language: the profile's before the phone's (bubble bug 19.11.2026: a German speaker, a phone set to English)
        check("de-DE".equals(SpeechLang.tag("de", "en-US")) && "en-US".equals(SpeechLang.tag("en", "de-DE")));
        check("de-AT".equals(SpeechLang.tag("de-AT", "en-US")) && "de-DE".equals(SpeechLang.tag("de_DE", "en-US")));
        check("en-US".equals(SpeechLang.tag(null, "en-US")) && "de-DE".equals(SpeechLang.tag("  ", "de-DE")) && "en-US".equals(SpeechLang.tag(null, null)));
        check("de".equals(SpeechLang.profileLanguage(Json.map("language", "de"))) && "de-AT".equals(SpeechLang.profileLanguage(Json.map("language", "de-AT"))));
        check(SpeechLang.profileLanguage(Json.map("language", " ")) == null && SpeechLang.profileLanguage(null) == null
                && SpeechLang.profileLanguage(Json.map("language", null)) == null && SpeechLang.profileLanguage(Json.map()) == null && SpeechLang.profileLanguage("de") == null);
        // only a tag reaches the PC as the language: the profile's free text, an empty or a long value never does
        check("de".equals(SpeechLang.valid(" de ")) && "de-AT".equals(SpeechLang.valid("de-AT")) && "en_US".equals(SpeechLang.valid("en_US")));
        check(SpeechLang.valid(null) == null && SpeechLang.valid("") == null && SpeechLang.valid("Deutsch bitte") == null
                && SpeechLang.valid("d") == null && SpeechLang.valid("de-") == null && SpeechLang.valid("x".repeat(30)) == null
                && SpeechLang.valid("de;rm -rf") == null);
        check(SpeechLang.profileLanguage(Json.map("language", "Deutsch bitte")) == null
                && "de-DE".equals(SpeechLang.tag("Deutsch bitte", "de-DE")) && "en-US".equals(SpeechLang.tag("???", "??")));
        // the settings object's other fields are never read: a name or a key in the answer changes nothing
        check("de".equals(SpeechLang.profileLanguage(Json.map("language", "de", "profile", Json.map("name", "x"), "keys", Json.map("a", "b")))));
        // a link change A -> B: A's late answer (de) must change neither the language nor the kept one that B's answer set
        Object linkA = new Object(), linkB = new Object();
        Object asked = linkA; // sync asked for A
        String kept = null;
        asked = linkB; // the link changed: sync asks for B
        if (SpeechLang.isActive(asked, linkB)) kept = "en-GB"; // B answers
        if (SpeechLang.isActive(asked, linkA)) kept = "de"; // A's late answer
        check("en-GB".equals(kept) && !SpeechLang.isActive(asked, linkA) && !SpeechLang.isActive(null, linkA) && SpeechLang.isActive(linkA, linkA));
        asked = null; // the link is gone: nothing late changes anything
        check(!SpeechLang.isActive(asked, linkB));
        // disconnected while the ask was out: sync forgets the ask, and the connected link is none - B's answer after that changes nothing
        Object connected = null;
        check(!SpeechLang.isActive(connected, linkB) && SpeechLang.isActive(linkB, linkB));
    }

    /** Owner 29.11.2026: on the lock screen the display went off 3 s after a touch, in the middle of a hold. */
    private static void screenAwake() {
        long grace = ScreenAwake.GRACE_MS;
        ScreenAwake awake = new ScreenAwake();
        check(!awake.on(0, false) && !awake.on(5_000, true)); // no touch yet: nothing keeps the screen on
        awake.touched(1_000);
        check(awake.on(1_000, false) && awake.on(1_000 + grace - 1, false)); // 15 s after the touch it still shines
        check(!awake.on(1_000 + grace, false)); // then the phone's own timeout again
        awake.touched(100_000); // a hold: the finger stays still and speaks for a minute, then lifts
        check(awake.on(160_000, true) && awake.on(160_000 + grace - 1, false)); // the end of the hold counts as the last moment
        check(!awake.on(160_000 + grace, false));
        awake.touched(200_000); // a press that never lifts (a pocket) lets the screen go at last – the hold then goes on in the panel
        check(awake.on(200_000 + ScreenAwake.LONGEST_MS - 1, true) && !awake.on(200_000 + ScreenAwake.LONGEST_MS + grace, true));
        check(ScreenAwake.LONGEST_MS >= 3 * 60_000 && ScreenAwake.CHECK_MS < grace); // room for a long dictation; asked again often
        // 19.12.2026, an hour into the panel's mic: the screen stays on while words keep coming, and may go two minutes after the last
        ScreenAwake talk = new ScreenAwake();
        talk.touched(0);
        long hour = 60 * 60_000;
        for (long at = 0; at <= hour; at += 60_000) { talk.spoke(at); check(talk.on(at + 1_000, true) && talk.on(at + 59_000, true)); }
        talk.spoke(5); // an older word changes nothing
        check(talk.on(hour + ScreenAwake.SPOKE_MS - 1, true) && !talk.on(hour + ScreenAwake.SPOKE_MS + grace, true));
        ScreenAwake ended = new ScreenAwake();
        ended.touched(0);
        ended.spoke(hour);
        check(!ended.on(hour, false)); // words alone, without a running take, keep nothing on
    }

    /** 19.12.2026: the longest dictation reaches the PC – what one line takes goes as it is, more as a file with its beginning in the line. */
    private static void longText() throws Exception {
        String whole = "wort ".repeat(30_000);
        check(!BubbleChat.tooLong(null) && !BubbleChat.tooLong("word ".repeat(19_000)) && BubbleChat.tooLong(whole));
        String line = BubbleChat.beginning("  First line\nsecond line " + whole);
        check(line.startsWith("First line second line wort") && !line.contains("\n")); // one line is one to-do
        check(line.endsWith("wort" + BubbleChat.WHOLE_NOTE) && line.length() < 5_000 && BubbleChat.WHOLE_NOTE.contains(BubbleChat.WHOLE));
        String faces = BubbleChat.beginning("x" + "\uD83D\uDE00".repeat(60_000)); // no space to cut at: never through a character
        check(!Character.isHighSurrogate(faces.charAt(faces.indexOf('…') - 1)) && faces.length() > 3_000);
        String model = source("../desktop/src/shared/model/task-center.ts"), rpc = source("../desktop/src/runtime/rpc/handlers/task-center.ts");
        check(model.contains("LINE_TEXT_MAX = 100_000;") && BubbleChat.LINE_MAX == 100_000); // the PC's own limits
        check(rpc.contains("attachments: { type: ['array', 'null'], maxItems: 20 }") && BubbleChat.FILES_MAX == 20);
    }

    private static String part(String text, String from, String to) {
        int start = text.indexOf(from);
        check(start >= 0);
        return text.substring(start, text.indexOf(to, start));
    }

    /** 19.12.2026: a long take is never lost and has no short limit – where the bubble leaves it, and how it comes back. */
    private static void takesOnDisk(String button, String dictation, String note) {
        check(dictation.contains("TAKE_MAX_MS = 4 * 60 * 60_000") && note.contains("TAKE_MAX_MS = 4 * 60 * 60_000") && !note.contains("getCacheDir"));
        check(note.contains("sound.fresh()") && note.contains("BubbleSound.PART_MS"));
        // every way a take ends without its words leaves it on the disk; only Forget cancels
        check(part(button, "private void dropDictation() {", "\n    }\n").contains("Runnable left = waits ? () -> { recoverTakes(); oneMoreLater(); } : recover;")
                && part(button, "private void dropDictation() {", "\n    }\n").contains("dictation.leave(left)")); // the locked phone's waits for the PC (8.1.28)
        String drop = part(button, "private void dropHold() {", "\n    }\n");
        check(drop.contains("holdTake.leave(recover)") && drop.contains("holdEnded.leave(recover)"));
        check(button.split("\\.cancel\\(\\)", -1).length > 1 && !part(button, "void close() {", "\n    }\n").contains("take.cancel"));
        // the take goes only after the draft (or the outbox) has its words and its recordings
        String dictated = part(button, "private void dictated(", "\n    }\n");
        String order = part(dictated, "if (order != null) {", "\n        }");
        check(order.contains("putWords(order.text);") && order.indexOf("putWords(order.text);") < order.indexOf("afterDraft(take::taken);"));
        String plain = dictated.substring(dictated.indexOf("if (!text.isEmpty()) putWords(text);"));
        check(plain.indexOf("putWords(text);") < plain.indexOf("attach(take.kept());")
                && plain.indexOf("attach(take.kept());") < plain.indexOf("afterDraft(take::taken);"));
        check(part(button, "private void putWords(", "\n    }\n").contains("setText(put.text, put.start);"));
        // a start clears what was half written before anything records, then brings the left takes and recordings into the draft
        String start = part(button, "void start() {", "\n    }\n");
        check(start.contains("sound.clean();") && start.indexOf("sound.clean();") < start.indexOf("recoverTakes();"));
        String back = part(button, "private void recoverTakes() {", "\n    }\n");
        check(back.contains("if (takeRuns()) { main.postDelayed(recover, RECOVER_MS); return; }") && back.contains("epoch != draftEpoch")
                && back.contains("for (HeldAudio take : left) take.leave();"));
        check(back.indexOf("setText(put.text, put.start);") < back.indexOf("afterDraft(take::taken)") && back.contains("attach(recordings)") && back.contains("origin.equals(one.origin())"));
        // the screen: the last word keeps it on, also long after the last touch
        String awake = part(button, "private void keepAwake() {", "\n    }\n");
        check(awake.contains("awake.spoke(dictation.spokeAt())") && awake.contains("awake.spoke(recording.spokeAt())"));
        // too long for one line: the whole text goes as a file beside its beginning
        String put = part(button, "private Outbox.Entry put(", "\n    }\n");
        check(put.contains("whole ? BubbleChat.beginning(text) : text") && put.contains("if (whole) parts.add(new Outbox.Part(BubbleChat.WHOLE, \"text/plain\", text.getBytes(StandardCharsets.UTF_8))"));
        check(button.contains("post.unsaved(sound)")); // recordings on the disk do not hold an app update back
    }

    private static void place() throws Exception {
        check(!TodoPlace.dragged(3, 4, 8) && TodoPlace.dragged(6, 7, 8) && !TodoPlace.dragged(0, 8, 8)); // the slop is a tap
        check(TodoPlace.clamp(-20, 100, 1080) == 0 && TodoPlace.clamp(1000, 100, 1080) == 980 && TodoPlace.clamp(500, 100, 1080) == 500);
        check(TodoPlace.clamp(10, 2000, 1080) == 0); // wider than the screen: at its start
        // task_244tjyzf: the open panel starts below the AI's pill (its bottom at 180) so the pill covers none of its buttons
        check(TodoPlace.below(40, 600, 180, 2400) == 180 && TodoPlace.below(400, 600, 180, 2400) == 400 && TodoPlace.below(40, 600, 0, 2400) == 40);
        check(TodoPlace.below(40, 2300, 180, 2400) == 100); // too tall to fit below it: whole on the screen first
        // The resting dot never sits under the AI's bubble stack (S9 check 09.12.2026): clear of it it stays, else it lies just below it,
        // and when there is no room below it hides. 200 px dot, stack at 140 … 900, screen 2400 high.
        check(TodoPlace.clearOf(986, 200, 140, 900, 2400) == 986); // below the stack already
        check(TodoPlace.clearOf(300, 200, 140, 900, 2400) == 900); // under the stack: just below it
        check(TodoPlace.clearOf(800, 200, 140, 900, 2400) == 900); // its top edge still inside it
        check(TodoPlace.clearOf(20, 200, 140, 900, 2400) == 900); // its bottom edge reaches into it
        check(TodoPlace.clearOf(20, 100, 140, 900, 2400) == 20); // above the stack, not touching it
        check(TodoPlace.clearOf(300, 200, 140, 0, 2400) == 300); // no bubble: where it is
        check(TodoPlace.clearOf(300, 200, 140, 2300, 2400) == TodoPlace.HIDDEN); // the stack reaches the bottom: no room, it hides
        check(TodoPlace.clearOf(300, 200, 140, 2200, 2400) == 2200); // exactly fits
        // wiring: the bubble tells the dot whenever it changes, the dot asks clearOf and leaves its stored place alone
        String bubble = stripComments(source("app/src/main/java/com/teydralab/autark/android/phoneuse/UseBubble.java"));
        check(bubble.contains("addOnLayoutChangeListener") && bubble.contains("person.moved()"));
        String todo = stripComments(source("app/src/main/java/com/teydralab/autark/android/phoneuse/TodoButton.java"));
        int dodge = todo.indexOf("void dodgeAgent()");
        check(dodge > 0 && todo.substring(dodge, todo.indexOf("void clearAgent()")).contains("TodoPlace.clearOf(") && !todo.substring(dodge, todo.indexOf("void clearAgent()")).contains("place.edit()"));
        // the AI's answer choices wear an outline, the person's typed line stays the plain dark pill
        check(bubble.contains("button.setBackground(buttonBackground())") && bubble.contains("background.setStroke("));
        check(bubble.contains("mine.setBackground(pillBackground())"));
        check(TodoPlace.droppedAtEdge(10, 1080, 42) && TodoPlace.droppedAtEdge(1050, 1080, 42) && !TodoPlace.droppedAtEdge(540, 1080, 42) && !TodoPlace.droppedAtEdge(43, 1080, 42));
        check(TodoPlace.left(100, 120, 1080) && !TodoPlace.left(900, 120, 1080) && !TodoPlace.left(480, 120, 1080));
        check(TodoPlace.sideX(true, 30, 1080) == 0 && TodoPlace.sideX(false, 30, 1080) == 1050);
        // the opening panel: its mark (72 px in from a side, 66 under the top, 72 above the bottom) stays over the dot's middle
        int[] right = TodoPlace.openSide(20, 120, 700, 600, 72, 1080); // dot on the left: the panel opens to its right
        check(right[0] == 8 && right[1] == 700 && right[2] == 1);
        int[] left = TodoPlace.openSide(940, 120, 700, 600, 72, 1080); // dot on the right: the mark at the panel's right
        check(left[0] == 372 && left[0] + left[1] - 72 == 1000 && left[2] == 0);
        int[] middle = TodoPlace.openSide(360, 120, 792, 600, 72, 1080); // neither side holds the whole width: the roomier one, narrower
        check(middle[2] == 1 && middle[0] + 72 == 420 && middle[1] == 732);
        int[] past = TodoPlace.openSide(520, 120, 792, 600, 72, 1080); // right of the middle: the same to the left
        check(past[2] == 0 && past[0] + past[1] - 72 == 580 && past[1] == 652 && past[0] == 0);
        int[] edge = TodoPlace.openSide(0, 120, 700, 600, 72, 1080); // flush at the edge: whole on the screen, 12 px off
        check(edge[0] == 0 && edge[1] == 700);
        for (int x = 0; x <= 960; x += 8) { // wherever the dot is: on the screen, and the mark over its middle
            int[] at = TodoPlace.openSide(x, 120, 792, 600, 72, 1080);
            int mark = at[2] == 1 ? at[0] + 72 : at[0] + at[1] - 72;
            check(at[0] >= 0 && at[0] + at[1] <= 1080 && at[1] >= 540 && Math.abs(mark - (x + 60)) <= 12);
        }
        int[] slim = TodoPlace.openSide(420, 120, 792, 700, 72, 1000); // a narrow screen: the button row keeps its width
        check(slim[1] == 700 && slim[0] >= 0 && slim[0] + slim[1] <= 1000);
        int[] top = TodoPlace.openTop(300, 120, 400, 66, 72, 0, 2400, 0, 0);
        check(top[0] == 294 && top[1] == 0); // the mark at 360, the dot's middle
        int[] low = TodoPlace.openTop(2200, 120, 400, 66, 72, 0, 2400, 0, 0); // near the bottom: the head goes under the rest
        check(low[1] == 1 && low[0] + 400 - 72 == 2260);
        int[] lowest = TodoPlace.openTop(2280, 120, 400, 66, 72, 0, 2400, 0, 0);
        check(lowest[1] == 1 && lowest[0] == 2000);
        int[] tall = TodoPlace.openTop(1200, 120, 1900, 66, 72, 0, 2400, 0, 0); // fits neither way: head on top, moved up
        check(tall[1] == 0 && tall[0] == 500);
        // a turned screen: the dot keeps its side and its share of the height
        int[] turned = TodoPlace.turned(948, 1140, 120, 1080, 2400, 2400, 1080);
        check(turned[0] == 2268 && turned[1] == 480);
        int[] back = TodoPlace.turned(turned[0], turned[1], 120, 2400, 1080, 1080, 2400);
        check(back[0] == 948 && back[1] == 1140);
        int[] stays = TodoPlace.turned(24, 0, 120, 1080, 2400, 2400, 1080);
        check(stays[0] == 24 && stays[1] == 0);
        int[] same = TodoPlace.turned(948, 1140, 120, 1080, 2400, 1080, 2400);
        check(same[0] == 948 && same[1] == 1140);
        check(TodoPlace.aboveKeyboard(100, 400, 2400) == 100); // already above the keyboard
        check(TodoPlace.aboveKeyboard(1500, 400, 2400) == Math.round(2400 * TodoPlace.ABOVE_KEYBOARD) - 400);
        check(TodoPlace.aboveKeyboard(1500, 2000, 2400) == 0);
        // S9, 10.12.2026 (picked a chat while typing): the screenshot's own numbers – screen 1568, panel 315, with the chat
        // chooser 1045. Typing starts above the keyboard; the chooser stops at the top; closing it ends over the keyboard,
        // so the panel is placed above it again.
        int typingAt = TodoPlace.aboveKeyboard(900, 315, 1568);
        int open = TodoPlace.grown(typingAt, 315, 1045, 0, 1568);
        int closed = TodoPlace.grown(open, 1045, 315, 0, 1568);
        check(typingAt == 344 && open == 0 && closed == 730);
        check(TodoPlace.aboveKeyboard(closed, 315, 1568) == typingAt);
        check(TodoPlace.grown(1000, 315, 600, 0, 1568) == 715 && TodoPlace.grown(715, 600, 315, 0, 1568) == 1000); // with room above it returns
        for (String caller : new String[] { "private void resizePanel()", "private void moveBy(int before)", "private void keepSend()" }) {
            int from = todo.indexOf(caller);
            check(from > 0 && todo.substring(from, todo.indexOf("\n    }", from)).contains("keepAboveKeyboard()"));
        }
        { // Android 10 and older (S9 16.12.2026): the panel comes down however the keyboard closes – Back or its own close key
            int from = todo.indexOf("private void watchKeyboard()");
            String watch = todo.substring(from, todo.indexOf("\n    }", from));
            check(watch.contains("service.keyboardVisible()") && watch.contains("else if (keyboardSeen) { typingEnded(); return; }"));
            check(todo.contains("typing = true; keepAboveKeyboard(); keyboardSeen = false; keyboardLooks = 0; watchKeyboard();"));
        }
        check(Arrays.equals(TodoPlace.shotSize(1080, 2400), new int[] {720, 1600}));
        check(Arrays.equals(TodoPlace.shotSize(2400, 1080), new int[] {1600, 720}));
        check(Arrays.equals(TodoPlace.shotSize(720, 1600), new int[] {720, 1600}) && Arrays.equals(TodoPlace.shotSize(800, 600), new int[] {800, 600}));
    }

    private static void post() {
        TodoPost post = new TodoPost();
        for (int i = 0; i < TodoPost.MAX; i++) check(post.add(new byte[] {(byte) i}));
        check(post.full() && !post.add(new byte[] {9}) && post.shots().size() == TodoPost.MAX);
        List<TodoPost.Shot> shots = post.shots();
        post.remove(shots.get(0));
        check(!post.full() && post.shots().size() == TodoPost.MAX - 1);
        check("screen-1.jpg".equals(post.name(shots.get(1))) && "screen-5.jpg".equals(post.name(shots.get(5))));
        String id = post.clientId();
        check(id.equals(post.clientId()) && id.length() == 36); // the call's line keeps it on a retry
        post.clear();
        check(post.shots().isEmpty() && !id.equals(post.clientId())); // the next draft is a new line

        check("abc".equals(TodoPost.fileId(map("id", "abc", "name", "x"))) && "f1".equals(TodoPost.fileId(map("fileId", "f1"))));
        check("f2".equals(TodoPost.fileId(map("received", 3, "file", map("id", "f2"))))); // the final files.uploadChunk answer
        check(TodoPost.fileId(null) == null && TodoPost.fileId(map("id", "")) == null && TodoPost.fileId("x") == null);

    }

    /**
     * task_cxs4s3pt (owner 26.11.2026): a bubble line with a picture is one line with the image in the chat the person used
     * last – never a to-do, never a guessed chat. The frames and the choice of the chat, without a device.
     */
    private static void chatLine() {
        // the image is named for the agent: it reads "[Image: <name>]" with the picture
        check(BubbleChat.shotName(1).equals("Screenshot of the page the person was on when asking.jpg"));
        check(BubbleChat.shotName(2).equals("Screenshot of the page the person was on when asking (2).jpg"));
        check(!BubbleChat.shotName(1).contains("Tasks"));

        List<String[]> files = new ArrayList<>();
        files.add(new String[] {"abc", BubbleChat.shotName(1)});
        // a send is tasks.addLine {text, clientId, attachments?, from: "phone"} – nothing else (no quest, target, private, slotAt,
        // picked, dropped: the door's own default receiver – rebuild tasks P7)
        Map<String, Object> line = BubbleChat.addLine("Was steht auf dieser Seite?", "cid", files);
        check(line.keySet().equals(new java.util.LinkedHashSet<>(Arrays.asList("text", "clientId", "attachments", "from"))) && "phone".equals(line.get("from")));
        check("Was steht auf dieser Seite?".equals(line.get("text")) && "cid".equals(line.get("clientId")));
        check(line.get("attachments").equals(Arrays.asList(map("fileId", "abc", "name", BubbleChat.shotName(1)))));
        check(!BubbleChat.addLine("Nur Text", "c", new ArrayList<>()).containsKey("attachments"));
        // 12.12.2026: the words go whole (a 42,000-character dictation was cut at 8000); the PC's one limit decides
        check(((String) BubbleChat.addLine("x".repeat(42_442), "c", files).get("text")).length() == 42_442
                && ((String) BubbleChat.addLine("x", "i".repeat(150), files).get("clientId")).length() == 100);
        // the result: the assistant that took it, and a line whose every title failed is a failure
        check("ag_ada".equals(BubbleChat.assistantId(map("tasks", Arrays.asList(map("id", "t1")), "assistantId", "ag_ada", "failed", new ArrayList<>()))));
        check(BubbleChat.assistantId(map("tasks", Arrays.asList(map("id", "t1")), "failed", new ArrayList<>())) == null && BubbleChat.assistantId(map("assistantId", "")) == null && BubbleChat.assistantId(null) == null);
        check(!BubbleChat.allFailed(map("tasks", Arrays.asList(map("id", "t1")), "failed", new ArrayList<>())));
        check(!BubbleChat.allFailed(map("tasks", Arrays.asList(map("id", "t1")), "failed", Arrays.asList("b")))); // one made it: not a failure
        check(BubbleChat.allFailed(map("tasks", new ArrayList<>(), "failed", Arrays.asList("a", "b"))) && BubbleChat.allFailed(map("failed", Arrays.asList("a"))));
        check(BubbleChat.allFailed(null) && BubbleChat.allFailed("x"));
        // who got it: the task's agent owner, else the assistant that sorts it; the toast names the task and that receiver
        check("ag_mia".equals(BubbleChat.receiverId(map("tasks", Arrays.asList(map("id", "t1", "assigneeKind", "agent", "assigneeId", "ag_mia")), "failed", new ArrayList<>()))));
        check("ag_ada".equals(BubbleChat.receiverId(map("tasks", Arrays.asList(map("id", "t1", "assigneeKind", "human")), "assistantId", "ag_ada"))));
        check(BubbleChat.receiverId(map("tasks", Arrays.asList(map("id", "t1", "assigneeKind", "human")))) == null && BubbleChat.receiverId(null) == null);
        check("Schrauben bestellen".equals(BubbleChat.taskTitle(map("tasks", Arrays.asList(map("id", "t1", "title", " Schrauben bestellen ")))))
                && BubbleChat.taskTitle(map("tasks", new ArrayList<>())) == null);
        check("✓ Task “Schrauben bestellen” → Mia".equals(BubbleChat.sentLine("Schrauben bestellen", "Mia")));
        check("✓ Task “Order screws” → Mia".equals(BubbleChat.sentLine("Order screws", "Mia")));
        check("✓ Task “Order screws” added".equals(BubbleChat.sentLine("Order screws", null)) && "✓ Task → Mia".equals(BubbleChat.sentLine(null, "Mia")));
        String cut = BubbleChat.sentLine("x".repeat(80), "Mia");
        check(cut.contains("…") && cut.length() < 80);
        // the call's shots: one silent line before the call
        Map<String, Object> callShots = BubbleChat.shotsLine("ch_1", files, "cid");
        check(Boolean.TRUE.equals(callShots.get("silent")) && "".equals(callShots.get("body")) && "ch_1".equals(callShots.get("conversationId")) && "bubble:cid".equals(callShots.get("clientId")));

        // which chat: the one ui.state names, with its lead agent, else its first agent that has not left
        check("ch_1".equals(BubbleChat.lastChatId(map("drafts", map(), "lastConversationId", "ch_1"))));
        check(BubbleChat.lastChatId(map("drafts", map())) == null && BubbleChat.lastChatId(map("lastConversationId", "")) == null && BubbleChat.lastChatId(null) == null);
        Object oneToOne = map("id", "ch_1", "members", Arrays.asList(
                map("memberId", "human", "kind", "human", "role", "owner"),
                map("memberId", "ag_lukas", "kind", "agent", "role", "member")));
        check(Arrays.equals(BubbleChat.target("ch_1", oneToOne), new String[] {"ch_1", "ag_lukas"}));
        Object group = map("id", "ch_2", "members", Arrays.asList(
                map("memberId", "ag_left", "kind", "agent", "role", "member", "leftAt", 5),
                map("memberId", "ag_mika", "kind", "agent", "role", "member"),
                map("memberId", "ag_konrad", "kind", "agent", "role", "lead")));
        check(Arrays.equals(BubbleChat.target("ch_2", group), new String[] {"ch_2", "ag_konrad"}));
        // no guess: no chat, another chat's summary, an archived chat or one without an agent – nothing goes out
        check(BubbleChat.target(null, oneToOne) == null && BubbleChat.target("ch_9", oneToOne) == null);
        check(BubbleChat.target("ch_1", map("id", "ch_1", "archivedAt", 7, "members", Arrays.asList(map("memberId", "ag_lukas", "kind", "agent", "role", "member")))) == null);
        check(BubbleChat.target("ch_3", map("id", "ch_3", "members", Arrays.asList(map("memberId", "per_ana", "kind", "human", "role", "member")))) == null);
        check("Lukas".equals(BubbleChat.agentName(map("id", "ag_lukas", "name", " Lukas "))) && BubbleChat.agentName(map("name", " ")) == null);
    }

    /** Rebuild tasks P7 in the outbox's send (Outbox.deliver): the entry goes from the phone with its client id; a refusal
     *  for good is sent once and waits for the person. */
    private static void outboxSend() throws Exception {
        java.io.File folder = Files.createTempDirectory("todo-outbox").toFile();
        try {
            Outbox outbox = new Outbox(folder);
            Outbox.Entry entry = outbox.put("place", "Schrauben bestellen", new ArrayList<>(), 1L);
            List<Map<String, Object>> sends = new ArrayList<>();
            Outbox.Round round = outbox.round((method, params) -> {
                sends.add(params);
                return map("tasks", Arrays.asList(map("id", "t1", "title", "Schrauben bestellen")), "failed", new ArrayList<>());
            }, "place");
            check(round.sent.size() == 1 && round.refused.isEmpty() && !round.waiting && outbox.size() == 0);
            check(sends.size() == 1 && "phone".equals(sends.get(0).get("from")) && entry.clientId.equals(sends.get(0).get("clientId")));
            check("✓ Task “Schrauben bestellen” added".equals(BubbleChat.sentLine(BubbleChat.taskTitle(round.results.get(0)), BubbleChat.receiverId(round.results.get(0)))));
            outbox.put("place", "Schrauben bestellen", new ArrayList<>(), 2L);
            sends.clear();
            Outbox.Round refused = outbox.round((method, params) -> { sends.add(params); throw new Outbox.Refused("Invalid parameter \"params.text\": expected text."); }, "place");
            check(refused.held.size() == 1 && refused.refused.isEmpty() && refused.sent.isEmpty() && sends.size() == 1 && outbox.waiting("place").size() == 1);
        } finally {
            java.io.File[] left = folder.listFiles();
            if (left != null) for (java.io.File dir : left) { java.io.File[] in = dir.listFiles(); if (in != null) for (java.io.File file : in) file.delete(); dir.delete(); }
            folder.delete();
        }
    }

    private static void wiring(String button, String service, String link) throws Exception {
        String pressStart = button.substring(button.indexOf(" holdStart() {"), button.indexOf("void holdRelease()"));
        if (!pressStart.contains("take.start()") || pressStart.contains("captureAtSend()") || pressStart.contains("shot(jpeg)")) {
            throw new AssertionError("Hold must start the recorder without taking a screenshot.");
        }
        check(pressStart.contains("take.start()"));
        check(pressStart.indexOf("TodoHold.blocked(sending)") >= 0 && pressStart.indexOf("TodoHold.blocked(sending)") < pressStart.indexOf("take.start()")
                && pressStart.contains("BubbleCapture.Route.DENY") && pressStart.indexOf("BubbleCapture.Route.DENY") < pressStart.indexOf("take.start()"));
        String quickSend = button.substring(button.indexOf("private void holdDone()"), button.indexOf("private void holdSent()"));
        check(quickSend.indexOf("requiredPicture(picture)") >= 0 && quickSend.indexOf("requiredPicture(picture)") < quickSend.indexOf("synchronized (outbox)")
                && quickSend.contains("if (closed || epoch != draftEpoch) { if (ended != null) ended.leave(recover); return; }") && quickSend.contains("\"Not sent. Check phone storage.\"")
                && quickSend.indexOf("entry = put(") < quickSend.indexOf("if (ended != null) ended.taken();") // the take goes only once the outbox has it
                && quickSend.contains("recoverHold(text, voice, ended, error.getMessage(), said);") && !quickSend.contains("show(Look.PANEL)"));
        String pressEnd = button.substring(button.indexOf("void holdRelease()"), button.indexOf("void finishHoldTake()"));
        check(pressEnd.contains("captureAtSend()") && pressEnd.indexOf("captureAtSend()") < pressEnd.indexOf("finishHoldTake()"));
        check(button.contains("if (held) holdCut();"));
        String panelOpen = button.substring(button.indexOf("private void open()"), button.indexOf("private void collapse()"));
        check(!panelOpen.contains("shoot()") && !panelOpen.contains("captureAtSend()"));
        String sendTap = button.substring(button.indexOf("private void submit()"), button.indexOf("private void submit(UseLink pc, String"));
        check(sendTap.contains("captureAtSend()") && sendTap.indexOf("captureAtSend()") < sendTap.indexOf("finishDictation()"));
        check(button.contains("put(company, text, post, page, new ArrayList<>(), marks, to, at, state, same)")
                && button.contains("put(company, text, said, page, voice, marks, null, 0)")
                && button.contains("NoPicture(ShotFail why) { super(why.atSend()); }"));
        check(button.contains("if (!aiTap() && withoutScreenshot.isShown()) submit(true);")
                && sendTap.contains("omitPage ? post.withoutScreenshot() : null") && sendTap.contains("if (omitPage && explicit == null) return;")
                && sendTap.contains("omitPage ? explicit : to != null && to.people || dark ? TodoPost.Page.none() : TodoPost.Page.required(captureAtSend())")
                && sendTap.contains("if (!omitPage) offerWithoutScreenshot(false);")
                && button.contains("picture.omitted() ? null : requiredPicture(picture.capture)")
                && button.contains("if (error instanceof NoPicture) offerWithoutScreenshot(true);"));
        String transientLine = button.substring(button.indexOf("private void say(String text)"), button.indexOf("private void offerWithoutScreenshot("));
        check(!transientLine.contains("withoutScreenshot") && !transientLine.contains("missingPage("));
        check(button.contains("sendCapture.execute(picture)") && button.contains("service.capture(session, deadline, keyboardWasOurs)")
                && service.contains("elapsedRealtime() >= deadline ||") && service.indexOf("elapsedRealtime() >= deadline ||") < service.indexOf("takeScreenshot("));
        // The AI's screenshot and the button's both go through capture(), which hides the bubble and the button for the frame.
        String startup = service.substring(service.indexOf("private void startButton()"), service.indexOf("public boolean onUnbind("));
        check(startup.contains("if (todo != null || !UseConsent.agreed(this)) return;")
                && startup.indexOf("UseConsent.agreed") < startup.indexOf("todo.start()") && service.contains("service.startButton();"));
        check(service.contains("shown.prepareShot(hide)") && service.contains("button.prepareShot(hide)") && service.indexOf("button.prepareShot(hide)") < service.indexOf("takeScreenshot("));
        check(service.contains(": capture(session, Long.MAX_VALUE, false, asSeen, false, observation);") && service.split("takeScreenshot\\(", -1).length == 2); // one screenshot path
        // The overlays are in a picture only when the AI asks for them: a display picture hides them, the person's own one
        // is the app's window alone where it can be (20.12.2026), and then they stay on the screen.
        check(service.contains("capture(session, deadline, waitForKeyboard, false, true, null)") && button.contains("service.capture(session, Long.MAX_VALUE, false)")
                && service.contains("takeScreenshotOfWindow(page.id, getMainExecutor(), callback)"));
        // bubble_tap lets the to-do button take the AI's finger; the AI's own bubble (Pause, ✕, its answers) never does.
        check(service.contains("TodoButton button = onTodo ? null : todo;") && service.contains("bubble.passThrough(true);") && !service.contains("if (!onTodo) bubble.passThrough"));
        check(button.contains("root.setId(R.id.autark_todo);")
                && source("app/src/main/java/com/teydralab/autark/android/phoneuse/UseBubble.java").contains("view.setId(R.id.autark_ai_bar);"));
        // Collapsed it never takes key focus or touches outside itself.
        check(button.contains("FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL"));
        // A panel that goes takes its typing with it, holds no spoken draft (micDraft), and is no longer the one the spoken words opened (wakePanel).
        check(button.contains("if (next != Look.PANEL) {\n            micDraft = null;\n            wakePanel = false;\n            endTyping();\n            BubbleTyping.end(host);"));
        // Owner 20.11.2026 (Home and Back vanished with the keyboard): the overlay never takes key focus; the words come
        // through BubbleTyping, an app window, so the keyboard stays below the navigation bar.
        check(!button.contains("&= ~WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE") && button.contains("BubbleTyping.begin(service, host);"));
        check(button.contains("WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,")); // Overlay carries it, on the lock screen in the add-on's frame
        // JPEG 85, the post's client id reused, the text only in the RPC (no log of it, no preference of it).
        check(button.contains("CompressFormat.JPEG, 85"));
        // Einfach-Runde 2 point 26: a Send is an outbox entry; the outbox's tasks.addLine carries its client id (Outbox.deliver),
        // from the phone (rebuild tasks P7) (outboxSend)
        String outboxSource = source("app/src/main/java/com/teydralab/autark/android/phoneuse/Outbox.java");
        check(button.contains("entry = put(company, text, post, page, new ArrayList<>(), marks, to, at, state, same);")
                && outboxSource.contains("BubbleChat.addLine(text, entry.clientId, attachments(entry, wire))")
                && !outboxSource.contains("olderPc"));
        // Einfach-Runde 29.11.2026: a send is a task through tasks.addLine – no chat line, no chat lookup, no quickCreate for it;
        // the toast names the task and who got it (rebuild tasks P7: its agent owner, else the assistant that sorts it)
        String sendPath = button.substring(button.indexOf("private void submit(UseLink pc, String text,"), button.indexOf("private Outbox.Wire wire("));
        check(sendPath.contains("chat = to == null ? null : BubbleNow.to(to);") && sendPath.contains("outbox.putAll(company, body, parts, System.currentTimeMillis(), chat, state, exact)") && sendPath.contains("outbox.round(wire(link), link.origin())")
                && sendPath.contains("BubbleChat.receiverId(result)") && sendPath.contains("agentName(link, receiver)") && sendPath.contains("BubbleChat.taskTitle(result)"));
        check(!sendPath.contains("messages.send") && !sendPath.contains("ui.state") && !sendPath.contains("chats.get") && !sendPath.contains("chatTarget(") && !sendPath.contains("lastChatId"));
        check(!button.contains("tasks.quickCreate\"") && !button.contains("\"chats.direct\""));
        // chats.list only feeds what is shown – the quick area, the list of every chat (22.12.2026), the call's chooser –, never a send
        check(!sendPath.contains("chats.list") && button.split("\"chats.list\"", -1).length == 4 && button.substring(button.indexOf("private void loadQuick()"), button.indexOf("private void renderQuickLater()")).contains("\"chats.list\"")
                && button.substring(button.indexOf("private void loadPick()"), button.indexOf("private void renderPick(")).contains("\"chats.list\"")); // and the call's chat chooser (task_244tjyzf)
        check(button.contains("String line = locked() ? \"✓ Sent.\" : BubbleChat.sentLine(taken == null ? null : taken[2], taken == null ? null : taken[1]);"));
        check(BubbleChat.destination().equals("To: Your tasks") && button.contains("String to = openRow == null ? BubbleChat.destination() : BubbleChat.destination(BubbleNow.name(openRow));") && button.contains("headLabel.setText(to);")); // the head names Tasks, or the row that is open
        check(button.contains("sentTo(taken.get(i))") &&button.contains("BubbleChat.shotName(parts.size() + 1)"));
        // no user-facing string of the bubble says "PC" (the company is a set of equal devices): every string literal of the files
        for (String file : new String[] {"TodoButton", "Dictation", "UseLink"}) {
            String code = file.equals("TodoButton") ? button : file.equals("UseLink") ? link : source("app/src/main/java/com/teydralab/autark/android/phoneuse/" + file + ".java");
            java.util.regex.Matcher literal = java.util.regex.Pattern.compile("\"((?:[^\"\\\\\\n]|\\\\.)*)\"").matcher(stripComments(code));
            while (literal.find()) {
                String text = literal.group(1);
                check(!text.matches("(?s).*\\bPCs?\\b.*") && !text.contains("dein PC") && !text.contains("deinem PC") && !text.contains("Choose PC"));
            }
        }
        check(link.contains("UNLINKED = PageLink.UNLINKED;") && com.teydralab.autark.android.relay.PageLink.UNLINKED.equals("Autark is not reachable right now.")); // the line names Autark, never "the PC"
        check(button.contains("HOLD_MS = 350") && button.contains("if (held) { holdRelease(); return true; }")); // the hold is the quick task
        // the only strings kept: the profile's language tag and the PC it came from (a value read from the PC belongs to that PC), and
        // (task_244tjyzf) the recipient's chat id and title per company – never the person's words
        check(!button.replace("putString(\"speech_lang\", found).putString(\"speech_lang_origin\", origin)", "").replace("putString(BubbleLock.KEY, BubbleLock.next(lockChoiceNow()))", "")
                .replace("putString(idKey, chat).putString(nameKey, title)", "").replace("putString(nameKey, title)", "").replace("putString(idKey, id).putString(BubbleTarget.nameKey(device), title)", "").contains("putString(")
                && !button.matches("(?s).*Log\\.[a-z]\\([^;]*text[^;]*\\);.*"));
        // Owner 20.11.2026 ("We got to steer" for "Wie geht es dir?"): the panel's mic and the hold record, and the PC hears
        // the take in the profile's language – the phone's SpeechRecognizer is gone from the bubble.
        check(button.contains("new Dictation(service, link, language(),") && button.contains("if (holdTake == mine[0]) holdHeard(text, problem); else dictated(mine[0], text, problem);")
                && button.contains("SpeechLang.tag(profileLanguage, Locale.getDefault().toLanguageTag())") && !button.contains("SpeechRecognizer"));
        // Review 20.11.2026: phone use reads the app under the person's typing window, never the draft; the AI's gestures
        // pass through the dot too; a hold ends with its window; dictated words reach the typing field.
        String tree = service.substring(service.indexOf("private Map<String, Object> tree("), service.indexOf("private Map<String, Object> passiveTree("));
        check(tree.contains("asSeen ? front() : root()") && tree.contains("TypeTarget.Field field = focused(root);")
                && tree.contains("String pkg = root == null ? null : str(root.getPackageName());")
                && service.contains("root == null ? null : editable(root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT))")
                && tree.contains("if (state.presenting(step)) target.looked(step, pkg, field);")
                && tree.contains("if (!asSeen) return describeTree(root);") && tree.contains("app == null ? null : new Wrapped(app)"));
        check(service.contains("AccessibilityNodeInfo root = front();") && service.contains("AccessibilityNodeInfo front = front();") && service.split("getRootInActiveWindow", -1).length == 2);
        check(service.contains("if (button != null) button.passThrough(true);") && service.contains("BubbleTyping.aiGesture("));
        // Review 08.12.2026 (#341): with bubble taps the AI reaches the panel – Send and Call stay the person's
        check(button.contains("\"Send task\", () -> { if (!aiTap()) submit(); })") && button.contains("\"Call\", () -> { if (tooSoon()) return; if (DotCall.PHONE.active()) endCall(); else if (!aiTap()) call(); })")
                && button.contains("if (!BubbleTyping.aiTouch()) return false;"));
        check(button.contains("dropHold(); // a hold whose window went") && button.contains("field.setSelection(BubbleCaret.at(caret, field.length()));"));
        // Send while recording: the words first, then it sends
        check(button.contains("sendAfter = picture;") && button.contains("submit(pc, words, picture, to, toPlace, marks, 0);"));
        // one ask of the PC per link, only the language field is read, the kept one belongs to its PC
        check(button.contains("link == languageFor") && button.contains("link.origin()") && button.contains("link.request(\"todos.speechLanguage\"") && button.contains("if (!SpeechLang.isActive(languageFor, link) || !SpeechLang.isActive(UseLink.linked(), link)) return;") && button.contains("languageFor = null;") && button.contains("if (UseLink.linked() != null && dictation != null) finishDictation(); else dropDictation();") && !button.contains("settings.get"));
        // A call's answer is matched by id; a socket that ends fails every call still waiting.
        check(link.contains("link.appCall(method, params, new PageLink.Answer()")); // identity-sync P8: the answers come back by id through PageLink
        check(button.contains("UseLink.linked() != null && (!place.getBoolean(HIDDEN, false) || summoned)")); // a hidden bubble stays hidden, but while "Hey Autark" needs it (22.12.2026)
        // 20.11.: a dead socket carried six recordings for 14 hours – Einfach-Runde 2 point 26: no ping before a send; a call that
        // got no answer in time drops the socket (it connects anew) and the outbox entry waits for the next round (OutboxTest)
        check(button.contains("if (refused.late) link.reconnect();") && button.contains("if (refused.late) { link.reconnect(); throw new Unreachable(")
                && !button.contains("reachable(link)") && !button.contains("waitForPc(") && !button.contains("Tap send when it is back"));
        check(!button.contains("RECONNECT_MS") && !button.contains("Thread.sleep(1000)") && link.contains("void reconnect() { probe.run(); }") && !link.contains("boolean alive("));
        // the draft empties only once its entry is on the phone (draftSent after put), never in the failure branches of submit()
        String submitted = button.substring(button.indexOf("private void submit(UseLink pc, String text,"), button.indexOf("private Outbox.Entry put("));
        check(submitted.indexOf("draftSent();") > submitted.indexOf("entry = put(") && submitted.indexOf("draftSent();") < submitted.indexOf("catch (Failed error)")
                && !submitted.substring(submitted.indexOf("catch (Failed error)")).contains("draftSent()") && button.indexOf("post.clear();") > 0);
        TodoPost twice = new TodoPost();
        String first = (String) BubbleChat.addLine("Rufe Anna an", twice.clientId(), new java.util.ArrayList<>()).get("clientId");
        String again = (String) BubbleChat.addLine("Rufe Anna an", twice.clientId(), new java.util.ArrayList<>()).get("clientId");
        check(first.equals(again) && first.length() == 36); // a client id as it is, the same on a retry
        check(button.contains("PhoneRoutes.call(headId)") && !button.contains("new BubbleCall(")); // the page owns the outgoing call
        // Owner 29.11.2026: the screen stays on while the bubble is used – every touch on its window and every key typed
        // counts, the window carries the flag, and the finger holding the dot keeps it on (the panel's mic, a send and a
        // call go on with the screen dark).
        check(button.contains("@Override public boolean dispatchTouchEvent(MotionEvent event) {\n                touched();")
                && button.contains("touched(); // typing into the field")
                && button.contains("params.flags |= WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON;")
                && button.contains("params.flags &= ~WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON;")
                && button.contains("boolean holding = (hold.active() && !hold.released()) || (dictation != null && !transcribing && dictation.sure()) || recording != null\n                || camera != null || moon != null && moon.listens();")
                && button.contains("if (dictation != null && dictation.sure()) awake.spoke(dictation.spokeAt());")
                && button.contains("awake.on(SystemClock.elapsedRealtime(), holding)") && !button.contains("updateAwake") && !button.contains("bubbleTouch")
                && button.contains("main.postDelayed(awakeCheck, ScreenAwake.CHECK_MS)") && button.contains("main.removeCallbacks(awakeCheck); dropDictation();"));
        // A hold cut off without a lift (the screen went off, the touch was cancelled, or the lift never came before the next
        // touch) neither sends nor drops: its take goes on as the panel's take, the panel opens; no screenshot is taken.
        String cut = button.substring(button.indexOf("private void holdCut() {"), button.indexOf("private void dropHold() {"));
        check(cut.contains("holdTake = null; // the take goes on") && cut.indexOf("holdTake = null;") < cut.indexOf("dropHold();")
                && cut.contains("dictation = take;") && cut.contains("show(Look.PANEL);") && cut.contains("transcribing = take.finished();")
                && !cut.contains("captureAtSend()") && !cut.contains("deliver(") && !cut.contains("submit("));
        // one receiver for the screen and the lock (BubbleLock's): the screen going off cuts the hold first, then the bubble follows the lock
        check(button.contains("new IntentFilter(Intent.ACTION_SCREEN_OFF)") && button.split("new BroadcastReceiver\\(\\)", -1).length == 2
                && button.contains("if (off) { holdCut(); closeCamera(); } // no camera behind a dark screen; a video so far stays in the draft\n            BubbleTyping.lockChanged(off);\n"
                        + "            if (over != null && access(off) == BubbleLock.Access.CLOSE) collapse(); // as BubbleTyping's window would\n"
                        + "            settleSoon(); // unlocked: the panel leaves the lock screen's window\n            main.post(() -> { sync(); opened(); });")
                && button.contains("if (hold.active() && !hold.released()) { holdCut(); return true; }") && button.contains("service.unregisterReceiver(lockChanged)"));
        // the lock or the person hiding the bubble finishes a running take instead of dropping it; its words land in the draft while the window is gone
        check(button.contains("if (UseLink.linked() != null && dictation != null) finishDictation(); else dropDictation();")
                && button.contains("BubbleCaret.insert(draft, draftStart, draftCaret, text)") && button.contains("String words = currentText().trim();"));
        // the panel's take blocks a second take from the dot (one take at a time: a cut hold becomes the panel's take)
        check(button.contains("if (busy || dictation != null || look != Look.DOT) return false;"));
        // Owner 29.11.2026: an app opened from the bubble on the lock screen asks to unlock first, then opens
        String unlock = source("app/src/main/java/com/teydralab/autark/android/phoneuse/UnlockThen.java");
        check(button.contains("UnlockThen.open(service, new Intent(service, MainActivity.class))") && !button.contains("service.startActivity(")
                && button.contains("UnlockThen.open(service, new Intent(service, MainActivity.class).putExtra(PhoneRoutes.EXTRA, route))") // the quick area's places too
                && unlock.contains("keyguard.isKeyguardLocked()") && unlock.contains("requestDismissKeyguard(this,")
                && unlock.contains("public void onDismissSucceeded() { go(); }") && unlock.contains("setShowWhenLocked(true)")
                && source("app/src/main/AndroidManifest.xml").contains("android:name=\".phoneuse.UnlockThen\" android:exported=\"false\""));
    }

    /**
     * task_r0y9wcex (owner 24.11.2026): the attach menu's files – a photo, an audio recording sent as audio and files from the
     * phone – join the draft within their limits, go up in pieces and stand in the same chat line as the shots.
     */
    private static void attachments() {
        TodoPost post = new TodoPost();
        check(post.bare() && post.files().isEmpty());
        TodoPost.Item photo = new TodoPost.Item(TodoPost.Item.PHOTO, "/c/photo-1.jpg", BubbleChat.photoName(1), "image/jpeg", 400_000, 0);
        TodoPost.Item audio = new TodoPost.Item(TodoPost.Item.AUDIO, "/c/audio-1.m4a", BubbleChat.audioName(12_000, 1), "audio/mp4", 140_000, 12_000);
        TodoPost.Item file = new TodoPost.Item(TodoPost.Item.FILE, "/c/file-1.bin", BubbleChat.fileName("Rechnung März.pdf", 1), null, 2_000_000, 0);
        check(post.attach(photo) == null && post.attach(audio) == null && post.attach(file) == null);
        check(!post.bare() && post.files().equals(Arrays.asList(photo, audio, file)) && post.shots().isEmpty()); // files are not shots: the six-shot limit stays theirs
        check("application/octet-stream".equals(file.mime) && post.count(TodoPost.Item.AUDIO) == 1 && post.count(TodoPost.Item.FILE) == 1);
        check("Dictation, 42 s.wav".equals(BubbleChat.dictationName(42_000, 1)) && "Dictation (2), 1 min 5 s.wav".equals(BubbleChat.dictationName(65_000, 2))); // nobody heard it: it goes as sound
        post.detach(audio);
        check(post.files().equals(Arrays.asList(photo, file)) && post.count(TodoPost.Item.AUDIO) == 0);
        // the limits: a file at most 50 MB, at most 100 MB together, at most FILES_MAX – a refused one changes nothing
        check(TodoPost.TOO_BIG.equals(post.attach(new TodoPost.Item(TodoPost.Item.FILE, "/c/big", "big.mp4", "video/mp4", TodoPost.FILE_MAX_BYTES + 1, 0))));
        check(post.attach(new TodoPost.Item(TodoPost.Item.FILE, "/c/a", "a.mp4", "video/mp4", TodoPost.FILE_MAX_BYTES, 0)) == null);
        check(TodoPost.TOO_MUCH.equals(post.attach(new TodoPost.Item(TodoPost.Item.FILE, "/c/b", "b.mp4", "video/mp4", TodoPost.FILE_MAX_BYTES, 0))));
        TodoPost many = new TodoPost();
        for (int i = 0; i < TodoPost.FILES_MAX; i++) check(many.attach(new TodoPost.Item(TodoPost.Item.FILE, "/c/" + i, "f" + i, "text/plain", 10, 0)) == null);
        check(TodoPost.TOO_MANY.equals(many.attach(new TodoPost.Item(TodoPost.Item.FILE, "/c/x", "x", "text/plain", 10, 0))) && many.files().size() == TodoPost.FILES_MAX);
        check(many.add(new byte[] {1})); // shots keep their own room
        many.clear();
        check(many.bare() && many.files().isEmpty() && many.shots().isEmpty()); // sent: the next line starts empty

        // the names the agent reads
        check("Photo taken with the phone camera.jpg".equals(BubbleChat.photoName(1)) && "Photo taken with the phone camera (2).jpg".equals(BubbleChat.photoName(2)));
        check("Audio recording, 12 s.m4a".equals(BubbleChat.audioName(12_000, 1)) && "Audio recording (2), 1 min 5 s.m4a".equals(BubbleChat.audioName(65_000, 2)));
        check("Audio recording, 3 min.m4a".equals(BubbleChat.audioName(180_000, 1)) && "Audio recording, 1 s.m4a".equals(BubbleChat.audioName(200, 1)));
        check("Rechnung März.pdf".equals(BubbleChat.fileName("Rechnung März.pdf", 1)) && "File".equals(BubbleChat.fileName(null, 1)) && "File (3)".equals(BubbleChat.fileName("  ", 3)));
        check("b_c.txt".equals(BubbleChat.fileName("a/b\u0001c.txt", 1)) && "passwd".equals(BubbleChat.fileName("../../etc/passwd", 1)) && "b".equals(BubbleChat.fileName("a\\b", 1))
                && "File".equals(BubbleChat.fileName("x/..", 1)));
        String longName = BubbleChat.fileName("x".repeat(300) + ".pdf", 1);
        check(longName.length() == 120 && longName.endsWith(".pdf"));
        check("0:07".equals(BubbleChat.clock(7_400)) && "12:30".equals(BubbleChat.clock(750_000)) && "0:00".equals(BubbleChat.clock(-5)));

        // the pieces: files.uploadChunk frames of CHUNK bytes, the last one final; the id in the PC's form
        check(TodoPost.chunks(0) == 1 && TodoPost.chunks(1) == 1 && TodoPost.chunks(TodoPost.CHUNK) == 1 && TodoPost.chunks(TodoPost.CHUNK + 1L) == 2 && TodoPost.chunks(TodoPost.FILE_MAX_BYTES) == 50);
        String uploadId = TodoPost.uploadId();
        check(uploadId.matches("up_[0-9a-z]{8,40}") && !uploadId.equals(TodoPost.uploadId()));
        Map<String, Object> first = TodoPost.chunk(uploadId, 0, new byte[] {1, 2, 3, 4}, 4, false, audio.name, audio.mime);
        check(first.keySet().equals(new java.util.LinkedHashSet<>(Arrays.asList("uploadId", "index", "dataBase64", "name", "mime"))));
        check(uploadId.equals(first.get("uploadId")) && Integer.valueOf(0).equals(first.get("index")) && "audio/mp4".equals(first.get("mime")) && audio.name.equals(first.get("name")));
        Map<String, Object> last = TodoPost.chunk(uploadId, 1, new byte[] {9, 8, 7, 6}, 2, true, audio.name, audio.mime);
        check(Boolean.TRUE.equals(last.get("final")) && Arrays.equals(Base64.getDecoder().decode((String) last.get("dataBase64")), new byte[] {9, 8}));
        check("".equals(TodoPost.chunk(uploadId, 0, new byte[1], 0, true, file.name, file.mime).get("dataBase64"))); // an empty file: one empty final piece
        // the recording is sent as sound: its frame names no language, no transcription, no text
        check(!first.containsKey("language") && !first.containsKey("transcribe") && !first.containsKey("text"));

        // Send: the words, the shots, then the files – one tasks.addLine, in that order (the files on its first to-do)
        List<String[]> files = new ArrayList<>();
        files.add(new String[] {"f_shot", BubbleChat.shotName(1)});
        files.add(new String[] {"f_audio", audio.name});
        files.add(new String[] {"f_doc", file.name});
        Map<String, Object> line = BubbleChat.addLine("", "cid", files);
        check(line.get("attachments").equals(Arrays.asList(map("fileId", "f_shot", "name", BubbleChat.shotName(1)),
                map("fileId", "f_audio", "name", "Audio recording, 12 s.m4a"), map("fileId", "f_doc", "name", "Rechnung März.pdf"))));
        check("".equals(line.get("text")) && !line.containsKey("silent") && !line.containsKey("conversationId")); // files alone make a to-do too
    }

    /** The panel's wiring, read from the sources: head, composer and attach menu, closing and hiding, audio never heard by a recognizer, Send while dictating or recording. */
    private static void panelWiring(String button, String note, String pick, String manifest) throws Exception {
        String panel = button.substring(button.indexOf("private LinearLayout makePanel()"), button.indexOf("private ImageView icon("));
        // one composer as in the app's chat: the text, under it screenshot, photo and attach side by side, mic and send at the right; the menu above it
        String[] order = { "R.drawable.ic_todo_up", "R.drawable.ic_todo_settings", "R.drawable.ic_todo_call", "R.drawable.ic_stat_autark", "menu = makeMenu()",
                "composer.addView(editorSlot", "R.drawable.ic_todo_screen", "R.drawable.ic_todo_camera", "R.drawable.ic_todo_attach", "R.drawable.ic_todo_mic", "R.drawable.ic_todo_send",
                "composer.addView(input", "view.addView(composer" };
        for (int at = 0, from = -1; at < order.length; at++) {
            int found = panel.indexOf(order[at]);
            check(found > from && panel.indexOf(order[at], found + 1) < 0, "the panel's order: " + order[at]);
            from = found;
        }
        check(panel.contains("shoot()") && panel.contains("this::cameraTapped") && button.contains("        showMenu(false);\n        takePhoto();"));
        // 18.12.2026: on Android 10 the screenshot button stands there grey, and its tap says what is missing; "busy" never turns it bright again
        check(panel.contains("\n        input.addView(page);") && panel.contains("if (Build.VERSION.SDK_INT < 30) page.setImageAlpha("), "the screenshot button is there on every Android");
        String tap = button.substring(button.indexOf("private void shoot()"));
        check(tap.indexOf("if (Build.VERSION.SDK_INT < 30) { say(ShotFail.of(ShotFail.Why.OLD_ANDROID).say()); return; }") > 0
                && tap.indexOf("OLD_ANDROID") < tap.indexOf("busy || shooting"), "its tap says that Android 11 is needed");
        check(panel.contains("toggleQuick(true)") && !button.contains("ic_todo_plus"));
        check(!panel.contains("Color.argb(40, 255, 255, 255)"), "no box inside the panel's box");
        // Stanislaus, 20.12.2026: the turning Autark mark closes the small window only – the dot stays, also over the Autark app;
        // hiding it is a drop on the red target at the bottom (no settings row any more – his word of 18.12 is replaced)
        check(panel.contains("\"Collapse\", () -> fold())"));
        String collapse = button.substring(button.indexOf("private void collapse()"), button.indexOf("private void say("));
        check(!collapse.substring(0, collapse.indexOf("\n    }\n")).contains("HIDDEN") && !collapse.substring(0, collapse.indexOf("\n    }\n")).contains("hide("));
        String rows = button.substring(button.indexOf("private void renderSettings()"), button.indexOf("private void togglePhoneAudio()"));
        check(!rows.contains("Hide bubble") && button.contains("place.edit().putBoolean(HIDDEN, true).apply();") && button.contains("TodoPlace.overBin(") && button.contains("new DropBin("));
        // a picture that did not come: its reason is said and kept for the PC's log, never only "failed"
        String shoot = button.substring(button.indexOf("private void shoot()"), button.indexOf("private Bitmap small("));
        check(shoot.contains("PickTarget target = new PickTarget();") && shoot.indexOf("new PickTarget()") < shoot.indexOf("sendCapture.execute(")
                && shoot.contains("BubblePick.pasted(service, name, \"image/jpeg\", jpeg)") && shoot.contains("joinTaken(file, target);")
                && shoot.contains("target.session == lockSession") && !shoot.contains("post.add("),
                "manual screenshots enter the same durable scoped draft as files; only the automatic page stays transient");
        check(shoot.contains("shotFailed(why); say(why.say());") && shoot.contains("catch (ShotFail error)") && button.contains("report(company, \"shot.failed\", Json.map(\"reason\", fail.log()"));
        check(!button.contains("No safe screenshot"));
        String menu = button.substring(button.indexOf("private LinearLayout makeMenu()"), button.indexOf("private ImageView menuItem("));
        check(!menu.contains("this::shoot") && !menu.contains("this::takePhoto")
                && menu.contains("recordAudio()") && menu.contains("this::showFiles") && menu.contains("this::pasteHere"));
        // Stanislaus, 22.12.2026: pictures and files are chosen in the panel; Android's own picker only where the build may list no files
        check(menu.contains("fillShelf(BubbleShelf.PICTURES)") && button.contains("if (BubbleMedia.SHEET.equals(BubbleFiles.access(service))) { showMenu(false); pickFiles(); }"));
        check(button.contains("if (window == null || !window.hasWindowFocus()) { pastePicture(); return; }"));
        String pasted = button.substring(button.indexOf("private void pastePicture()"), button.indexOf("private void picked("));
        check(button.contains("kept.commitPick(currentText()") && button.contains("outbox.pick(one.file)")
                && button.contains("home.picks(outbox, company(), openRow, locked())")
                && button.contains("!item.fits(to, locked(), lockSession)"));
        check(button.contains("if (!visiblePick(item)) continue;") && button.contains("busy || !visiblePick(item)")
                && button.contains("home.park(item);") && button.contains("target.resume()")
                && button.contains("enter(row, place);") && button.contains("rowChoice != choice"));
        check(pasted.contains("pick(BubblePick::clipboard)") && pasted.contains("picked(got, problem, target)") && pasted.contains("epoch != draftEpoch"));
        // audio is sent as audio: neither the recorder nor its path in the button transcribes
        String audio = button.substring(button.indexOf("private void recordAudio()"), button.indexOf("/** Open the draft without"));
        check(audio.contains("new AudioNote(service, sound,") && audio.contains("attach(take.parts);"));
        String kept = button.substring(button.indexOf("private boolean attach(List<BubbleSound.Kept>"), button.indexOf("/** Runs once the draft as it is now"));
        check(kept.contains("item = new TodoPost.Item(TodoPost.Item.AUDIO, path,") && kept.contains("post.keep(item);") && kept.contains("if (there) continue;")); // one recording is never two chips
        check(!audio.contains("new Dictation(") && !audio.contains("voice.transcribe") && !audio.contains("hearing()") && !audio.contains("SpokenAudio.transcribe"));
        check(!note.contains("voice.transcribe") && !note.contains("Dictation") && !note.contains("hearing") && note.contains("setAudioSource(source())") && note.contains("call.open(KeepAlive.callLive(), inCallMode()) ? MediaRecorder.AudioSource.VOICE_RECOGNITION : MediaRecorder.AudioSource.MIC")
                && note.contains("mode == AudioManager.MODE_IN_COMMUNICATION || mode == AudioManager.MODE_IN_CALL") && note.contains("checkSelfPermission(Manifest.permission.RECORD_AUDIO)"));
        String poll = part(note, "int level() {", "\n    }"), stop = part(note, "Take stop() {", "\n    }");
        check(audio.contains("note.level();") && poll.contains("call.turn(KeepAlive.callLive(), SystemClock.elapsedRealtime(), this::inCallMode)) turn();"));
        check(stop.contains("sample();") && !stop.contains("level();") && !stop.contains("turn();"), "final stop never reopens the microphone");
        check(part(note, "private void turn() {", "\n    }").contains("close();\n        if (earlier >= TAKE_MAX_MS || !start()) full.run();")
                && audio.contains("new AudioNote(service, sound, () -> stopAudio(true))"), "even a failed switch keeps the earlier parts");
        // a call in which nobody speaks for a while has lost Android's call mode; a dictation of the page is no call
        check(source("app/src/main/java/com/teydralab/autark/android/KeepAlive.java").contains("callLive() { return nativeCall || (pageVoice && \"call\".equals(pageKind)); }"));
        String outbox = source("app/src/main/java/com/teydralab/autark/android/phoneuse/Outbox.java");
        String upload = outbox.substring(outbox.indexOf("static String store(Wire wire, InputStream in,"), outbox.indexOf("static String store(Wire wire, byte[] bytes,"));
        check(upload.contains("\"files.uploadChunk\"") && upload.contains("TodoPost.chunk(uploadId, index, piece, length, index == count - 1, name, mime)") && !upload.contains("voice.transcribe"));
        // the files go with the words into the same task's entry (and with a call's shots, through the same uploader), and go from the phone once sent
        check(button.contains("parts.add(new Outbox.Part(item.name, item.mime, item.here() ? new File(item.path) : null, pc != null && shares ? item.onPc() : null));")
                );
        String sent = button.substring(button.indexOf("private void draftSent()"), button.indexOf("private void call()"));
        check(sent.contains("new File(item.path).delete()") && sent.indexOf("new File(item.path).delete()") < sent.indexOf("post.clear()"));
        // Send while audio records attaches it first; Send while dictating still waits for the words
        String sendTap = button.substring(button.indexOf("private void submit()"), button.indexOf("private void submit(UseLink pc, String"));
        check(sendTap.indexOf("stopAudio(true)") < sendTap.indexOf("captureAtSend()") && sendTap.contains("post.bare()") && sendTap.contains("sendAfter = picture;"));
        check(button.contains("(words.isEmpty() && post.bare())")); // nothing goes out only when no words and no file (a kept recording is a file of the draft)
        // Dictation, listening for a name and collapsing still attach; a call behind this same panel need not.
        check(button.substring(button.indexOf("private void dictate()"), button.indexOf("private void finishDictation()")).contains("stopAudio(true)"));
        check(button.substring(button.indexOf("private void collapse()"), button.indexOf("private void say(")).contains("stopAudio(true)"));
        check(part(button, "private void listenForCall(", "\n    }").contains("stopAudio(true)"));
        String call = part(button, "private void startCall(", "\n    }");
        check(audio.contains("recordingTarget = new PickTarget()") && call.contains("!behind || look != Look.PANEL || link != UseLink.linked()")
                && call.contains("!recordingTarget.current() || !home.maySubmit(link.origin()))) stopAudio(true);")
                && call.indexOf("stopAudio(true);") == call.lastIndexOf("stopAudio(true);"));
        check(call.contains("else callInApp();") && part(button, "private void callInApp()", "\n    }").contains("collapse();"));
        // the hold stays the quick task (Felix' fix, task_sxq1nz2b): it records with Dictation and takes the page on release
        String hold = button.substring(button.indexOf(" holdStart() {"), button.indexOf("void holdRelease()"));
        check(hold.contains("look != Look.DOT") && !hold.contains("AudioNote") && !hold.contains("BubblePick"));
        // the photo and the files come through the invisible activity, which phone use passes over like the typing window
        check(button.contains("pick(BubblePick::photo)") && button.contains("pick(BubblePick::files)") && button.contains("BubblePick.Done done = pickResult();") && button.contains("picker.pick(service, dp(THUMB_DP), done)"));
        check(pick.contains("at.width = SIZE;") && pick.contains("Intent.ACTION_OPEN_DOCUMENT")
                && pick.contains("ask.add(Manifest.permission.CAMERA)") && pick.contains("requestPermissions(rights, ASK)") && pick.contains("TodoPost.FILE_MAX_BYTES"));
        // Stanislaus 20.12.2026: the camera is the bubble's own preview, never the camera app; the mark records while it is open
        check(!pick.contains("ACTION_IMAGE_CAPTURE") && !button.contains("ACTION_IMAGE_CAPTURE") && button.contains("new BubbleCamera(service, windows, dp(THUMB_DP), cameraListener())"));
        String fold = button.substring(button.indexOf("private void fold() {"), button.indexOf("private void collapse()"));
        // Stanislaus, 22.12.2026: the camera button is the shutter now, so the mark closes the panel and the camera with it, a running video kept
        check(!fold.contains("camera.press();") && fold.indexOf("closeCamera();") >= 0 && fold.indexOf("closeCamera();") < fold.indexOf("window.fold(closeIcon,"));
        check(button.substring(button.indexOf("private void collapse()"), button.indexOf("private void say(")).contains("closeCamera();"));
        check(manifest.contains("android:name=\".phoneuse.BubblePick\" android:exported=\"false\"") && !manifest.contains("READ_EXTERNAL_STORAGE") && !manifest.contains("READ_MEDIA_"));
    }

    /**
     * The bubble on the locked phone (task_r0y9wcex, stage 3; the owner, 23.12.2026: Send, Keep for me or Off, and Send until he
     * chose). The choice, its words and the note: BubbleLockTest; what waits and goes: OutboxTest.
     */
    private static void lockScreen() {
        check("Hallo (x)".equals(BubbleChat.withNote("Hallo  \n", "(x)")) && "(x)".equals(BubbleChat.withNote(null, "(x)")) && "Hallo".equals(BubbleChat.withNote("Hallo", null)));
        // the task a noted send makes: the note in the text, the frame otherwise the same
        Map<String, Object> line = BubbleChat.addLine(BubbleLock.body("Wie spät?", BubbleLock.noted(null, true), true), "cid", new ArrayList<>());
        check(((String) line.get("text")).equals(BubbleLock.NOTE_TEXT + ": Wie spät?") && line.keySet().equals(new java.util.LinkedHashSet<>(Arrays.asList("text", "clientId", "from"))));
        check("Wie spät?".equals(BubbleChat.addLine(BubbleLock.body("Wie spät?", BubbleLock.noted(null, false), true), "cid", new ArrayList<>()).get("text")));
        check(Arrays.equals(BubbleLock.ORDER, new String[] {"send", "keep", "off"}));
        // S9 check 27.11.2026: the row fits the 264 dp panel (its › cut off with the long label) – every row short
        for (String value : BubbleLock.ORDER) check(BubbleLock.row(value).length() <= 30);
        check(!BubbleLock.readable(true) && BubbleLock.readable(false)); // a locked phone shows no message words
    }

    /** task_r0y9wcex, stage 2: the quick area's choice from chats.list and messages.list, without a device. */
    private static void quickArea() {
        List<Object> list = Arrays.asList(
                map("id", "ch_old", "title", "Rechnungen", "importantUnread", 1.0, "lastMessageAt", 100.0, "lastPreview", map("authorId", "ag_a", "text", "alt", "at", 100.0)),
                map("id", "ch_none", "title", "Ruhig", "unread", 4.0, "lastMessageAt", 900.0),
                map("id", "ch_new", "title", "Felix", "importantUnread", 2.0, "lastMessageAt", 500.0, "lastPreview", map("authorId", "ag_f", "text", "neu", "at", 800.0)),
                map("id", "ch_arch", "title", "Archiv", "importantUnread", 3.0, "archivedAt", 5.0, "lastMessageAt", 999.0),
                map("id", "ch_mid", "title", "", "importantUnread", 1.0, "lastMessageAt", 300.0),
                map("id", "ch_low", "title", "Lena", "importantUnread", 1.0, "lastMessageAt", 50.0),
                "kaputt", map("title", "ohne id", "importantUnread", 1.0));
        List<BubbleQuick.Chat> chats = BubbleQuick.chats(list);
        // only chats with important unread lines, not archived, newest first (the preview's time counts), at most MAX
        check(chats.size() == BubbleQuick.MAX && "ch_new".equals(chats.get(0).id) && "ch_mid".equals(chats.get(1).id) && "ch_old".equals(chats.get(2).id));
        check(chats.get(0).important == 2 && "Felix".equals(chats.get(0).title) && "neu".equals(chats.get(0).preview));
        check(BubbleQuick.count(list) == 6); // every chat's important unread lines (1 + 2 + 1 + 1 + 1), the archived one's not
        check(BubbleQuick.chats(null).isEmpty() && BubbleQuick.chats(map("x", 1)).isEmpty() && BubbleQuick.count("x") == 0);
        // the newest important line someone else wrote: not the person's own, no silent, status or streaming line
        List<Object> messages = Arrays.asList(
                map("seq", 10.0, "priority", "important", "authorKind", "agent", "kind", "text", "state", "final", "silent", false, "body", "Älter **wichtig**"),
                map("seq", 12.0, "priority", "important", "authorKind", "agent", "kind", "text", "state", "final", "silent", false, "body", "Neuer: [Bericht](https://x.y) ist da"),
                map("seq", 13.0, "priority", "important", "authorKind", "human", "kind", "text", "state", "final", "body", "meins"),
                map("seq", 14.0, "priority", "important", "authorKind", "agent", "kind", "status", "state", "final", "body", "Status"),
                map("seq", 15.0, "priority", "important", "authorKind", "agent", "kind", "text", "state", "streaming", "body", "schreibt"),
                map("seq", 16.0, "priority", "normal", "authorKind", "agent", "kind", "text", "state", "final", "body", "normal"),
                map("seq", 17.0, "priority", "important", "authorKind", "agent", "kind", "text", "state", "final", "silent", true, "body", "leise"),
                map("seq", 18.0, "priority", "important", "authorKind", "agent", "kind", "text", "state", "final", "silent", false, "meta", map("finished", true), "body", "✅ Erledigt"));
        check("Neuer: [Bericht](https://x.y) ist da".equals(BubbleQuick.newest(messages)) && BubbleQuick.newest(Arrays.asList(messages.get(5))) == null && BubbleQuick.newest(null) == null);
        // one line: no Markdown, no code blocks, no line breaks, cut at LINE_MAX
        check("Neuer: Bericht ist da".equals(BubbleQuick.line(BubbleQuick.newest(messages))));
        check("Titel Punkt eins fett".equals(BubbleQuick.line("# Titel\n- Punkt eins\n\n**fett**")));
        check("Vorher nachher".equals(BubbleQuick.line("Vorher\n```ui\n{\"type\":\"table\"}\n```\nnachher")) && "".equals(BubbleQuick.line(null)));
        String longLine = BubbleQuick.line("wort ".repeat(100));
        check(longLine.length() == BubbleQuick.LINE_MAX && longLine.endsWith("…"));
        // the row under the chat's title: the words; without words the preview; without both nothing
        check("Neuer: Bericht ist da".equals(BubbleQuick.words(chats.get(0), BubbleQuick.newest(messages))));
        check("neu".equals(BubbleQuick.words(chats.get(0), null)) && BubbleQuick.words(new BubbleQuick.Chat("c", "Ruhig", 1, 0, null), null).isEmpty());
        // the places a tap opens are the phone UI's own
        check("#/chat/ch_new".equals(com.teydralab.autark.android.PhoneRoutes.chat("ch_new")) && com.teydralab.autark.android.PhoneRoutes.chat("a b") == null);
    }

    /** The quick area's and the lock screen's wiring, read from the sources. */
    private static void controlWiring(String button, String settings, String manifest) throws Exception {
        // the bubble goes on the lock screen unless the choice lets it stay; the broadcasts and the setting's change re-check
        check(button.contains("BubbleLock.shows(lockChoiceNow(), locked)") && button.contains("Intent.ACTION_SCREEN_OFF") && button.contains("Intent.ACTION_USER_PRESENT")
                && button.contains("keyguard.isKeyguardLocked()") && button.contains("!PhoneReport.lit(service)") && button.contains("registerOnSharedPreferenceChangeListener(lockChoice)")
                && button.contains("unregisterReceiver(lockChanged)") && button.contains("unregisterOnSharedPreferenceChangeListener(lockChoice)"));
        // "Unlocked" comes from Android's System UI, not from the system itself: a receiver that is not exported never hears it, and
        // the bubble stayed away after every unlock on Android 13 and newer (emulators with 13 and 16, 22.12.2026).
        check(button.contains("service.registerReceiver(lockChanged, filter, Context.RECEIVER_EXPORTED);") && !button.contains("lockChanged, filter, Context.RECEIVER_NOT_EXPORTED"));
        // what becomes of it is decided when the person sends (panel and hold) and stays with the entry; the note goes in front as it leaves
        String put = button.substring(button.indexOf("private Outbox.Entry put("), button.indexOf("private void sendOutbox()"));
        check(put.contains("if (marks == null) throw new Failed(") && put.indexOf("if (marks == null)") < put.indexOf("for (String mark : marks)") && put.indexOf("for (String mark : marks)") < put.indexOf("outbox.putAll(")
                && !put.contains("BubbleLock.body(") && source("app/src/main/java/com/teydralab/autark/android/phoneuse/Outbox.java").contains("BubbleLock.body(")
                && put.contains("body = BubbleChat.withNote(body, NO_SHOT_NOTE);") && button.contains("NO_SHOT_NOTE = \"(Sent from the bubble on Android 10 or older")); // Android 8–10: on the words' line
        check(button.split("boolean wasLocked = locked\\(\\);", -1).length == 3 + 1); // the hold, openRoute and the use bubble's line
        String call = button.substring(button.indexOf("private void call()"), button.indexOf("private void openApp()"));
        check(call.contains("if (locked()) {") && call.indexOf("if (locked()) {") < call.indexOf("whenOpen(") && call.indexOf("whenOpen(") < call.indexOf("PhoneRoutes.call(headId)")); // it starts once the phone is unlocked
        // the quick area: its own thread, only the phone's chat calls, the words only unlocked, a tap opens the app's place
        String load = button.substring(button.indexOf("private void loadQuick()"), button.indexOf("private void renderQuickLater()"));
        check(load.contains("quickWork.execute(") && load.contains("\"chats.list\"") && load.contains("\"messages.list\"") && load.contains("if (readable)")
                && load.contains("BubbleLock.readable(locked())") && load.contains("round != quickRound") && !load.contains("messages.send") && !load.contains("work.execute"));
        String render = button.substring(button.indexOf("private void renderQuick()"), button.indexOf("private TextView quickHeading("));
        check(render.contains("if (showingSettings) renderSettings();") && render.indexOf("private void renderSettings()") < render.indexOf("this::cycleLock"));
        // Stanislaus, 20.12.2026: no way into the app from the list or an opened row – a tap opens it here to read and answer
        check(render.contains("BubbleNow.top(row, now, zone)") && render.contains("BubbleNow.body(row),") && render.contains("ROW_LINES, () -> enter(row))") && !render.contains("PhoneRoutes.task(row.id)") && !render.contains("openRoute(\"#/tasks\")") && render.contains("this::cycleLock") && render.contains("!quickReadable"));
        // R27 (#83): the lock-screen row changes in place, no dialog; no Tasks link (PR 864)
        check(!render.contains("quickLink(\"Tasks\"") && render.contains("quickRow(BubbleLock.row(lockChoiceNow()), this::cycleLock, true)") && !render.contains("›"));
        String link = button.substring(button.indexOf("private LinearLayout quickLink("), button.indexOf("private void openRoute("));
        check(link.contains("new LinearLayout.LayoutParams(0, -2, 1)") && link.contains("quickRow(\"›\"") && link.contains("new LinearLayout.LayoutParams(-2, -2)"));
        // S9 check 27.11.2026: the panel is opaque – the home screen showed through behind the buttons and the field
        String panel = button.substring(button.indexOf("private LinearLayout makePanel()"), button.indexOf("private void grow("));
        check(button.contains("PANEL_BG = Color.rgb(") && button.contains("FIELD_BG = Color.rgb(") && panel.contains("background.setColor(PANEL_BG)")
                && button.contains("box.setColor(FIELD_BG)") && !panel.contains("setAlpha(") && !panel.contains("background.setColor(BG)"));
        check(button.contains("R.drawable.ic_todo_up") && button.contains("this::toggleQuick") && button.contains("putExtra(PhoneRoutes.EXTRA, route)"));
        check(button.substring(button.indexOf("private void cycleLock()"), button.indexOf("private ImageView icon(")).contains("if (locked())"));
        // No second way to change the same setting through Android's App info.
        check(!manifest.contains(".phoneuse.BubbleSettings") && !manifest.contains("android.intent.action.APPLICATION_PREFERENCES"));
        check(!settings.contains("extends Activity") && !settings.contains("AlertDialog"));
    }

    /** phone.act press wakeup (27.11.2026, S9 on Android 10 with Always-on Display stayed dark): the activity first, below Android 14 a short wake lock, the error last. */
    private static void wakeWiring(String service, String manifest) {
        String wake = service.substring(service.indexOf("private String wake(UseState.Run step)"), service.indexOf("private void waitInteractive("));
        int activity = wake.indexOf("wakeActivity();");
        int lock = wake.indexOf("wakeByLock(");
        int error = wake.indexOf("Android did not turn the screen on.");
        check(activity >= 0 && lock > activity && error > lock);
        check(wake.contains("!interactive() && Build.VERSION.SDK_INT < 34"));
        check(wake.contains("state.presenting(step) && !(lock != null && lock.given())) hold.keepLit();"), "held lit for the run that shows, but not a phone given to the person (3.1.58)");
        String byLock = service.substring(service.indexOf("private static void wakeByLock("), service.indexOf("private static final long WAKE_ON_MS = 3_000;"));
        check(byLock.contains("SCREEN_BRIGHT_WAKE_LOCK") && byLock.contains("ACQUIRE_CAUSES_WAKEUP") && byLock.contains("ON_AFTER_RELEASE")
                && byLock.contains("on.acquire(WAKE_ON_MS)") && !byLock.contains("on.acquire()"));
        check(manifest.contains("android.permission.WAKE_LOCK"));
        String activityEntry = manifest.substring(manifest.indexOf("android:name=\".phoneuse.WakeActivity\""));
        activityEntry = activityEntry.substring(0, activityEntry.indexOf("/>"));
        check(activityEntry.contains("android:showWhenLocked=\"true\"") && activityEntry.contains("android:turnScreenOn=\"true\""));
    }

    private static Map<String, Object> map(Object... pairs) {
        Map<String, Object> map = new LinkedHashMap<>();
        for (int i = 0; i < pairs.length; i += 2) map.put((String) pairs[i], pairs[i + 1]);
        return map;
    }

    /** The code without its comments (block comments, whole-line and trailing // comments). */
    private static String stripComments(String code) {
        return code.replaceAll("(?s)/\\*.*?\\*/", "").replaceAll("(?m)^\\s*//.*$", "").replaceAll("(?m)\\s//\\s.*$", "");
    }

    private static String source(String path) throws Exception {
        return new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"), path)), StandardCharsets.UTF_8).replace("\r\n", "\n");
    }

    private static void check(boolean value, String what) { assertions++; if (!value) throw new AssertionError(what); }
    private static void check(boolean value) { assertions++; if (!value) throw new AssertionError("Unexpected result " + assertions); }
}

