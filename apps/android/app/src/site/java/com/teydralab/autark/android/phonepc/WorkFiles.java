package com.teydralab.autark.android.phonepc;

import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.Binder;
import android.os.CancellationSignal;
import android.os.ParcelFileDescriptor;
import android.os.Process;
import android.provider.DocumentsContract;
import android.provider.DocumentsContract.Document;
import android.provider.DocumentsContract.Root;
import android.provider.DocumentsProvider;
import android.util.Log;
import android.webkit.MimeTypeMap;
import com.teydralab.autark.android.R;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Locale;

/**
 * The agents' work in the phone's own Files app and in every app's "Open" and "Save" dialog, as "Autark" (docs/PHONE_RUNTIME.md, stage 5).
 * Owns: Android's side of it – the entry, the rows, opening, and telling the Files app when the entry comes or goes.
 * Never: decides what is shown (WorkFolders does, for each call anew), is reached by an app directly (the manifest asks for a permission
 * only Android's own Files app has; another app gets what the person picks there), logs a file's name, or belongs to the Play build.
 */
public final class WorkFiles extends DocumentsProvider {
    private static final String[] ROOT = { Root.COLUMN_ROOT_ID, Root.COLUMN_DOCUMENT_ID, Root.COLUMN_TITLE, Root.COLUMN_SUMMARY, Root.COLUMN_ICON, Root.COLUMN_FLAGS, Root.COLUMN_MIME_TYPES };
    private static final String[] DOCUMENT = { Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE, Document.COLUMN_SIZE, Document.COLUMN_LAST_MODIFIED, Document.COLUMN_FLAGS };
    private static final String UNKNOWN = "application/octet-stream";

    /** The phone's Linux was set up or taken away: the Files app asks again whether there is something to show. */
    static void changed(Context context) { context.getContentResolver().notifyChange(DocumentsContract.buildRootsUri(authority(context)), null); }

    private static String authority(Context context) { return context.getPackageName() + ".work"; }
    /** The app's other process runs an agent's code (code/CodeService): with the app's own rights, but none to these files. */
    private void checkCaller() {
        if (Binder.getCallingUid() == Process.myUid() && Binder.getCallingPid() != Process.myPid()) throw new SecurityException("not from an agent's code");
    }

    private WorkFolders work(String id) throws FileNotFoundException {
        checkCaller();
        HostedPc pc = PhonePc.host(getContext(), Hosts.ofDocument(id));
        if (pc == null || !pc.visible(getContext())) throw new FileNotFoundException();
        return new WorkFolders(pc.folder(getContext()), Hosts.root(pc.id));
    }

    @Override public boolean onCreate() { return true; }

    @Override public Cursor queryRoots(String[] projection) {
        MatrixCursor rows = new MatrixCursor(projection == null ? ROOT : projection);
        checkCaller();
        for (HostedPc pc : PhonePc.all(getContext())) {
            String id = Hosts.root(pc.id);
            if (!pc.visible(getContext()) || !new WorkFolders(pc.folder(getContext()), id).there()) continue;
            rows.newRow()
                .add(Root.COLUMN_ROOT_ID, id).add(Root.COLUMN_DOCUMENT_ID, id)
                .add(Root.COLUMN_TITLE, "Autark").add(Root.COLUMN_SUMMARY, PhonePcService.title(getContext(), pc))
                .add(Root.COLUMN_ICON, R.mipmap.autark_launcher).add(Root.COLUMN_MIME_TYPES, "*/*")
                .add(Root.COLUMN_FLAGS, Root.FLAG_LOCAL_ONLY | Root.FLAG_SUPPORTS_CREATE | Root.FLAG_SUPPORTS_IS_CHILD);
        }
        return rows;
    }

    @Override public Cursor queryDocument(String id, String[] projection) throws FileNotFoundException {
        MatrixCursor rows = new MatrixCursor(projection == null ? DOCUMENT : projection);
        row(rows, id, work(id).of(id));
        return rows;
    }

    @Override public Cursor queryChildDocuments(String parent, String[] projection, String order) throws FileNotFoundException {
        WorkFolders work = work(parent);
        MatrixCursor rows = new MatrixCursor(projection == null ? DOCUMENT : projection);
        try {
            for (String name : work.within(parent)) {
                String id = parent + "/" + name;
                try { row(rows, id, work.of(id)); } catch (FileNotFoundException gone) { /* an agent took it away meanwhile */ }
            }
        } catch (IOException e) { throw failed(e); }
        rows.setNotificationUri(getContext().getContentResolver(), children(parent));
        return rows;
    }

    private static void row(MatrixCursor rows, String id, Path path) {
        File file = path.toFile();
        boolean top = id.indexOf('/') < 0, folder = top || file.isDirectory();
        int flags = folder ? Document.FLAG_DIR_SUPPORTS_CREATE : Document.FLAG_SUPPORTS_WRITE;
        if (!top) flags |= Document.FLAG_SUPPORTS_RENAME | Document.FLAG_SUPPORTS_MOVE;
        if (!top && !(folder && WorkFolders.repository(path))) flags |= Document.FLAG_SUPPORTS_DELETE; // without it Android offers neither "Delete" nor "Cut"
        rows.newRow().add(Document.COLUMN_DOCUMENT_ID, id).add(Document.COLUMN_DISPLAY_NAME, top ? "Autark" : file.getName())
            .add(Document.COLUMN_MIME_TYPE, folder ? Document.MIME_TYPE_DIR : type(file.getName())).add(Document.COLUMN_FLAGS, flags)
            .add(Document.COLUMN_SIZE, folder ? null : file.length()).add(Document.COLUMN_LAST_MODIFIED, file.lastModified());
    }

    /** Android takes TypeScript for a film (video/mp2t) and does not know most other source: those open as text. */
    private static String type(String name) {
        String ending = name.substring(name.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
        if (ending.matches("tsx?|[cm]?jsx?|mts|cts|md|json|ya?ml|toml|ini|cfg|conf|log|sh|py|rb|rs|go|java|kt|swift|c|h|cc|cpp|cs|php|sql|css|scss|vue|svelte|lock|txt|diff|patch")) return "text/plain";
        String known = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ending);
        return known == null ? UNKNOWN : known;
    }

    @Override public ParcelFileDescriptor openDocument(String id, String mode, CancellationSignal signal) throws FileNotFoundException {
        Path path = work(id).of(id);
        if (!Files.isRegularFile(path)) throw new FileNotFoundException("not a file");
        return ParcelFileDescriptor.open(path.toFile(), ParcelFileDescriptor.parseMode(mode));
    }

    @Override public boolean isChildDocument(String parent, String id) {
        if (!WorkFolders.isBelow(parent, id)) return false;
        try { work(id).of(id); return true; } catch (FileNotFoundException e) { return false; }
    }

    @Override public String createDocument(String parent, String type, String name) throws FileNotFoundException {
        try {
            String id = work(parent).create(parent, name, Document.MIME_TYPE_DIR.equals(type));
            tell(parent);
            return id;
        } catch (IOException e) { throw failed(e); }
    }

    @Override public String renameDocument(String id, String name) throws FileNotFoundException {
        try {
            String now = work(id).rename(id, name);
            tell(WorkFolders.parent(id));
            return now;
        } catch (IOException e) { throw failed(e); }
    }

    @Override public String moveDocument(String id, String from, String into) throws FileNotFoundException {
        try {
            if (!WorkFolders.parent(id).equals(from)) throw new FileNotFoundException();
            String now = work(id).move(id, into);
            tell(WorkFolders.parent(id));
            tell(into);
            return now;
        } catch (IOException e) { throw failed(e); }
    }

    @Override public void deleteDocument(String id) throws FileNotFoundException {
        try {
            work(id).delete(id);
            tell(WorkFolders.parent(id));
        } catch (IOException e) { throw failed(e); }
    }

    private Uri children(String folder) { return DocumentsContract.buildChildDocumentsUri(authority(getContext()), folder); }
    private void tell(String folder) { getContext().getContentResolver().notifyChange(children(folder), null); }

    /** The one kind of failure these calls may have. The log says what went wrong, never with which file. */
    private static FileNotFoundException failed(IOException e) {
        if (e instanceof FileNotFoundException) return (FileNotFoundException) e;
        Log.w("WorkFiles", "a step in the agents' work failed: " + e.getClass().getSimpleName());
        return new FileNotFoundException("That did not work here.");
    }
}
