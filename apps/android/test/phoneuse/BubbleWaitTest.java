// Owns: host checks, read from the sources, of what 3.4.13 (Sara's emulator run on 0.3.53) changed in the use bubble: (1) a phone.wait
// keeps the bubble – the PC's wait says `waiting` on its state reads, the run that holds the bubble (or none does: the PC's idle
// "done" came first, UseState.holdForWait) renews its time with each read, a question and the lock-screen step-aside are left
// alone, and a plain read (phone.state, a watch) renews nothing; (2) the person's line is the field's whole text at Send; (3) the
// dot's own field says it writes a task. UseStateTest checks who may hold the bubble. Never: a device test.
package com.teydralab.autark.android.phoneuse;

public final class BubbleWaitTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static String source(String path) throws java.io.IOException {
        return new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(System.getProperty("autark.android"), path)), java.nio.charset.StandardCharsets.UTF_8).replace("\r\n", "\n");
    }

    /** The body of the method whose declaration starts with `head` (up to the next closing brace at its indentation). */
    private static String method(String text, String head) {
        int at = text.indexOf(head);
        check(at >= 0, "method present: " + head);
        int end = text.indexOf("\n    }\n", at);
        return text.substring(at, end < 0 ? text.length() : end);
    }

    public static void main(String[] args) throws Exception {
        String dir = "app/src/main/java/com/teydralab/autark/android/phoneuse/";
        String service = source(dir + "UseService.java");
        String bubble = source(dir + "UseBubble.java");
        String button = source(dir + "TodoButton.java");

        // (1) A phone.wait keeps the bubble, and takes it again when no run holds it.
        String read = method(service, "private Map<String, Object> readState(UseState.Run step, Map<String, Object> args, String by) throws UseError {");
        check(read.contains("Boolean.TRUE.equals(args.get(\"waiting\")) && !place && state.holdForWait(step, same -> bubble.stepFrom(by, step, same))) bubble.waiting();"),
                "a wait's state read keeps the holder's bubble, or takes a free one for its run");
        check(!read.contains("ownsBubble(step)) bubble.waiting()"), "no wait goes through ownsBubble: the idle done had cleared it");
        check(service.contains("\"state\".equals(op) ? () -> readState(step, args, by)"), "the read gets the agent's name the bubble shows");
        String waits = method(bubble, "void waiting()");
        check(waits.contains("if (question != null) return;") && waits.contains("view == null || look == Look.DONE) show(Look.ACTIVE);") && waits.contains("rearm();"),
                "waiting renews the time, brings a gone or done bubble back, and leaves an open question as it is");
        check(!waits.contains("setAside") && !waits.contains("render()"), "a wait's read neither undoes the lock-screen step-aside nor redraws a field the person types in");

        // Read composing text directly, including an immediate Enter.
        check(method(bubble, "private void send()").contains("String words = editor.getText().toString().trim();"), "Send reads the whole editor");
        check(bubble.contains("EditorInfo.IME_ACTION_SEND") && !bubble.contains("getOffsetForPosition"), "native reply field with Enter to send");
        check(button.contains("words.setHint(openRow == null ? \"Write a task\" : \"Write a message\");"), "the dot's field is for tasks, an open row's for its chat");

        check(button.contains("if (!locked && line != null && waitingNotice(line.getText())) say(null);")
                && button.contains("HELD.contentEquals(text) || KEPT.contentEquals(text)"),
                "unlock removes just the two waiting notices, not the row or a newer error");
        check(method(button, "private void sayFor(").contains("waitingNotice(text) && !locked()")
                && !button.contains("once the phone is unlocked.\""), "late replies and lingering toasts do not ask for unlock");

        System.out.println("BubbleWaitTest: " + assertions + " assertions passed");
    }
}
