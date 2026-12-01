// Owns: task_zz5dc291 ("Paste picture from clipboard"): PastedPicture's clipboard rules run here – why an entry is no
// picture, the capped read, the type the bytes show – and the wiring is read from the sources: the page's 'clip' {id}
// goes to ClipPicture on the main thread, the bytes are read on a thread of its own with the keyboard's cap, the answer is
// 'clip' with the id, 'status' says clip:true, and the log line carries no address, name or content.
// Never: a device test (Android's clipboard and a real copied picture are checked on the phone).
package com.teydralab.autark.android;

import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;

public final class ClipPictureTest {
    private static int assertions;

    public static void main(String[] args) throws Exception {
        equal("empty", PastedPicture.clipProblem(false, null, null));
        equal("unreadable", PastedPicture.clipProblem(true, "file", "image/png"));
        equal("type", PastedPicture.clipProblem(true, "content", "application/pdf"));
        equal(null, PastedPicture.clipProblem(true, "content", "image/png"));
        equal(null, PastedPicture.clipProblem(true, "content", null));

        byte[] small = { 1, 2, 3, 4, 5 };
        check(java.util.Arrays.equals(small, PastedPicture.readUpTo(new ByteArrayInputStream(small), 5)), "up to the cap: all bytes");
        check(PastedPicture.readUpTo(new ByteArrayInputStream(small), 4) == null, "over the cap: null");
        check(PastedPicture.readUpTo(new ByteArrayInputStream(new byte[0]), 4).length == 0, "nothing: empty");
        byte[] big = new byte[200 * 1024];
        check(PastedPicture.readUpTo(new ByteArrayInputStream(big), big.length).length == big.length, "several buffers");
        check(PastedPicture.readUpTo(new ByteArrayInputStream(big), big.length - 1) == null, "one byte over across buffers");

        equal("image/png", PastedPicture.sniff(new byte[] { (byte) 0x89, 'P', 'N', 'G', 13, 10 }));
        equal("image/jpeg", PastedPicture.sniff(new byte[] { (byte) 0xff, (byte) 0xd8, (byte) 0xff, (byte) 0xe0 }));
        equal("image/gif", PastedPicture.sniff("GIF89a".getBytes(StandardCharsets.US_ASCII)));
        equal("image/webp", PastedPicture.sniff("RIFF0000WEBPVP8 ".getBytes(StandardCharsets.US_ASCII)));
        equal(null, PastedPicture.sniff("RIFF0000WAVEfmt ".getBytes(StandardCharsets.US_ASCII)));
        equal(null, PastedPicture.sniff("%PDF-1.7".getBytes(StandardCharsets.US_ASCII)));
        equal(null, PastedPicture.sniff(new byte[] { (byte) 0x89 }));

        String clip = source("ClipPicture.java");
        check(clip.contains("clipboard.getPrimaryClip()"), "the clipboard's current entry");
        check(clip.contains("new Thread(() -> deliver(") && clip.contains("PastedPicture.readUpTo(in, KeyboardContent.MAX_BYTES)"), "read off the main thread with the keyboard's cap");
        check(clip.contains("PastedPicture.clipProblem(uri != null, scheme, mime)") && clip.contains("PastedPicture.sniff(bytes)"), "the rules decide");
        for (String line : clip.split("\n")) if (line.contains("Log.")) check(!line.contains("uri") && !line.contains("name") && !line.contains("Base64"), "a log line without address, name or content: " + line.trim());
        String picker = source("phoneuse/BubblePick.java");
        check(picker.contains("onWindowFocusChanged(boolean focused)") && picker.contains("!focused || done == null || action != Action.CLIPBOARD")
                && picker.contains("ClipPicture.readBytes") && picker.contains("new Got(TodoPost.Item.FILE"), "explicit native paste uses the same reader and fills the bubble draft");
        String port = source("NativePort.java");
        check(port.contains("case \"clip\": { String id = text(in, \"id\"); if (id != null) ClipPicture.read(activity, id, this::clip); break; }"), "the page's tap reaches ClipPicture");
        check(port.contains("new JSONObject().put(\"t\", \"clip\").put(\"id\", id)"), "answered as 'clip' with the id");
        check(port.contains(".put(\"clip\", true)"), "'status' says clip:true");
        System.out.println(assertions + " clipboard picture assertions passed.");
    }

    private static String source(String name) throws Exception {
        return new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"), "app/src/main/java/com/teydralab/autark/android", name)), StandardCharsets.UTF_8);
    }

    private static void equal(Object expected, Object actual) {
        assertions++;
        if (expected == null ? actual != null : !expected.equals(actual)) throw new AssertionError("expected " + expected + " but got " + actual);
    }

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }
}
