// Owns: how a web address leaves the app: every ACTION_VIEW for one is made here (PlayWayOutTest holds the callers to it). The
// editions from the website open what they were given. The edition from Google Play asks PlayLinks first, so an address of our
// own never brings a person to a download outside Google Play, whoever wrote the link.
// Never: an app, a file or a settings page (their callers open those), or whether a link may open at all.
package com.teydralab.autark.android;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;

public final class OutsideLink {
    private OutsideLink() {}

    /** The intent that opens this address; its data (getDataString) is what really opens. */
    public static Intent view(Context context, Uri address) {
        if (SelfUpdate.BUILT) return new Intent(Intent.ACTION_VIEW, address);
        PlayLinks.Answer answer = PlayLinks.of(address.toString());
        switch (answer.way) {
            case OTHER: return new Intent(Intent.ACTION_VIEW, Uri.parse(answer.address));
            case APP: return new Intent(Intent.ACTION_VIEW, Uri.parse(answer.address)).setPackage(context.getPackageName());
            case PLAY: return play(context);
            default: return new Intent(Intent.ACTION_VIEW, address);
        }
    }

    /** False where `view` opens something else than this address: a caller that needs exactly this page has nothing to open. */
    static boolean exact(Uri address) { return SelfUpdate.BUILT || PlayLinks.of(address.toString()).way == PlayLinks.Way.SAME; }

    /** Autark's own page in Google Play: in the Play app, or on the web where the phone has none. */
    static Intent play(Context context) {
        String id = context.getPackageName();
        Intent store = new Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=" + id)).setPackage(InstallSource.PLAY_STORE);
        if (store.resolveActivity(context.getPackageManager()) != null) return store;
        return new Intent(Intent.ACTION_VIEW, Uri.parse("https://play.google.com/store/apps/details?id=" + id));
    }

    /** Autark's page in Google Play on the screen; a phone with neither Play nor a browser stays as it is. */
    static void openPlay(Activity activity) {
        try { activity.startActivity(play(activity)); } catch (ActivityNotFoundException none) { /* neither Play nor a browser */ }
    }
}
