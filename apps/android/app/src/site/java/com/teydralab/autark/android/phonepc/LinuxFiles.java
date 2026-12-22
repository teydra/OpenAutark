package com.teydralab.autark.android.phonepc;

import java.io.IOException;
import java.io.InputStream;
import java.nio.file.DirectoryStream;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.nio.file.StandardCopyOption;
import java.nio.file.attribute.PosixFilePermission;
import java.util.ArrayList;
import java.util.EnumSet;
import java.util.List;
import java.util.Set;

/**
 * Files of the phone's Linux as the app handles them from outside: unpacking an archive below one folder, and removing a tree.
 * Owns: the guard that neither leaves its folder through a link.
 */
final class LinuxFiles {
    private static final PosixFilePermission[] BITS = PosixFilePermission.values(); // owner r w x, group r w x, others r w x

    /**
     * Deletes a tree without following a link out of it. Programs inside make folders their own user may not read (chmod 000), so each
     * one is opened before it is listed. Files.walkFileTree lists first and asks its visitor afterwards: there, one such folder
     * stopped every later installation (22.12.2026).
     */
    static void remove(Path top) throws IOException {
        if (!Files.exists(top, LinkOption.NOFOLLOW_LINKS)) return;
        if (Files.isDirectory(top, LinkOption.NOFOLLOW_LINKS)) {
            mode(top, 0700);
            List<Path> within = new ArrayList<>();
            try (DirectoryStream<Path> list = Files.newDirectoryStream(top)) { for (Path one : list) within.add(one); }
            for (Path one : within) remove(one);
        }
        Files.delete(top);
    }

    /** chmod; a system without such permissions (a test on Windows) keeps its own. */
    static void mode(Path path, int mode) throws IOException {
        if (!path.getFileSystem().supportedFileAttributeViews().contains("posix")) return;
        Set<PosixFilePermission> set = EnumSet.noneOf(PosixFilePermission.class);
        for (int i = 0; i < BITS.length; i++) if ((mode >> 8 - i & 1) != 0) set.add(BITS[i]);
        Files.setPosixFilePermissions(path, set);
    }

    /** Writes an archive's entries below one folder; a folder on the way that is a link is refused, so nothing lands elsewhere. */
    static final class Unpack implements TarGz.Sink {
        private final Path top;
        Unpack(Path top) throws IOException { this.top = top; Files.createDirectories(top); }

        @Override public void directory(String path, int mode) throws IOException {
            Path dir = place(path);
            if (!Files.isDirectory(dir, LinkOption.NOFOLLOW_LINKS)) Files.createDirectory(dir);
            // The app stays able to write into it: "root" inside is only the app's own user.
            mode(dir, mode | 0700);
        }
        @Override public void file(String path, int mode, long size, InputStream content) throws IOException {
            Path file = place(path);
            Files.deleteIfExists(file);
            Files.copy(content, file);
            mode(file, mode | 0600);
        }
        @Override public void symlink(String path, String target) throws IOException {
            Path link = place(path);
            Files.deleteIfExists(link);
            Files.createSymbolicLink(link, Paths.get(target));
        }
        @Override public void sameFile(String path, String earlier) throws IOException { // no hard links for apps: a copy
            Files.copy(place(earlier), place(path), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.COPY_ATTRIBUTES, LinkOption.NOFOLLOW_LINKS);
        }
        private Path place(String path) throws IOException {
            Path at = top;
            String[] parts = path.split("/");
            for (int i = 0; i < parts.length - 1; i++) {
                at = at.resolve(parts[i]);
                if (Files.isSymbolicLink(at)) throw new IOException("a link on the way: " + path);
                if (!Files.isDirectory(at)) Files.createDirectory(at);
            }
            return at.resolve(parts[parts.length - 1]);
        }
    }

    private LinuxFiles() { }
}
