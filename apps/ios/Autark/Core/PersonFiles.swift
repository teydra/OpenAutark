// The few files of My ID on this phone, each written whole or not at all: beside the old file, through to the disk, then in its place.
// So a phone that is switched off, or an app that is ended, at any moment leaves the old file or the new one, never half of one.
// Reading tells "there is no such file" from "it cannot be read right now", as before the first unlock after a restart.
// Owns: that folder's files. Never: what stands in them, where the folder is (Platform/PersonPlace.swift), a private key.
import Foundation
#if canImport(Darwin)
import Darwin
#else
import Glibc
#endif

public protocol PersonFiles: AnyObject {
    /// nil: there is no such file. Throws when nobody can say that right now.
    func read(_ name: String) throws -> Bytes?
    /// On the disk, whole, before it returns.
    func write(_ name: String, _ bytes: Bytes) throws
    func move(_ name: String, to other: String) throws
    func remove(_ name: String) throws
}

public final class PersonFolder: PersonFiles {
    private let path: String

    public init(_ path: String) { self.path = path }

    public func read(_ name: String) throws -> Bytes? { try contents(at(name)) }

    public func write(_ name: String, _ bytes: Bytes) throws {
        try FileManager.default.createDirectory(atPath: path, withIntermediateDirectories: true)
        let beside = at(name + ".new")
        try put(beside, bytes)
        try inPlace(beside, at(name))
        try settle(path)
    }

    public func move(_ name: String, to other: String) throws {
        try inPlace(at(name), at(other))
        try settle(path)
    }

    public func remove(_ name: String) throws {
        if unlink(at(name)) != 0 {
            if errno == ENOENT { return }
            throw failed("removed", errno)
        }
        try settle(path)
    }

    private func at(_ name: String) -> String { path + "/" + name }
}

/// The number is the system's own for what went wrong, such as 28 for a full disk.
private func failed(_ what: String, _ number: Int32) -> AutarkError { AutarkError("A file of your devices could not be \(what) (\(number)). Try again.") }

private func contents(_ path: String) throws -> Bytes? {
    let file = open(path, O_RDONLY | O_CLOEXEC)
    if file < 0 {
        if errno == ENOENT { return nil }
        throw failed("read", errno)
    }
    defer { close(file) }
    var all = Bytes()
    var piece = Bytes(repeating: 0, count: 64 * 1024)
    while true {
        let count = read(file, &piece, piece.count)
        if count < 0 {
            if errno == EINTR { continue }
            throw failed("read", errno)
        }
        if count == 0 { return all }
        all += piece[..<count]
    }
}

private func put(_ path: String, _ bytes: Bytes) throws {
    let file = open(path, O_WRONLY | O_CREAT | O_TRUNC | O_CLOEXEC, 0o600)
    if file < 0 { throw failed("written", errno) }
    defer { close(file) }
    var done = 0
    while done < bytes.count {
        let count = bytes[done...].withUnsafeBytes { write(file, $0.baseAddress, $0.count) }
        if count < 0 {
            if errno == EINTR { continue }
            throw failed("written", errno)
        }
        done += count
    }
    try flush(file)
}

private func inPlace(_ from: String, _ to: String) throws {
    if rename(from, to) != 0 { throw failed("written", errno) }
}

/// The names in a folder are on the disk only once the folder itself is.
private func settle(_ folder: String) throws {
    let file = open(folder, O_RDONLY | O_CLOEXEC)
    if file < 0 { throw failed("written", errno) }
    defer { close(file) }
    try flush(file)
}

private func flush(_ file: Int32) throws {
    #if canImport(Darwin)
    // Apple's fsync hands it to the drive only; this one waits until it lies there. A file system without it gets the other.
    if fcntl(file, F_FULLFSYNC) == 0 { return }
    #endif
    if fsync(file) != 0 { throw failed("written", errno) }
}
