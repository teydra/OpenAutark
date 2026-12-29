// Owns: the folder of My ID on the phone. In the app: FOLDER in getNoBackupFilesDir(), which goes into no backup and to no other phone.
// Never: what the files mean (PersonRecord, Notes).
package com.teydralab.autark.android.person;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.channels.FileChannel;
import java.nio.file.Files;
import java.nio.file.NoSuchFileException;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.StandardOpenOption;

public final class FolderDisk implements Disk {
    public static final String FOLDER = "my-id";
    private final Path folder;

    public FolderDisk(File folder) { this.folder = folder.toPath(); }

    @Override public byte[] read(String name) throws IOException {
        try { return Files.readAllBytes(folder.resolve(name)); } catch (NoSuchFileException none) { return null; }
    }

    @Override public void write(String name, byte[] bytes) throws IOException {
        Files.createDirectories(folder);
        try (FileOutputStream out = new FileOutputStream(folder.resolve(name).toFile())) {
            out.write(bytes);
            out.getFD().sync();
        }
    }

    @Override public void append(String name, byte[] bytes) throws IOException {
        Files.createDirectories(folder);
        try (FileOutputStream out = new FileOutputStream(folder.resolve(name).toFile(), true)) {
            out.write(bytes);
            out.getFD().sync();
        }
    }

    @Override public Disk within(String name) { return new FolderDisk(folder.resolve(name).toFile()); }
    @Override public File folder() { return folder.toFile(); }

    @Override public void move(String from, String to) throws IOException {
        Files.move(folder.resolve(from), folder.resolve(to), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
        settle();
    }

    @Override public void delete(String name) throws IOException { Files.deleteIfExists(folder.resolve(name)); }

    /** Brings the new name to the disk too. Windows, where the tests run, knows no such step; the phone's file systems do. */
    private void settle() {
        try (FileChannel names = FileChannel.open(folder, StandardOpenOption.READ)) { names.force(true); } catch (IOException unknownHere) { /* the move itself stands */ }
    }
}
