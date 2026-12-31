// Read only the caller's existing avatar file through the authenticated phone link; an avatar is never a URL.
package com.teydralab.autark.android;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.util.Base64;
import com.teydralab.autark.android.phoneuse.UseLink;
import com.teydralab.autark.android.relay.Json;
import java.util.Map;
import java.util.function.Consumer;

final class CallIdentity {
    private static final int MAX_BYTES = 2 * 1024 * 1024;
    final String name, role, mark, file;

    CallIdentity(String name, String role, String mark, String file) {
        this.name = name;
        this.role = role;
        this.mark = mark;
        this.file = file;
    }

    static CallIdentity of(Map<String, Object> call, String fallback) {
        Map<String, Object> caller = map(call.get("caller"));
        String name = line(caller, "name", 100), role = line(caller, "role", 120);
        String mark = line(caller, "mark", 16), file = line(caller, "avatar", 64);
        if (name.isEmpty()) name = fallback;
        // Older PCs already put the name in the legacy English title.
        if (name.endsWith(" calls") && line(caller, "name", 100).isEmpty()) name = name.substring(0, name.length() - 6);
        if (mark.isEmpty()) mark = name.isEmpty() ? "AI" : new String(Character.toChars(name.codePointAt(0)));
        return new CallIdentity(name, role, mark, file.matches("[a-f0-9]{64}") ? file : null);
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> map(Object value) {
        return value instanceof Map ? (Map<String, Object>) value : null;
    }

    private static String line(Map<String, Object> value, String key, int max) {
        String text = value == null ? null : Json.str(value, key);
        if (text == null) return "";
        text = text.trim();
        return text.length() <= max ? text : text.substring(0, max);
    }

    /** The caller's picture over `link`, the ring's own company. */
    void load(UseLink link, Consumer<Bitmap> done) {
        if (file == null || link == null) return;
        link.callAsync("files.read", Json.map("id", file, "maxBytes", MAX_BYTES), new UseLink.Answer() {
            @Override public void result(Object result) {
                Map<String, Object> file = map(result);
                String mime = file == null ? null : Json.str(file, "mime");
                String encoded = file == null ? null : Json.str(file, "dataBase64");
                if (mime == null || !mime.startsWith("image/") || encoded == null || encoded.length() > ((MAX_BYTES + 2) / 3) * 4) return;
                try {
                    byte[] bytes = Base64.decode(encoded, Base64.DEFAULT);
                    BitmapFactory.Options options = new BitmapFactory.Options();
                    options.inJustDecodeBounds = true;
                    BitmapFactory.decodeByteArray(bytes, 0, bytes.length, options);
                    if (options.outWidth < 1 || options.outHeight < 1) return;
                    options.inSampleSize = 1;
                    while (Math.max(options.outWidth, options.outHeight) / options.inSampleSize > 256) options.inSampleSize *= 2;
                    options.inJustDecodeBounds = false;
                    Bitmap avatar = BitmapFactory.decodeByteArray(bytes, 0, bytes.length, options);
                    if (avatar != null) done.accept(avatar);
                } catch (IllegalArgumentException unreadable) { /* initials stay */ }
            }
            @Override public void error(String message) { /* initials stay */ }
        });
    }
}
