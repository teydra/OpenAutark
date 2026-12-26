// Owns: host checks of what phone use lists and starts as a quick entry (ShortcutRule): which settings pages open and which
// are refused, a page about one app, an app's shortcut that is not free to start or places a call, when a started entry has
// arrived, and that the wiring keeps to it – the list reads only, the open looks the entry up again, and the manifest asks
// for no list of every app. Never: a device test (what Android really finds and starts).
package com.teydralab.autark.android.phoneuse;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

public final class ShortcutRuleTest {
    private static final String SETTINGS = "com.android.settings", WIFI = "android.settings.WIFI_SETTINGS",
            DETAILS = "android.settings.APPLICATION_DETAILS_SETTINGS", NOTICES = "android.settings.APP_NOTIFICATION_SETTINGS";
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    /** A system app's exported, enabled activity anyone may start. */
    private static ShortcutRule.Target system(String pkg) { return new ShortcutRule.Target(pkg, true, true, true, null, false); }

    private static ShortcutRule.Target app(boolean exported, boolean enabled, String permission, boolean held) {
        return new ShortcutRule.Target("com.example.maps", false, exported, enabled, permission, held);
    }

    private static void actions() {
        check(Arrays.asList(WIFI, DETAILS).equals(ShortcutRule.actions(Arrays.asList(WIFI, DETAILS, WIFI))), "each action once, in the PC's order");
        check(Arrays.asList(WIFI).equals(ShortcutRule.actions(Arrays.asList("", "settings", "android settings.X", "a.b;c", "a.b/c.d", WIFI))), "words that are no action are passed over");
        check(ShortcutRule.actions(null) == null && ShortcutRule.actions(WIFI) == null && ShortcutRule.actions(Arrays.asList(WIFI, 3.0)) == null, "no list of words");
        List<String> many = new ArrayList<>();
        for (int i = 0; i < ShortcutRule.ACTIONS; i++) many.add("android.settings.PAGE_" + i);
        check(ShortcutRule.actions(many).size() == ShortcutRule.ACTIONS, "as many as one question may name");
        many.add(WIFI);
        check(ShortcutRule.actions(many) == null, "one more is refused");
        check(!ShortcutRule.name("a." + "b".repeat(200)), "an endless name");
    }

    private static void pages() {
        check(ShortcutRule.page(WIFI, SETTINGS, system(SETTINGS)), "the settings app's own page");
        check(ShortcutRule.page("android.app.action.SET_NEW_PASSWORD", SETTINGS, system(SETTINGS)), "a page of the settings app under another name");
        check(ShortcutRule.page("android.settings.MANAGE_DEFAULT_APPS_SETTINGS", SETTINGS, system("com.android.permissioncontroller")), "a setting another system app holds");
        check(ShortcutRule.page("com.samsung.accessibility.INSTALLED_SERVICE_SETTINGS", SETTINGS, system("com.samsung.accessibility")), "a maker's own setting");
        check(ShortcutRule.page("android.telecom.action.MANAGE_BLOCKED_NUMBERS", SETTINGS, system("com.android.server.telecom")), "a settings page whose action does not say so");
        check(!ShortcutRule.page("android.telecom.action.CHANGE_DEFAULT_DIALER", SETTINGS, system("com.android.server.telecom")), "a question about one app is no settings page");
        check(!ShortcutRule.page("android.intent.action.MAIN", SETTINGS, system("com.android.phone")), "a system app's other pages are no setting");
        check(!ShortcutRule.page("android.intent.action.DELETE", SETTINGS, system("com.android.packageinstaller")), "an action that does something is no setting");
        check(!ShortcutRule.page(WIFI, SETTINGS, new ShortcutRule.Target("com.example.wifi", false, true, true, null, false)), "another app answers the action: no system app");
        check(!ShortcutRule.page(WIFI, SETTINGS, new ShortcutRule.Target(SETTINGS, true, false, true, null, false)), "not exported");
        check(!ShortcutRule.page(WIFI, SETTINGS, new ShortcutRule.Target(SETTINGS, true, true, false, null, false)), "switched off");
        check(!ShortcutRule.page(WIFI, SETTINGS, new ShortcutRule.Target(SETTINGS, true, true, true, "android.permission.NETWORK_SETTINGS", false)), "a permission Autark does not hold");
        check(ShortcutRule.page(WIFI, SETTINGS, new ShortcutRule.Target(SETTINGS, true, true, true, "android.permission.ACCESS_NETWORK_STATE", true)), "a permission Autark holds");
        check(!ShortcutRule.page("wifi settings", SETTINGS, system(SETTINGS)), "no action at all");
        check(!ShortcutRule.page("android.app.action.SET_NEW_PASSWORD", null, system("com.example.keys")), "a phone without a settings app Autark finds: only what is named a setting");
    }

    private static void oneApp() {
        check(ShortcutRule.app(WIFI, true, false) == null, "a page about no app");
        check("needs".equals(ShortcutRule.app(DETAILS, false, true)), "an app's details exist only with an app");
        check("takes".equals(ShortcutRule.app("android.settings.action.MANAGE_WRITE_SETTINGS", true, true)), "a list, and one app of it");
        check("needs".equals(ShortcutRule.app(NOTICES, true, false)), "an app's notifications: Android finds the page either way, it closes without the app");
        check(ShortcutRule.app("android.settings.MANAGE_CROSS_PROFILE_ACCESS", true, true) == null, "a page that closes with an error when it is given an app gets none");
        check("android.provider.extra.APP_PACKAGE".equals(ShortcutRule.extra(NOTICES)) && ShortcutRule.extra(DETAILS) == null, "how the page is told its app");
        check(ShortcutRule.misses(null, false) == null && ShortcutRule.misses("needs", true) == null
                && ShortcutRule.misses("takes", true) == null && ShortcutRule.misses("takes", false) == null, "what opens");
        check(ShortcutRule.misses("needs", false).contains("give that app's package"), "the app is missing");
        check(ShortcutRule.misses(null, true).contains("without a package"), "an app where none belongs is refused, not dropped");
        check(ShortcutRule.none("android.intent.action.MANAGE_APP_PERMISSIONS", true).contains("takes Full access"), "a page Android keeps from apps: the way to it is named");
        check(ShortcutRule.none("no action; at all", false).contains("for that action "), "words that are no action are not repeated");
    }

    /** A shortcut of the maps app itself, with an address or extras of its own. */
    private static boolean shortcut(String action, ShortcutRule.Target target) { return ShortcutRule.shortcut(action, "com.example.maps", target, true); }

    private static void shortcuts() {
        check(shortcut("android.intent.action.VIEW", app(true, true, null, false)), "an exported target");
        check(shortcut("android.intent.action.VIEW", app(true, true, "", false)), "an empty permission is none");
        check(!shortcut("android.intent.action.VIEW", app(false, true, null, false)), "only its own app may start it");
        check(!shortcut("android.intent.action.VIEW", app(true, false, null, false)), "switched off");
        check(!shortcut("android.intent.action.VIEW", app(true, true, "android.permission.CAMERA", true)), "Autark's own rights are not lent to another app's shortcut");
        check(!ShortcutRule.shortcut("android.intent.action.VIEW", "com.example.maps", system("android"), false), "Android's chooser is no page");
        check(ShortcutRule.shortcut("android.intent.action.VIEW", "com.example.chat", app(true, true, null, false), false), "into another app: it just opens");
        check(!ShortcutRule.shortcut("android.intent.action.VIEW", "com.example.chat", app(true, true, null, false), true), "nothing is handed to another app in Autark's name");
        for (String call : new String[] { "android.intent.action.CALL", "android.intent.action.CALL_PRIVILEGED", "android.intent.action.CALL_EMERGENCY", "com.example.VIDEO_CALL", "com.example.action.call", "CALL" }) {
            check(!shortcut(call, app(true, true, null, false)), call + " places a call");
        }
        for (String page : new String[] { "android.intent.action.DIAL", "com.android.phone.action.RECENT_CALLS", "com.example.RECALL", "android.intent.action.CALL_BUTTON" }) {
            check(shortcut(page, app(true, true, null, false)), page + " only opens a page");
        }
    }

    private static final String HOME = "com.example.launcher", MAPS = "com.example.maps", CHAT = "com.example.chat";

    private static String at(String pkg, String before, String cameUp, String front, int looks, long ms) { return ShortcutRule.arrived(pkg, before, cameUp, front, HOME, looks, ms); }

    private static void arrived() {
        int stays = ShortcutRule.SETTLED;
        check(SETTINGS.equals(at(SETTINGS, CHAT, SETTINGS, SETTINGS, stays, 900)), "it came to the front and stays");
        check(at(SETTINGS, CHAT, SETTINGS, SETTINGS, 1, 300) == null && at(SETTINGS, CHAT, SETTINGS, SETTINGS, 2, 600) == null, "seen once or twice: a page that is switched off closes itself again");
        check(SETTINGS.equals(at(SETTINGS, CHAT, null, SETTINGS, stays, 900)), "in front, though its window event is not here yet");
        check(at(SETTINGS, CHAT, null, CHAT, 20, 6_000) == null, "the app from before stays: nothing opened");
        check(at(SETTINGS, CHAT, SETTINGS, CHAT, 20, 6_000) == null, "it came up and closed at once: not opened");
        check(at(SETTINGS, SETTINGS, null, SETTINGS, stays, 900) == null, "the same app as before: its new page is not known yet");
        check(SETTINGS.equals(at(SETTINGS, SETTINGS, SETTINGS, SETTINGS, stays, 900)), "the same app, and a window of it came up");
        check(SETTINGS.equals(at(SETTINGS, SETTINGS, null, SETTINGS, 6, 1_800)), "the same page once more brings no new window");
        String holder = "com.android.permissioncontroller";
        check(at(SETTINGS, CHAT, holder, holder, 1, 300) == null, "another app for a moment");
        check(holder.equals(at(SETTINGS, CHAT, holder, holder, ShortcutRule.LED_ON, 1_200)), "the page led on to the app that holds it");
        check(at(MAPS, CHAT, HOME, HOME, 20, 6_000) == null, "back on the home screen: it did not open");
        check(at(MAPS, CHAT, "android", "android", 20, 6_000) == null, "Android's word that the app stopped");
        check(at(MAPS, "", CHAT, CHAT, 20, 6_000) == null, "what was in front before is not known, so another app proves nothing");
        check(at(MAPS, CHAT, MAPS, "", 2, 600) == null && MAPS.equals(at(MAPS, CHAT, MAPS, "", stays, 900)), "an app whose window cannot be read counts once its window came up");
        check(at(MAPS, CHAT, null, "", 20, 6_000) == null, "nothing readable and nothing came up");
        check(!ShortcutRule.unsure(SETTINGS, CHAT, false) && !ShortcutRule.unsure(MAPS, HOME, true), "another app was in front before: the entry came up");
        check(ShortcutRule.unsure(SETTINGS, SETTINGS, false), "Settings before, Settings again after: whether the page came up is not known");
        check(ShortcutRule.unsure(SETTINGS, "", false), "no app was named before: it may have been the same one");
        check(!ShortcutRule.unsure(MAPS, "", true), "the app itself is in front, whatever was there before");
        check(ShortcutRule.lookAgain(CHAT, CHAT, HOME, 5_900, 6_000) && !ShortcutRule.lookAgain(CHAT, CHAT, HOME, 6_000, 6_000), "nothing new in front: the wait ends on time");
        check(ShortcutRule.lookAgain(CHAT, SETTINGS, HOME, 6_100, 6_000), "it came up late: a little longer, to see whether it stays");
        check(!ShortcutRule.lookAgain(CHAT, SETTINGS, HOME, 6_000 + ShortcutRule.GRACE_MS, 6_000), "and that ends too");
        check(6_000 + ShortcutRule.GRACE_MS < StepDeadline.STEP_MS, "before the step itself runs out");
        for (String none : new String[] { HOME, "android", "" }) check(!ShortcutRule.lookAgain(CHAT, none, HOME, 6_100, 6_000), "no longer for the home screen, Android's word or nothing: " + none);
    }

    private static String source(String path) throws Exception {
        return new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android", "."), path.split("/"))), StandardCharsets.UTF_8).replace("\r", "");
    }

    /** Google Docs declares its Search shortcut with an empty address: Android 8 to 17 then write "#Intent;…", which the PC refuses. */
    private static void words() {
        String rest = "#Intent;action=com.example.docs.SEARCH;component=com.example.docs/.Search;end";
        check(("intent:" + rest).equals(ShortcutRule.words(rest)), "an empty address: the word in front is put back");
        check(("intent:" + rest).equals(ShortcutRule.words("intent:" + rest)), "no address: as Android writes it");
        check("intent:notes/7#Intent;end".equals(ShortcutRule.words("notes/7#Intent;end")), "an address without a scheme");
        String inserts = "intent://com.example.contacts/contacts#Intent;scheme=content;end";
        check(inserts.equals(ShortcutRule.words(inserts)), "an address with a scheme: as Android writes it");
    }

    private static void wiring() throws Exception {
        String use = source("app/src/main/java/com/teydralab/autark/android/phoneuse/UseService.java");
        String read = use.substring(use.indexOf("\"state\".equals(op) || \"status\""), use.indexOf("UseState.Refusal refused = state.step(step)"));
        check(read.contains("\"shortcuts\".equals(op) ||") && read.contains("return () -> Shortcuts.list(this, args.get(\"actions\"))"), "the list only reads: no bubble, no hold on the screen");
        check(use.contains("shortcut == null ? null : Shortcuts.find(this, shortcut)"), "an open looks the entry up again");
        check(use.contains("\"stateUnknown\", ShortcutRule.unsure(entry.pkg, before, entry.sole)"), "whether the entry itself came up is not always known, and then the answer says so");
        String list = source("app/src/main/java/com/teydralab/autark/android/phoneuse/Shortcuts.java");
        check(list.contains("ShortcutRule.words(one.getValue().intent.toUri(Intent.URI_INTENT_SCHEME))"), "the PC gets every shortcut's intent in the words it takes");
        for (String part : new String[] { "getData()", "getType()", "getExtras()", "getClipData()", "getIdentifier()" }) check(list.contains("last." + part + " != null"), "what a shortcut carries is asked whole: " + part);
        check(list.contains("ShortcutRule.shortcut(last.getAction(), icon.packageName,"), "and whose shortcut it is");
        check(!list.contains("startActivity") && !list.contains("parseUri") && !list.contains("getIntent"), "the entry is built here, from no words of the PC");
        String manifest = source("app/src/main/AndroidManifest.xml");
        String queries = manifest.substring(manifest.indexOf("<queries>"), manifest.indexOf("</queries>"));
        for (String page : ShortcutRule.PAGES) check(queries.contains("\"" + page + "\""), page + ": another app holds it, so the manifest names it");
        check(queries.contains("\"android.health.connect.action.HEALTH_HOME_SETTINGS\""), "Health Connect holds its own settings page: Android hides it from an app that does not name it");
        check(!manifest.contains("QUERY_ALL_PACKAGES") && !queries.contains("\"*\""), "no list of every app, also not through a query for any action");
    }

    public static void main(String[] args) throws Exception {
        actions();
        pages();
        oneApp();
        shortcuts();
        arrived();
        words();
        wiring();
        System.out.println("ShortcutRuleTest: " + assertions + " assertions passed");
    }
}
