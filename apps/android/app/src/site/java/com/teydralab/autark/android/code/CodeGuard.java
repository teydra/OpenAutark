// Owns: what an agent's code may ask of Android in the app's name: which Java classes it can name, and that no call, constructor or
// property reaches the app's own screens, services, providers or switches. Every Java object and class the code sees is wrapped here.
// Never: a look at files. Android lets the whole app at them, and there are more ways to a file than one can list; CodeGate has closed
// them before this class exists. Nor a right of Android's (that is Android's own question to the person).
package com.teydralab.autark.android.code;

import android.app.NotificationChannel;
import android.app.NotificationChannelGroup;
import android.app.NotificationManager;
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
import android.os.IInterface;
import android.provider.Settings;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.security.Provider;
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
        "java.lang.ProcessBuilder", "java.io.ObjectInputStream", "java.security.KeyStore", "java.security.KeyStoreSpi", "java.security.Security", "java.security.Provider",
        "javax.net.ssl.KeyManagerFactory", "sun.security.jca", "sun.misc.Unsafe", "jdk.internal", "libcore.io.Libcore",
        "libcore.io.Os", "android.system.Os", "android.security", "android.os.Debug", "android.app.ActivityThread", "android.app.AppGlobals",
        "android.app.Instrumentation", "android.app.AppComponentFactory", "android.os.ServiceManager",
        "android.os.ServiceManagerNative", "com.android.internal.os", // not all of com.android: a connection to the internet comes from there
        "android.app.job", "android.app.JobSchedulerImpl", // it would call off the app's own jobs by their number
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
    /** Of Intent's methods those that make one out of nothing: they are called on no Intent. */
    private static final Set<String> MAKES_INTENT = methodsOfIntent(true);
    static { MAKES_INTENT.removeAll(methodsOfIntent(false)); }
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

    /** The engine asks here for each class the code names, and for the class of each error the code catches: of a hidden one it then keeps
     *  the Java side to itself. A refusal thrown there would take the place of the error that was to be caught. */
    @Override public boolean visibleToScripts(String wanted) {
        String hidden = hidden(wanted);
        if (hidden == null) return true;
        if (error(wanted)) return false;
        throw no("use " + hidden);
    }

    /** What the code may not name, as its refusal calls it; null for a class it may. */
    private static String hidden(String wanted) {
        if (below(wanted, OWN))
            return wanted.equals(CodeContext.class.getName()) || wanted.startsWith(CodeAdapters.class.getName() + "$") ? null : "Autark's own classes";
        for (String hidden : HIDDEN) if (below(wanted, hidden)) return wanted;
        return wanted.startsWith(WEB) && !WEB_SHOWN.contains(wanted) ? wanted : null;
    }

    private static boolean error(String wanted) {
        try { return Throwable.class.isAssignableFrom(Class.forName(wanted, false, CodeGuard.class.getClassLoader())); }
        catch (ClassNotFoundException | LinkageError none) { return false; }
    }

    private static boolean below(String wanted, String hidden) {
        return wanted.startsWith(hidden) && (wanted.length() == hidden.length() || ".$".indexOf(wanted.charAt(hidden.length())) >= 0);
    }

    // ---- Wrapping

    @Override public Scriptable wrapAsJavaObject(Context cx, Scriptable scope, Object object, TypeInfo type) {
        Object seen = object;
        if (seen instanceof Intent) intent((Intent) seen, 0);
        // What stands behind Android's managers: the same calls once more, past every look at the managers' own.
        if (seen instanceof IInterface) throw no("talk to Android's services past their own classes");
        if (seen instanceof Provider) throw no("use java.security.Provider"); // each one is a class of another name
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
            ofIntent = holder instanceof Intent && !MAKES_INTENT.contains(getFunctionName());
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

    private static Set<String> methodsOfIntent(boolean ofTheClass) {
        Set<String> names = new HashSet<>();
        for (Method method : Intent.class.getMethods()) if (Modifier.isStatic(method.getModifiers()) == ofTheClass) names.add(method.getName());
        return names;
    }

    private static Class<?> type(Object object) { return object instanceof Class ? (Class<?>) object : object.getClass(); }

    private void set(Object object, String member, Object value) {
        check(type(object), member.isEmpty() ? member : "set" + Character.toUpperCase(member.charAt(0)) + member.substring(1), new Object[]{value});
    }

    private void check(Class<?> on, String method, Object[] args) {
        if (NEVER.contains(method) || on == System.class && (method.equals("load") || method.equals("loadLibrary"))) throw no("call " + method);
        if (method.startsWith("put") && (on == Settings.Secure.class || on == Settings.Global.class)) throw no("change the phone's protected settings");
        if (NotificationManager.class.isAssignableFrom(on) && !CodeRules.notice(method, args.length, args.length == 0 ? null : called(args[0])))
            throw no("touch Autark's own notifications. Its own have a tag, and a channel, that begin with \"code.\": notify('code.done', 1, …), "
                + "cancel('code.done', 1), createNotificationChannel with the id 'code.done', one channel at a time");
        boolean writes = ContentResolver.class.isAssignableFrom(on) && WRITES.contains(method);
        // The engine makes a text of any object, and asks it for that text only after this look.
        if (writes && args.length > 0 && !(bare(args[0]) instanceof CharSequence) && !(bare(args[0]) instanceof Uri))
            throw no("name a provider by anything but a text or a Uri");
        for (Object arg : args) look(writes, arg, 0);
    }

    /** The name a notification, a channel or a group goes by; null for what the engine would only make a text of after this look. */
    private static String called(Object given) {
        Object value = bare(given);
        if (value instanceof NotificationChannel) return ((NotificationChannel) value).getId();
        if (value instanceof NotificationChannelGroup) return ((NotificationChannelGroup) value).getId();
        return value instanceof String || given instanceof CharSequence ? value.toString() : null;
    }

    private static Object bare(Object given) { return given instanceof Wrapper ? ((Wrapper) given).unwrap() : given; }

    /** writes: the call changes what a provider holds, or could. */
    private void look(boolean writes, Object given, int depth) {
        Object value = bare(given);
        if (value instanceof CharSequence) text(writes, value.toString());
        else if (value instanceof Uri) address(writes, (Uri) value);
        else if (value instanceof ComponentName) { if (name.equals(((ComponentName) value).getPackageName())) throw no("start parts of Autark"); }
        else if (!(value instanceof Intent || value instanceof Bundle || value instanceof ClipData || value instanceof Object[] || value instanceof Collection)) return;
        else if (depth >= DEEPEST) throw no("pass on what lies this deep inside something else");
        else if (value instanceof Intent) intent((Intent) value, depth + 1);
        else if (value instanceof Bundle) bundle(writes, (Bundle) value, depth + 1);
        else if (value instanceof ClipData) for (int i = 0; i < ((ClipData) value).getItemCount(); i++) {
            ClipData.Item item = ((ClipData) value).getItemAt(i);
            look(writes, item.getUri(), depth + 1);
            look(writes, item.getIntent(), depth + 1);
        } else if (value instanceof Object[]) for (Object each : (Object[]) value) look(writes, each, depth + 1);
        else if (value instanceof Collection) for (Object each : (Collection<?>) value) look(writes, each, depth + 1);
    }

    /** Each entry by itself: what another app wrote with a class of its own Autark cannot read either, but it hides none of the others. */
    private void bundle(boolean writes, Bundle bundle, int depth) {
        Set<String> keys;
        try { keys = bundle.keySet(); }
        // Up to Android 12 the first look reads everything and keeps only what came before such a class; that is then all the Bundle holds.
        catch (BadParcelableException foreign) { keys = bundle.keySet(); }
        for (String key : keys) {
            Object value;
            try { value = bundle.get(key); } catch (BadParcelableException foreign) { continue; }
            look(writes, value, depth);
        }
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
