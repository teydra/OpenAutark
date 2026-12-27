// Owns: what phone use may list and start as a quick entry (owner 23.12.2026: the AI sees every app, settings page and app
// shortcut of the phone and goes there in one step): a settings page only by an action whose activity is a system app's,
// exported and free to start – and only one of the phone's own settings app, one named a setting or one of PAGES –, whether that page is
// about one app and how it is told which, an app's shortcut only when its target is exported, it places no call (the
// person's tap on Call stays the one confirmation, as with a tel: link) and it hands nothing to another app, and when a
// started entry has arrived. The phone
// asks these itself for every open: the PC names an entry of the list, never an intent, an extra or a component of its own.
// Pure, so a host test pins it (test/phoneuse/ShortcutRuleTest.java); Shortcuts asks Android.
// Never: starts anything, or takes a PC's word for what an entry is.
package com.teydralab.autark.android.phoneuse;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

final class ShortcutRule {
    /** How many settings actions one question may name. */
    static final int ACTIONS = 500;
    /** A shortcut's intent goes to the PC in words up to this long; the PC offers none without its intent, which says the app it opens. */
    static final int INTENT = 4_000;
    /** Reading the shortcuts of many apps stops here with what it has: the step itself may take StepDeadline.STEP_MS. */
    static final long LIST_MS = 11_000;
    /** An entry of the app that is already in front brings no new package: after this long its page counts as there. */
    static final long STILL_MS = 1_500;
    /** So many looks in a row (one each 300 ms) at the entry's app mean its page stays: one that closes itself was still seen twice on Android 17. */
    static final int SETTLED = 3;
    /** So many looks in a row at another app mean the entry led on to it (a settings page another system app holds). */
    static final int LED_ON = 4;
    /** An app that took nearly the whole wait to start gets this much more to show that it stays. */
    static final long GRACE_MS = 2_000;

    /** The page exists only about one app; it opens with or without one. No word: it is about no app. */
    static final String NEEDS = "needs", TAKES = "takes";

    /** Pages that read their app from an extra; every other one says in its own filter that it takes a package: address. */
    private static final Map<String, String> EXTRA = Map.of(
            "android.settings.APP_NOTIFICATION_SETTINGS", "android.provider.extra.APP_PACKAGE",
            "android.settings.APP_NOTIFICATION_BUBBLE_SETTINGS", "android.provider.extra.APP_PACKAGE",
            "android.settings.APP_NOTIFICATION_PROMOTION_SETTINGS", "android.provider.extra.APP_PACKAGE",
            "android.settings.action.APP_USAGE_SETTINGS", "android.intent.extra.PACKAGE_NAME");

    /** This page closes with an error when it is given an app, though its filter takes one. */
    private static final Set<String> ALONE = Set.of("android.settings.MANAGE_CROSS_PROFILE_ACCESS");

    /** Settings pages of other system apps whose action does not say so: calls, voicemail, storage, brightness, security. */
    static final Set<String> PAGES = Set.of(
            "android.telecom.action.CHANGE_PHONE_ACCOUNTS",
            "android.telecom.action.MANAGE_BLOCKED_NUMBERS",
            "android.telephony.action.CONFIGURE_VOICEMAIL",
            "android.os.storage.action.MANAGE_STORAGE",
            "com.android.intent.action.SHOW_BRIGHTNESS_DIALOG",
            "android.intent.action.SAFETY_CENTER");

    private static final Pattern NAME = Pattern.compile("[A-Za-z][A-Za-z0-9_]*(\\.[A-Za-z0-9_]+)+");
    private static final Pattern CALLS = Pattern.compile("(^|.*[._])CALL(_PRIVILEGED|_EMERGENCY)?");

    private ShortcutRule() {}

    /** One activity Android found, as far as the rules ask. */
    static final class Target {
        final String pkg, permission;
        final boolean system, exported, enabled, held;
        /** `held`: Autark holds the permission that activity asks of whoever starts it. */
        Target(String pkg, boolean system, boolean exported, boolean enabled, String permission, boolean held) {
            this.pkg = pkg; this.system = system; this.exported = exported; this.enabled = enabled; this.permission = permission; this.held = held;
        }
        private boolean free() { return permission == null || permission.isEmpty(); }
    }

    /** An action or a package name as Android writes them. */
    static boolean name(String word) { return word != null && word.length() <= 200 && NAME.matcher(word).matches(); }

    /** The settings actions the PC asks about, each once and in its order; null when that is no list of up to ACTIONS words. */
    static List<String> actions(Object wanted) {
        if (!(wanted instanceof List) || ((List<?>) wanted).size() > ACTIONS) return null;
        Set<String> out = new LinkedHashSet<>();
        for (Object word : (List<?>) wanted) {
            if (!(word instanceof String)) return null;
            if (name((String) word)) out.add((String) word);
        }
        return new ArrayList<>(out);
    }

    /** May this activity open as the settings page of `action`? `settingsApp` is the one that answers android.settings.SETTINGS. */
    static boolean page(String action, String settingsApp, Target target) {
        if (!name(action) || !target.system || !target.exported || !target.enabled || !(target.free() || target.held)) return false;
        return target.pkg.equals(settingsApp) || PAGES.contains(action) || action.toLowerCase(Locale.ROOT).contains("setting");
    }

    /** Is a page about one app? `alone` / `about`: Android finds it without / with the address of an app. */
    static String app(String action, boolean alone, boolean about) {
        if (EXTRA.containsKey(action)) return NEEDS;
        return about && !ALONE.contains(action) ? alone ? TAKES : NEEDS : null;
    }

    /** The extra that carries the app's package, or null: its package: address does. */
    static String extra(String action) { return EXTRA.get(action); }

    /** Why a page does not open with (`named`) or without an app's package; null when it does. `app` is app()'s word. */
    static String misses(String app, boolean named) {
        if (NEEDS.equals(app) && !named) return "This settings page is about one app: give that app's package with it.";
        if (app == null && named) return "This settings page is not about one app: open it without a package.";
        return null;
    }

    /** Why Autark opens no page for `action`; `kept`: a system app has one, but Android lets no ordinary app start it. */
    static String none(String action, boolean kept) {
        String page = name(action) ? action : "that action";
        return kept ? "Android opens the page for " + page + " to no ordinary app: that takes Full access to the phone."
                : "This phone has no settings page for " + page + " that Autark may open; phone.shortcuts lists the ones it has.";
    }

    /** May a shortcut that the app `from` declares be listed and started? Its app starts it with its own rights, Autark only what is open to
     *  every app. `carries`: its intent has an address, a type, extras, a clip or an identifier; that goes to its own app only, another one just opens. */
    static boolean shortcut(String action, String from, Target target, boolean carries) {
        return target.exported && target.enabled && target.free() && !"android".equals(target.pkg) && !calls(action) && (!carries || target.pkg.equals(from));
    }

    /** A shortcut's intent in words the PC takes: Android leaves "intent:" out when the app declares an address without a scheme, also an empty one. */
    static String words(String uri) { return uri.startsWith("intent:") ? uri : "intent:" + uri; }

    /** Does this action place a call by itself (ACTION_CALL and the like, also an app's own VIDEO_CALL)? */
    static boolean calls(String action) { return action != null && CALLS.matcher(action.toUpperCase(Locale.ROOT)).matches(); }

    /**
     * Where a started entry of `pkg` is now: `pkg`, the app it led on to, or null while nothing shows it. `before`: the app in
     * front as it was started; `cameUp`: the last app whose window came up since; `front`: the one in front now, seen `looks`
     * times in a row; "" is unknown. The home screen or Android's own word that an app stopped ("android") is no arrival, and
     * fewer than SETTLED looks are none either: a page that is switched off (Developer options) comes up and closes at once.
     */
    static String arrived(String pkg, String before, String cameUp, String front, String home, int looks, long passedMs) {
        boolean came = pkg.equals(cameUp);
        if (looks < SETTLED) return null;
        if (front.isEmpty()) return came ? pkg : null;
        if (front.equals(pkg)) return !pkg.equals(before) || came || passedMs >= STILL_MS ? pkg : null;
        return !before.isEmpty() && isNew(before, front, home) && looks >= LED_ON ? front : null;
    }

    /**
     * `pkg` is in front: is it unknown whether the entry itself came up? It is when `pkg` was in front already (`before`): a page that closed
     * itself leaves the one from before there, which looks the same from here. No app named before may have been this one. `sole`: the entry
     * is the app itself, so its being in front is all there is to know.
     */
    static boolean unsure(String pkg, String before, boolean sole) { return before.isEmpty() ? !sole : before.equals(pkg); }

    /** Is it worth another look after `passedMs`? For `waitMs` always, then only while something new is in front that has not stayed long enough. */
    static boolean lookAgain(String before, String front, String home, long passedMs, long waitMs) {
        return passedMs < waitMs || passedMs < waitMs + GRACE_MS && isNew(before, front, home);
    }

    private static boolean isNew(String before, String front, String home) {
        return !front.isEmpty() && !front.equals(before) && !front.equals(home) && !"android".equals(front);
    }
}
