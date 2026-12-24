// Owns: the app's WebView as MainActivity uses it – its settings (JavaScript and DOM storage on, no file access, content://
// for the document picker, no mixed content, media without a second tap for a call's voice – B-084 decision 5, the
// AutarkAndroid/<version> (Android <release>; <maker> <model>) user agent, first-party cookies only), pictures the keyboard hands over (KeyboardContent), its navigation (PhoneNavigation), a download link
// the WebView cannot save (Save in the app puts a file on the phone: PhoneDownloads), and wiping one company's origin when the phone forgets it (its web storage
// and gate cookie; other companies' origins stay). Never: a JavaScript interface, debugging in release, or another origin's data.
package com.teydralab.autark.android;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.webkit.CookieManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebStorage;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;
import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.Entrance;
import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Consumer;
import java.util.function.Supplier;

final class PhoneWeb {
    private PhoneWeb() {}

    @SuppressLint("SetJavaScriptEnabled")
    static WebView create(Activity activity, Supplier<String> origin, PhoneNavigation.Host host, KeyboardContent.Sink pictures) {
        WebView web = KeyboardContent.webView(activity, pictures); // a picture from the keyboard's clipboard row lands (FCMWSZNH)
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true); // Android document picker supplies content:// URIs.
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setMediaPlaybackRequiresUserGesture(false); // a call's voice plays without a second tap
        settings.setUserAgentString(settings.getUserAgentString() + " AutarkAndroid/" + UpdateCheck.installedName(activity) + device()
            + (com.teydralab.autark.android.phoneuse.SharedFiles.available(activity) ? " AutarkSharedFiles/1" : "")
            + (com.teydralab.autark.android.shell.FullAccess.available(activity) ? " AutarkFullAccess/1" : "")
            + (com.teydralab.autark.android.code.AgentCode.available(activity) ? " AutarkAgentCode/1" : ""));
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
        WebView.setWebContentsDebuggingEnabled(false);
        web.setWebViewClient(new PhoneNavigation(host));
        web.setDownloadListener((url, agent, disposition, mime, length) ->
            Toast.makeText(activity, "Save in the app puts this file on the phone.", Toast.LENGTH_LONG).show());
        return web;
    }

    /** " (Android 16; samsung SM-S918B)": Chrome's reduced user agent hides the model, a feedback report names it
     *  (ui/feedback/client.ts on the PC reads it). Brackets and semicolons in a maker's name would break the group. */
    static String device() {
        String model = (Build.MANUFACTURER + " " + Build.MODEL).replaceAll("[();]", " ").replaceAll("\\s+", " ").trim();
        String release = Build.VERSION.RELEASE == null ? "" : Build.VERSION.RELEASE.replaceAll("[();\\s]", "");
        return " (Android " + release + (model.isEmpty() ? "" : "; " + model) + ")";
    }

    /** Lets only this WebView through the company's local entrance (the gate cookie on its origin). */
    static void admit(String origin, String gate) {
        CookieManager cookies = CookieManager.getInstance();
        cookies.setCookie(origin, Entrance.GATE_COOKIE + "=" + gate + "; Path=/; HttpOnly; SameSite=Strict");
        cookies.flush();
    }

    /** How long Forget waits at most for the forgotten origin's page to load and empty its storage; past it the wipe counts as
     *  not proven. 2.1.118: a leave from another device arrives seconds after the app was opened, while the WebView is still
     *  cold – 3 s were too short there (Android 14) and the person read that data might be left. */
    static final long WIPE_WAIT_MS = 10_000;
    /** How often Forget asks the page. */
    static final long WIPE_POLL_MS = 100;
    /** The empty page on the forgotten origin where the wipe runs: answered here (forgetPage), never by the entrance or a PC. */
    static final String FORGET_PATH = "/.autark-forget";
    private static final String FORGET_HTML = "<!doctype html><meta charset=utf-8><title>Autark</title>";
    /** The origins whose wipe runs now: only theirs get the empty page (shouldInterceptRequest runs on a WebView thread). */
    private static final Set<String> WIPING = ConcurrentHashMap.newKeySet();
    private static final Handler MAIN = new Handler(Looper.getMainLooper());

    /**
     * task_7h78g0xj (30.11./1.12.2026): WebStorage.deleteOrigin empties only the origin's IndexedDB and file systems (Chromium's
     * AwQuotaManagerBridge::DeleteOriginFramework), not its localStorage – the company's token, drafts, chat state – nor its
     * Cache Storage or service worker, and Android offers no other call for one origin. So a page of that origin empties it:
     * the script runs only in a document of `origin` at FORGET_PATH (an empty page, no company code alive that could write
     * again) and answers 'elsewhere' in any other, 'refused' when the storage did not empty, else 'ok'. localStorage and
     * sessionStorage go at once; the asynchronous rest (IndexedDB, Cache Storage, service worker) sets window.__autarkWipe
     * to true when all of it settled, to 'failed' when a part failed (WIPE_DONE). A deletion blocked by a connection still
     * closing settles: it runs on when that closes, and deleteOrigin follows.
     */
    static String wipeScript(String origin) {
        return "(function(O,P){var w=window;if(location.origin!==O||location.pathname!==P)return 'elsewhere';"
                + "try{localStorage.clear();sessionStorage.clear();if(localStorage.length!==0||sessionStorage.length!==0)return 'refused';}catch(e){return 'refused';}"
                + "w.__autarkWipe=false;var bad=false,jobs=[];"
                + "function settle(p){jobs.push(Promise.resolve(p).then(function(){},function(){bad=true;}));}"
                + "try{Storage.prototype.setItem=function(){};}catch(e){}"
                + "try{var f=indexedDB;"
                + "var del=function(d){return new Promise(function(ok,no){var r=f.deleteDatabase(d);r.onsuccess=r.onblocked=function(){ok();};r.onerror=function(){no();};});};"
                + "settle(Promise.all(['workforce-pwa','autark-hosted'].map(del)));"
                + "if(f.databases)settle(f.databases().then(function(l){return Promise.all(l.map(function(d){return d.name?del(d.name):0;}));}));"
                + "IDBFactory.prototype.open=function(){throw new DOMException('This company was forgotten.','InvalidStateError');};}catch(e){}"
                + "try{settle(caches.keys().then(function(k){return Promise.all(k.map(function(c){return caches.delete(c);}));}));}catch(e){}"
                + "try{settle(navigator.serviceWorker.getRegistrations().then(function(r){return Promise.all(r.map(function(x){return x.unregister();}));}));}catch(e){}"
                + "Promise.all(jobs).then(function(){w.__autarkWipe=bad?'failed':true;});"
                + "return 'ok';})(" + Json.write(origin) + "," + Json.write(FORGET_PATH) + ")";
    }

    /** true once the script's asynchronous part settled, "failed" when a part of it failed. */
    static final String WIPE_DONE = "window.__autarkWipe";

    /**
     * Forget (task_7h78g0xj): `web` leaves whatever it shows – the company's page, an error page, about:blank, another
     * screen – for the empty page on `origin` (answered by forgetPage, so a closed entrance or an unreachable PC changes
     * nothing) and empties the origin's storage there (wipeScript). `done` hears once, on the main thread: true only when
     * the storage emptied and every asynchronous part settled; false when it was refused, failed, the WebView went or
     * WIPE_WAIT_MS passed – the caller then keeps the origin listed and says the deletion is not proven.
     */
    static void wipeOrigin(WebView web, String origin, Consumer<Boolean> done) {
        if (web == null || origin == null || origin.isEmpty()) { done.accept(false); return; }
        String script = wipeScript(origin);
        boolean[] ended = new boolean[1];
        boolean[] marked = new boolean[1]; // the script answered 'ok': from now on the end mark counts
        long began = android.os.SystemClock.elapsedRealtime();
        Consumer<Boolean> once = (wiped) -> {
            if (ended[0]) return;
            ended[0] = true;
            WIPING.remove(origin);
            android.util.Log.i("Autark", "forget: page storage " + (wiped ? "empty" : "not proven empty") + " after " + (android.os.SystemClock.elapsedRealtime() - began) + " ms" + (marked[0] ? "" : ", its page never answered ok"));
            done.accept(wiped);
        };
        WIPING.add(origin);
        MAIN.postDelayed(() -> once.accept(false), WIPE_WAIT_MS); // the main thread's own clock: a WebView off the screen runs no View posts
        Runnable[] tick = new Runnable[1];
        tick[0] = () -> {
            if (ended[0]) return;
            try {
                if (!marked[0]) web.evaluateJavascript(script, (answer) -> {
                    if ("\"ok\"".equals(answer)) marked[0] = true;
                    else if ("\"refused\"".equals(answer)) once.accept(false);
                }); // 'elsewhere' or no answer: the empty page is not there yet – asked again on the next tick
                else web.evaluateJavascript(WIPE_DONE, (state) -> {
                    if ("true".equals(state)) once.accept(true);
                    else if ("\"failed\"".equals(state)) once.accept(false);
                });
            } catch (RuntimeException gone) { once.accept(false); return; }
            MAIN.postDelayed(tick[0], WIPE_POLL_MS);
        };
        try { web.stopLoading(); web.loadUrl(origin + FORGET_PATH); }
        catch (RuntimeException gone) { once.accept(false); return; }
        MAIN.postDelayed(tick[0], WIPE_POLL_MS);
    }

    /** wipeOrigin for a company that is not the one on screen (2.1.118): in an empty WebView of its own that shows nothing,
     *  loads nothing but that page and goes afterwards; the page on screen stays as it is. */
    @SuppressLint("SetJavaScriptEnabled")
    static void wipeBehind(Activity activity, String origin, Consumer<Boolean> done) {
        WebView empty;
        try {
            empty = new WebView(activity);
            empty.getSettings().setJavaScriptEnabled(true);
            empty.getSettings().setDomStorageEnabled(true);
            empty.setWebViewClient(new WebViewClient() {
                @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                    WebResourceResponse page = forgetPage(request.getUrl());
                    return page != null ? page : new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", new HashMap<>(), new ByteArrayInputStream(new byte[0]));
                }
                @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) { return true; } // not proven after WIPE_WAIT_MS
            });
        } catch (RuntimeException noWebView) { done.accept(false); return; }
        wipeOrigin(empty, origin, (wiped) -> {
            MAIN.post(empty::destroy); // never inside its own answer
            done.accept(wiped);
        });
    }

    /** The empty page for a wipe that runs now (PhoneNavigation.shouldInterceptRequest, wipeBehind), else null: the request goes its way. */
    static WebResourceResponse forgetPage(Uri url) {
        if (url == null || !FORGET_PATH.equals(url.getPath()) || url.getPort() < 0) return null;
        if (!WIPING.contains(url.getScheme() + "://" + url.getHost() + ":" + url.getPort())) return null;
        Map<String, String> headers = new HashMap<>();
        headers.put("Cache-Control", "no-store");
        return new WebResourceResponse("text/html", "utf-8", 200, "OK", headers,
                new ByteArrayInputStream(FORGET_HTML.getBytes(StandardCharsets.UTF_8)));
    }

    /** "Forget this phone" for one company: its origin's web storage goes, the gate cookie with the last company only
     *  (forgetOriginStorage), and the WebView's cache and history. */
    static void forgetOrigin(WebView web, String origin, boolean lastCompany) {
        web.clearCache(true);
        web.clearHistory();
        forgetOriginStorage(origin, lastCompany);
    }

    /** The origin's IndexedDB and file systems – without a WebView (a Forget that ends with no screen open). The gate cookie
     *  goes only when `lastCompany`: cookies are kept per host, not per port, so every company's origin on 127.0.0.1 shares
     *  the one gate cookie, and another company's living page would lose its entrance (B1). It is the same value for all
     *  companies (one gate per phone), so nothing of the forgotten company stays in it. */
    static void forgetOriginStorage(String origin, boolean lastCompany) {
        if (origin == null) return;
        WebStorage.getInstance().deleteOrigin(origin);
        if (!lastCompany) return;
        CookieManager cookies = CookieManager.getInstance();
        cookies.setCookie(origin, Entrance.GATE_COOKIE + "=; Max-Age=0; Path=/");
        cookies.flush();
    }
}
