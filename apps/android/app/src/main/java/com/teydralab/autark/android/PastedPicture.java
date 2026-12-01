// Owns: the plain rules for a picture the keyboard hands over (KeyboardContent) or the clipboard gives (ClipPicture): the
// field's types with image/* added, what counts as an image type, why a clipboard entry is no picture, the capped read,
// the type the bytes show, and the file name the page gets. Pure Java, so the host tests run it.
// Never: Android classes.
package com.teydralab.autark.android;

import java.util.Locale;

final class PastedPicture {
    private PastedPicture() {}

    /** Named one by one as well as image/*: Samsung's keyboard struck every picture through while only the pattern stood (rc5, S9, 29.11.2026), Gboard takes either. */
    static final String[] IMAGE_TYPES = { "image/*", "image/png", "image/jpeg", "image/gif", "image/webp", "image/heic" };

    /** The field's own types with each image type added once. */
    static String[] withImages(String[] own) {
        java.util.List<String> out = new java.util.ArrayList<>();
        if (own != null) for (String type : own) if (type != null && !out.contains(type)) out.add(type);
        for (String type : IMAGE_TYPES) if (!out.contains(type)) out.add(type);
        return out.toArray(new String[0]);
    }

    /** An image type with its subtype (image/png, image/gif …), not a pattern. */
    static boolean isImage(String mime) {
        return mime != null && mime.toLowerCase(Locale.ROOT).startsWith("image/") && !mime.contains("*");
    }

    /**
     * task_zz5dc291 ("Paste picture from clipboard"): why the clipboard's entry gives no picture before anything is read –
     * "empty" (no entry, or text only), "unreadable" (not a content:// address), "type" (a named type that is not an image);
     * null: read it (an image type, or none named – then the bytes tell, sniff).
     */
    static String clipProblem(boolean hasUri, String scheme, String mime) {
        if (!hasUri) return "empty";
        if (!"content".equals(scheme)) return "unreadable";
        if (mime != null && !isImage(mime)) return "type";
        return null;
    }

    /** The bytes of `in`, at most `max`: null when there are more, an empty array when there are none. */
    static byte[] readUpTo(java.io.InputStream in, int max) throws java.io.IOException {
        java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
        byte[] buffer = new byte[64 * 1024];
        for (int n; (n = in.read(buffer)) > 0; ) {
            if (out.size() + n > max) return null;
            out.write(buffer, 0, n);
        }
        return out.toByteArray();
    }

    /** The image type the first bytes show (PNG, JPEG, GIF, WebP), or null. */
    static String sniff(byte[] bytes) {
        if (bytes == null) return null;
        if (starts(bytes, 0x89, 'P', 'N', 'G')) return "image/png";
        if (starts(bytes, 0xff, 0xd8, 0xff)) return "image/jpeg";
        if (starts(bytes, 'G', 'I', 'F', '8')) return "image/gif";
        if (starts(bytes, 'R', 'I', 'F', 'F') && bytes.length >= 12 && bytes[8] == 'W' && bytes[9] == 'E' && bytes[10] == 'B' && bytes[11] == 'P') return "image/webp";
        return null;
    }

    private static boolean starts(byte[] bytes, int... head) {
        if (bytes.length < head.length) return false;
        for (int i = 0; i < head.length; i++) if ((bytes[i] & 0xff) != head[i]) return false;
        return true;
    }

    /** The name the page gets: the provider's, without a path, else "pasted-<time>.<ext>" from the type. */
    static String fileName(String display, String mime, long now) {
        String name = display == null ? "" : display.replaceAll(".*[/\\\\]", "").replaceAll("[\\x00-\\x1f]", "").trim();
        if (name.length() > 120) name = name.substring(name.length() - 120);
        if (!name.isEmpty() && name.contains(".")) return name;
        String extension = mime.substring(mime.indexOf('/') + 1).replaceAll("\\+.*", "").replaceAll("[^a-z0-9]", "");
        if (extension.equals("jpeg")) extension = "jpg";
        return (name.isEmpty() ? "pasted-" + now : name) + "." + (extension.isEmpty() ? "png" : extension);
    }
}
