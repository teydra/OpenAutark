// Owns: the dictations recorded and not sent yet (24.12.2026): one WAV per take, named by the take's client id, in a folder of
// their own (DictationView names it, outside the temporary folder iOS clears). A new take never writes over an unsent one, and
// every unsent one is offered again, the newest first, also after the app ended in the middle of it.
// Never: removes a recording with sound in it by itself – only drop does, once the inbox holds the take or the person discarded it.
import Foundation

public struct KeptDictations: Sendable {
    public struct Take: Equatable, Sendable {
        /// Made when the take started: every send of it carries it, so the PC makes one to-do of it.
        public let clientId: String
        public let file: URL
        public let seconds: Int
    }

    /// 16 kHz mono 16-bit, as DictationView records it.
    static let bytesPerSecond = 32_000
    /// iOS fills a WAV's header up to this size; a file no bigger holds no word yet.
    static let headerBytes = 4096

    public let folder: URL
    public init(folder: URL) { self.folder = folder }

    /// Where the take `clientId` records. Throws when the folder cannot be made.
    public func file(for clientId: String) throws -> URL {
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return url(clientId)
    }

    /// The recorded takes nobody sent or discarded, the newest first.
    public func unsent() -> [Take] {
        let keys: Set<URLResourceKey> = [.contentModificationDateKey, .fileSizeKey]
        let files = (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: Array(keys))) ?? []
        return files.compactMap { file -> (take: Take, at: Date)? in
            guard file.pathExtension == "wav", let values = try? file.resourceValues(forKeys: keys),
                  let bytes = values.fileSize, bytes > KeptDictations.headerBytes else { return nil }
            let seconds = max(1, (bytes - KeptDictations.headerBytes) / KeptDictations.bytesPerSecond)
            return (Take(clientId: file.deletingPathExtension().lastPathComponent, file: file, seconds: seconds), values.contentModificationDate ?? .distantPast)
        }.sorted { $0.at > $1.at }.map { $0.take }
    }

    /// The take is in the inbox, or the person discarded it: its recording goes.
    public func drop(_ clientId: String) { try? FileManager.default.removeItem(at: url(clientId)) }

    /// A take stopped before a word leaves no file; one with sound, or whose size cannot be read, stays.
    public func dropIfEmpty(_ clientId: String) {
        guard let bytes = (try? url(clientId).resourceValues(forKeys: [.fileSizeKey]))?.fileSize, bytes <= KeptDictations.headerBytes else { return }
        drop(clientId)
    }

    /// Takes over the one recording an earlier version left unsent at `old`, under a client id of its own.
    public func adopt(_ old: URL) {
        guard FileManager.default.fileExists(atPath: old.path), let place = try? file(for: QuickSend.clientId()) else { return }
        try? FileManager.default.moveItem(at: old, to: place)
    }

    private func url(_ clientId: String) -> URL { folder.appendingPathComponent(clientId + ".wav") }
}
