// Owns: Google's own photo picker inside the bubble's panel (Android 14+ with its system update; Stanislaus, 20./22.12.2026:
// pictures and videos, older ones too, without leaving the app one is in). Android draws it into this surface and scrolls,
// searches and marks in it; the app needs no permission and sees only what the person taps, which is what Google Play asks of
// an app whose own business is not photos – so the Play build has the whole gallery here too.
// Never: a list or a small picture of its own (it cannot see the phone's), the draft (BubbleShelf's Hands take what is
// tapped), an Android older than BubbleGallery.access says (the class holds that Android's own types).
package com.teydralab.autark.android.phoneuse;

import android.annotation.TargetApi;
import android.content.Context;
import android.content.res.Configuration;
import android.net.Uri;
import android.view.SurfaceView;
import android.widget.photopicker.EmbeddedPhotoPickerClient;
import android.widget.photopicker.EmbeddedPhotoPickerFeatureInfo;
import android.widget.photopicker.EmbeddedPhotoPickerProviderFactory;
import android.widget.photopicker.EmbeddedPhotoPickerSession;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.function.Predicate;

@TargetApi(36)
final class SystemGallery extends SurfaceView {
    interface Hands {
        /** Tapped or tapped again: into the draft or out of it. */
        void taken(List<Uri> uris, boolean in);
        /** The picker's own Done. */
        void done();
        /** It did not open. */
        void failed();
    }

    private final Hands hands;
    private final int most;
    private final List<Uri> before;
    /** What stands marked in the picker. */
    private final Set<Uri> marked = new HashSet<>();
    private EmbeddedPhotoPickerSession session;
    private boolean asked, closed;

    /** `context` is the panel's window; `before`: what the draft has from it already, at most `most` together. */
    SystemGallery(Context context, int most, List<Uri> before, Hands hands) {
        super(context);
        this.hands = hands;
        this.most = Math.max(1, most);
        this.before = before;
        marked.addAll(before);
        setZOrderOnTop(true); // it takes its touches itself
    }

    @Override protected void onLayout(boolean changed, int left, int top, int right, int bottom) {
        super.onLayout(changed, left, top, right, bottom);
        int width = right - left, height = bottom - top;
        if (closed || width <= 0 || height <= 0) return;
        if (session != null) { if (changed) session.notifyResized(width, height); return; }
        if (!asked) { asked = true; post(this::open); }
    }

    @SuppressWarnings("deprecation") // the picker takes the older token
    private void open() {
        if (closed || !isAttachedToWindow() || getHostToken() == null || getDisplay() == null) { fail(); return; }
        try {
            EmbeddedPhotoPickerFeatureInfo wishes = new EmbeddedPhotoPickerFeatureInfo.Builder()
                    .setMimeTypes(Arrays.asList("image/*", "video/*")).setMaxSelectionLimit(most).setPreSelectedUris(before)
                    .setThemeNightMode(Configuration.UI_MODE_NIGHT_YES).build(); // the panel is dark
            EmbeddedPhotoPickerProviderFactory.create(getContext())
                    .openSession(getHostToken(), getDisplay().getDisplayId(), getWidth(), getHeight(), wishes, getContext().getMainExecutor(), client);
        } catch (RuntimeException refused) {
            android.util.Log.w("autark", "system gallery refused: " + refused.getClass().getSimpleName());
            fail();
        }
    }

    private void fail() {
        if (closed) return;
        close();
        hands.failed();
    }

    private final EmbeddedPhotoPickerClient client = new EmbeddedPhotoPickerClient() {
        @Override public void onSessionOpened(EmbeddedPhotoPickerSession opened) {
            if (closed) { opened.close(); return; }
            session = opened;
            setChildSurfacePackage(opened.getSurfacePackage());
            opened.notifyPhotoPickerExpanded(true); // whole: it scrolls and has its albums and its search
        }

        @Override public void onSessionError(Throwable error) {
            android.util.Log.w("autark", "system gallery ended: " + error.getClass().getSimpleName());
            fail();
        }

        @Override public void onUriPermissionGranted(List<Uri> uris) { if (!closed) { marked.addAll(uris); hands.taken(uris, true); } }
        @Override public void onUriPermissionRevoked(List<Uri> uris) { if (!closed) { marked.removeAll(uris); hands.taken(uris, false); } }
        @Override public void onSelectionComplete() { if (!closed) hands.done(); }
    };

    /** What the draft did not take, or what was taken out there, loses its mark here too. */
    void keep(Predicate<Uri> in) {
        List<Uri> gone = new ArrayList<>();
        for (Uri uri : marked) if (!in.test(uri)) gone.add(uri);
        if (gone.isEmpty() || session == null) return;
        marked.removeAll(gone);
        session.requestRevokeUriPermission(gone);
    }

    void close() {
        closed = true;
        EmbeddedPhotoPickerSession open = session;
        session = null;
        if (open == null) return;
        try { open.close(); } catch (RuntimeException gone) { /* its service ended before */ }
    }

    @Override protected void onDetachedFromWindow() {
        close();
        super.onDetachedFromWindow();
    }
}
