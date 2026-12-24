// Owns: what an agent's code may touch inside the app: which Java classes it can name, and that no call, constructor or property
// hands it the app's own files, windows, providers or switches. Every Java object and class the code sees is wrapped here.
// Never: a right of Android's (that is Android's own question to the person), or the app itself: this runs only in ":code".
package com.teydralab.autark.android.code;

import android.content.ComponentName;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.ProviderInfo;
import android.net.Uri;
import java.io.File;
import java.io.IOException;
import java.lang.reflect.Modifier;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.Collection;
import java.util.HashSet;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.Future;
import java.util.regex.Pattern;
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
        "android.app.Instrumentation", "android.app.AppComponentFactory",
    };
    private static final String OWN = "com.teydralab", WEB = "android.webkit.";
    private static final Set<String> WEB_SHOWN = Set.of("android.webkit.MimeTypeMap", "android.webkit.URLUtil");
    /** Calls that would change the app itself or end it. */
    private static final Set<String> NEVER = Set.of("clearApplicationUserData", "setComponentEnabledSetting", "setComponentEnabledSettings",
        "setApplicationEnabledSetting", "startInstrumentation", "killProcess", "sendSignal", "revokeSelfPermissionOnKill", "revokeSelfPermissionsOnKill");
    private static final Set<String> WRITES = Set.of("insert", "bulkInsert", "update", "delete", "call", "applyBatch",
        "acquireContentProviderClient", "acquireUnstableContentProviderClient");
    private static final Set<String> SQL = Set.of("execSQL", "rawQuery", "rawQueryWithFactory", "compileStatement", "execPerConnectionSQL");
    /** Java calls that wait for something another callback brings. */
    private static final Set<String> WAITS = Set.of("await", "join", "sleep", "take", "acquire", "tryAcquire", "wait", "invokeAll", "invokeAny");
    private static final Pattern ATTACH = Pattern.compile("(?i)\\battach\\b"), PATH_END = Pattern.compile("[\\s'\"`;,)]");

    /** Android opens no longer path. */
    private static final int PATH_MOST = 4096;

    private final CodeContext context;
    private final CodeAdapters adapters;
    private final CodeScript script;
    private final String name, home;
    private final Set<String> roots = new HashSet<>(), providers = new HashSet<>();
    private final Map<NativeJavaMethod, Checked> checked = new IdentityHashMap<>();

    /** app: the app's own context, only to learn what is the app's. */
    CodeGuard(android.content.Context app, CodeContext context, CodeAdapters adapters, CodeScript script) {
        this.context = context;
        this.script = script;
        this.adapters = adapters;
        name = app.getPackageName();
        home = real(context.home().getPath());
        for (String root : new String[]{app.getDataDir().getPath(), app.createDeviceProtectedStorageContext().getDataDir().getPath(),
                "/data/data/" + name, "/data/user/0/" + name, "/data/user_de/0/" + name}) {
            roots.add(root);
            roots.add(real(root));
        }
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
        if (seen instanceof android.content.Context && !(seen instanceof CodeContext) && name.equals(((android.content.Context) seen).getPackageName())) seen = context;
        if (seen instanceof File || seen instanceof Path || seen instanceof Uri) place(seen);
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

        Checked(Scriptable of, NativeJavaMethod method) {
            super(ScriptableObject.getTopLevelScope(of), ScriptableObject.getFunctionPrototype(of));
            this.method = method;
            on = type(((Wrapper) of).unwrap());
        }

        @Override public Object call(Context cx, Scriptable scope, Scriptable self, Object[] args) {
            String called = getFunctionName();
            check(on, called, args);
            boolean waits = WAITS.contains(called) || called.equals("get") && Future.class.isAssignableFrom(on)
                || called.equals("poll") && BlockingQueue.class.isAssignableFrom(on);
            return waits ? script.open(() -> method.call(cx, scope, self, args)) : method.call(cx, scope, self, args);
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
        @Override public Object get(String member, Scriptable start) { return member(this, member, super.get(member, start)); }
        @Override public void put(String member, Scriptable start, Object value) { set(javaObject, member, value); super.put(member, start, value); }
    }

    private final class GuardedList extends NativeJavaList {
        GuardedList(Scriptable scope, Object object, TypeInfo type) { super(scope, object, type); }
        @Override public Object get(String member, Scriptable start) { return member(this, member, super.get(member, start)); }
    }

    private final class GuardedMap extends NativeJavaMap {
        GuardedMap(Scriptable scope, Object object, TypeInfo type) { super(scope, object, type); }
        @Override public Object get(String member, Scriptable start) { return member(this, member, super.get(member, start)); }
    }

    private final class GuardedClass extends NativeJavaClass {
        GuardedClass(Scriptable scope, Class<?> type) { super(scope, type); }
        @Override public Object get(String member, Scriptable start) { return member(this, member, super.get(member, start)); }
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
        if (method.startsWith("put") && (on == android.provider.Settings.Secure.class || on == android.provider.Settings.Global.class))
            throw no("change the phone's protected settings");
        for (Object arg : args) look(method, arg, 0);
    }

    private void look(String method, Object given, int depth) {
        Object value = given instanceof Wrapper ? ((Wrapper) given).unwrap() : given;
        if (value == null || value instanceof Number || value instanceof Boolean) return;
        if (value instanceof CharSequence) text(method, value.toString());
        else if (value instanceof File || value instanceof Path) place(value);
        else if (value instanceof Uri) {
            place(value);
            if (WRITES.contains(method) && "settings".equals(((Uri) value).getAuthority())) throw no("change the phone's protected settings");
        } else if (value instanceof Intent) intent((Intent) value, depth);
        else if (value instanceof ComponentName) { if (name.equals(((ComponentName) value).getPackageName())) throw no("start parts of Autark"); }
        else if (depth < 3 && value instanceof Object[]) for (Object each : (Object[]) value) look(method, each, depth + 1);
        else if (depth < 3 && value instanceof Collection) for (Object each : (Collection<?>) value) look(method, each, depth + 1);
    }

    private void text(String method, String text) {
        if (text.isEmpty()) return;
        if (SQL.contains(method) && ATTACH.matcher(text).find()) throw no("attach another database");
        if (providers.contains(text) || WRITES.contains(method) && text.equals("settings")) throw no("open this provider");
        if (text.startsWith("file:") || text.startsWith("content:")) place(Uri.parse(text));
        // Also without its first /: such a path starts at the folder the process runs in.
        else if (text.length() <= PATH_MOST && text.indexOf('/') >= 0) path(text);
        for (String root : roots) for (int at = text.indexOf(root); at >= 0; at = text.indexOf(root, at + root.length())) {
            java.util.regex.Matcher end = PATH_END.matcher(text);
            path(text.substring(at, end.find(at) ? end.start() : text.length()));
        }
    }

    /** An Intent may go anywhere but to Autark's own screens, services and receivers. */
    private void intent(Intent intent, int depth) {
        ComponentName to = intent.getComponent();
        if (to != null ? name.equals(to.getPackageName()) : name.equals(intent.getPackage()) && answered(intent)) throw no("start parts of Autark");
        if (intent.getData() != null) place(intent.getData());
        if (intent.getSelector() != null && depth < 3) intent(intent.getSelector(), depth + 1);
    }

    private boolean answered(Intent intent) {
        PackageManager packages = context.getPackageManager();
        return !packages.queryBroadcastReceivers(intent, 0).isEmpty() || !packages.queryIntentServices(intent, 0).isEmpty()
            || !packages.queryIntentActivities(intent, 0).isEmpty();
    }

    // ---- The app's own places

    private void place(Object value) {
        if (!(value instanceof Uri)) { path(value instanceof File ? ((File) value).getPath() : value.toString()); return; }
        Uri uri = (Uri) value;
        if ("content".equals(uri.getScheme())) {
            String authority = uri.getAuthority();
            if (authority != null && providers.contains(authority.substring(authority.lastIndexOf('@') + 1))) throw no("open this provider");
        } else if ((uri.getScheme() == null || "file".equals(uri.getScheme())) && uri.getPath() != null) path(uri.getPath());
    }

    private void path(String path) {
        if (path.isEmpty() || path.indexOf('\0') >= 0) return; // no file has such a name
        String real = real(path);
        if (inside(real, home)) return;
        for (String root : roots) if (inside(real, root)) throw no("open the app's own files; its own folder is context.getFilesDir()");
    }

    private static boolean inside(String path, String folder) { return path.equals(folder) || path.startsWith(folder + "/"); }

    /** Where a path really leads, links and ".." followed. */
    private static String real(String path) {
        try { return new File(path).getCanonicalPath(); }
        catch (IOException unreadable) { return new File(path).toPath().toAbsolutePath().normalize().toString(); }
    }

    private static RuntimeException no(String what) { return CodeScript.error("An agent's code cannot " + what + "."); }
}
