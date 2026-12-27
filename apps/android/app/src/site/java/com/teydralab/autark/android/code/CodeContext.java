// Owns: the context an agent's code gets: Android's services as for the whole app, but files, databases and settings in a folder
// of the code's own, one per company, that stays between runs and goes when the company leaves this phone.
// Never: the app's own files or settings; an override with a type newer than Android 8 (the script engine reads the types of every
// public method, and an older phone does not know them). A context Android makes on the side is swapped for this one in CodeGuard.
package com.teydralab.autark.android.code;

import android.content.Context;
import android.content.ContextWrapper;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.database.DatabaseErrorHandler;
import android.database.sqlite.SQLiteDatabase;
import android.view.Display;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;

/** Public only because the script engine calls its methods from another package. */
public final class CodeContext extends ContextWrapper {
    private final File home;
    private final String folder;

    CodeContext(Context app, String folder) {
        super(app);
        this.folder = folder;
        home = home(app, folder);
        if (!home.isDirectory() && !home.mkdirs()) throw new IllegalStateException("The code's own folder could not be made.");
    }

    /** The folder's name of a company's code: a digest, so no company's id stands in a path. */
    static String folder(String device) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(("agent-code:" + device).getBytes(StandardCharsets.UTF_8));
            StringBuilder name = new StringBuilder();
            for (int i = 0; i < 8; i++) name.append(String.format("%02x", digest[i]));
            return name.toString();
        } catch (NoSuchAlgorithmException impossible) { throw new IllegalStateException(impossible); }
    }

    static File home(Context app, String folder) { return new File(new File(app.getNoBackupFilesDir(), "agent-code"), folder); }

    /** The company left this phone: what its code kept goes too. */
    static void forget(Context app, String folder) {
        remove(home(app, folder));
        String[] kept = new File(app.getDataDir(), "shared_prefs").list();
        if (kept != null) for (String file : kept)
            if (file.startsWith(settings(folder)) && file.endsWith(".xml")) app.deleteSharedPreferences(file.substring(0, file.length() - 4));
    }

    private static void remove(File file) {
        // A link is removed, never followed.
        if (!java.nio.file.Files.isSymbolicLink(file.toPath())) {
            File[] inside = file.listFiles();
            if (inside != null) for (File each : inside) remove(each);
        }
        file.delete();
    }

    File home() { return home; }

    /** How the names of the code's settings begin, among all of the app's. */
    String settings() { return settings(folder); }

    private static String settings(String folder) { return "agent-code-" + folder + "-"; }
    private String named(String name) { return settings(folder) + (name == null ? "null" : name); }

    private File below(String kind) {
        File made = new File(home, kind);
        made.mkdirs();
        return made;
    }

    /** One plain name inside a folder, as Android itself asks for. */
    private static File in(File folder, String name) {
        if (name.isEmpty() || name.indexOf('/') >= 0 || name.equals("..")) throw new IllegalArgumentException("File " + name + " contains a path separator");
        return new File(folder, name);
    }

    @Override public Context getBaseContext() { return this; }
    @Override public Context getApplicationContext() { return this; }

    @Override public File getDataDir() { return home; }
    @Override public File getFilesDir() { return below("files"); }
    @Override public File getNoBackupFilesDir() { return below("no_backup"); }
    @Override public File getCacheDir() { return below("cache"); }
    @Override public File getCodeCacheDir() { return below("code_cache"); }
    @Override public File getDir(String name, int mode) { return below("app_" + in(home, name).getName()); }
    @Override public File getFileStreamPath(String name) { return in(getFilesDir(), name); }
    @Override public String[] fileList() { String[] names = getFilesDir().list(); return names == null ? new String[0] : names; }
    @Override public boolean deleteFile(String name) { return getFileStreamPath(name).delete(); }
    @Override public FileInputStream openFileInput(String name) throws FileNotFoundException { return new FileInputStream(getFileStreamPath(name)); }
    @Override public FileOutputStream openFileOutput(String name, int mode) throws FileNotFoundException {
        return new FileOutputStream(getFileStreamPath(name), (mode & MODE_APPEND) != 0);
    }

    @Override public File getDatabasePath(String name) { return in(below("databases"), new File(name).getName()); }
    @Override public String[] databaseList() { String[] names = below("databases").list(); return names == null ? new String[0] : names; }
    @Override public boolean deleteDatabase(String name) { return SQLiteDatabase.deleteDatabase(getDatabasePath(name)); }
    @Override public boolean moveDatabaseFrom(Context from, String name) { return false; }
    @Override public SQLiteDatabase openOrCreateDatabase(String name, int mode, SQLiteDatabase.CursorFactory factory) {
        return openOrCreateDatabase(name, mode, factory, null);
    }
    @Override public SQLiteDatabase openOrCreateDatabase(String name, int mode, SQLiteDatabase.CursorFactory factory, DatabaseErrorHandler broken) {
        return SQLiteDatabase.openOrCreateDatabase(getDatabasePath(name).getPath(), factory, broken);
    }

    @Override public SharedPreferences getSharedPreferences(String name, int mode) { return super.getSharedPreferences(named(name), mode); }
    @Override public boolean deleteSharedPreferences(String name) { return super.deleteSharedPreferences(named(name)); }
    @Override public boolean moveSharedPreferencesFrom(Context from, String name) { return false; }

    @Override public Context createPackageContext(String name, int flags) throws PackageManager.NameNotFoundException {
        return getPackageName().equals(name) ? this : super.createPackageContext(name, flags);
    }
    @Override public Context createConfigurationContext(Configuration changed) { return new CodeContext(super.createConfigurationContext(changed), folder); }
    @Override public Context createDisplayContext(Display display) { return new CodeContext(super.createDisplayContext(display), folder); }
    @Override public Context createDeviceProtectedStorageContext() { return this; }
}
