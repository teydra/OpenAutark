// Owns: a plan's sign-in confirmed in this phone's browser (task 2.1.110): the page's 'signin' {id, url, port, path, state, open}
// – listen for the browser's answer (relay/SignInReturn), then open the provider's page as a tab over the app, in the
// person's own browser, where they are signed in – and, once they confirmed, the app in front again and 'signin.back' {id,
// query, pc?} to the page, sent again to every new page until it says 'signin.done' {id} (a reload or a killed renderer in
// between loses nothing). `pc`: the PC the page rode when it asked – the CLI waits there. 'signin' with open: false only
// listens again (the page came back). What did not work is said once: 'signin.back' {id, error: 'listen'|'open'}. Without a `port`
// (Kimi Code, Grok Build: the PC hears of the confirmation itself) it only opens the page, and 'signin.done' ends the tab.
// Never: the answer in a log or a file, an answer for another company's page, or one kept longer than KEEP_MS. Main thread.
package com.teydralab.autark.android;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import com.teydralab.autark.android.relay.SignInReturn;
import java.io.IOException;
import java.util.function.Consumer;
import org.json.JSONException;
import org.json.JSONObject;

final class PhoneSignIn {
    /** As long as the PC keeps its CLI waiting (runtime/accounts/sign-in.ts). */
    static final long KEEP_MS = 15 * 60_000L;
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static final Runnable LATE = PhoneSignIn::end;
    /** The one sign-in of this process: it outlives a recreated activity and a new page. */
    private static PhoneSignIn running;
    private static String pageOrigin;
    private static Consumer<JSONObject> page;

    private final Context app;
    private final String origin, id, state, pc;
    private final int port;
    private SignInReturn listener;
    private JSONObject answer;

    private PhoneSignIn(Context app, String origin, String id, String state, int port, String pc) {
        this.app = app;
        this.origin = origin;
        this.id = id;
        this.state = state;
        this.port = port;
        this.pc = pc;
    }

    /** This company's page has its port: an answer it has not taken yet goes to it (again). */
    static void page(String origin, Consumer<JSONObject> to) {
        pageOrigin = origin;
        page = to;
        tell();
    }

    static void pageGone(Consumer<JSONObject> of) { if (page == of) { page = null; pageOrigin = null; } }

    /** The page's 'signin'; `pc`: the PC it rides now, or null. */
    static void ask(Activity activity, String origin, String pc, JSONObject in) {
        String id = in.optString("id", ""), url = in.optString("url", ""), state = in.optString("state", "");
        int port = in.optInt("port", 0);
        boolean open = in.optBoolean("open", true);
        Uri address = Uri.parse(url);
        if (origin == null || id.isEmpty() || !"https".equals(address.getScheme())) return;
        if (running != null && running.origin.equals(origin) && running.id.equals(id) && running.state.equals(state) && running.port == port) {
            if (open) running.answer = null; // the person starts over in the browser: the earlier answer is spent
        } else {
            end();
            PhoneSignIn next = new PhoneSignIn(activity.getApplicationContext(), origin, id, state, port, pc);
            if (port != 0) try { next.listener = new SignInReturn(port, in.optString("path", ""), state, back(activity), (query) -> MAIN.post(() -> next.heard(query))); }
            catch (IOException | IllegalArgumentException taken) { failed(id, "listen"); return; }
            running = next;
        }
        MAIN.removeCallbacks(LATE);
        MAIN.postDelayed(LATE, KEEP_MS);
        if (open && !show(activity, address)) { end(); failed(id, "open"); return; }
        tell();
    }

    /** The page took the answer, or gave the sign-in up. */
    static void done(String id) {
        if (running == null || !running.id.equals(id)) return;
        PhoneSignIn over = running;
        end();
        if (over.listener == null && !AppNotices.onScreen()) over.toFront(); // signed in while the page's tab is still over the app
    }

    private static void end() {
        MAIN.removeCallbacks(LATE);
        PhoneSignIn over = running;
        running = null;
        if (over != null && over.listener != null) over.listener.close();
    }

    private void heard(String query) {
        if (running != this) return;
        try {
            answer = new JSONObject().put("t", "signin.back").put("id", id).put("query", query);
            if (pc != null) answer.put("pc", pc);
        } catch (JSONException never) { return; }
        toFront();
        tell();
    }

    /** The tab over the app goes and the page is there again. Where Android keeps the app behind (a browser that opened in its
     *  own window), the browser's page has the link back. */
    private void toFront() {
        Intent home = new Intent(app, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        try { app.startActivity(home); } catch (RuntimeException behind) { /* the link on the browser's page */ }
    }

    private static void tell() {
        if (running == null || running.answer == null || page == null || !running.origin.equals(pageOrigin)) return;
        page.accept(running.answer);
    }

    private static void failed(String id, String error) {
        if (page == null) return;
        try { page.accept(new JSONObject().put("t", "signin.back").put("id", id).put("error", error)); } catch (JSONException ignored) { /* never for strings */ }
    }

    /** The provider's page in the person's browser, as a tab over the app (Custom Tabs: the browser's own sign-ins, one tap on ✕ is
     *  the way back). The browser is named, so that a provider's own app never takes the page over: it could not answer. */
    private static boolean show(Activity activity, Uri address) {
        if (!OutsideLink.exact(address)) return false; // no provider signs in on a page of ours
        Intent tab = OutsideLink.view(activity, address).addCategory(Intent.CATEGORY_BROWSABLE);
        Bundle session = new Bundle();
        session.putBinder("android.support.customtabs.extra.SESSION", null); // makes it a Custom Tab without a session
        tab.putExtras(session);
        String browser = browser(activity.getPackageManager());
        if (browser != null) tab.setPackage(browser);
        try { activity.startActivity(tab); return true; }
        catch (ActivityNotFoundException | SecurityException none) { if (browser == null) return false; }
        try { activity.startActivity(tab.setPackage(null)); return true; } catch (ActivityNotFoundException | SecurityException none) { return false; }
    }

    /** The person's default browser, else any (Android names its own chooser when none is set). */
    private static String browser(PackageManager packages) {
        Intent any = new Intent(Intent.ACTION_VIEW, Uri.parse("https://www.example.com/")).addCategory(Intent.CATEGORY_BROWSABLE);
        ResolveInfo chosen = packages.resolveActivity(any, PackageManager.MATCH_DEFAULT_ONLY);
        String first = null;
        for (ResolveInfo one : packages.queryIntentActivities(any, PackageManager.MATCH_ALL)) {
            if (one.activityInfo == null) continue;
            if (chosen != null && chosen.activityInfo != null && one.activityInfo.packageName.equals(chosen.activityInfo.packageName)) return one.activityInfo.packageName;
            if (first == null) first = one.activityInfo.packageName;
        }
        return first;
    }

    /** Opens the app from the browser's page (MainActivity's own web link, without a code to pair with). */
    private static String back(Context context) { return "intent://openautark.com/pair#Intent;scheme=https;package=" + context.getPackageName() + ";end"; }
}
