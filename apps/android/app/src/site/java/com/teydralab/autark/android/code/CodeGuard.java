// Owns: what an agent's code may ask of Android in the app's name: which Java classes it can name, and that no call, constructor or
// property reaches the app's own screens, services, providers or switches. Every Java object and class the code sees is wrapped here.
// Never: a look at files. Android lets the whole app at them, and there are more ways to a file than one can list; CodeGate has closed
// them before this class exists. Nor a right of Android's (that is Android's own question to the person).
package com.teydralab.autark.android.code;

import android.content.ClipData;
import android.content.ComponentName;
import android.content.ContentResolver;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.ProviderInfo;
import android.net.Uri;
import android.os.BadParcelableException;
import android.os.Bundle;
import android.provider.Settings;
import java.lang.reflect.Modifier;
import java.util.Arrays;
import java.util.Collection;
import java.util.HashSet;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.Future;
import java.util.stream.Collectors;
import org.mozilla.javascript.BaseFunction;
import org.mozilla.javascript.ClassShutter;
import org.mozilla.javascript.Context;
import org.mozilla.javascript.NativeArray;
import org.mozilla.javascript.NativeJavaArray;
import org.mozilla.javascript.NativeJavaClass;
import org.mozilla.javascript.NativeJavaList;
import org.mozilla.javascript.NativeJavaMap;
import org.mozilla.javascript.NativeJavaMethod;
import org.mozilla.javascript.NativeJavaObject;
import org.mozilla.javascript.Scriptable;
import org.mozilla.javascript.ScriptableObject;
import org.mozilla.javascript.WrapFactory;
import org.mozilla.javascript.Wrapper;
import org.mozilla.javascript.lc.type.TypeInfo;
import org.mozilla.javascript.lc.type.TypeInfoFactory;

final class CodeGuard extends WrapFactory implements ClassShutter {
    /** Packages and classes, each with everything below it. */
    private static final String[] HIDDEN = {
        "org.mozilla", "dalvik", "java.lang.reflect", "java.lang.invoke", "java.lang.Class", "java.lang.ClassLoader", "java.lang.Runtime",
        "java.lang.ProcessBuilder", "java.io.ObjectInputStream", "java.security.KeyStore", "sun.misc.Unsafe", "jdk.internal", "libcore.io.Libcore",
        "libcore.io.Os", "android.system.Os", "android.security", "android.os.Debug", "android.app.ActivityThread", "android.app.AppGlobals",
        "android.app.Instrumentation", "android.app.AppComponentFactory", "android.os.ServiceManager",
    };
    private static final String OWN = "com.teydralab", WEB = "android.webkit.";
    private static final Set<String> WEB_SHOWN = Set.of("android.webkit.MimeTypeMap", "android.webkit.URLUtil");
    /** Calls that would change the app itself, end it, or read or clear what it shows and plans. */
    private static final Set<String> NEVER = Set.of("clearApplicationUserData", "setComponentEnabledSetting", "setComponentEnabledSettings",
        "setApplicationEnabledSetting", "startInstrumentation", "killProcess", "sendSignal", "revokeSelfPermissionOnKill", "revokeSelfPermissionsOnKill",
        "getActiveNotifications", "cancelAll", "getAppTasks", "fromFd", "adoptFd", "setInt$");
    /** The same as the engine offers them without a call: a getter is a property too. */
    private static final Set<String> NEVER_READ = NEVER.stream().filter(call -> call.startsWith("get"))
        .map(call -> Character.toLowerCase(call.charAt(3)) + call.substring(4)).collect(Collectors.toSet());
    private static final Set<String> WRITES = Set.of("insert", "bulkInsert", "update", "delete", "call", "applyBatch",
        "acquireContentProviderClient", "acquireUnstableContentProviderClient");
    /** Java calls that wait for something another callback brings. */
    private static final Set<String> WAITS = Set.of("await", "join", "sleep", "take", "acquire", "tryAcquire", "wait", "invokeAll", "invokeAny");
    /** How far a look goes into what a call is given: a list in a Bundle in an Intent and so on. */
    private static final int DEEPEST = 6;

    private final CodeContext context;
    private final CodeAdapters adapters;
    private final CodeScript script;
    private final String name;
    private final Set<String> providers = new HashSet<>();
    private final Map<NativeJavaMethod, Checked> checked = new IdentityHashMap<>();

    /** app: the app's own context, only to learn what is the app's. */
    CodeGuard(android.content.Context app, CodeContext context, CodeAdapters adapters, CodeScript script) {
        this.context = context;
        this.script = script;
        this.adapters = adapters;
        name = app.getPackageName();
        try {
            PackageInfo info = app.getPackageManager().getPackageInfo(name, PackageManager.GET_PROVIDERS);
            if (info.providers != null) for (ProviderInfo provider : info.providers)
                if (provider.authority != null) providers.addAll(Arrays.asList(provider.authority.split(";")));
        } catch (PackageManager.NameNotFoundException impossible) { throw new IllegalStateException(impossible); }
        setJavaPrimitiveWrap(false);
    }

    // ---- Classes

    @Override public boolean visibleToScripts(String wanted) {
        if (below(wanted, OWN)) {
            if (wanted.equals(CodeContext.class.getName()) || wanted.startsWith(CodeAdapters.class.getName() + "$")) return true;
            throw no("use Autark's own classes");
        }
        for (String hidden : HIDDEN) if (below(wanted, hidden)) throw no("use " + wanted);
        if (wanted.startsWith(WEB) && !WEB_SHOWN.contains(wanted)) throw no("use " + wanted);
        return true;
    }

    private static boolean below(String wanted, String hidden) {
        return wanted.startsWith(hidden) && (wanted.length() == hidden.length() || ".$".indexOf(wanted.charAt(hidden.length())) >= 0);
    }

    // ---- Wrapping

    @Override public Scriptable wrapAsJavaObject(Context cx, Scriptable scope, Object object, TypeInfo type) {
        Object seen = object;
        if (seen instanceof Intent) intent((Intent) seen, 0);
        if (seen instanceof android.content.Context && !(seen instanceof CodeContext) && name.equals(((android.content.Context) seen).getPackageName())) seen = context;
        TypeInfo kind = type;
        if (seen != null && (seen != object || type.shouldReplace() || seen instanceof List && !List.class.isAssignableFrom(type.asClass())
                || seen instanceof Map && !Map.class.isAssignableFrom(type.asClass())))
            kind = TypeInfoFactory.getOrElse(scope, TypeInfoFactory.GLOBAL).create(seen.getClass());
        if (seen instanceof List) return new GuardedList(scope, seen, kind);
        if (seen instanceof Map) return new GuardedMap(scope, seen, kind);
        if (kind.isArray()) return new NativeJavaArray(scope, seen, kind);
        return new Guarded(scope, seen, kind);
    }

    @Override public Scriptable wrapJavaClass(Context cx, Scriptable scope, Class<?> type) { return new GuardedClass(scope, type); }

    /** What Android hands to a callback. A broadcast sent to Autark by name arrives like any other, only without that name. */
    Object received(Context cx, Scriptable scope, Object object) {
        Object given = object;
        if (object instanceof Intent) {
            Intent copy = new Intent((Intent) object);
            copy.setSelector(null);
            given = copy.setComponent(null).setPackage(null);
        }
        return wrap(cx, scope, given, TypeInfo.NONE);
    }

    private static String asked(String member) {
        if (NEVER_READ.contains(member)) throw no("read " + member);
        return member;
    }

    /** A Java method goes to the code only together with the look at what it is called with. */
    private Object member(Scriptable of, String called, Object value) {
        if (value instanceof NativeJavaMethod) {
            NativeJavaMethod method = (NativeJavaMethod) value;
            // A field and a method of one name belong to one object, all others to the class.
            if (method.getClass() != NativeJavaMethod.class) return new Checked(of, method);
            Checked known = checked.get(method);
            if (known == null) checked.put(method, known = new Checked(of, method));
            return known;
        }
        if (value instanceof BaseFunction && called.indexOf('(') >= 0) throw no("name a constructor this way; write new and the class");
        return value;
    }

    private final class Checked extends BaseFunction {
        private final transient NativeJavaMethod method;
        private final transient Class<?> on;
        private final transient boolean ofIntent;

        Checked(Scriptable of, NativeJavaMethod method) {
            super(ScriptableObject.getTopLevelScope(of), ScriptableObject.getFunctionPrototype(of));
            this.method = method;
            Object holder = ((Wrapper) of).unwrap();
            on = type(holder);
            ofIntent = holder instanceof Intent;
        }

        @Override public Object call(Context cx, Scriptable scope, Scriptable self, Object[] args) {
            String called = getFunctionName();
            check(on, called, args);
            if (ofIntent) return onIntent(cx, scope, self, args);
            boolean waits = WAITS.contains(called) || called.equals("get") && Future.class.isAssignableFrom(on)
                || called.equals("poll") && BlockingQueue.class.isAssignableFrom(on);
            return waits ? script.open(() -> method.call(cx, scope, self, args)) : method.call(cx, scope, self, args);
        }

        /** The engine would look for the Intent along self's prototypes, which the code can choose: here it is self or nothing. */
        private Object onIntent(Context cx, Scriptable scope, Scriptable self, Object[] args) {
            Object intent = self instanceof Wrapper ? ((Wrapper) self).unwrap() : null;
            if (!(intent instanceof Intent)) throw CodeScript.error("Call " + getFunctionName() + " on the Intent itself.");
            try { return method.call(cx, scope, self, args); }
            finally { changed((Intent) intent); }
        }

        @Override public String getFunctionName() {
            String full = method.getFunctionName();
            int signature = full.indexOf('(');
            return signature < 0 ? full : full.substring(0, signature);
        }

        @Override public Object getDefaultValue(Class<?> hint) { return method.getDefaultValue(hint); }
    }

    private final class Guarded extends NativeJavaObject {
        Guarded(Scriptable scope, Object object, TypeInfo type) { super(scope, object, type); }
        @Override public Object get(String member, Scriptable start) { return member(this, member, super.get(asked(member), start)); }
        @Override public void put(String member, Scriptable start, Object value) {
            set(javaObject, member, value);
            try { super.put(member, start, value); }
            finally { if (javaObject instanceof Intent) changed((Intent) javaObject); }
        }
    }

    private final class GuardedList extends NativeJavaList {
        GuardedList(Scriptable scope, Object object, TypeInfo type) { super(scope, object, type); }
        @Override public Object get(String member, Scriptable start) { return member(this, member, super.get(asked(member), start)); }
    }

    private final class GuardedMap extends NativeJavaMap {
        GuardedMap(Scriptable scope, Object object, TypeInfo type) { super(scope, object, type); }
        @Override public Object get(String member, Scriptable start) { return member(this, member, super.get(asked(member), start)); }
    }

    private final class GuardedClass extends NativeJavaClass {
        GuardedClass(Scriptable scope, Class<?> type) { super(scope, type); }
        @Override public Object get(String member, Scriptable start) { return member(this, member, super.get(asked(member), start)); }
        @Override public void put(String member, Scriptable start, Object value) { set(javaObject, member, value); super.put(member, start, value); }

        @Override public Scriptable construct(Context cx, Scriptable scope, Object[] args) {
            Class<?> type = getClassObject();
            check(type, "new", args);
            Object last = args.length == 0 ? null : args[args.length - 1];
            boolean own = last instanceof Scriptable && !(last instanceof Wrapper) && !(last instanceof NativeArray);
            if (own) {
                Object made = adapters.make(type, args);
                if (made != null) return wrapNewObject(cx, ScriptableObject.getTopLevelScope(scope), made);
            }
            if (Modifier.isAbstract(type.getModifiers()) && !type.isInterface())
                throw CodeScript.error(type.getName() + " is abstract. new " + type.getSimpleName() + "({…}) works for: " + CodeAdapters.names() + ".");
            if (type.isInterface() && !own)
                throw CodeScript.error("new " + type.getName() + "(…) takes a function or an object with its methods.");
            return super.construct(cx, scope, args);
        }
    }

    // ---- What a call is given

    private static Class<?> type(Object object) { return object instanceof Class ? (Class<?>) object : object.getClass(); }

    private void set(Object object, String member, Object value) {
        check(type(object), member.isEmpty() ? member : "set" + Character.toUpperCase(member.charAt(0)) + member.substring(1), new Object[]{value});
    }

    private void check(Class<?> on, String method, Object[] args) {
        if (NEVER.contains(method) || on == System.class && (method.equals("load") || method.equals("loadLibrary"))) throw no("call " + method);
        if (method.startsWith("put") && (on == Settings.Secure.class || on == Settings.Global.class)) throw no("change the phone's protected settings");
        boolean writes = ContentResolver.class.isAssignableFrom(on) && WRITES.contains(method);
        // The engine makes a text of any object, and asks it for that text only after this look.
        if (writes && args.length > 0 && !(bare(args[0]) instanceof CharSequence) && !(bare(args[0]) instanceof Uri))
            throw no("name a provider by anything but a text or a Uri");
        for (Object arg : args) look(writes, arg, 0);
    }

    private static Object bare(Object given) { return given instanceof Wrapper ? ((Wrapper) given).unwrap() : given; }

    /** writes: the call changes what a provider holds, or could. */
    private void look(boolean writes, Object given, int depth) {
        Object value = bare(given);
        if (value instanceof CharSequence) text(writes, value.toString());
        else if (value instanceof Uri) address(writes, (Uri) value);
        else if (value instanceof ComponentName) { if (name.equals(((ComponentName) value).getPackageName())) throw no("start parts of Autark"); }
        else if (depth >= DEEPEST) return;
        else if (value instanceof Intent) intent((Intent) value, depth + 1);
        else if (value instanceof Bundle) try {
            for (String key : ((Bundle) value).keySet()) look(writes, ((Bundle) value).get(key), depth + 1);
        } catch (BadParcelableException foreign) { /* another app's own class: Autark cannot read it either */ }
        else if (value instanceof ClipData) for (int i = 0; i < ((ClipData) value).getItemCount(); i++) {
            ClipData.Item item = ((ClipData) value).getItemAt(i);
            look(writes, item.getUri(), depth + 1);
            look(writes, item.getIntent(), depth + 1);
        } else if (value instanceof Object[]) for (Object each : (Object[]) value) look(writes, each, depth + 1);
        else if (value instanceof Collection) for (Object each : (Collection<?>) value) look(writes, each, depth + 1);
    }

    private void text(boolean writes, String text) {
        if (text.regionMatches(true, 0, "content:", 0, 8)) address(writes, Uri.parse(text));
        else provider(writes, text);
    }

    /** A Uri without a scheme is a bare name, where a call takes it as a text. */
    private void address(boolean writes, Uri uri) {
        if (uri.getScheme() == null) provider(writes, uri.toString());
        else if ("content".equalsIgnoreCase(uri.getScheme())) provider(writes, uri.getAuthority());
    }

    /** Android reads what stands before the last "@" as the number of a person on this phone. */
    private void provider(boolean writes, String authority) {
        if (authority == null) return;
        String to = authority.substring(authority.lastIndexOf('@') + 1);
        if (providers.contains(to)) throw no("open this provider");
        if (writes && to.equals(Settings.AUTHORITY)) throw no("change the phone's protected settings");
    }

    /** An Intent may go anywhere but to Autark's own screens, services and receivers. */
    private void intent(Intent intent, int depth) {
        ComponentName to = intent.getComponent();
        String action = intent.getAction();
        if (to != null ? name.equals(to.getPackageName()) : action != null && below(action, OWN) || name.equals(intent.getPackage()) && answered(intent))
            throw no("start parts of Autark");
        look(false, intent.getData(), depth);
        look(false, intent.getClipData(), depth);
        look(false, intent.getExtras(), depth);
        look(false, intent.getSelector(), depth);
    }

    /** Android's builders keep the very Intent they were given while the code goes on changing it. So no Intent the code has ever points
     *  at Autark: each change is looked at once it is made, and one that led there leaves the Intent empty. */
    private void changed(Intent intent) {
        try { intent(intent, 0); }
        catch (RuntimeException refused) {
            boolean early = intent.getAction() == null && intent.getComponent() == null && name.equals(intent.getPackage());
            intent.setSelector(null);
            intent.setClipData(null);
            intent.setComponent(null).setPackage(null).setAction(null).setData(null).replaceExtras((Bundle) null);
            throw early ? CodeScript.error("Give an Intent its action first and Autark's own package after it.") : refused;
        }
    }

    private boolean answered(Intent intent) {
        PackageManager packages = context.getPackageManager();
        return !packages.queryBroadcastReceivers(intent, 0).isEmpty() || !packages.queryIntentServices(intent, 0).isEmpty()
            || !packages.queryIntentActivities(intent, 0).isEmpty();
    }

    private static RuntimeException no(String what) { return CodeScript.error("An agent's code cannot " + what + "."); }
}
