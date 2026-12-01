// Owns: "Paste picture from clipboard" (task_zz5dc291, 01.12.2026) – a way to a copied picture without the keyboard,
// whose clipboard row Samsung strikes through in some fields. The page's 'clip' {id} (the person's tap on that Plus-menu
// entry) reads Android's current clipboard entry here, on the main thread, at that tap – Android hands only the current
// entry and only to the app in front. The entry's first content:// address is read on a thread of its own, capped like the
// keyboard's picture (KeyboardContent.MAX_BYTES, image types only; a provider that names no type: the bytes tell), and
// answered 'clip' {id, name, mime, data} like the keyboard's 'paste', else 'clip' {id, problem}: "empty", "type", "size"
// or "unreadable" (PastedPicture.clipProblem). One log line per tap says how it went, with the type and size only.
// Never: reads the clipboard without the page's tap, keeps the picture, or logs its content, address or name.
package com.teydralab.autark.android;

import android.content.ClipData;
import android.content.ClipDescription;
import android.content.ClipboardManager;
import android.content.ContentResolver;
import android.content.Context;
import android.net.Uri;
import android.util.Base64;
import android.util.Log;
import java.io.IOException;
import java.io.InputStream;
import java.util.Locale;

public final class ClipPicture {
    /** The answer for request `id`: a picture (name, mime, base64) or a problem. Any thread. */
    interface Reply { void answer(String id, String name, String mime, String base64, String problem); }

    /** The native bubble can keep a draft file without an intermediate base64 copy. Any thread. */
    public interface BytesReply { void answer(String name, String mime, byte[] bytes, String problem); }

    private static final String TAG = "Autark";

    private ClipPicture() {}

    /** Main thread, at the page's tap: the clipboard's picture to `reply`, read on a thread of its own. */
    static void read(Context context, String id, Reply reply) {
        readBytes(context, (name, mime, bytes, problem) -> reply.answer(id, name, mime,
                bytes == null ? null : Base64.encodeToString(bytes, Base64.NO_WRAP), problem));
    }

    /** Read the current clipboard after an explicit paste in a focused activity. */
    public static void readBytes(Context context, BytesReply reply) {
        ClipData clip = null;
        try {
            ClipboardManager clipboard = (ClipboardManager) context.getSystemService(Context.CLIPBOARD_SERVICE);
            if (clipboard != null) clip = clipboard.getPrimaryClip();
        } catch (RuntimeException refused) { Log.w(TAG, "clipboard picture: clipboard refused " + refused.getClass().getSimpleName()); }
        Uri uri = null;
        int items = clip == null ? 0 : clip.getItemCount();
        for (int i = 0; i < items && uri == null; i++) uri = clip.getItemAt(i).getUri();
        ContentResolver resolver = context.getContentResolver();
        String scheme = uri == null ? null : uri.getScheme();
        String mime = null;
        if (uri != null && "content".equals(scheme)) {
            try { mime = named(resolver.getType(uri), clip.getDescription()); }
            catch (RuntimeException refused) { fail(reply, "unreadable", "type refused " + refused.getClass().getSimpleName()); return; }
        }
        String problem = PastedPicture.clipProblem(uri != null, scheme, mime);
        if (problem != null) { fail(reply, problem, "items=" + items + (mime == null ? "" : " type=" + mime)); return; }
        Uri at = uri;
        String type = mime;
        new Thread(() -> deliver(resolver, at, type, reply), "clipboard-picture").start();
    }

    private static void deliver(ContentResolver resolver, Uri uri, String named, BytesReply reply) {
        byte[] bytes;
        try (InputStream in = resolver.openInputStream(uri)) {
            bytes = in == null ? new byte[0] : PastedPicture.readUpTo(in, KeyboardContent.MAX_BYTES);
        } catch (IOException | RuntimeException failed) { fail(reply, "unreadable", failed.getClass().getSimpleName()); return; }
        if (bytes == null) { fail(reply, "size", "over " + KeyboardContent.MAX_BYTES + " bytes"); return; }
        if (bytes.length == 0) { fail(reply, "unreadable", "no bytes"); return; }
        String mime = named != null ? named : PastedPicture.sniff(bytes);
        if (mime == null) { fail(reply, "type", "no image type in its bytes"); return; }
        Log.i(TAG, "clipboard picture: " + mime + " " + bytes.length + " bytes");
        String name = PastedPicture.fileName(KeyboardContent.displayName(resolver, uri), mime, System.currentTimeMillis());
        reply.answer(name, mime, bytes, null);
    }

    /** The image type the provider or the clip names, the first named type when none is an image, or null for none. */
    private static String named(String provider, ClipDescription description) {
        if (PastedPicture.isImage(provider)) return provider.toLowerCase(Locale.ROOT);
        if (description != null) {
            for (int i = 0; i < description.getMimeTypeCount(); i++) if (PastedPicture.isImage(description.getMimeType(i))) return description.getMimeType(i).toLowerCase(Locale.ROOT);
        }
        if (provider != null && !provider.isEmpty() && !provider.contains("*") && !"application/octet-stream".equals(provider)) return provider.toLowerCase(Locale.ROOT);
        return null;
    }

    private static void fail(BytesReply reply, String problem, String why) {
        Log.i(TAG, "clipboard picture: " + problem + " (" + why + ")");
        reply.answer(null, null, null, problem);
    }
}
